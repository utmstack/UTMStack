package com.utmstack.webtopdf.service;

import com.utmstack.webtopdf.config.WebDriverConfig;
import com.utmstack.webtopdf.config.enums.AccessType;
import lombok.extern.slf4j.Slf4j;
import org.openqa.selenium.*;
import org.openqa.selenium.print.PageMargin;
import org.openqa.selenium.print.PageSize;
import org.openqa.selenium.print.PrintOptions;
import org.openqa.selenium.support.ui.ExpectedCondition;
import org.openqa.selenium.support.ui.ExpectedConditions;
import org.openqa.selenium.support.ui.WebDriverWait;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.regex.Pattern;

@Service
@Slf4j
public class PdfGenerationService {

    static final long DEFAULT_REPORT_WAIT_TIMEOUT_SECONDS = 60L;
    static final long MIN_REPORT_WAIT_TIMEOUT_SECONDS = 5L;
    static final long MAX_REPORT_WAIT_TIMEOUT_SECONDS = 90L;

    private static final Pattern SENSITIVE_QUERY_PARAM =
            Pattern.compile("(?i)([?&](?!url=)[^=&\\s\\]}]+=)[^&\\s\\]}]+");

    private final PrintOptions printOptions;
    private final WebDriverConfig webDriverConfig;
    private final Duration reportWaitTimeout;

    public PdfGenerationService(WebDriverConfig webDriverConfig) {
        this(webDriverConfig, DEFAULT_REPORT_WAIT_TIMEOUT_SECONDS);
    }

    @Autowired
    public PdfGenerationService(
            WebDriverConfig webDriverConfig,
            @Value("${pdf.report.wait.timeout.seconds:60}") long reportWaitTimeoutSeconds) {

        printOptions = new PrintOptions();
        printOptions.setPageMargin(new PageMargin(0, 0, 0, 0));
        printOptions.setPageSize(new PageSize(29.7, 21));

        this.webDriverConfig = webDriverConfig;
        this.reportWaitTimeout = resolveWaitTimeout(reportWaitTimeoutSeconds);
    }

    Duration getReportWaitTimeout() {
        return reportWaitTimeout;
    }

    static Duration resolveWaitTimeout(long configuredSeconds) {
        long clamped = Math.max(
                MIN_REPORT_WAIT_TIMEOUT_SECONDS,
                Math.min(MAX_REPORT_WAIT_TIMEOUT_SECONDS, configuredSeconds));
        return Duration.ofSeconds(clamped);
    }

    static Duration remainingWaitBudget(Instant deadline, Instant now) {
        Duration remaining = Duration.between(now, deadline);
        return remaining.isNegative() ? Duration.ZERO : remaining;
    }

    static String sanitizeLogMessage(String message) {
        if (message == null) {
            return "";
        }
        return SENSITIVE_QUERY_PARAM.matcher(message).replaceAll("$1***");
    }

    <T> T waitForCondition(WebDriver webDriver, Instant deadline, ExpectedCondition<T> condition, String stage) {
        Duration remaining = remainingWaitBudget(deadline, Instant.now());
        if (remaining.isZero() || remaining.isNegative()) {
            throw new TimeoutException(
                    "Timed out waiting for " + stage + " after " + reportWaitTimeout.getSeconds() + "s");
        }
        return new WebDriverWait(webDriver, remaining).until(condition);
    }

    public byte[] generatePdf(String url, String route, String accessKey, AccessType accessType) {

        String reportUrl = String.format("%s%s", url, accessType.buildUrlPart(accessKey, route));
        WebDriver webDriver = webDriverConfig.createWebDriver();

        try {
            webDriver.get(reportUrl);

            // Share a single bounded wait budget across Angular bootstrap and
            // OpenSearch-backed chart rendering so cold 30-day compliance queries
            // do not fail at 5s while still finishing well inside backend's 120s
            // pdfRestTemplate read timeout.
            Instant deadline = Instant.now().plus(reportWaitTimeout);

            waitForCondition(webDriver, deadline,
                    ExpectedConditions.presenceOfElementLocated(By.cssSelector("app-root")),
                    "app-root");
            waitForCondition(webDriver, deadline,
                    ExpectedConditions.invisibilityOfElementLocated(By.id("app-loading")),
                    "app-loading to hide");
            waitForCondition(webDriver, deadline,
                    ExpectedConditions.presenceOfElementLocated(By.cssSelector(".report-loaded")),
                    ".report-loaded");

            Thread.sleep(1000);

            Pdf print = ((PrintsPage) webDriver).print(printOptions);
            return OutputType.BYTES.convertFromBase64Png(print.getContent());

        } catch (TimeoutException e) {
            log.error("Timeout waiting for report to load (budget={}s): {}",
                    reportWaitTimeout.getSeconds(), sanitizeLogMessage(e.getMessage()));
            throw new TimeoutException("The report took too long to load.");

        } catch (NoSuchElementException e) {
            log.error("Required element not found: {}", sanitizeLogMessage(e.getMessage()));
            throw new NoSuchElementException("A required element was not found while generating the PDF.");

        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            log.error("Interrupted while waiting to print PDF: {}", e.getMessage());
            throw new RuntimeException("Interrupted while generating the PDF.");

        } catch (Exception e) {
            log.error("Unexpected error generating PDF: {}", sanitizeLogMessage(e.getMessage()), e);
            throw new RuntimeException("Unexpected error generating the PDF.");

        } finally {
            try {
                webDriver.quit();
            } catch (Exception ex) {
                log.warn("Error closing WebDriver: {}", ex.getMessage());
            }
        }
    }

}
