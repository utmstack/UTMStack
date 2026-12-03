package com.park.utmstack.service.elasticsearch;

import com.park.utmstack.domain.chart_builder.types.query.FilterType;
import com.park.utmstack.domain.chart_builder.types.query.OperatorType;
import com.utmstack.opensearch_connector.enums.TermOrder;
import org.junit.jupiter.api.Test;
import org.opensearch.client.opensearch._types.SortOrder;
import org.opensearch.client.opensearch._types.aggregations.Aggregate;
import org.opensearch.client.opensearch._types.aggregations.Aggregation;
import org.opensearch.client.opensearch._types.aggregations.MaxAggregate;
import org.opensearch.client.opensearch._types.aggregations.StringTermsAggregate;
import org.opensearch.client.opensearch._types.aggregations.StringTermsBucket;
import org.opensearch.client.opensearch._types.aggregations.TermsAggregationExecutionHint;
import org.opensearch.client.opensearch._types.query_dsl.BoolQuery;
import org.opensearch.client.opensearch._types.query_dsl.Query;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.opensearch.client.opensearch.core.SearchResponse;
import org.opensearch.client.opensearch.core.search.HitsMetadata;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.IntStream;

import static org.junit.jupiter.api.Assertions.*;

public class ElasticsearchServiceEchoesTest {

    private static final String CANONICAL_MAPPING_JSON =
            "{\"v11-alert-2026-12-03\":{\"mappings\":{\"parentId\":{\"full_name\":\"parentId\",\"mapping\":{\"parentId\":{\"type\":\"keyword\"}}}}}}";

    private static final String LEGACY_MAPPING_JSON =
            "{\"v11-alert-2025-10-01\":{\"mappings\":{\"parentId\":{\"full_name\":\"parentId\",\"mapping\":{\"parentId\":{\"type\":\"text\",\"fields\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}},\"parentId.keyword\":{\"full_name\":\"parentId.keyword\",\"mapping\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}}}";

    private static final String MIXED_MAPPING_JSON =
            "{"
                    + "\"v11-alert-2026-12-03\":{\"mappings\":{\"parentId\":{\"full_name\":\"parentId\",\"mapping\":{\"parentId\":{\"type\":\"keyword\"}}}}},"
                    + "\"v11-alert-2025-10-01\":{\"mappings\":{\"parentId.keyword\":{\"full_name\":\"parentId.keyword\",\"mapping\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}}"
                    + "}";

    private static final String MIXED_SEVERITY_MAPPING_JSON =
            "{"
                    + "\"v11-alert-2026-12-03\":{\"mappings\":{\"severityLabel\":{\"full_name\":\"severityLabel\",\"mapping\":{\"severityLabel\":{\"type\":\"keyword\"}}}}},"
                    + "\"v11-alert-2025-10-01\":{\"mappings\":{\"severityLabel\":{\"full_name\":\"severityLabel\",\"mapping\":{\"severityLabel\":{\"type\":\"text\",\"fields\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}},\"severityLabel.keyword\":{\"full_name\":\"severityLabel.keyword\",\"mapping\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}}"
                    + "}";

    private record FieldValuesCall(String field, String index) {}

    private static class StubElasticsearchService extends ElasticsearchService {
        private final List<SearchRequest> capturedRequests = new ArrayList<>();
        private final List<FieldValuesCall> capturedFieldValuesCalls = new ArrayList<>();
        private final Function<SearchRequest, SearchResponse<Map>> handler;
        private Function<FieldValuesCall, Map<String, Long>> fieldValuesHandler = c -> Collections.emptyMap();
        private String mappingJson;
        private int mappingFetchCalls;

        StubElasticsearchService(String mappingJson, Function<SearchRequest, SearchResponse<Map>> handler) {
            super(null, null, null, null, null, null, null);
            this.mappingJson = mappingJson;
            this.handler = handler;
        }

        @Override
        String fetchFieldMappingJson(String indexPattern, String baseField) {
            mappingFetchCalls++;
            return mappingJson;
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> SearchResponse<T> search(SearchRequest request, Class<T> type) {
            capturedRequests.add(request);
            return (SearchResponse<T>) handler.apply(request);
        }

        @Override
        Map<String, Long> executeGetFieldValues(String field, String index, Query query, Integer top,
                                                TermOrder termOrder, SortOrder sortOrder) {
            FieldValuesCall call = new FieldValuesCall(field, index);
            capturedFieldValuesCalls.add(call);
            return fieldValuesHandler.apply(call);
        }
    }

