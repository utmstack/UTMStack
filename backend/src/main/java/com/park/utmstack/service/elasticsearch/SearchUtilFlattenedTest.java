package com.park.utmstack.service.elasticsearch;

import com.park.utmstack.domain.chart_builder.types.query.FilterType;
import com.park.utmstack.domain.chart_builder.types.query.OperatorType;
import com.park.utmstack.util.exceptions.ApiException;
import org.junit.jupiter.api.Test;
import org.opensearch.client.opensearch._types.query_dsl.BoolQuery;
import org.opensearch.client.opensearch._types.query_dsl.Query;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

public class SearchUtilFlattenedTest {

    private static FilterType f(OperatorType op, String field, Object value) {
        return new FilterType(field, op, value);
    }

    private static BoolQuery bool(Query q) {
        return q.bool();
    }

    /**
     * SearchUtil puts positive clauses in the filter() list of the bool query
     * (negative ones in mustNot()), so scan both to assert clause presence.
     *
     * NOTE: the OpenSearch Java client's tagged-union accessors (term(), prefix(),
     * ...) throw IllegalStateException on a mismatching variant, so always guard
     * with isTerm()/isPrefix()/... before calling the accessor.
     */
    private static List<Query> clauses(BoolQuery b) {
        List<Query> all = new ArrayList<>(b.must());
        all.addAll(b.filter());
        return all;
    }

