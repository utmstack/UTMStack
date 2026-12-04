package com.park.utmstack.service.elasticsearch;

import com.park.utmstack.domain.chart_builder.UtmVisualization;
import com.park.utmstack.domain.chart_builder.types.ChartType;
import com.park.utmstack.domain.chart_builder.types.aggregation.AggregationType;
import com.park.utmstack.domain.index_pattern.UtmIndexPattern;
import com.park.utmstack.util.UtilSerializer;
import com.park.utmstack.util.chart_builder.elasticsearch_dsl.requests.RequestDsl;
import org.junit.jupiter.api.Test;
import org.opensearch.client.opensearch._types.aggregations.Aggregation;
import org.opensearch.client.opensearch._types.aggregations.TermsAggregation;
import org.opensearch.client.opensearch.core.SearchRequest;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

public class RequestDslFieldResolutionTest {

    private static class MappingStubElasticsearchService extends ElasticsearchService {
        private final Map<String, String> mappingsByBaseField = new HashMap<>();

        MappingStubElasticsearchService() {
            super(null, null, null, null, null, null, null);
        }

        MappingStubElasticsearchService put(String baseField, String mappingJson) {
            mappingsByBaseField.put(baseField, mappingJson);
            return this;
        }

        @Override
        String fetchFieldMappingJson(String indexPattern, String baseField) {
            return mappingsByBaseField.getOrDefault(baseField, "{}");
        }
    }

    private static UtmVisualization buildViz(String pattern, ChartType chartType, String aggJson) throws Exception {
        UtmIndexPattern p = new UtmIndexPattern();
        p.setPattern(pattern);
        UtmVisualization v = new UtmVisualization();
        v.setPattern(p);
        v.setChartType(chartType);
        v.setFilterType(Collections.emptyList());
        v.setAggregationType(UtilSerializer.jsonDeserialize(AggregationType.class, aggJson));
        return v;
    }

    @Test
    public void resolveTermsFieldRewritesLegacyTextFieldToDotKeyword() {
        MappingStubElasticsearchService svc = new MappingStubElasticsearchService().put(
                "severityLabel",
                "{\"v11-alert-2026-11-01\":{\"mappings\":{\"severityLabel\":{\"full_name\":\"severityLabel\",\"mapping\":{\"severityLabel\":{\"type\":\"text\",\"fields\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}},\"severityLabel.keyword\":{\"full_name\":\"severityLabel.keyword\",\"mapping\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}}}"
        );
        ElasticsearchService.ResolvedTermsField resolved = svc.resolveTermsAggregationField("v11-alert-*", "severityLabel");
        assertFalse(resolved.isMixed());
        assertEquals("severityLabel.keyword", resolved.primaryField());
    }

    @Test
    public void resolveTermsFieldRewritesCanonicalBareKeywordWhenDotKeywordRequested() {
        MappingStubElasticsearchService svc = new MappingStubElasticsearchService().put(
                "origin.mac",
                "{\"v11-log-wineventlog-2026-12-04\":{\"mappings\":{\"origin.mac\":{\"full_name\":\"origin.mac\",\"mapping\":{\"mac\":{\"type\":\"keyword\"}}}}}}"
        );
        ElasticsearchService.ResolvedTermsField resolved = svc.resolveTermsAggregationField("v11-log-*", "origin.mac.keyword");
        assertFalse(resolved.isMixed());
        assertEquals("origin.mac", resolved.primaryField());
    }

    @Test
    public void resolveTermsFieldReturnsMixedWithDotKeywordPrimary() {
        MappingStubElasticsearchService svc = new MappingStubElasticsearchService().put(
                "severityLabel",
                "{"
                        + "\"v11-alert-2026-12-04\":{\"mappings\":{\"severityLabel\":{\"full_name\":\"severityLabel\",\"mapping\":{\"severityLabel\":{\"type\":\"keyword\"}}}}},"
                        + "\"v11-alert-2026-11-01\":{\"mappings\":{\"severityLabel\":{\"full_name\":\"severityLabel\",\"mapping\":{\"severityLabel\":{\"type\":\"text\",\"fields\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}},\"severityLabel.keyword\":{\"full_name\":\"severityLabel.keyword\",\"mapping\":{\"keyword\":{\"type\":\"keyword\",\"ignore_above\":256}}}}}"
                        + "}"
        );
        ElasticsearchService.ResolvedTermsField resolved = svc.resolveTermsAggregationField("v11-alert-*", "severityLabel");
        assertTrue(resolved.isMixed());
        assertEquals("severityLabel.keyword", resolved.primaryField());
        assertEquals("severityLabel", resolved.fallbackField());
    }