    private static SearchResponse<Map> responseWithBuckets(List<StringTermsBucket> buckets) {
        StringTermsAggregate termsAgg = new StringTermsAggregate.Builder()
                .buckets(b -> b.array(buckets))
                .docCountErrorUpperBound(0L)
                .sumOtherDocCount(0L)
                .build();
        return new SearchResponse.Builder<Map>()
                .took(2L)
                .timedOut(false)
                .shards(s -> s.total(1).successful(1).failed(0))
                .hits(HitsMetadata.of(h -> h.hits(Collections.emptyList())))
                .aggregations("by_parent", Aggregate.of(a -> a.sterms(termsAgg)))
                .build();
    }

    private static StringTermsBucket bucket(String parentId, long count, long epochMs, String isoString) {
        MaxAggregate.Builder maxBuilder = new MaxAggregate.Builder().value((double) epochMs);
        if (isoString != null) {
            maxBuilder.valueAsString(isoString);
        }
        return new StringTermsBucket.Builder()
                .key(parentId)
                .docCount(count)
                .aggregations("latest", Aggregate.of(a -> a.max(maxBuilder.build())))
                .build();
    }

    @Test
    public void usesDocValuesMaxAndMapExecutionHintWithoutTopHits() {
        long tsMs = Instant.parse("2026-12-03T15:11:46.865Z").toEpochMilli();
        StubElasticsearchService svc = new StubElasticsearchService(
                CANONICAL_MAPPING_JSON,
                req -> responseWithBuckets(List.of(bucket("p-1", 42L, tsMs, "2026-12-03T15:11:46.865Z")))
        );

        Map<String, Map<String, Object>> result = svc.getEchoesByParentIds(List.of("p-1", "p-2"), "v11-alert-*");

        assertEquals(1, svc.capturedRequests.size());
        SearchRequest req = svc.capturedRequests.get(0);
        assertEquals(List.of("v11-alert-*"), req.index());
        assertEquals(0, req.size());
        assertNotNull(req.trackTotalHits());
        assertFalse(req.trackTotalHits().enabled());
        assertEquals(Boolean.TRUE, req.ignoreUnavailable());
        assertEquals(Boolean.TRUE, req.allowNoIndices());

        assertTrue(req.query().isTerms());
        assertEquals("parentId", req.query().terms().field());

        Aggregation byParent = req.aggregations().get("by_parent");
        assertNotNull(byParent);
        assertTrue(byParent.isTerms());
        assertEquals("parentId", byParent.terms().field());
        assertEquals(2, byParent.terms().size());
        assertEquals(TermsAggregationExecutionHint.Map, byParent.terms().executionHint());

        Aggregation latest = byParent.aggregations().get("latest");
        assertNotNull(latest);
        assertTrue(latest.isMax(), "latest sub-aggregation must use doc_values max, not top_hits");
        assertFalse(latest.isTopHits(), "top_hits buffers full _source and triggers OpenSearch circuit breakers");
        assertEquals("@timestamp", latest.max().field());

        assertEquals(1, result.size());
        Map<String, Object> entry = result.get("p-1");
        assertEquals(true, entry.get("hasChildren"));
        assertEquals(42L, entry.get("echoes"));
        @SuppressWarnings("unchecked")
        Map<String, Object> lastEcho = (Map<String, Object>) entry.get("last_echo");
        assertEquals("2026-12-03T15:11:46.865Z", lastEcho.get("@timestamp"));
    }

