package com.park.utmstack.util;

import com.park.utmstack.config.Constants;
import com.park.utmstack.domain.chart_builder.types.query.FilterType;
import com.park.utmstack.domain.chart_builder.types.query.OperatorType;
import com.park.utmstack.domain.index_pattern.enums.SystemIndexPattern;
import com.park.utmstack.service.elasticsearch.ElasticsearchService;
import com.park.utmstack.service.elasticsearch.SearchUtil;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.opensearch.client.opensearch.core.SearchResponse;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class AlertUtil {
    private static final String CLASSNAME = "AlertUtil";
    private static final String PARENT_ID_LEGACY_KEYWORD_FIELD = "parentId.keyword";
    static final long DEFAULT_COUNT_CACHE_TTL_MS = 5_000L;

    private record CachedCount(long value, long expiresAtMs) {}

    private final ElasticsearchService elasticsearchService;
    private final Clock clock;
    private final long cacheTtlMs;
    private final ConcurrentHashMap<Integer, CachedCount> statusCountCache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Integer, Object> statusCountLocks = new ConcurrentHashMap<>();

    @Autowired
    public AlertUtil(ElasticsearchService elasticsearchService) {
        this(elasticsearchService, Clock.systemUTC(), DEFAULT_COUNT_CACHE_TTL_MS);
    }

    AlertUtil(ElasticsearchService elasticsearchService, Clock clock, long cacheTtlMs) {
        this.elasticsearchService = elasticsearchService;
        this.clock = clock;
        this.cacheTtlMs = cacheTtlMs;
    }

    public Long countAlertsByStatus(int status) {
        final String ctx = CLASSNAME + ".countAlertsByStatus";
        try {
            long nowMs = clock.millis();
            CachedCount cached = statusCountCache.get(status);
            if (cached != null && nowMs < cached.expiresAtMs()) {
                return cached.value();
            }

            Object lock = statusCountLocks.computeIfAbsent(status, k -> new Object());
            synchronized (lock) {
                nowMs = clock.millis();
                cached = statusCountCache.get(status);
                if (cached != null && nowMs < cached.expiresAtMs()) {
                    return cached.value();
                }

                List<FilterType> filters = new ArrayList<>();
                filters.add(new FilterType(Constants.alertStatus, OperatorType.IS, status));
                filters.add(new FilterType(Constants.alertTags, OperatorType.IS_NOT, Constants.FALSE_POSITIVE_TAG));
                filters.add(new FilterType(Constants.alertParentIdKeyword, OperatorType.DOES_NOT_EXIST, null));
                filters.add(new FilterType(PARENT_ID_LEGACY_KEYWORD_FIELD, OperatorType.DOES_NOT_EXIST, null));

                long count = executeExactCount(filters);
                statusCountCache.put(status, new CachedCount(count, clock.millis() + cacheTtlMs));
                return count;
            }
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    public Long countAllAlertsByStatus(int status) {
        final String ctx = CLASSNAME + ".countAllAlertsByStatus";
        try {
            List<FilterType> filters = new ArrayList<>();
            filters.add(new FilterType(Constants.alertStatus, OperatorType.IS, status));
            filters.add(new FilterType(Constants.alertTags, OperatorType.IS_NOT, Constants.FALSE_POSITIVE_TAG));

            return executeExactCount(filters);
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    private long executeExactCount(List<FilterType> filters) {
        SearchRequest request = new SearchRequest.Builder()
                .index(Constants.SYS_INDEX_PATTERN.get(SystemIndexPattern.ALERTS))
                .ignoreUnavailable(true)
                .allowNoIndices(true)
                .query(SearchUtil.toQuery(filters))
                .trackTotalHits(t -> t.enabled(true))
                .size(0)
                .build();

        SearchResponse<Object> response = elasticsearchService.search(request, Object.class);
        if (response == null || response.hits() == null || response.hits().total() == null) {
            return 0L;
        }
        return response.hits().total().value();
    }
}