    @Test
    public void resolveTermsFieldExcludesFlatObjectAndFallsBackToUtmLeaf() {
        MappingStubElasticsearchService svc = new MappingStubElasticsearchService()
                .put("event.providerName",
                        "{\"v11-log-wineventlog-2026-12-04\":{\"mappings\":{\"event.providerName\":{\"full_name\":\"event.providerName\",\"mapping\":{\"providerName\":{\"type\":\"flat_object\"}}}}}}")
                .put("utm.providerName",
                        "{\"v11-log-wineventlog-2026-12-04\":{\"mappings\":{\"utm.providerName\":{\"full_name\":\"utm.providerName\",\"mapping\":{\"providerName\":{\"type\":\"keyword\"}}}}}}");

        ElasticsearchService.ResolvedTermsField resolved = svc.resolveTermsAggregationField("v11-log-wineventlog-*", "event.providerName");
        assertFalse(resolved.isMixed());
        assertEquals("utm.providerName", resolved.primaryField());

        ElasticsearchService.ResolvedTermsField fromLog = svc.resolveTermsAggregationField("v11-log-wineventlog-*", "log.providerName.keyword");
        assertFalse(fromLog.isMixed());
        assertEquals("utm.providerName", fromLog.primaryField());
    }

    @Test
    public void requestDslUsesNativeFieldForUniformAndParameterizedScriptForMixed() throws Exception {
        String aggJson = "{\"metrics\":[{\"id\":\"1\",\"aggregation\":\"COUNT\",\"field\":\"\",\"customLabel\":\"\"}],"
                + "\"bucket\":{\"id\":\"1000\",\"aggregation\":\"TERMS\",\"type\":\"AXIS\",\"field\":\"severityLabel\",\"customLabel\":\"Severity\","
                + "\"subBucket\":{\"id\":\"1001\",\"aggregation\":\"TERMS\",\"type\":\"BUCKET\",\"field\":\"origin.mac.keyword\",\"customLabel\":\"MAC\","
                + "\"terms\":{\"sortBy\":\"_count\",\"asc\":false,\"size\":10}},"
                + "\"terms\":{\"sortBy\":\"_count\",\"asc\":false,\"size\":10}}}";

        UtmVisualization viz = buildViz("v11-alert-*", ChartType.TABLE_CHART, aggJson);
        RequestDsl dsl = new RequestDsl(viz, field -> {
            if ("severityLabel".equals(field)) {
                return new ElasticsearchService.ResolvedTermsField("severityLabel.keyword", "severityLabel");
            }
            if ("origin.mac.keyword".equals(field)) {
                return ElasticsearchService.ResolvedTermsField.single("origin.mac");
            }
            return ElasticsearchService.ResolvedTermsField.single(field);
        });

        SearchRequest req = dsl.getSearchSourceBuilder().build();
        assertEquals(1, req.aggregations().size());
        Aggregation outer = req.aggregations().values().iterator().next();
        TermsAggregation outerTerms = outer.terms();
        assertNull(outerTerms.field(), "Mixed terms agg should use script rather than field");
        assertNotNull(outerTerms.script());
        assertTrue(outerTerms.script().isInline());
        assertEquals("painless", outerTerms.script().inline().lang());
        assertEquals("severityLabel.keyword", outerTerms.script().inline().params().get("f1").to(String.class));
        assertEquals("severityLabel", outerTerms.script().inline().params().get("f2").to(String.class));

        Aggregation inner = outer.aggregations().values().iterator().next();
        TermsAggregation innerTerms = inner.terms();
        assertEquals("origin.mac", innerTerms.field());
        assertNull(innerTerms.script());
    }
}