    @Test
    public void chunksParentIdsIntoBoundedBatchesAndDeduplicates() {
        long tsMs = Instant.parse("2026-12-03T10:00:00Z").toEpochMilli();
        List<String> ids = new ArrayList<>();
        IntStream.range(0, 250).forEach(i -> ids.add("parent-" + i));
        ids.add("parent-0");
        ids.add("");
        ids.add(null);

        StubElasticsearchService svc = new StubElasticsearchService(
                CANONICAL_MAPPING_JSON,
                req -> {
                    String firstId = req.query().terms().terms().value().get(0).stringValue();
                    return responseWithBuckets(List.of(bucket(firstId, 3L, tsMs, null)));
                }
        );

        Map<String, Map<String, Object>> result = svc.getEchoesByParentIds(ids, "v11-alert-*");

        assertEquals(3, svc.capturedRequests.size());
        assertEquals(100, svc.capturedRequests.get(0).query().terms().terms().value().size());
        assertEquals(100, svc.capturedRequests.get(1).query().terms().terms().value().size());
        assertEquals(50, svc.capturedRequests.get(2).query().terms().terms().value().size());
        assertEquals(3, result.size());
        @SuppressWarnings("unchecked")
        Map<String, Object> lastEcho = (Map<String, Object>) result.get("parent-0").get("last_echo");
        assertEquals("2026-12-03T10:00:00Z", lastEcho.get("@timestamp"));
    }

    @Test
    public void mergesMixedCanonicalAndLegacyIndicesWithSumAndLatestTimestamp() {
        long olderMs = Instant.parse("2025-10-01T08:00:00Z").toEpochMilli();
        long newerMs = Instant.parse("2026-12-03T16:30:00Z").toEpochMilli();

        StubElasticsearchService svc = new StubElasticsearchService(
                MIXED_MAPPING_JSON,
                req -> {
                    String field = req.query().terms().field();
                    if ("parentId".equals(field)) {
                        return responseWithBuckets(List.of(bucket("shared-id", 10L, newerMs, "2026-12-03T16:30:00Z")));
                    }
                    return responseWithBuckets(List.of(
                            bucket("shared-id", 25L, olderMs, "2025-10-01T08:00:00Z"),
                            bucket("legacy-only", 7L, olderMs, "2025-10-01T08:00:00Z")
                    ));
                }
        );

        Map<String, Map<String, Object>> result = svc.getEchoesByParentIds(
                Arrays.asList("shared-id", "legacy-only"), "v11-alert-*");

        assertEquals(2, svc.capturedRequests.size());
        assertEquals(List.of("v11-alert-2026-12-03"), svc.capturedRequests.get(0).index());
        assertEquals("parentId", svc.capturedRequests.get(0).query().terms().field());
        assertEquals(List.of("v11-alert-2025-10-01"), svc.capturedRequests.get(1).index());
        assertEquals("parentId.keyword", svc.capturedRequests.get(1).query().terms().field());

        assertEquals(35L, result.get("shared-id").get("echoes"));
        @SuppressWarnings("unchecked")
        Map<String, Object> sharedLastEcho = (Map<String, Object>) result.get("shared-id").get("last_echo");
        assertEquals("2026-12-03T16:30:00Z", sharedLastEcho.get("@timestamp"));

        assertEquals(7L, result.get("legacy-only").get("echoes"));
    }

    @Test
    public void fallsBackToDefaultParentIdFieldWhenMappingLookupUnavailable() {
        StubElasticsearchService svc = new StubElasticsearchService(
                null,
                req -> responseWithBuckets(Collections.emptyList())
        );

        svc.getEchoesByParentIds(List.of("p-1"), "v11-alert-*");
        assertEquals(1, svc.capturedRequests.size());
        assertEquals("parentId", svc.capturedRequests.get(0).query().terms().field());
        assertEquals(1, svc.mappingFetchCalls);

        // Failed lookup must not be cached so recovery happens on next call.
        svc.mappingJson = LEGACY_MAPPING_JSON;
        svc.getEchoesByParentIds(List.of("p-1"), "v11-alert-*");
        assertEquals(2, svc.mappingFetchCalls);
        assertEquals("parentId.keyword", svc.capturedRequests.get(1).query().terms().field());
        // Subsequent call uses the cached resolution.
        svc.getEchoesByParentIds(List.of("p-1"), "v11-alert-*");
        assertEquals(2, svc.mappingFetchCalls);
    }

    @Test
    public void skipsSearchWhenNoIndexHasParentIdMapped() {
        StubElasticsearchService svc = new StubElasticsearchService(
                "{}",
                req -> {
                    fail("Should not execute search when no index maps parentId");
                    return null;
                }
        );

        Map<String, Map<String, Object>> result = svc.getEchoesByParentIds(List.of("p-1"), "v11-alert-*");
        assertTrue(result.isEmpty());
        assertTrue(svc.capturedRequests.isEmpty());
    }

