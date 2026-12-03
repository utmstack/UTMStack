package com.park.utmstack.util;

import com.park.utmstack.service.elasticsearch.ElasticsearchService;
import org.junit.jupiter.api.Test;
import org.opensearch.client.opensearch._types.query_dsl.BoolQuery;
import org.opensearch.client.opensearch._types.query_dsl.Query;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.opensearch.client.opensearch.core.SearchResponse;
import org.opensearch.client.opensearch.core.search.HitsMetadata;
import org.opensearch.client.opensearch.core.search.TotalHits;
import org.opensearch.client.opensearch.core.search.TotalHitsRelation;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

public class AlertUtilCountTest {

    private static final class MutableClock extends Clock {
        private long millis;

        MutableClock(long initialMillis) {
            this.millis = initialMillis;
        }

        void advanceMillis(long delta) {
            this.millis += delta;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis);
        }

        @Override
        public long millis() {
            return millis;
        }
    }

    private static class StubElasticsearchService extends ElasticsearchService {
        final List<SearchRequest> capturedRequests = new ArrayList<>();
        final AtomicLong nextTotal = new AtomicLong(0L);

        StubElasticsearchService() {
            super(null, null, null, null, null, null, null);
        }

        @Override
        public boolean indexExist(String index) {
            throw new AssertionError("indexExist must not be called on hot count polling path");
        }

        @Override
        @SuppressWarnings("unchecked")
        public <T> SearchResponse<T> search(SearchRequest request, Class<T> type) {
            capturedRequests.add(request);
            long total = nextTotal.get();
            return (SearchResponse<T>) new SearchResponse.Builder<Object>()
                    .took(2L)
                    .timedOut(false)
                    .shards(s -> s.total(1).successful(1).failed(0))
                    .hits(HitsMetadata.of(h -> h
                            .total(TotalHits.of(t -> t.value(total).relation(TotalHitsRelation.Eq)))
                            .hits(Collections.emptyList())))
                    .build();
        }
    }

    @Test
    public void countAlertsByStatusExcludesBothParentIdGenerationsAndAvoidsWildcardOrValueCount() {
        StubElasticsearchService es = new StubElasticsearchService();
        es.nextTotal.set(25978L);
        MutableClock clock = new MutableClock(1_000_000L);
        AlertUtil util = new AlertUtil(es, clock, 5_000L);

        Long count = util.countAlertsByStatus(2);

        assertEquals(25978L, count);
        assertEquals(1, es.capturedRequests.size());
        SearchRequest req = es.capturedRequests.get(0);
        assertEquals(0, req.size());
        assertNotNull(req.trackTotalHits());
        assertTrue(req.trackTotalHits().enabled());
        assertEquals(Boolean.TRUE, req.ignoreUnavailable());
        assertEquals(Boolean.TRUE, req.allowNoIndices());
        assertTrue(req.aggregations().isEmpty(), "Should rely on exact track_total_hits instead of value_count agg");

        BoolQuery bool = req.query().bool();
        List<Query> mustNot = bool.mustNot();
        assertTrue(mustNot.stream().noneMatch(Query::isQueryString),
                "Must not run leading-wildcard query_string on tags during 3s polling");
        assertTrue(mustNot.stream().anyMatch(q -> q.isMatchPhrase() && "tags".equals(q.matchPhrase().field())));
        assertTrue(mustNot.stream().anyMatch(q -> q.isExists() && "parentId".equals(q.exists().field())),
                "Must exclude canonical keyword parentId echoes");
        assertTrue(mustNot.stream().anyMatch(q -> q.isExists() && "parentId.keyword".equals(q.exists().field())),
                "Must exclude legacy text parentId.keyword echoes");
    }

    @Test
    public void countAlertsByStatusCachesWithinTtlAndRefreshesAfterExpiry() {
        StubElasticsearchService es = new StubElasticsearchService();
        es.nextTotal.set(120L);
        MutableClock clock = new MutableClock(1_000_000L);
        AlertUtil util = new AlertUtil(es, clock, 5_000L);

        assertEquals(120L, util.countAlertsByStatus(2));
        es.nextTotal.set(125L);
        clock.advanceMillis(3_000L);
        assertEquals(120L, util.countAlertsByStatus(2));
        assertEquals(120L, util.countAlertsByStatus(2));
        assertEquals(1, es.capturedRequests.size(), "Repeated polls within TTL should coalesce onto cached value");

        clock.advanceMillis(2_000L);
        assertEquals(125L, util.countAlertsByStatus(2));
        assertEquals(2, es.capturedRequests.size(), "Expired cache entry should refresh from OpenSearch");
    }

    @Test
    public void countAllAlertsByStatusUsesLightweightExactCount() {
        StubElasticsearchService es = new StubElasticsearchService();
        es.nextTotal.set(400L);
        AlertUtil util = new AlertUtil(es, new MutableClock(1_000_000L), 5_000L);

        assertEquals(400L, util.countAllAlertsByStatus(2));
        assertEquals(1, es.capturedRequests.size());
        SearchRequest req = es.capturedRequests.get(0);
        assertEquals(0, req.size());
        assertTrue(req.aggregations().isEmpty());
        assertTrue(req.query().bool().mustNot().stream().noneMatch(Query::isQueryString));
    }
}