    @Test
    public void isOnFlattenedFieldUsesTerm() {
        // Post the event-bag rename, an IS on a bag field dual-reads both
        // generations: a bool(should) of term(event.<leaf>) OR
        // match_phrase(log.<leaf>). The top-level filter clause is that bool,
        // and no bare term / match_phrase sits at the top level.
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.IS, "event.eventCode", "4624")));
        BoolQuery b = bool(q);
        assertTrue(clauses(b).stream().anyMatch(Query::isBool),
            "IS on a bag field should emit a dual-read bool, got: " + q);
        assertTrue(clauses(b).stream().noneMatch(Query::isTerm),
            "dual-read must nest the term inside a bool, not emit a bare term: " + q);
        assertTrue(clauses(b).stream().noneMatch(Query::isMatchPhrase),
            "dual-read must nest the match_phrase inside a bool: " + q);
    }

    @Test
    public void isOneOfOnBagFieldWithEmptyListMatchesNothing() {
        // A regression guard: an empty IS_ONE_OF on a bag field must NOT be a
        // match-all. (A bool with minimum_should_match=1 and zero should
        // clauses is a match-all in OpenSearch, which would silently return
        // every document.) The guard emits mustNot(matchAll).
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.IS_ONE_OF, "event.eventCode", List.of())));
        BoolQuery b = bool(q);
        assertTrue(clauses(b).stream().anyMatch(c -> c.isBool()
            && c.bool().mustNot().stream().anyMatch(Query::isMatchAll)),
            "empty IS_ONE_OF on a bag field should match nothing, got: " + q);
    }

    @Test
    public void bagFieldWithKeywordSuffixStripsSuffix() {
        // A filter written against the legacy "event.<leaf>.keyword" form must
        // still resolve to the same flat_object field "event.<leaf>" (which has
        // no .keyword sub-field) on the new generation.
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.IS, "event.eventCode.keyword", "4624")));
        BoolQuery b = bool(q);
        assertTrue(clauses(b).stream().anyMatch(c -> c.isBool()
            && c.bool().should().stream().anyMatch(s -> s.isTerm()
                && s.term().field().equals("event.eventCode"))),
            ".keyword suffix should be stripped to the flat_object field, got: " + q);
    }

    @Test
    public void isOneOfOnFlattenedFieldUsesTerms() {
        // Same dual-read for the list operator: a bool(should) carrying
        // term(event.<leaf>) / match_phrase(log.<leaf>) per value.
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.IS_ONE_OF, "event.eventCode", List.of("4624", "4670"))));
        BoolQuery b = bool(q);
        assertTrue(clauses(b).stream().anyMatch(Query::isBool),
            "IS_ONE_OF on a bag field should emit a dual-read bool, got: " + q);
        assertTrue(clauses(b).stream().noneMatch(Query::isTerms),
            "dual-read must nest the terms inside a bool, not emit a bare terms: " + q);
    }

    @Test
    public void startWithOnFlattenedFieldUsesPrefix() {
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.START_WITH, "event.message", "SYS")));
        BoolQuery b = bool(q);
        assertTrue(clauses(b).stream().anyMatch(c -> c.isPrefix()
            && c.prefix().field().equals("event.message")));
        assertTrue(clauses(b).stream().noneMatch(c -> c.isWildcard()));
    }

    @Test
    public void textFieldsStillUseMatchPhrase() {
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.IS, "action", "deny")));
        BoolQuery b = bool(q);
        assertTrue(clauses(b).stream().anyMatch(c -> c.isMatchPhrase()
            && c.matchPhrase().field().equals("action")));
    }

    @Test
    public void sortByFlattenedFieldThrowsApiExceptionBadRequest() {
        SearchRequest.Builder srb = new SearchRequest.Builder();
        Sort sort = Sort.by(Sort.Order.asc("event.eventCode"));
        ApiException ex = assertThrows(ApiException.class, () -> SearchUtil.applySort(srb, sort));
        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
    }

    @Test
    public void sortByNonFlattenedFieldDoesNotThrow() {
        SearchRequest.Builder srb = new SearchRequest.Builder();
        Sort sort = Sort.by(Sort.Order.asc("action"));
        assertDoesNotThrow(() -> SearchUtil.applySort(srb, sort));
    }

    @Test
    public void dateFormattedRangeOnFlattenedFieldThrowsBadRequest() {
        ApiException ex = assertThrows(ApiException.class,
            () -> SearchUtil.toQuery(List.of(f(OperatorType.IS_GREATER_THAN, "event.timestamp", "2026-01-01"))));
        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
    }

    @Test
    public void sortByEventBagRootThrowsApiExceptionBadRequest() {
        SearchRequest.Builder srb = new SearchRequest.Builder();
        Sort sort = Sort.by(Sort.Order.asc("event"));
        ApiException ex = assertThrows(ApiException.class, () -> SearchUtil.applySort(srb, sort));
        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
    }

    @Test
    public void existOnBagFieldDualReadsEventAndLog() {
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.EXIST, "log.devname.keyword", null)));
        BoolQuery b = bool(q);
        List<Query> dualBools = clauses(b).stream().filter(Query::isBool).toList();
        assertEquals(1, dualBools.size(), "EXIST on bag field should emit a dual-read bool: " + q);
        List<String> fields = dualBools.get(0).bool().should().stream()
            .filter(Query::isExists)
            .map(s -> s.exists().field())
            .toList();
        assertEquals(List.of("event.devname", "log.devname", "log.devname.keyword"), fields);
        assertEquals("1", dualBools.get(0).bool().minimumShouldMatch());
    }

    @Test
    public void doesNotExistOnBagFieldNegatesEventAndLog() {
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.DOES_NOT_EXIST, "event.devname", null)));
        BoolQuery b = bool(q);
        List<String> mustNotFields = b.mustNot().stream()
            .filter(Query::isExists)
            .map(m -> m.exists().field())
            .toList();
        assertEquals(List.of("event.devname", "log.devname", "log.devname.keyword"), mustNotFields);
    }

    @Test
    public void existOnEventBagRootDualReadsEventAndLogRoot() {
        Query q = SearchUtil.toQuery(List.of(f(OperatorType.EXIST, "event", null)));
        BoolQuery b = bool(q);
        List<Query> dualBools = clauses(b).stream().filter(Query::isBool).toList();
        assertEquals(1, dualBools.size());
        List<String> fields = dualBools.get(0).bool().should().stream()
            .filter(Query::isExists)
            .map(s -> s.exists().field())
            .toList();
        assertEquals(List.of("event", "log"), fields);
    }

    @Test
    public void alertEmbeddedBagFieldsPreservePrefixForIsAndExist() {
        Query isQuery = SearchUtil.toQuery(List.of(f(OperatorType.IS, "lastEvent.event.eventCode", "4624")));
        BoolQuery isBool = bool(isQuery);
        Query dual = clauses(isBool).stream().filter(Query::isBool).findFirst().orElseThrow();
        assertTrue(dual.bool().should().stream().anyMatch(s -> s.isTerm()
            && "lastEvent.event.eventCode".equals(s.term().field())));
        assertTrue(dual.bool().should().stream().anyMatch(s -> s.isMatchPhrase()
            && "lastEvent.log.eventCode".equals(s.matchPhrase().field())));

        Query existQuery = SearchUtil.toQuery(List.of(f(OperatorType.EXIST, "events.event.CommandLine", null)));
        BoolQuery existBool = bool(existQuery);
        Query existDual = clauses(existBool).stream().filter(Query::isBool).findFirst().orElseThrow();
        List<String> existFields = existDual.bool().should().stream()
            .filter(Query::isExists)
            .map(s -> s.exists().field())
            .toList();
        assertEquals(
            List.of("events.event.CommandLine", "events.log.CommandLine", "events.log.CommandLine.keyword"),
            existFields);
    }

    @Test
    public void startWithAndEndsWithEscapeWildcardMetacharacters() {
        String windowsPath = "C:\\Program Files (x86)\\App*1?\\bin:8080";
        String expectedEscaped = "C:\\\\Program Files (x86)\\\\App\\*1\\?\\\\bin:8080";

        Query sw = SearchUtil.toQuery(List.of(f(OperatorType.START_WITH, "target.file.keyword", windowsPath)));
        Query swClause = clauses(bool(sw)).get(0);
        assertTrue(swClause.isWildcard());
        assertEquals("target.file.keyword", swClause.wildcard().field());
        assertEquals(expectedEscaped + "*", swClause.wildcard().value());
        assertEquals(Boolean.TRUE, swClause.wildcard().caseInsensitive());

        Query ew = SearchUtil.toQuery(List.of(f(OperatorType.ENDS_WITH, "lastEvent.event.CommandLine.keyword", windowsPath)));
        Query ewClause = clauses(bool(ew)).get(0);
        assertTrue(ewClause.isWildcard());
        assertEquals("lastEvent.event.CommandLine", ewClause.wildcard().field());
        assertEquals("*" + expectedEscaped, ewClause.wildcard().value());
        assertNull(ewClause.wildcard().caseInsensitive());

        Query flatSw = SearchUtil.toQuery(List.of(f(OperatorType.START_WITH, "lastEvent.event.CommandLine.keyword", windowsPath)));
        Query flatSwClause = clauses(bool(flatSw)).get(0);
        assertTrue(flatSwClause.isPrefix());
        assertEquals("lastEvent.event.CommandLine", flatSwClause.prefix().field());
        assertEquals(windowsPath, flatSwClause.prefix().value());
    }

    @Test
    public void containUsesEscapedWildcardInsteadOfQueryString() {
        String special = "C:\\Program Files (x86)\\Vendor:1\\svc.exe";
        String expectedEscaped = "C:\\\\Program Files (x86)\\\\Vendor:1\\\\svc.exe";

        // flat_object field
        Query flat = SearchUtil.toQuery(List.of(f(OperatorType.CONTAIN, "lastEvent.event.CommandLine", special)));
        Query flatClause = clauses(bool(flat)).get(0);
        assertTrue(flatClause.isWildcard(), "CONTAIN on flat_object must use wildcard, got: " + flat);
        assertEquals("lastEvent.event.CommandLine", flatClause.wildcard().field());
        assertEquals("*" + expectedEscaped + "*", flatClause.wildcard().value());

        // .keyword multifield
        Query kw = SearchUtil.toQuery(List.of(f(OperatorType.CONTAIN, "target.file.keyword", special)));
        Query kwClause = clauses(bool(kw)).get(0);
        assertTrue(kwClause.isWildcard(), "CONTAIN on .keyword must use wildcard, got: " + kw);
        assertEquals("*" + expectedEscaped + "*", kwClause.wildcard().value());
        assertEquals(Boolean.TRUE, kwClause.wildcard().caseInsensitive());

        // bare field (could be bare keyword like tags or analyzed text like target.file)
        Query bare = SearchUtil.toQuery(List.of(f(OperatorType.DOES_NOT_CONTAIN, "tags", "False positive")));
        BoolQuery bareBool = bool(bare);
        assertEquals(1, bareBool.mustNot().size());
        Query negated = bareBool.mustNot().get(0);
        assertTrue(negated.isBool());
        assertTrue(negated.bool().should().stream().anyMatch(s -> s.isWildcard()
            && "*False positive*".equals(s.wildcard().value())));
        assertTrue(negated.bool().should().stream().anyMatch(s -> s.isMatchPhrase()
            && "False positive".equals(s.matchPhrase().query())));
    }

    @Test
    public void inCidrAndNotInCidrEmitTermAndValidateSyntax() {
        Query v4 = SearchUtil.toQuery(List.of(f(OperatorType.IN_CIDR, "adversary.ip", " 10.20.0.0/16 ")));
        Query v4Clause = clauses(bool(v4)).get(0);
        assertTrue(v4Clause.isTerm());
        assertEquals("adversary.ip", v4Clause.term().field());
        assertEquals("10.20.0.0/16", v4Clause.term().value().stringValue());

        Query v6 = SearchUtil.toQuery(List.of(f(OperatorType.NOT_IN_CIDR, "target.ip", "2001:db8::/32")));
        BoolQuery v6Bool = bool(v6);
        assertEquals(1, v6Bool.mustNot().size());
        assertTrue(v6Bool.mustNot().get(0).isTerm());
        assertEquals("2001:db8::/32", v6Bool.mustNot().get(0).term().value().stringValue());

        // Additional valid IPv6 forms (loopback, IPv4-mapped, full 8 groups)
        for (String ok : List.of("::1/128", "::/0", "::ffff:192.0.2.1/96", "2001:0db8:85a3:0000:0000:8a2e:0370:7334/128")) {
            assertDoesNotThrow(() -> SearchUtil.toQuery(List.of(f(OperatorType.IN_CIDR, "adversary.ip", ok))),
                "Expected valid IPv6 CIDR: " + ok);
        }

        for (String bad : List.of("10.20.0.0", "10.20.0.0/33", "10.20.0.0/+24", "10.20.0.0/-1",
            "2001:db8::/129", "example.com/24", "999.1.1.1/24", "/24", "10.0.0.1/",
            "dead:beef/64", "1:2:3/64", "2001::db8::1/64", ":1:2:3:4:5:6:7/64", "2001:db8::192.0.2.999/96")) {
            ApiException ex = assertThrows(ApiException.class,
                () -> SearchUtil.toQuery(List.of(f(OperatorType.IN_CIDR, "adversary.ip", bad))),
                "Expected BAD_REQUEST for invalid CIDR: " + bad);
            assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        }
    }

    @Test
    public void betweenAndSortOnEmbeddedFlattenedFieldsThrowBadRequest() {
        ApiException rangeEx = assertThrows(ApiException.class,
            () -> SearchUtil.toQuery(List.of(f(OperatorType.IS_BETWEEN, "lastEvent.event.port", List.of("1", "1024")))));
        assertEquals(HttpStatus.BAD_REQUEST, rangeEx.getStatus());

        SearchRequest.Builder srb = new SearchRequest.Builder();
        ApiException sortEx = assertThrows(ApiException.class,
            () -> SearchUtil.applySort(srb, Sort.by(Sort.Order.asc("lastEvent.event.CommandLine"))));
        assertEquals(HttpStatus.BAD_REQUEST, sortEx.getStatus());

        ApiException rootSortEx = assertThrows(ApiException.class,
            () -> SearchUtil.applySort(srb, Sort.by(Sort.Order.asc("events.event"))));
        assertEquals(HttpStatus.BAD_REQUEST, rootSortEx.getStatus());
    }
}
