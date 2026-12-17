package com.park.utmstack.service.elasticsearch;

import com.park.utmstack.config.Constants;
import com.park.utmstack.domain.chart_builder.types.query.FilterType;
import com.park.utmstack.domain.chart_builder.types.query.OperatorType;
import com.park.utmstack.util.CustomStringEscapeUtil;
import com.park.utmstack.util.UtilPagination;
import com.park.utmstack.util.exceptions.ApiException;
import org.apache.commons.lang3.ObjectUtils;
import org.opensearch.client.json.JsonData;
import org.opensearch.client.opensearch._types.FieldValue;
import org.opensearch.client.opensearch._types.SortOrder;
import org.opensearch.client.opensearch._types.query_dsl.*;
import org.opensearch.client.opensearch.core.SearchRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.util.CollectionUtils;
import org.springframework.util.StringUtils;
import tech.jhipster.service.filter.InstantFilter;
import tech.jhipster.service.filter.StringFilter;

import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

public class SearchUtil {

    private static final String CLASSNAME = "SearchUtil";

    private static final String MSG_SORT_FLATTENED =
        "Sorting is not supported on flattened field [%s]. Sort by a top-level field such as origin.ip, action, or @timestamp instead.";
    private static final String MSG_RANGE_FLATTENED =
        "Range operators are not supported on flattened field [%s].";

