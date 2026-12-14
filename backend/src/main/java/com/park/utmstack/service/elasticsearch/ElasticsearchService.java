package com.park.utmstack.service.elasticsearch;

import com.park.utmstack.config.Constants;
import com.park.utmstack.domain.User;
import com.park.utmstack.domain.UtmSpaceNotificationControl;
import com.park.utmstack.domain.application_events.enums.ApplicationEventType;
import com.park.utmstack.domain.chart_builder.types.query.FilterType;
import com.park.utmstack.domain.index_pattern.enums.SystemIndexPattern;
import com.park.utmstack.repository.UserRepository;
import com.park.utmstack.domain.notification.NotificationSource;
import com.park.utmstack.domain.notification.NotificationType;
import com.park.utmstack.service.MailService;
import com.park.utmstack.service.UtmSpaceNotificationControlService;
import com.park.utmstack.service.application_events.ApplicationEventService;
import com.park.utmstack.service.index_policy.IndexPolicyService;
import com.park.utmstack.service.notification.UtmNotificationService;
import com.park.utmstack.service.dto.compliance.UtmComplianceControlEvaluationHistoryDto;
import com.park.utmstack.service.mapper.compliance.UtmComplianceControlLatestEvaluationMapper;
import com.park.utmstack.service.mapper.compliance.UtmComplianceControlEvaluationHistoryMapper;
import com.park.utmstack.util.chart_builder.IndexPropertyType;
import com.park.utmstack.util.exceptions.ApiException;
import com.park.utmstack.util.exceptions.OpenSearchIndexNotFoundException;
import com.park.utmstack.util.exceptions.UtmElasticsearchException;
import com.utmstack.opensearch_connector.enums.HttpMethod;
import com.utmstack.opensearch_connector.enums.IndexSortableProperty;
import com.utmstack.opensearch_connector.enums.TermOrder;
import com.utmstack.opensearch_connector.exceptions.OpenSearchException;
import com.utmstack.opensearch_connector.types.ElasticCluster;
import com.utmstack.opensearch_connector.types.IndexSort;
import com.utmstack.opensearch_connector.types.SearchSqlResponse;
import com.utmstack.opensearch_connector.types.SqlQueryRequest;
import jakarta.json.Json;
import jakarta.json.JsonObject;
import jakarta.json.JsonReader;
import jakarta.json.JsonValue;
import lombok.extern.slf4j.Slf4j;
import okhttp3.Response;
import org.opensearch.client.opensearch._types.FieldValue;
import org.opensearch.client.opensearch._types.SortOrder;
import org.opensearch.client.opensearch._types.aggregations.MaxAggregate;
import org.opensearch.client.opensearch._types.aggregations.TermsAggregationExecutionHint;
import org.opensearch.client.opensearch._types.query_dsl.Query;
import org.opensearch.client.opensearch.cat.indices.IndicesRecord;
import org.opensearch.client.opensearch.core.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.support.PagedListHolder;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.support.PageableExecutionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.util.Assert;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;

import java.io.StringReader;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/**
 * @author Leonardo M. López
 */
@Service
@Slf4j
public class ElasticsearchService {
    private static final String CLASSNAME = "ElasticsearchService";
    static final int ECHO_BATCH_SIZE = 100;
    static final int MAX_INDICES_PER_REQUEST = 50;
    private static final String KEYWORD_SUFFIX = ".keyword";
    private static final long FIELD_MAPPING_CACHE_TTL_MS = TimeUnit.SECONDS.toMillis(60);
    private static final int FIELD_MAPPING_CACHE_MAX_ENTRIES = 256;

    private final Logger log = LoggerFactory.getLogger(ElasticsearchService.class);
    private final ConcurrentHashMap<String, CachedMappingTargets> fieldTargetsCache = new ConcurrentHashMap<>();
    private final ApplicationEventService eventService;
    private final UserRepository userRepository;
    private final MailService mailService;
    private final UtmSpaceNotificationControlService spaceNotificationControlService;
    private final IndexPolicyService indexPolicyService;
    private final UtmNotificationService notificationService;
    private final OpensearchClientBuilder client;

    public ElasticsearchService(ApplicationEventService eventService, UserRepository userRepository,
                                MailService mailService,
                                UtmSpaceNotificationControlService spaceNotificationControlService,
                                IndexPolicyService indexPolicyService,
                                UtmNotificationService notificationService,
                                OpensearchClientBuilder client) {
        this.eventService = eventService;
        this.userRepository = userRepository;
        this.mailService = mailService;
        this.spaceNotificationControlService = spaceNotificationControlService;
        this.indexPolicyService = indexPolicyService;
        this.notificationService = notificationService;
        this.client = client;
    }

    /**
     * Gets all values from an index keyword field
     *
     * @param keyword:      Keyword field name
     * @param indexPattern: Index pattern
     * @return List of field value
     */
    public List<String> getFieldValues(String keyword, String indexPattern) {
        final String ctx = CLASSNAME + ".getFieldValues";
        try {
            // event.* is stored as a flat_object, whose sub-fields are NOT
            // aggregatable. The typed twin lives in the utm.* bag
            // (keyword, aggregatable), so suggest from there (issue #2904).
            String field = keyword != null && keyword.startsWith("event.")
                    ? "utm." + keyword.substring("event.".length())
                    : keyword;
            return new ArrayList<>(fetchAggregatedFieldValues(field, indexPattern, null, 10000, true, false).keySet());
        } catch (Exception e) {
            // This endpoint only feeds value suggestions; a field that isn't
            // aggregatable in some generation should yield no suggestions, not
            // a 500 that empties the whole filter UI.
            log.warn(ctx + ": field value suggestions unavailable for {}: {}", keyword, e.getMessage());
            return new ArrayList<>();
        }
    }