    @Test
    public void chunksMixedIndexListsToAvoidOverlongUrls() {
        String canonicalEntries = IntStream.range(0, 65)
                .mapToObj(i -> "\"v11-alert-2026-" + i + "\":{\"mappings\":{\"parentId\":{\"full_name\":\"parentId\",\"mapping\":{\"parentId\":{\"type\":\"keyword\"}}}}}")
                .collect(Collectors.joining(","));
        String json = "{" + canonicalEntries
                + ",\"v11-alert-legacy\":{\"mappings\":{\"parentId.keyword\":{\"full_name\":\"parentId.keyword\",\"mapping\":{\"keyword\":{\"type\":\"keyword\"}}}}}}";

        List<ElasticsearchService.FieldQueryTarget> targets =
                ElasticsearchService.parseAggregatableFieldTargets("v11-alert-*", "parentId", "parentId", json);

        assertEquals(3, targets.size());
        assertEquals(50, targets.get(0).indices().size());
        assertEquals("parentId", targets.get(0).field());
        assertEquals(15, targets.get(1).indices().size());
        assertEquals("parentId", targets.get(1).field());
        assertEquals(List.of("v11-alert-legacy"), targets.get(2).indices());
        assertEquals("parentId.keyword", targets.get(2).field());
    }

    @Test
    public void getFieldValuesWithCountMergesMixedCanonicalAndLegacyFacets() {
        StubElasticsearchService svc = new StubElasticsearchService(MIXED_SEVERITY_MAPPING_JSON, req -> null);
        svc.fieldValuesHandler = call -> {
            Map<String, Long> m = new LinkedHashMap<>();
            if ("severityLabel".equals(call.field())) {
                m.put("High", 12L);
                m.put("Medium", 5L);
            } else {
                m.put("High", 88L);
                m.put("Low", 40L);
            }
            return m;
        };

        Map<String, Long> facets = svc.getFieldValuesWithCount("severityLabel", "v11-alert-*", null, 2, true, false);

        assertEquals(2, svc.capturedFieldValuesCalls.size());
        assertEquals(new FieldValuesCall("severityLabel", "v11-alert-2026-12-03"), svc.capturedFieldValuesCalls.get(0));
        assertEquals(new FieldValuesCall("severityLabel.keyword", "v11-alert-2025-10-01"), svc.capturedFieldValuesCalls.get(1));
        assertEquals(List.of("High", "Low"), new ArrayList<>(facets.keySet()));
        assertEquals(100L, facets.get("High"));
        assertEquals(40L, facets.get("Low"));
    }

    @Test
    public void searchUtilDualMatchesAlertIdAndParentIdForLegacyIndices() {
        Query updateStatusQuery = SearchUtil.toQuery(List.of(
                new FilterType("id", OperatorType.IS_ONE_OF_TERMS_OR, List.of("uuid-1")),
                new FilterType("parentId", OperatorType.IS_ONE_OF_TERMS_OR, List.of("uuid-1"))
        ));
        List<String> orFields = updateStatusQuery.bool().should().stream()
                .filter(Query::isTerms)
                .map(q -> q.terms().field())
                .collect(Collectors.toList());
        assertEquals(List.of("id", "id.keyword", "parentId", "parentId.keyword"), orFields);

        Query updateTagsQuery = SearchUtil.toQuery(List.of(
                new FilterType("id", OperatorType.IS_ONE_OF_TERMS, List.of("uuid-1"))
        ));
        BoolQuery nested = updateTagsQuery.bool().filter().get(0).bool();
        assertEquals("1", nested.minimumShouldMatch());
        List<String> andFields = nested.should().stream()
                .filter(Query::isTerms)
                .map(q -> q.terms().field())
                .collect(Collectors.toList());
        assertEquals(List.of("id", "id.keyword"), andFields);

        Query metaIdQuery = SearchUtil.toQuery(List.of(
                new FilterType("_id", OperatorType.IS_ONE_OF_TERMS, List.of("doc-1"))
        ));
        assertTrue(metaIdQuery.bool().filter().get(0).isTerms());
        assertEquals("_id", metaIdQuery.bool().filter().get(0).terms().field());
    }
}