    public static Query toQuery(List<FilterType> filters) {
        final String ctx = CLASSNAME + ".toQuery";
        try {
            // Upfront validation so a structurally invalid filter (e.g. an
            // IS_ONE_OF whose value is not a list) fails fast with a 400
            // ApiException instead of a 500 after the query was half-built
            // (#2968). FilterType.validate() uses Spring Assert, which throws
            // IllegalArgumentException — convert it here to the 400 type.
            // The per-operator build* methods re-validate unchanged.
            if (!CollectionUtils.isEmpty(filters)) {
                for (FilterType filter : filters) {
                    try {
                        filter.validate();
                    } catch (IllegalArgumentException e) {
                        throw new ApiException("Invalid filter on field '" + filter.getField()
                            + "': " + e.getMessage(), HttpStatus.BAD_REQUEST);
                    }
                }
            }
            boolean hasShouldClauses = false;
            BoolQuery.Builder bool = new BoolQuery.Builder();
            /*bool.filter(Query.of(q -> q.matchAll(MatchAllQuery.of(m -> m))));*/

            if (!CollectionUtils.isEmpty(filters)) {
                for (FilterType filter : filters) {
                    switch (filter.getOperator()) {
                        case IS:
                            buildIsOperator(bool, filter);
                            break;
                        case IS_NOT:
                            buildIsNotOperator(bool, filter);
                            break;
                        case CONTAIN:
                            buildContainOperator(bool, filter);
                            break;
                        case DOES_NOT_CONTAIN:
                            buildDoesNotContainOperator(bool, filter);
                            break;
                        case CONTAIN_ONE_OF:
                            buildContainOnOneOfOperator(bool, filter);
                            break;
                        case DOES_NOT_CONTAIN_ONE_OF:
                            buildDoesNotContainOnOneOfOperator(bool, filter);
                            break;
                        case IS_ONE_OF:
                            buildIsOneOfOperator(bool, filter);
                            break;
                        case IS_NOT_ONE_OF:
                            buildIsNotOneOfOperator(bool, filter);
                            break;
                        case EXIST:
                            buildExistOperator(bool, filter);
                            break;
                        case DOES_NOT_EXIST:
                            buildDoesNotExistOperator(bool, filter);
                            break;
                        case IS_BETWEEN:
                            buildIsBetweenOperator(bool, filter);
                            break;
                        case IS_NOT_BETWEEN:
                            buildIsNotBetweenOperator(bool, filter);
                            break;
                        case IS_IN_FIELDS:
                            buildIsInFields(bool, filter);
                            break;
                        case IS_NOT_IN_FIELDS:
                            buildIsNotInFields(bool, filter);
                            break;
                        case ENDS_WITH:
                            buildEndsWith(bool, filter);
                            break;
                        case NOT_ENDS_WITH:
                            buildNotEndsWith(bool, filter);
                            break;
                        case START_WITH:
                            buildStartWith(bool, filter);
                            break;
                        case NOT_START_WITH:
                            buildNotStartWith(bool, filter);
                            break;
                        case IN_CIDR:
                            buildInCidrOperator(bool, filter);
                            break;
                        case NOT_IN_CIDR:
                            buildNotInCidrOperator(bool, filter);
                            break;
                        case IS_ONE_OF_TERMS:
                            buildIsOneOfTermsOperator(bool, filter);
                            break;
                        case IS_GREATER_THAN:
                            buildIsGreaterThan(bool, filter);
                            break;
                        case IS_LESS_THAN_OR_EQUALS:
                            buildIsLessThanOrEquals(bool, filter);
                            break;
                        case IS_ONE_OF_TERMS_OR:
                            hasShouldClauses = true;
                            buildIsOneOfOr(bool, filter);
                            break;
                    }
                }
            }

            if (hasShouldClauses) {
                bool.minimumShouldMatch("1");
            }

            return Query.of(q -> q.bool(bool.build()));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static final Pattern IPV4_LITERAL = Pattern.compile(
        "^(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)){3}$");
    private static final Pattern IPV6_GROUP = Pattern.compile("^[0-9a-fA-F]{1,4}$");

    /**
     * Pure offline RFC 4291 IPv6 literal parser (supports :: compression and
     * embedded trailing IPv4 dotted-quad). Never calls InetAddress.getByName()
     * so invalid strings like "dead:beef" can never trigger DNS lookups.
     */
    static boolean isValidIpv6Literal(String ip) {
        if (ip == null || ip.isEmpty() || !ip.contains(":")) {
            return false;
        }
        int doubleColon = ip.indexOf("::");
        if (doubleColon != -1 && ip.indexOf("::", doubleColon + 1) != -1) {
            return false; // at most one "::" allowed
        }
        String left = doubleColon == -1 ? ip : ip.substring(0, doubleColon);
        String right = doubleColon == -1 ? "" : ip.substring(doubleColon + 2);
        if (left.startsWith(":") || left.endsWith(":") || right.startsWith(":") || right.endsWith(":")) {
            return false;
        }
        int leftGroups = countIpv6Groups(left, doubleColon == -1);
        if (leftGroups < 0) {
            return false;
        }
        int rightGroups = countIpv6Groups(right, true);
        if (rightGroups < 0) {
            return false;
        }
        int total = leftGroups + rightGroups;
        return doubleColon == -1 ? total == 8 : total < 8;
    }

    private static int countIpv6Groups(String part, boolean allowTrailingIpv4) {
        if (part.isEmpty()) {
            return 0;
        }
        String[] tokens = part.split(":", -1);
        int count = 0;
        for (int i = 0; i < tokens.length; i++) {
            String tok = tokens[i];
            if (allowTrailingIpv4 && i == tokens.length - 1 && tok.contains(".")) {
                if (!IPV4_LITERAL.matcher(tok).matches()) {
                    return -1;
                }
                count += 2;
            } else if (IPV6_GROUP.matcher(tok).matches()) {
                count += 1;
            } else {
                return -1;
            }
        }
        return count;
    }

    /** Matches the event-bag flattened field (log indices: event.*, alert indices: lastEvent.event.*, events.event.*). */
    private static boolean isFlattenedField(String field) {
        return field != null && (
            field.startsWith("event.") ||
            field.startsWith("lastEvent.event.") ||
            field.startsWith("events.event.")
        );
    }

    /**
     * True for any field inside the per-vendor log bag, regardless of which
     * generation names it ("event.*" / "log.*") or whether it is embedded
     * inside an alert ("lastEvent.*" / "events.*").
     */
    private static boolean isBagField(String field) {
        return field != null && (
            field.startsWith("event.") || field.startsWith("log.") ||
            field.startsWith("lastEvent.event.") || field.startsWith("lastEvent.log.") ||
            field.startsWith("events.event.") || field.startsWith("events.log.")
        );
    }

    private static String bagPrefix(String bagField) {
        if (bagField.startsWith("lastEvent.")) {
            return "lastEvent.";
        }
        if (bagField.startsWith("events.")) {
            return "events.";
        }
        return "";
    }

    private static String stripKeywordSuffix(String field) {
        return field != null && field.endsWith(".keyword")
            ? field.substring(0, field.length() - ".keyword".length())
            : field;
    }

    /**
     * Normalizes a bag field written as "[lastEvent.|events.]event.&lt;leaf&gt;" or
     * "[lastEvent.|events.]log.&lt;leaf&gt;" (optionally with a trailing ".keyword") to
     * its bare leaf, so both the new flat_object path and the legacy text path
     * resolve to the same physical field.
     */
    private static String bagLeaf(String bagField) {
        String rest = bagField.substring(bagPrefix(bagField).length());
        String leaf = rest.startsWith("event.") ? rest.substring("event.".length())
                : rest.startsWith("log.") ? rest.substring("log.".length()) : rest;
        return stripKeywordSuffix(leaf);
    }

    /**
     * Escapes OpenSearch wildcard metacharacters (\, *, ?) so literal characters
     * like Windows path backslashes (C:\Windows\System32) match verbatim in
     * wildcard queries rather than acting as escape/glob operators.
     */
    static String escapeWildcardValue(String raw) {
        if (raw == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(raw.length() + 8);
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c == '\\' || c == '*' || c == '?') {
                sb.append('\\');
            }
            sb.append(c);
        }
        return sb.toString();
    }

    /**
     * Validates an IPv4 or IPv6 CIDR literal (e.g. 10.20.0.0/16 or 2001:db8::/32)
     * without triggering DNS lookups.
     */
    static String validateCidr(String raw) {
        if (raw == null) {
            throw new ApiException("Invalid CIDR notation: value is missing", HttpStatus.BAD_REQUEST);
        }
        String cidr = raw.trim();
        int slash = cidr.indexOf('/');
        if (slash <= 0 || slash != cidr.lastIndexOf('/') || slash == cidr.length() - 1) {
            throw new ApiException("Invalid CIDR notation '" + cidr + "': expected <ip>/<prefix> (e.g. 10.0.0.0/24)", HttpStatus.BAD_REQUEST);
        }
        String ipPart = cidr.substring(0, slash);
        String prefixPart = cidr.substring(slash + 1);
        if (!prefixPart.matches("^\\d{1,3}$")) {
            throw new ApiException("Invalid CIDR prefix length in '" + cidr + "'", HttpStatus.BAD_REQUEST);
        }
        int prefix = Integer.parseInt(prefixPart);
        boolean isIpv4 = IPV4_LITERAL.matcher(ipPart).matches();
        boolean isIpv6 = !isIpv4 && isValidIpv6Literal(ipPart);
        if (!isIpv4 && !isIpv6) {
            throw new ApiException("Invalid IP address in CIDR '" + cidr + "'", HttpStatus.BAD_REQUEST);
        }
        if (isIpv4 && (prefix < 0 || prefix > 32)) {
            throw new ApiException("Invalid IPv4 CIDR prefix length in '" + cidr + "' (must be 0-32)", HttpStatus.BAD_REQUEST);
        }
        if (isIpv6 && (prefix < 0 || prefix > 128)) {
            throw new ApiException("Invalid IPv6 CIDR prefix length in '" + cidr + "' (must be 0-128)", HttpStatus.BAD_REQUEST);
        }
        return cidr;
    }

    private static BoolQuery bagShould(String bagField, Object value) {
        String prefix = bagPrefix(bagField);
        String leaf = bagLeaf(bagField);
        BoolQuery.Builder should = new BoolQuery.Builder();
        should.minimumShouldMatch("1");
        should.should(f -> f.term(t -> t.field(prefix + "event." + leaf).value(FieldValue.of(String.valueOf(value)))));
        should.should(f -> f.matchPhrase(m -> m.field(prefix + "log." + leaf).query(String.valueOf(value))));
        return should.build();
    }

    private static BoolQuery bagTermsShouldForList(String bagField, List<?> values) {
        if (values == null || values.isEmpty()) {
            return BoolQuery.of(b -> b.mustNot(n -> n.matchAll(m -> m)));
        }
        String prefix = bagPrefix(bagField);
        String leaf = bagLeaf(bagField);
        BoolQuery.Builder should = new BoolQuery.Builder();
        should.minimumShouldMatch("1");
        for (Object val : values) {
            String v = String.valueOf(val);
            should.should(f -> f.term(t -> t.field(prefix + "event." + leaf).value(FieldValue.of(v))));
            should.should(f -> f.matchPhrase(m -> m.field(prefix + "log." + leaf).query(v)));
        }
        return should.build();
    }

    private static void buildIsOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsOperator";
        try {
            filter.validate();
            if (isBagField(filter.getField())) {
                // Dual-read across the event-bag rename (see bagShould).
                bool.filter(f -> f.bool(bagShould(filter.getField(), filter.getValue())));
                return;
            }
            if (isFlattenedField(filter.getField())) {
                bool.filter(f -> f.term(t -> t.field(filter.getField()).value(FieldValue.of(String.valueOf(filter.getValue())))));
                return;
            }
            bool.filter(f -> f.matchPhrase(m -> m.field(filter.getField()).query(String.valueOf(filter.getValue()))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsNotOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsNotOperator";
        try {
            filter.validate();
            if (isBagField(filter.getField())) {
                // Dual-read: exclude a doc if either the new or the legacy bag
                // field equals the value (negation of the IS dual-read).
                bool.mustNot(n -> n.bool(bagShould(filter.getField(), filter.getValue())));
                return;
            }
            if (isFlattenedField(filter.getField())) {
                bool.mustNot(n -> n.term(t -> t.field(filter.getField()).value(FieldValue.of(String.valueOf(filter.getValue())))));
                return;
            }
            bool.mustNot(n -> n.matchPhrase(m -> m.field(filter.getField()).query(String.valueOf(filter.getValue()))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static Query buildContainQuery(String field, String raw) {
        String escaped = escapeWildcardValue(raw);
        if (isFlattenedField(field)) {
            String targetField = stripKeywordSuffix(field);
            return Query.of(q -> q.wildcard(w -> w.field(targetField).value("*" + escaped + "*")));
        }
        if (field.endsWith(".keyword")) {
            return Query.of(q -> q.wildcard(w -> w.field(field).value("*" + escaped + "*").caseInsensitive(true)));
        }
        // Bare field may be either keyword (e.g. tags, technique, utm.*) or analyzed text
        // (e.g. description, name, target.file). Combine wildcard (handles exact substrings
        // with \, :, (), spaces on keyword fields and partial tokens on text fields) with
        // match_phrase (handles multi-token and punctuation-separated substrings on text fields).
        BoolQuery.Builder should = new BoolQuery.Builder();
        should.minimumShouldMatch("1");
        should.should(s -> s.wildcard(w -> w.field(field).value("*" + escaped + "*").caseInsensitive(true)));
        should.should(s -> s.matchPhrase(m -> m.field(field).query(raw)));
        return Query.of(q -> q.bool(should.build()));
    }

    private static void buildContainOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildContainOperator";
        try {
            filter.validate();
            bool.filter(buildContainQuery(filter.getField(), String.valueOf(filter.getValue())));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildContainOnOneOfOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildContainOnOneOfOperator";
        try {
            filter.validate();
            List<?> values = (List<?>) filter.getValue();
            if (values.isEmpty()) {
                bool.filter(f -> f.bool(b -> b.mustNot(n -> n.matchAll(m -> m))));
                return;
            }
            BoolQuery.Builder shouldQuery = new BoolQuery.Builder();
            for (Object val : values) {
                shouldQuery.should(buildContainQuery(filter.getField(), String.valueOf(val)));
            }
            shouldQuery.minimumShouldMatch("1");
            bool.filter(f -> f.bool(shouldQuery.build()));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildDoesNotContainOnOneOfOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildDoesNotContainOnOneOfOperator";
        try {
            filter.validate();
            List<?> values = (List<?>) filter.getValue();
            for (Object val : values) {
                bool.mustNot(buildContainQuery(filter.getField(), String.valueOf(val)));
            }
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }


    private static void buildDoesNotContainOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildDoesNotContainOperator";
        try {
            filter.validate();
            bool.mustNot(buildContainQuery(filter.getField(), String.valueOf(filter.getValue())));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsOneOfOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsOneOfOperator";
        try {
            filter.validate();
            if (isBagField(filter.getField())) {
                // Dual-read: match if ANY value matches either bag generation.
                bool.filter(f -> f.bool(bagTermsShouldForList(filter.getField(), (List<?>) filter.getValue())));
                return;
            }
            if (isFlattenedField(filter.getField())) {
                List<FieldValue> values = ((List<?>) filter.getValue()).stream().map(v -> FieldValue.of(String.valueOf(v)))
                    .collect(Collectors.toList());
                bool.filter(f -> f.terms(t -> t.field(filter.getField()).terms(q -> q.value(values))));
                return;
            }
            BoolQuery.Builder shouldList = new BoolQuery.Builder();
            shouldList.minimumShouldMatch("1");
            for (Object val : (List<?>) filter.getValue())
                shouldList.should(f -> f.matchPhrase(m -> m.field(filter.getField()).query(String.valueOf(val))));
            bool.filter(f -> f.bool(shouldList.build()));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsNotOneOfOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsNotOneOfOperator";
        try {
            filter.validate();
            if (isBagField(filter.getField())) {
                // Dual-read negation: keep only docs where NO value matches
                // either bag generation.
                bool.mustNot(n -> n.bool(bagTermsShouldForList(filter.getField(), (List<?>) filter.getValue())));
                return;
            }
            if (isFlattenedField(filter.getField())) {
                List<FieldValue> values = ((List<?>) filter.getValue()).stream().map(v -> FieldValue.of(String.valueOf(v)))
                    .collect(Collectors.toList());
                bool.mustNot(n -> n.terms(t -> t.field(filter.getField()).terms(q -> q.value(values))));
                return;
            }
            BoolQuery.Builder shouldList = new BoolQuery.Builder();
            shouldList.minimumShouldMatch("1");
            for (Object val : (List<?>) filter.getValue())
                shouldList.should(f -> f.matchPhrase(m -> m.field(filter.getField()).query(String.valueOf(val))));
            bool.mustNot(f -> f.bool(shouldList.build()));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static boolean isBagRoot(String field) {
        return "event".equals(field) || "log".equals(field)
            || "lastEvent.event".equals(field) || "lastEvent.log".equals(field)
            || "events.event".equals(field) || "events.log".equals(field);
    }

    private static void buildExistOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildExistOperator";
        try {
            filter.validate();
            String field = filter.getField();
            if (isBagField(field)) {
                String prefix = bagPrefix(field);
                String leaf = bagLeaf(field);
                bool.filter(f -> f.bool(b -> b
                        .minimumShouldMatch("1")
                        .should(s -> s.exists(e -> e.field(prefix + "event." + leaf)))
                        .should(s -> s.exists(e -> e.field(prefix + "log." + leaf)))
                        .should(s -> s.exists(e -> e.field(prefix + "log." + leaf + ".keyword")))));
                return;
            }
            if (isBagRoot(field)) {
                String prefix = bagPrefix(field);
                bool.filter(f -> f.bool(b -> b
                        .minimumShouldMatch("1")
                        .should(s -> s.exists(e -> e.field(prefix + "event")))
                        .should(s -> s.exists(e -> e.field(prefix + "log")))));
                return;
            }
            bool.filter(f -> f.exists(e -> e.field(field)));
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildDoesNotExistOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildDoesNotExistOperator";
        try {
            filter.validate();
            String field = filter.getField();
            if (isBagField(field)) {
                String prefix = bagPrefix(field);
                String leaf = bagLeaf(field);
                bool.mustNot(m -> m.exists(e -> e.field(prefix + "event." + leaf)));
                bool.mustNot(m -> m.exists(e -> e.field(prefix + "log." + leaf)));
                bool.mustNot(m -> m.exists(e -> e.field(prefix + "log." + leaf + ".keyword")));
                return;
            }
            if (isBagRoot(field)) {
                String prefix = bagPrefix(field);
                bool.mustNot(m -> m.exists(e -> e.field(prefix + "event")));
                bool.mustNot(m -> m.exists(e -> e.field(prefix + "log")));
                return;
            }
            bool.mustNot(m -> m.exists(e -> e.field(field)));
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsBetweenOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsBetweenOperator";
        try {
            filter.validate();
            if (isFlattenedField(filter.getField())) {
                throw new ApiException(String.format(MSG_RANGE_FLATTENED, filter.getField()), HttpStatus.BAD_REQUEST);
            }
            List<?> values = (List<?>) filter.getValue();
            bool.filter(f -> f.range(r -> r.field(filter.getField())
                .gte(JsonData.of(values.get(0)))
                .lte(JsonData.of(values.get(1)))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsNotBetweenOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsNotBetweenOperator";
        try {
            filter.validate();
            if (isFlattenedField(filter.getField())) {
                throw new ApiException(String.format(MSG_RANGE_FLATTENED, filter.getField()), HttpStatus.BAD_REQUEST);
            }
            List<?> values = (List<?>) filter.getValue();
            bool.mustNot(m -> m.range(r -> r.field(filter.getField())
                .gte(JsonData.of(values.get(0)))
                .lte(JsonData.of(values.get(1)))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsInFields(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsInFields";
        try {
            filter.validate();
            String value = CustomStringEscapeUtil.openSearchQueryStringEscap(String.valueOf(filter.getValue()));
            bool.filter(f -> f.queryString(q -> q
                .defaultField("*")
                .query("*" + value + "*")));
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsNotInFields(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsNotInFields";
        try {
            filter.validate();
            String value = CustomStringEscapeUtil.openSearchQueryStringEscap(String.valueOf(filter.getValue()));
            bool.filter(f -> f.bool(b -> b.mustNot(n -> n.queryString(q -> q
                .defaultField("*")
                .query("*" + value + "*")))));
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildEndsWith(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildEndsWith";
        try {
            filter.validate();
            String escaped = escapeWildcardValue(String.valueOf(filter.getValue()));
            if (isFlattenedField(filter.getField())) {
                String targetField = stripKeywordSuffix(filter.getField());
                bool.filter(f -> f.wildcard(w -> w.field(targetField).value("*" + escaped)));
                return;
            }
            bool.filter(f -> f.wildcard(w -> w.field(filter.getField()).value("*" + escaped).caseInsensitive(true)));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildNotEndsWith(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildNotEndsWith";
        try {
            filter.validate();
            String escaped = escapeWildcardValue(String.valueOf(filter.getValue()));
            if (isFlattenedField(filter.getField())) {
                String targetField = stripKeywordSuffix(filter.getField());
                bool.mustNot(n -> n.wildcard(w -> w.field(targetField).value("*" + escaped)));
                return;
            }
            bool.filter(f -> f.bool(b -> b.mustNot(n -> n.wildcard(w -> w
                .field(filter.getField())
                .value("*" + escaped)
                .caseInsensitive(true)))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildStartWith(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildStartWith";
        try {
            filter.validate();
            String raw = String.valueOf(filter.getValue());
            if (isFlattenedField(filter.getField())) {
                String targetField = stripKeywordSuffix(filter.getField());
                bool.filter(f -> f.prefix(p -> p.field(targetField).value(raw)));
                return;
            }
            String escaped = escapeWildcardValue(raw);
            bool.filter(f -> f.wildcard(w -> w.field(filter.getField()).value(escaped + "*").caseInsensitive(true)));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildNotStartWith(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildNotStartWith";
        try {
            filter.validate();
            String raw = String.valueOf(filter.getValue());
            if (isFlattenedField(filter.getField())) {
                String targetField = stripKeywordSuffix(filter.getField());
                bool.mustNot(n -> n.prefix(p -> p.field(targetField).value(raw)));
                return;
            }
            String escaped = escapeWildcardValue(raw);
            bool.filter(f -> f.bool(b -> b.mustNot(n -> n.wildcard(w -> w
                .field(filter.getField())
                .value(escaped + "*")
                .caseInsensitive(true)))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildInCidrOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildInCidrOperator";
        try {
            filter.validate();
            String cidr = validateCidr(String.valueOf(filter.getValue()));
            bool.filter(f -> f.term(t -> t.field(filter.getField()).value(FieldValue.of(cidr))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildNotInCidrOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildNotInCidrOperator";
        try {
            filter.validate();
            String cidr = validateCidr(String.valueOf(filter.getValue()));
            bool.mustNot(n -> n.term(t -> t.field(filter.getField()).value(FieldValue.of(cidr))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    /**
     * Canonical v11-alert-* indices map {@code id} and {@code parentId} as bare
     * {@code keyword}, whereas pre-standardization upgraded indices mapped them
     * dynamically as {@code text} with a {@code .keyword} subfield. A {@code terms}
     * query on a bare {@code text} UUID matches zero documents, so dual-match both
     * the bare field and {@code .keyword} to keep alert status/tag/incident updates
     * working on canonical, legacy, and mixed upgraded clusters.
     */
    private static boolean isDualKeywordAlertIdField(String field) {
        return Constants.alertIdKeyword.equals(field) || Constants.alertParentIdKeyword.equals(field);
    }

    private static void buildIsOneOfTermsOperator(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsOneOfTermsOperator";
        try {
            filter.validate();
            List<FieldValue> termsValues = ((List<?>) filter.getValue()).stream().map(str -> FieldValue.of((String) str))
                .collect(Collectors.toList());
            String field = filter.getField();
            if (isDualKeywordAlertIdField(field) && !field.endsWith(".keyword")) {
                BoolQuery.Builder dual = new BoolQuery.Builder();
                dual.minimumShouldMatch("1");
                dual.should(s -> s.terms(t -> t.field(field).terms(q -> q.value(termsValues))));
                dual.should(s -> s.terms(t -> t.field(field + ".keyword").terms(q -> q.value(termsValues))));
                bool.filter(f -> f.bool(dual.build()));
                return;
            }
            TermsQuery terms = TermsQuery.of(t -> t.field(field).terms(q -> q.value(termsValues)));
            bool.filter(f -> f.terms(terms));
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsGreaterThan(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsGreaterThan";
        try {
            if (isFlattenedField(filter.getField())) {
                throw new ApiException(String.format(MSG_RANGE_FLATTENED, filter.getField()), HttpStatus.BAD_REQUEST);
            }
            bool.filter(f -> f.range(RangeQuery.of(r -> r.field(filter.getField())
                .gt(JsonData.of(filter.getValue())).format(Constants.INDEX_TIMESTAMP_FORMAT))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsLessThanOrEquals(BoolQuery.Builder bool, FilterType filter) {
        final String ctx = CLASSNAME + ".buildIsLessThanOrEquals";
        try {
            if (isFlattenedField(filter.getField())) {
                throw new ApiException(String.format(MSG_RANGE_FLATTENED, filter.getField()), HttpStatus.BAD_REQUEST);
            }
            bool.filter(f -> f.range(RangeQuery.of(r -> r.field(filter.getField())
                .lte(JsonData.of(filter.getValue())).format(Constants.INDEX_TIMESTAMP_FORMAT))));
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getLocalizedMessage());
        }
    }

    private static void buildIsOneOfOr(BoolQuery.Builder bool, FilterType filter) {
        List<FieldValue> termsValues = ((List<?>) filter.getValue()).stream().map(str -> FieldValue.of((String) str)).toList();
        String field = filter.getField();

        Query termsQuery = Query.of(q -> q.terms(t -> t
                .field(field)
                .terms(terms -> terms.value(termsValues))));
        bool.should(termsQuery);

        if (isDualKeywordAlertIdField(field) && !field.endsWith(".keyword")) {
            Query legacyTermsQuery = Query.of(q -> q.terms(t -> t
                    .field(field + ".keyword")
                    .terms(terms -> terms.value(termsValues))));
            bool.should(legacyTermsQuery);
        }
    }

    /**
     * Apply a sort to a elasticsearch query
     *
     * @param srb  : A {@link SearchRequest.Builder} object with the search request definition
     * @param sort : A {@link Sort} object with sorting information
     */
    public static void applySort(SearchRequest.Builder srb, Sort sort) {
        final String ctx = CLASSNAME + ".applySort";
        try {
            if (srb == null)
                return;
            if (sort == null || !sort.isSorted())
                srb.sort(s -> s.field(f -> f.field("_source").order(SortOrder.Desc)));
            else
                sort.forEach(order -> {
                    if (isFlattenedField(order.getProperty()) || isBagRoot(order.getProperty())) {
                        throw new ApiException(String.format(MSG_SORT_FLATTENED, order.getProperty()), HttpStatus.BAD_REQUEST);
                    }
                    srb.sort(s -> s.field(f -> f.field(order.getProperty())
                        .order(order.isAscending() ? SortOrder.Asc : SortOrder.Desc)));
                });
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    /**
     * Apply pagination and sort
     *
     * @param srb      A {@link SearchRequest.Builder} object with the search request definition
     * @param pageable A {@link Pageable} object with pagination and sort information
     * @param top      A top f results to get
     */
    public static void applyPaginationAndSort(SearchRequest.Builder srb, Pageable pageable, Integer top) {
        final String ctx = CLASSNAME + ".applyPaginationAndSort";
        try {
            if (Objects.isNull(srb) || Objects.isNull(pageable))
                return;

            // Applying pagination
            if (pageable.isPaged()) {
                int first = UtilPagination.getFirstForElasticsearch(pageable.getPageSize(), pageable.getPageNumber());
                srb.from(first).size((first + pageable.getPageSize()) > top ? (top - first) : pageable.getPageSize());
            } else {
                srb.size(top);
            }

            // Applying sort
            Sort sort = pageable.getSort();
            if (sort.isSorted()) {
                sort.forEach(order -> {
                    if (isFlattenedField(order.getProperty()) || isBagRoot(order.getProperty())) {
                        throw new ApiException(String.format(MSG_SORT_FLATTENED, order.getProperty()), HttpStatus.BAD_REQUEST);
                    }
                    srb.sort(s -> s.field(f -> f.field(order.getProperty())
                        .order(order.isAscending() ? SortOrder.Asc : SortOrder.Desc)));
                });
            } else {
                srb.sort(s -> s.field(f -> f.field("_score").order(SortOrder.Desc)));
            }
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new RuntimeException(ctx + ": " + e.getMessage());
        }
    }

    public static FilterType fromStringFilter(StringFilter filter, String fieldName) {
        final String ctx = CLASSNAME + ".fromStringFilter";
        if (StringUtils.hasText(filter.getEquals()))
            return new FilterType(fieldName, OperatorType.IS, filter.getEquals());
        else if (StringUtils.hasText(filter.getContains()))
            return new FilterType(fieldName, OperatorType.CONTAIN, filter.getContains());
        else if (!CollectionUtils.isEmpty(filter.getIn()))
            return new FilterType(fieldName, OperatorType.IS_ONE_OF_TERMS, filter.getIn());
        else
            throw new RuntimeException(String.format("%1$s: The operator you are trying to execute for field %2$s is not implemented", ctx, fieldName));
    }

    public static FilterType fromInstantFilter(InstantFilter filter, String fieldName) {
        final String ctx = CLASSNAME + ".fromInstantFilter";
        if (!Objects.isNull(filter.getEquals()))
            return new FilterType(fieldName, OperatorType.IS, filter.getEquals());

        Instant from = ObjectUtils.firstNonNull(filter.getGreaterThan(), filter.getGreaterThanOrEqual());
        Instant to = ObjectUtils.firstNonNull(filter.getLessThan(), filter.getLessThanOrEqual(), Instant.now());

        if (Objects.isNull(from))
            throw new RuntimeException(ctx + ": We can't perform a range operation without the initial part of the range");

        return new FilterType(fieldName, OperatorType.IS_BETWEEN, Arrays.asList(from, to));
    }
}