    /**
     * Gets all values for a field and count the documents for each value
     *
     * @param filters : Filters to apply
     * @param field   : Field to get values
     * @param top     : Top of result to get as result
     * @param index   : Index to get the field values
     * @return A map with field value as key and amount of documents as value
     */
    public Map<String, Long> getFieldValuesWithCount(String field, String index, List<FilterType> filters, Integer top,
                                                     boolean orderByCount, boolean sortAsc) {
        final String ctx = CLASSNAME + ".getFieldValuesWithCount";
        try {
            return fetchAggregatedFieldValues(field, index, SearchUtil.toQuery(filters), top, orderByCount, sortAsc);
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private Map<String, Long> fetchAggregatedFieldValues(String field, String indexPattern, Query query, Integer top,
                                                         boolean orderByCount, boolean sortAsc) throws Exception {
        List<FieldQueryTarget> targets = resolveAggregatableFieldTargets(indexPattern, field);
        if (targets.isEmpty()) {
            return Collections.emptyMap();
        }
        TermOrder termOrder = orderByCount ? TermOrder.Count : TermOrder.Key;
        SortOrder sortOrder = sortAsc ? SortOrder.Asc : SortOrder.Desc;

        if (targets.size() == 1) {
            FieldQueryTarget target = targets.get(0);
            return executeGetFieldValues(target.field(), String.join(",", target.indices()), query, top, termOrder, sortOrder);
        }

        Map<String, Long> merged = new HashMap<>();
        for (FieldQueryTarget target : targets) {
            Map<String, Long> partial = executeGetFieldValues(
                    target.field(), String.join(",", target.indices()), query, top, termOrder, sortOrder);
            if (partial != null) {
                partial.forEach((k, v) -> merged.merge(k, v, Long::sum));
            }
        }

        Comparator<Map.Entry<String, Long>> comparator = orderByCount
                ? Map.Entry.<String, Long>comparingByValue().thenComparing(Map.Entry.comparingByKey())
                : Map.Entry.comparingByKey();
        if (!sortAsc) {
            comparator = comparator.reversed();
        }

        int limit = (top != null && top > 0) ? top : merged.size();
        Map<String, Long> sorted = new LinkedHashMap<>();
        merged.entrySet().stream()
                .sorted(comparator)
                .limit(limit)
                .forEach(e -> sorted.put(e.getKey(), e.getValue()));
        return sorted;
    }

    Map<String, Long> executeGetFieldValues(String field, String index, Query query, Integer top,
                                            TermOrder termOrder, SortOrder sortOrder) throws Exception {
        return client.execute(c -> c.getFieldValues(field, index, query, top, termOrder, sortOrder));
    }

    /**
     * Check if some index exist
     *
     * @param index Index where the indexing will be performed, you can use a pattern too
     * @return True if index exist, false otherwise
     */
    public boolean indexExist(String index) {
        final String ctx = CLASSNAME + ".indexExist";
        try {
            return client.getClient().indexExist(index);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getLocalizedMessage();
            log.error(msg);
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            return false;
        }
    }

    public <T> IndexResponse index(String index, T document) {
        final String ctx = CLASSNAME + ".index";
        try {
            return client.getClient().index(index, document);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getLocalizedMessage();
            log.error(msg);
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    /**
     * Gets all fields of an index
     *
     * @param indexPattern: Index pattern for get fields
     * @return A list of IndexProperty with a name and type of field
     */
    public List<IndexPropertyType> getIndexProperties(String indexPattern) {
        final String ctx = CLASSNAME + ".getIndexProperties";

        if (!indexExist(indexPattern)) {
            log.info("{} Index pattern {} does not exist", ctx, indexPattern);
            return Collections.emptyList();
        }

        try {
            Map<String, String> properties = client.getClient().getIndexProperties(indexPattern);
            if (CollectionUtils.isEmpty(properties))
                return Collections.emptyList();
            return properties.entrySet()
                    .stream().map(e -> new IndexPropertyType(e.getKey(), e.getValue())).collect(Collectors.toList());
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    /**
     * Make a query to elasticsearch to get all indexes. Depending on includeSystemIndex param it includes in the result the
     * elasticsearch system indexes
     *
     * @param includeSystemIndex: Decide if include elasticsearch system indexes to the result
     * @param pattern:            Just return indexes that his name match with pattern
     * @return A list of IndexType object.
     * @throws UtmElasticsearchException In case of any error
     */
    public Page<IndicesRecord> getAllIndexes(boolean includeSystemIndex, String pattern, Pageable pageable) throws
            UtmElasticsearchException {
        final String ctx = CLASSNAME + ".getAllIndexes";
        try {
            Assert.notNull(pageable, "Argument pageable can't be null");

            List<IndicesRecord> indices = client.getClient().getIndices(pattern, from(pageable.getSort()));

            if (CollectionUtils.isEmpty(indices))
                return PageableExecutionUtils.getPage(indices, pageable, indices::size);

            if (!includeSystemIndex)
                indices = indices.stream().filter(index -> !index.index().startsWith("."))
                        .collect(Collectors.toList());

            PagedListHolder<IndicesRecord> pageDefinition = new PagedListHolder<>();
            pageDefinition.setSource(indices);
            pageDefinition.setPageSize(pageable.getPageSize());
            pageDefinition.setPage(pageable.getPageNumber());
            return PageableExecutionUtils.getPage(pageDefinition.getPageList(), pageable, indices::size);
        } catch (Exception e) {
            throw new UtmElasticsearchException(ctx + ": " + e.getMessage());
        }
    }

    private IndexSort from(Sort sort) {
        final String ctx = CLASSNAME + ".from";
        try {
            if (Objects.isNull(sort) || sort.isUnsorted())
                return IndexSort.unSorted();
            IndexSort.Builder sortBuilder = IndexSort.builder();
            sort.forEach(order -> sortBuilder.with(IndexSortableProperty.fromJsonValue(order.getProperty()),
                    order.getDirection().isAscending() ? SortOrder.Asc : SortOrder.Desc));
            return sortBuilder.build();
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    public Optional<ElasticCluster> getClusterStatus() throws UtmElasticsearchException {
        final String ctx = CLASSNAME + ".getClusterStatus";
        try {
            return client.getClient().getClusterNodesInfo();
        } catch (Exception e) {
            throw new UtmElasticsearchException(ctx + ": " + e.getMessage());
        }
    }

    @Scheduled(fixedDelay = 60000, initialDelay = 60000)
    public void preventSystemCrashBySpace() {
        final String ctx = CLASSNAME + ".preventSystemCrashBySpace";

        try {
            Optional<ElasticCluster> opt = getClusterStatus();

            if (opt.isEmpty())
                return;

            ElasticCluster clusterStatus = opt.get();

            float diskPercent = clusterStatus.getResume().getDiskUsedPercent();

            if (diskPercent < 80)
                return;

            if (diskPercent >= 85) {
                deleteOldestIndices();
            } else if (diskPercent >= 80) {
                List<User> admins = userRepository.findAllAdmins();
                if (CollectionUtils.isEmpty(admins))
                    return;

                UtmSpaceNotificationControl notificationControl = spaceNotificationControlService.findById(1L)
                        .orElse(new UtmSpaceNotificationControl());
                if (Objects.isNull(notificationControl.getId()))
                    notificationControl.setId(1L);

                Instant now = LocalDateTime.now().toInstant(ZoneOffset.UTC);

                if (Objects.isNull(notificationControl.getNextNotification()) ||
                        now.isAfter(notificationControl.getNextNotification())) {
                    mailService.sendLowSpaceEmail(admins, clusterStatus);
                    notificationService.sendNotification(
                            String.format("OpenSearch cluster disk usage at %.1f%%. Oldest log indices will be auto-deleted at 85%%.", diskPercent),
                            NotificationSource.SYSTEM, NotificationType.WARNING);
                    notificationControl.setNextNotification(now.plus(24, ChronoUnit.HOURS));
                    spaceNotificationControlService.save(notificationControl);
                }
            }
        } catch (Exception e) {
            String msg = String.format("%1$s: %2$s", ctx, e.getMessage());
            log.error(msg);
            eventService.createEvent(msg, ApplicationEventType.ERROR);
        }
    }

    /**
     *
     */
    private void deleteOldestIndices() {
        final String ctx = CLASSNAME + ".deleteOldestIndices";
        try {
            List<String> patterns = Arrays.asList(
                    Constants.SYS_INDEX_PATTERN.get(SystemIndexPattern.LOGS),
                    "security-auditlog-*",
                    "top_queries-*");
            IndexSort sortAsc = IndexSort.builder()
                    .with(IndexSortableProperty.CreationDate, SortOrder.Asc).build();

            List<IndicesRecord> indices = new ArrayList<>();
            for (String pattern : patterns) {
                try {
                    indices.addAll(client.getClient().getIndices(pattern, sortAsc));
                } catch (Exception e) {
                    log.warn("{}: pattern {} lookup failed: {}", ctx, pattern, e.getMessage());
                }
            }

            indices.sort(Comparator.comparing(IndicesRecord::creationDateString, Comparator.nullsLast(String::compareTo)));

            if (CollectionUtils.isEmpty(indices))
                return;

            // Indices are ordered from oldest to newest by creation.date asc
            for (IndicesRecord index : indices) {
                Optional<ElasticCluster> opt = getClusterStatus();

                if (opt.isEmpty())
                    break;

                float diskNow = opt.get().getResume().getDiskUsedPercent();

                if (diskNow < 70)
                    break;

                // ISM only ever marks an index removable once it has aged into
                // the delete state (30d in the default policy). On a fresh or
                // high-volume install no index reaches that state before the
                // disk fills, so gating the emergency delete on it made this
                // safety net a no-op (the lab hit 100% twice). At/above the 85%
                // emergency we delete the oldest data regardless of ISM state —
                // that is the point of the crash-avoidance net and what the UI
                // promises ("will delete the oldest logs"). Below 85% we keep
                // respecting the lifecycle policy.
                boolean emergency = diskNow >= 85;
                if (!emergency && !indexPolicyService.isIndexRemovable(index.index())) {
                    log.info("{} Skipping index {} because it is not in a removable state", ctx, index.index());
                    continue;
                }

                try {
                    // Delete oldest indices
                    deleteIndex(Collections.singletonList(index.index()));
                    eventService.createEvent(String.format("Index %1$s was deleted to avoid system crash by space:\n" +
                                    "Creation Date: %2$s\n" +
                                    "Docs Count: %3$s\n" +
                                    "Size: %4$s",
                            index.index(), index.creationDateString(), index.docsCount(), index.storeSize()), ApplicationEventType.INFO);
                    TimeUnit.SECONDS.sleep(10);
                } catch (Exception e) {
                    String msg = String.format("%1$s: Fail to delete index: %2$s with message: %3$s", ctx, index.index(), e.getMessage());
                    eventService.createEvent(msg, ApplicationEventType.WARNING);
                }

            }
        } catch (Exception e) {
            String msg = String.format("%1$s: %2$s", ctx, e.getMessage());
            eventService.createEvent(msg, ApplicationEventType.ERROR);
        }
    }

    /**
     * Bulk delete for indexes
     *
     * @param indices : List of the names pf all indexes to be removed
     * @throws Exception In case of any error
     */
    /**
     * Index names that must never be handed to a delete request: OpenSearch's
     * own dot-indices (security config, ISM state, dashboards) and the
     * everything-matching patterns. Deleting any of them takes the platform
     * down rather than removing SIEM data.
     */
    private static void rejectProtectedIndices(List<String> indices) {
        for (String index : indices) {
            String name = index == null ? "" : index.trim();
            if (name.isEmpty() || name.equals("*") || name.equals("_all") || name.startsWith(".")) {
                throw new IllegalArgumentException("Refusing to delete protected or wildcard index: " + index);
            }
        }
    }

    public void deleteIndex(List<String> indices) throws Exception {
        final String ctx = CLASSNAME + ".deleteIndex";
        try {
            if (CollectionUtils.isEmpty(indices))
                return;
            rejectProtectedIndices(indices);
            client.getClient().deleteIndex(indices);
        } catch (Exception e) {
            throw new Exception(ctx + ": " + e.getMessage());
        }
    }

    public <T> SearchResponse<T> search(List<FilterType> filters, Integer top, String indexPattern,
                                        Pageable pageable, Class<T> type) {
        final String ctx = CLASSNAME + ".search";
        try {
            Assert.hasText(indexPattern, "Parameter indexPattern must not be null or empty");
            SearchRequest query = buildQuery(indexPattern, filters, top, pageable);
            return client.execute(c -> c.search(query, type));
        } catch (ApiException e) {
            // Intentional 4xx from buildQuery (e.g. flattened-field sort/range) —
            // let the global handler return its own status, don't 500 (#2909).
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    public boolean exists(List<FilterType> filters, String indexPattern) {
        final String ctx = CLASSNAME + ".exists";
        try {
            SearchRequest request = new SearchRequest.Builder()
                    .index(indexPattern)
                    .query(SearchUtil.toQuery(filters))
                    .size(1)
                    .build();

            SearchResponse<Object> response = search(request, Object.class);
            return response.hits().total().value() > 0;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    public long count(List<FilterType> filters, String indexPattern) {
        final String ctx = CLASSNAME + ".count";
        try {
            SearchRequest.Builder srb = new SearchRequest.Builder()
                    .index(indexPattern)
                    .query(SearchUtil.toQuery(filters))
                    .size(0);

            SearchResponse<Object> response = search(srb.build(), Object.class);
            return response.hits().total().value();
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage(), e);
        }
    }

    public Map<String, Object> getLatestDocument(List<FilterType> filters, String indexPattern) {
        final String ctx = CLASSNAME + ".getLatestDocument";
        try {
            SearchRequest request = new SearchRequest.Builder()
                    .index(indexPattern)
                    .query(SearchUtil.toQuery(filters))
                    .sort(s -> s.field(f -> f.field("@timestamp").order(SortOrder.Desc)))
                    .size(1)
                    .build();

            SearchResponse<Map> response = search(request, Map.class);
            if (response.hits().hits().isEmpty()) return null;
            return response.hits().hits().get(0).source();
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage(), e);
        }
    }

    record FieldQueryTarget(List<String> indices, String field) {}

    private record CachedMappingTargets(List<FieldQueryTarget> targets, long expiresAtMs) {}

    private static final class EchoAccumulator {
        long count = 0L;
        long maxEpochMs = Long.MIN_VALUE;
        String maxTimestamp;
    }

    /**
     * Returns the echo count and latest echo timestamp for each of the given parent ids.
     * A parent with no children is simply absent from the returned map.
     * Each entry is a Map with keys: hasChildren (boolean), echoes (long),
     * and last_echo (Map containing "@timestamp", only when >0 and a timestamp is present).
     *
     * <p>Uses a doc_values-only {@code max(@timestamp)} metric under a {@code map}-executed
     * {@code terms} aggregation in bounded batches instead of {@code top_hits} / default
     * {@code global_ordinals}, avoiding full {@code _source} buffering (embedded {@code events[]}
     * arrays) and high-cardinality fielddata allocation that trip OpenSearch circuit breakers on
     * instances with many alerts and echoes. Also resolves {@code parentId} (canonical keyword
     * mapping) vs {@code parentId.keyword} (legacy dynamic text mapping) per index so fresh,
     * legacy, and mixed upgraded clusters all report accurate echo counts.
     */
    public Map<String, Map<String, Object>> getEchoesByParentIds(List<String> parentIds, String indexPattern) {
        final String ctx = CLASSNAME + ".getEchoesByParentIds";
        try {
            Map<String, Map<String, Object>> out = new HashMap<>();
            if (CollectionUtils.isEmpty(parentIds)) return out;

            List<String> uniqueIds = parentIds.stream()
                    .filter(StringUtils::hasText)
                    .distinct()
                    .collect(Collectors.toList());
            if (uniqueIds.isEmpty()) return out;

            List<FieldQueryTarget> targets = resolveAggregatableFieldTargets(indexPattern, Constants.alertParentIdKeyword);
            if (targets.isEmpty()) return out;

            Map<String, EchoAccumulator> accumulators = new HashMap<>();

            for (FieldQueryTarget target : targets) {
                for (int start = 0; start < uniqueIds.size(); start += ECHO_BATCH_SIZE) {
                    List<String> batch = uniqueIds.subList(start, Math.min(start + ECHO_BATCH_SIZE, uniqueIds.size()));
                    List<FieldValue> batchValues = batch.stream().map(FieldValue::of).collect(Collectors.toList());

                    SearchRequest request = new SearchRequest.Builder()
                            .index(target.indices())
                            .ignoreUnavailable(true)
                            .allowNoIndices(true)
                            .trackTotalHits(t -> t.enabled(false))
                            .query(q -> q.terms(t -> t
                                    .field(target.field())
                                    .terms(tf -> tf.value(batchValues))))
                            .size(0)
                            .aggregations("by_parent", agg -> agg
                                    .terms(t -> t
                                            .field(target.field())
                                            .size(batch.size())
                                            .executionHint(TermsAggregationExecutionHint.Map))
                                    .aggregations("latest", m -> m.max(mx -> mx.field(Constants.timestamp))))
                            .build();

                    SearchResponse<Map> response = search(request, Map.class);
                    if (response == null) continue;
                    var aggs = response.aggregations();
                    if (aggs == null || !aggs.containsKey("by_parent")) continue;
                    var byParent = aggs.get("by_parent").sterms();
                    if (byParent == null) continue;

                    for (var bucket : byParent.buckets().array()) {
                        if (bucket.docCount() <= 0) continue;
                        EchoAccumulator acc = accumulators.computeIfAbsent(bucket.key(), k -> new EchoAccumulator());
                        acc.count += bucket.docCount();

                        var latestAgg = bucket.aggregations().get("latest");
                        if (latestAgg != null && latestAgg.isMax()) {
                            MaxAggregate latest = latestAgg.max();
                            double val = latest.value();
                            if (Double.isFinite(val)) {
                                long epochMs = (long) val;
                                if (epochMs > acc.maxEpochMs) {
                                    acc.maxEpochMs = epochMs;
                                    String ts = latest.valueAsString();
                                    acc.maxTimestamp = StringUtils.hasText(ts)
                                            ? ts
                                            : Instant.ofEpochMilli(epochMs).toString();
                                }
                            }
                        }
                    }
                }
            }

            for (Map.Entry<String, EchoAccumulator> e : accumulators.entrySet()) {
                EchoAccumulator acc = e.getValue();
                if (acc.count <= 0) continue;
                Map<String, Object> entry = new HashMap<>();
                entry.put("hasChildren", true);
                entry.put("echoes", acc.count);
                if (acc.maxTimestamp != null) {
                    entry.put("last_echo", Map.of(Constants.timestamp, acc.maxTimestamp));
                }
                out.put(e.getKey(), entry);
            }
            return out;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage(), e);
        }
    }

    /**
     * Resolved target field(s) for a TERMS aggregation across an index pattern.
     * When all matching indices agree on a single aggregatable field (uniform
     * legacy {@code foo.keyword} or uniform canonical {@code foo}), {@code fallbackField}
     * is {@code null} and the query uses a native {@code terms.field}. When a cluster
     * spans both legacy and canonical daily indices, {@code primaryField} holds the
     * {@code .keyword} subfield (checked first so legacy text shards never touch
     * fielddata) and {@code fallbackField} holds the bare keyword field.
     */
    public record ResolvedTermsField(String primaryField, String fallbackField) {
        public static ResolvedTermsField single(String field) {
            return new ResolvedTermsField(field, null);
        }

        public boolean isMixed() {
            return fallbackField != null && !fallbackField.equals(primaryField);
        }
    }

    public ResolvedTermsField resolveTermsAggregationField(String indexPattern, String requestedField) {
        if (!StringUtils.hasText(indexPattern) || !StringUtils.hasText(requestedField) || requestedField.startsWith("_")) {
            return ResolvedTermsField.single(requestedField);
        }

        ResolvedTermsField direct = toResolvedTermsField(resolveAggregatableFieldTargets(indexPattern, requestedField));
        if (direct != null) {
            return direct;
        }

        // Legacy custom visualizations often aggregate on log.<leaf>[.keyword] (or
        // event.<leaf>[.keyword]) for fields that v11.3+ pinned into utm.<leaf>.
        if (requestedField.startsWith("log.") || requestedField.startsWith("event.")) {
            String leaf = requestedField.startsWith("log.")
                    ? requestedField.substring("log.".length())
                    : requestedField.substring("event.".length());
            if (leaf.endsWith(KEYWORD_SUFFIX)) {
                leaf = leaf.substring(0, leaf.length() - KEYWORD_SUFFIX.length());
            }
            if (StringUtils.hasText(leaf)) {
                ResolvedTermsField utmResolved = toResolvedTermsField(
                        resolveAggregatableFieldTargets(indexPattern, "utm." + leaf));
                if (utmResolved != null) {
                    return utmResolved;
                }
            }
        }

        return ResolvedTermsField.single(requestedField);
    }

    private static ResolvedTermsField toResolvedTermsField(List<FieldQueryTarget> targets) {
        if (targets == null || targets.isEmpty()) {
            return null;
        }
        LinkedHashSet<String> distinct = new LinkedHashSet<>();
        for (FieldQueryTarget target : targets) {
            if (StringUtils.hasText(target.field())) {
                distinct.add(target.field());
            }
        }
        if (distinct.isEmpty()) {
            return null;
        }
        if (distinct.size() == 1) {
            return ResolvedTermsField.single(distinct.iterator().next());
        }
        String keywordCandidate = null;
        String bareCandidate = null;
        for (String candidate : distinct) {
            if (candidate.endsWith(KEYWORD_SUFFIX)) {
                if (keywordCandidate == null) keywordCandidate = candidate;
            } else {
                if (bareCandidate == null) bareCandidate = candidate;
            }
        }
        if (keywordCandidate != null && bareCandidate != null) {
            // Check .keyword first in Painless so legacy text+keyword shards
            // resolve via keyword doc_values and never touch fielddata-disabled text.
            return new ResolvedTermsField(keywordCandidate, bareCandidate);
        }
        Iterator<String> it = distinct.iterator();
        return new ResolvedTermsField(it.next(), it.next());
    }

    private List<FieldQueryTarget> resolveAggregatableFieldTargets(String indexPattern, String requestedField) {
        if (!StringUtils.hasText(indexPattern) || !StringUtils.hasText(requestedField)) {
            return Collections.emptyList();
        }
        if (requestedField.startsWith("_")) {
            return List.of(new FieldQueryTarget(List.of(indexPattern), requestedField));
        }

        String baseField = requestedField.endsWith(KEYWORD_SUFFIX)
                ? requestedField.substring(0, requestedField.length() - KEYWORD_SUFFIX.length())
                : requestedField;
        String cacheKey = indexPattern + "\0" + requestedField;

        long nowMs = System.currentTimeMillis();
        CachedMappingTargets cached = fieldTargetsCache.get(cacheKey);
        if (cached != null && nowMs < cached.expiresAtMs()) {
            return cached.targets();
        }

        String mappingJson = fetchFieldMappingJson(indexPattern, baseField);
        if (mappingJson == null) {
            return List.of(new FieldQueryTarget(List.of(indexPattern), requestedField));
        }

        List<FieldQueryTarget> resolved = parseAggregatableFieldTargets(indexPattern, requestedField, baseField, mappingJson);
        if (fieldTargetsCache.size() >= FIELD_MAPPING_CACHE_MAX_ENTRIES) {
            fieldTargetsCache.clear();
        }
        fieldTargetsCache.put(cacheKey, new CachedMappingTargets(resolved, nowMs + FIELD_MAPPING_CACHE_TTL_MS));
        return resolved;
    }

    String fetchFieldMappingJson(String indexPattern, String baseField) {
        if (!isSafePathSegment(indexPattern) || !isSafePathSegment(baseField)) {
            return null;
        }
        try {
            return client.execute(c -> {
                if (c == null) return null;
                try (Response resp = c.executeHttpRequest(
                        "/" + indexPattern + "/_mapping/field/" + baseField + "," + baseField + KEYWORD_SUFFIX,
                        Map.of("ignore_unavailable", "true", "allow_no_indices", "true"),
                        null,
                        HttpMethod.GET)) {
                    if (resp == null || !resp.isSuccessful() || resp.body() == null) {
                        return null;
                    }
                    return resp.body().string();
                }
            });
        } catch (Exception e) {
            log.debug("{}: field mapping lookup unavailable for {} ({}): {}", CLASSNAME, indexPattern, baseField, e.getMessage());
            return null;
        }
    }

    private static boolean isSafePathSegment(String value) {
        return StringUtils.hasText(value)
                && !value.contains("/")
                && !value.contains("?")
                && !value.contains("#")
                && !value.contains("..")
                && value.chars().noneMatch(Character::isWhitespace);
    }

    static List<FieldQueryTarget> parseAggregatableFieldTargets(String indexPattern, String requestedField,
                                                                String baseField, String mappingJson) {
        String dotKeywordField = baseField + KEYWORD_SUFFIX;
        String baseLeaf = baseField.contains(".")
                ? baseField.substring(baseField.lastIndexOf('.') + 1)
                : baseField;
        boolean preferDotKeyword = requestedField.endsWith(KEYWORD_SUFFIX);

        List<String> bareIndices = new ArrayList<>();
        List<String> dotKeywordIndices = new ArrayList<>();

        try (JsonReader reader = Json.createReader(new StringReader(mappingJson))) {
            JsonObject root = reader.readObject();
            for (Map.Entry<String, JsonValue> entry : root.entrySet()) {
                if (entry.getValue().getValueType() != JsonValue.ValueType.OBJECT) continue;
                JsonObject indexObj = entry.getValue().asJsonObject();
                JsonValue mappingsVal = indexObj.get("mappings");
                if (mappingsVal == null || mappingsVal.getValueType() != JsonValue.ValueType.OBJECT) continue;
                JsonObject mappings = mappingsVal.asJsonObject();

                boolean hasDotKeyword = mappings.containsKey(dotKeywordField);
                boolean baseAggregatable = false;

                JsonValue baseVal = mappings.get(baseField);
                if (baseVal != null && baseVal.getValueType() == JsonValue.ValueType.OBJECT) {
                    JsonValue innerMappingVal = baseVal.asJsonObject().get("mapping");
                    if (innerMappingVal != null && innerMappingVal.getValueType() == JsonValue.ValueType.OBJECT) {
                        JsonObject innerMapping = innerMappingVal.asJsonObject();
                        JsonValue fieldDefVal = innerMapping.containsKey(baseLeaf)
                                ? innerMapping.get(baseLeaf)
                                : innerMapping.get(baseField);
                        if (fieldDefVal != null && fieldDefVal.getValueType() == JsonValue.ValueType.OBJECT) {
                            JsonObject fieldDef = fieldDefVal.asJsonObject();
                            String type = fieldDef.getString("type", "");
                            if ("text".equals(type)) {
                                if (fieldDef.containsKey("fields")
                                        && fieldDef.get("fields").getValueType() == JsonValue.ValueType.OBJECT
                                        && fieldDef.getJsonObject("fields").containsKey("keyword")) {
                                    hasDotKeyword = true;
                                }
                            } else if (StringUtils.hasText(type) && !"object".equals(type) && !"nested".equals(type) && !"flat_object".equals(type)) {
                                baseAggregatable = true;
                            }
                        }
                    }
                }

                if (baseAggregatable && hasDotKeyword) {
                    if (preferDotKeyword) {
                        dotKeywordIndices.add(entry.getKey());
                    } else {
                        bareIndices.add(entry.getKey());
                    }
                } else if (baseAggregatable) {
                    bareIndices.add(entry.getKey());
                } else if (hasDotKeyword) {
                    dotKeywordIndices.add(entry.getKey());
                }
            }
        } catch (Exception e) {
            return List.of(new FieldQueryTarget(List.of(indexPattern), requestedField));
        }

        if (bareIndices.isEmpty() && dotKeywordIndices.isEmpty()) {
            return Collections.emptyList();
        }
        if (!bareIndices.isEmpty() && dotKeywordIndices.isEmpty()) {
            return List.of(new FieldQueryTarget(List.of(indexPattern), baseField));
        }
        if (bareIndices.isEmpty()) {
            return List.of(new FieldQueryTarget(List.of(indexPattern), dotKeywordField));
        }

        List<FieldQueryTarget> targets = new ArrayList<>();
        appendChunkedTargets(targets, bareIndices, baseField);
        appendChunkedTargets(targets, dotKeywordIndices, dotKeywordField);
        return targets;
    }

    private static void appendChunkedTargets(List<FieldQueryTarget> targets, List<String> indices, String field) {
        for (int i = 0; i < indices.size(); i += MAX_INDICES_PER_REQUEST) {
            List<String> chunk = List.copyOf(indices.subList(i, Math.min(i + MAX_INDICES_PER_REQUEST, indices.size())));
            targets.add(new FieldQueryTarget(chunk, field));
        }
    }


    public <T> SearchResponse<T> search(SearchRequest request, Class<T> type) {
        final String ctx = CLASSNAME + ".search";
        try {
            return client.execute(c -> c.search(request, type));
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    @FunctionalInterface
    public interface SearchBatchConsumer<T> {
        /** Returns false to stop iteration early. */
        boolean accept(List<T> batch) throws Exception;
    }

    /**
     * Streams a result set using search_after pagination, never holding more than {@code pageSize}
     * documents in memory at a time. Designed for very large exports where loading every hit at
     * once would OOM the JVM (and take the OpenSearch client's I/O reactor down with it).
     *
     * Sort is forced to {@code @timestamp desc} with {@code _doc desc} as tiebreaker so that
     * search_after is stable and deterministic without loading {@code _id} fielddata into heap.
     *
     * @param filters      filters to apply
     * @param max          hard upper bound on total documents to emit; null or <=0 means unbounded
     * @param indexPattern target index pattern
     * @param pageSize     batch size (capped at 10000 by OpenSearch per request)
     * @param type         deserialization type
     * @param consumer     receives each batch; return false to stop early
     * @return total number of documents emitted
     */
    public <T> long searchStream(List<FilterType> filters, Integer max, String indexPattern,
                                 int pageSize, Class<T> type, SearchBatchConsumer<T> consumer) {
        final String ctx = CLASSNAME + ".searchStream";
        try {
            Assert.hasText(indexPattern, "Parameter indexPattern must not be null or empty");
            Assert.notNull(consumer, "consumer must not be null");
            if (pageSize <= 0) pageSize = 500;

            long emitted = 0;
            List<String> after = null;
            while (true) {
                int remaining = (max != null && max > 0) ? (int) (max - emitted) : pageSize;
                if (remaining <= 0) break;
                int size = Math.min(pageSize, remaining);

                final List<String> afterFinal = after;
                final int sizeFinal = size;
                SearchResponse<T> response = client.execute(c -> {
                    SearchRequest.Builder srb = new SearchRequest.Builder()
                            .index(indexPattern)
                            .query(SearchUtil.toQuery(filters))
                            .size(sizeFinal)
                            .sort(s -> s.field(f -> f.field("@timestamp").order(SortOrder.Desc)))
                            .sort(s -> s.field(f -> f.field("_doc").order(SortOrder.Desc)));
                    if (afterFinal != null && !afterFinal.isEmpty())
                        srb.searchAfter(afterFinal);
                    return c.search(srb.build(), type);
                });

                if (response == null || response.hits() == null) break;
                List<org.opensearch.client.opensearch.core.search.Hit<T>> hits = response.hits().hits();
                if (hits == null || hits.isEmpty()) break;

                List<T> batch = new ArrayList<>(hits.size());
                for (org.opensearch.client.opensearch.core.search.Hit<T> h : hits)
                    batch.add(h.source());

                boolean keepGoing = consumer.accept(batch);
                emitted += hits.size();

                if (!keepGoing) break;
                if (hits.size() < size) break;

                after = hits.get(hits.size() - 1).sort();
                if (after == null || after.isEmpty()) break;
            }
            return emitted;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage(), e);
        }
    }

    @FunctionalInterface
    interface UpdateByQueryOp {
        UpdateByQueryResponse execute() throws OpenSearchException;
    }

    static UpdateByQueryResponse executeUpdateByQueryWithRetry(
            UpdateByQueryOp op,
            java.util.function.LongConsumer sleeper) throws OpenSearchException {
        final int maxAttempts = 3;
        OpenSearchException lastException = null;

        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                UpdateByQueryResponse response = op.execute();
                if (response == null) {
                    throw new OpenSearchException("updateByQuery returned null response");
                }
                long conflicts = response.versionConflicts() != null ? response.versionConflicts() : 0L;
                int failureCount = response.failures() != null ? response.failures().size() : 0;

                if (conflicts == 0L && failureCount == 0) {
                    return response;
                }

                // Version conflicts happen when EventProcessor concurrently updates an alert
                // document (e.g. echoing/re-indexing) while an analyst or SOC-AI changes its status.
                // Retry transient conflicts before surfacing an error.
                if (conflicts > 0L && attempt < maxAttempts) {
                    sleeper.accept(200L * attempt);
                    continue;
                }

                StringBuilder msg = new StringBuilder("OpenSearch update_by_query did not complete cleanly");
                if (conflicts > 0L) {
                    msg.append(" (version_conflicts=").append(conflicts).append(")");
                }
                if (failureCount > 0) {
                    String firstReason = response.failures().get(0).cause() != null
                            ? response.failures().get(0).cause().reason()
                            : String.valueOf(response.failures().get(0).status());
                    msg.append(" (failures=").append(failureCount).append(", first=").append(firstReason).append(")");
                }
                throw new OpenSearchException(msg.toString());
            } catch (OpenSearchException e) {
                lastException = e;
                String m = e.getMessage() != null ? e.getMessage() : "";
                boolean isVersionConflict = m.contains("version_conflict_engine_exception") || m.contains("409");
                if (isVersionConflict && attempt < maxAttempts) {
                    sleeper.accept(200L * attempt);
                    continue;
                }
                throw e;
            }
        }
        throw lastException != null ? lastException : new OpenSearchException("updateByQuery exhausted retries");
    }

    public void updateByQuery(Query query, String index, String script) {
        final String ctx = CLASSNAME + ".updateByQuery";
        try {
            executeUpdateByQueryWithRetry(
                    () -> client.getClient().updateByQuery(query, index, script),
                    ms -> {
                        try {
                            Thread.sleep(ms);
                        } catch (InterruptedException ie) {
                            Thread.currentThread().interrupt();
                        }
                    });
        } catch (OpenSearchException e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    /**
     * Build a query based on filters provided
     *
     * @param filters : Filters to apply
     * @return A SearchSourceBuilder with the query to execute
     */
    private SearchRequest buildQuery(String pattern, List<FilterType> filters, Integer top, Pageable pageable) throws UtmElasticsearchException {
        final String ctx = CLASSNAME + ".buildQuery";
        try {
            SearchRequest.Builder srb = new SearchRequest.Builder();
            srb.index(pattern);
            SearchUtil.applyPaginationAndSort(srb, pageable, top);
            return srb.query(SearchUtil.toQuery(filters)).build();
        } catch (ApiException e) {
            // Intentional 4xx (e.g. "Sorting is not supported on flattened field")
            // must reach the global handler as its own status, not be wrapped
            // into a 500 by the catch-all below (issue #2909).
            throw e;
        } catch (Exception e) {
            throw new UtmElasticsearchException(ctx + ": " + e.getMessage());
        }
    }

    public <T> SearchSqlResponse<T> searchBySql(SqlQueryRequest request, Class<T> responseType) {
        final String ctx = CLASSNAME + ".searchBySql";
        try {
            return client.getClient().searchBySqlQuery(request, responseType);
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    public List<UtmComplianceControlEvaluationHistoryDto> getControlEvaluations(Long controlId) {
        final String ctx = CLASSNAME + ".getControlEvaluations";
        try {
            Query query = Query.of(q -> q.term(t -> t
                    .field("control_id")
                    .value(FieldValue.of(controlId.toString())))
            );

            SearchRequest request = new SearchRequest.Builder()
                    .index("v11-log-compliance-evaluation")
                    .query(query)
                    .size(30)
                    .sort(s -> s.field(f -> f
                            .field("timestamp")
                            .order(SortOrder.Desc)
                    ))
                    .build();

            SearchResponse<Map> response = search(request, Map.class);

            var evaluations = response.hits().hits().stream()
                    .map(hit -> UtmComplianceControlEvaluationHistoryMapper.mapToEvaluationDto(hit.source()))
                    .toList();

          return evaluations;

        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage(), e);
        }
    }

    public UtmComplianceControlEvaluationHistoryDto getLatestControlEvaluation(Long controlId) {
        try {
            SearchRequest request = new SearchRequest.Builder()
                    .index("v11-log-compliance-evaluation")
                    .query(q -> q.term(t -> t
                            .field("control_id")
                            .value(v -> v.longValue(controlId))
                    ))
                    .sort(s -> s.field(f -> f.field("timestamp").order(SortOrder.Desc)))
                    .size(1)
                    .build();

            SearchResponse<Map> response = client.getClient().search(request, Map.class);

            if (response.hits().hits().isEmpty()) {
                return null;
            }

            Map<String, Object> source = response.hits().hits().get(0).source();

            return UtmComplianceControlLatestEvaluationMapper.mapToEvaluationDto(source);

        } catch (Exception e) {
            throw new RuntimeException("Error fetching last evaluation for control " + controlId, e);
        }
    }

}
