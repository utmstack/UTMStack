package com.park.utmstack.service.elasticsearch;

import com.park.utmstack.util.UnicodeReplacer;
import com.utmstack.opensearch_connector.exceptions.OpenSearchException;
import org.junit.jupiter.api.Test;
import org.opensearch.client.opensearch._types.BulkIndexByScrollFailure;
import org.opensearch.client.opensearch._types.ErrorCause;
import org.opensearch.client.opensearch.core.UpdateByQueryResponse;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class ElasticsearchServiceUpdateByQueryTest {

    private static UpdateByQueryResponse response(long updated, long conflicts, List<BulkIndexByScrollFailure> failures) {
        UpdateByQueryResponse.Builder b = new UpdateByQueryResponse.Builder()
                .updated(updated)
                .versionConflicts(conflicts)
                .failures(failures);
        return b.build();
    }

    @Test
    void retriesTransientVersionConflictAndSucceeds() throws Exception {
        AtomicInteger attempts = new AtomicInteger();
        UpdateByQueryResponse res = ElasticsearchService.executeUpdateByQueryWithRetry(() -> {
            if (attempts.incrementAndGet() == 1) {
                return response(0L, 1L, List.of());
            }
            return response(1L, 0L, List.of());
        }, ms -> {});

        assertEquals(2, attempts.get());
        assertEquals(1L, res.updated());
    }

    @Test
    void retriesTransientVersionConflictExceptionAndSucceeds() throws Exception {
        AtomicInteger attempts = new AtomicInteger();
        UpdateByQueryResponse res = ElasticsearchService.executeUpdateByQueryWithRetry(() -> {
            if (attempts.incrementAndGet() == 1) {
                throw new OpenSearchException("version_conflict_engine_exception");
            }
            return response(1L, 0L, List.of());
        }, ms -> {});

        assertEquals(2, attempts.get());
        assertEquals(1L, res.updated());
    }

    @Test
    void throwsWhenVersionConflictsPersist() {
        AtomicInteger attempts = new AtomicInteger();
        OpenSearchException ex = assertThrows(OpenSearchException.class, () ->
                ElasticsearchService.executeUpdateByQueryWithRetry(() -> {
                    attempts.incrementAndGet();
                    return response(0L, 2L, List.of());
                }, ms -> {}));

        assertEquals(3, attempts.get());
        assertTrue(ex.getMessage().contains("version_conflicts=2"));
    }

    @Test
    void throwsOnOpenSearchFailuresInHttp200Response() {
        BulkIndexByScrollFailure failure = new BulkIndexByScrollFailure.Builder()
                .index("v11-alert-2026-12-14")
                .type("_doc")
                .id("alert-1")
                .status(400)
                .cause(new ErrorCause.Builder().type("script_exception").reason("compile error").build())
                .build();

        OpenSearchException ex = assertThrows(OpenSearchException.class, () ->
                ElasticsearchService.executeUpdateByQueryWithRetry(
                        () -> response(0L, 0L, List.of(failure)),
                        ms -> {}));

        assertTrue(ex.getMessage().contains("failures=1"));
        assertTrue(ex.getMessage().contains("compile error"));
    }

    @Test
    void unicodeReplacerPreservesAsciiEscapesAndHandlesDollarAndBackslash() {
        // Non-ASCII unicode (em-dash, accented e) is decoded safely.
        assertEquals("café — alert", UnicodeReplacer.replaceUnicode("caf\\u00e9 \\u2014 alert"));
        // ASCII escapes (quote, backslash, dollar, newline) stay escaped and never throw.
        assertEquals("\\u0022\\u0024\\u005c\\u000a",
                UnicodeReplacer.replaceUnicode("\\u0022\\u0024\\u005c\\u000a"));
        assertNull(UnicodeReplacer.replaceUnicode(null));
    }
}
