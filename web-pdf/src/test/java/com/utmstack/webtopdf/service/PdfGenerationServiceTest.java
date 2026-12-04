package com.utmstack.webtopdf.service;

import com.utmstack.webtopdf.config.WebDriverConfig;
import org.junit.jupiter.api.Test;
import org.openqa.selenium.TimeoutException;
import org.openqa.selenium.WebDriver;

import java.lang.reflect.Proxy;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PdfGenerationServiceTest {

    private static WebDriver stubWebDriver() {
        return (WebDriver) Proxy.newProxyInstance(
                WebDriver.class.getClassLoader(),
                new Class<?>[]{WebDriver.class},
                (proxy, method, args) -> null);
    }

    @Test
    void defaultConstructorUsesSixtySecondTimeout() {
        PdfGenerationService service = new PdfGenerationService(new WebDriverConfig());
        assertEquals(Duration.ofSeconds(60), service.getReportWaitTimeout());
    }

    @Test
    void resolveWaitTimeoutClampsWithinSafeBounds() {
        assertEquals(Duration.ofSeconds(5), PdfGenerationService.resolveWaitTimeout(0));
        assertEquals(Duration.ofSeconds(5), PdfGenerationService.resolveWaitTimeout(-10));
        assertEquals(Duration.ofSeconds(5), PdfGenerationService.resolveWaitTimeout(3));
        assertEquals(Duration.ofSeconds(30), PdfGenerationService.resolveWaitTimeout(30));
        assertEquals(Duration.ofSeconds(60), PdfGenerationService.resolveWaitTimeout(60));
        assertEquals(Duration.ofSeconds(90), PdfGenerationService.resolveWaitTimeout(90));
        assertEquals(Duration.ofSeconds(90), PdfGenerationService.resolveWaitTimeout(300));
    }

    @Test
    void remainingWaitBudgetNeverReturnsNegative() {
        Instant now = Instant.parse("2026-12-04T18:00:00Z");
        assertEquals(Duration.ofSeconds(42),
                PdfGenerationService.remainingWaitBudget(now.plusSeconds(42), now));
        assertEquals(Duration.ZERO,
                PdfGenerationService.remainingWaitBudget(now, now));
        assertEquals(Duration.ZERO,
                PdfGenerationService.remainingWaitBudget(now.minusSeconds(5), now));
    }

    @Test
    void sanitizeLogMessageMasksTokensAndKeys() {
        String raw = "Command: [id, get {url=https://10.21.199.3?token=eyJabc.def.ghi&url=%2Fdashboard%2Fexport-compliance%2F1105}]";
        String sanitized = PdfGenerationService.sanitizeLogMessage(raw);
        assertFalse(sanitized.contains("eyJabc"));
        assertTrue(sanitized.contains("?token=***&url=%2Fdashboard%2Fexport-compliance%2F1105"));

        String rawKey = "url=https://10.21.199.3?key=supersecret123&url=%2Fcompliance";
        String sanitizedKey = PdfGenerationService.sanitizeLogMessage(rawKey);
        assertFalse(sanitizedKey.contains("supersecret123"));
        assertTrue(sanitizedKey.contains("?key=***&url=%2Fcompliance"));
    }

    @Test
    void waitForConditionSucceedsWithinSharedDeadline() {
        PdfGenerationService service = new PdfGenerationService(new WebDriverConfig(), 15);
        AtomicInteger polls = new AtomicInteger();

        Boolean result = service.waitForCondition(
                stubWebDriver(),
                Instant.now().plusSeconds(5),
                driver -> polls.incrementAndGet() >= 2 ? Boolean.TRUE : null,
                ".report-loaded");

        assertEquals(Boolean.TRUE, result);
        assertTrue(polls.get() >= 2);
    }

    @Test
    void waitForConditionThrowsImmediatelyWhenBudgetExhausted() {
        PdfGenerationService service = new PdfGenerationService(new WebDriverConfig(), 60);

        TimeoutException ex = assertThrows(TimeoutException.class, () ->
                service.waitForCondition(
                        stubWebDriver(),
                        Instant.now().minusSeconds(1),
                        driver -> Boolean.TRUE,
                        ".report-loaded"));

        assertTrue(ex.getMessage().contains(".report-loaded"));
        assertTrue(ex.getMessage().contains("60s"));
    }
}
