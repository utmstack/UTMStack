package com.park.utmstack.service.util;

import com.park.utmstack.config.Constants;
import com.park.utmstack.service.dto.web_pdf.PdfServiceResponse;
import com.park.utmstack.util.exceptions.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.client.HttpStatusCodeException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;
import org.springframework.web.util.UriComponentsBuilder;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

import java.util.Set;

/**
 * Service Implementation for PDF generation.
 */
@Service
@Transactional
public class PdfService {
    private final Logger log = LoggerFactory.getLogger(PdfService.class);
    private static final String CLASSNAME = "PdfService";
    private static final JsonMapper ERROR_BODY_MAPPER = JsonMapper.builder()
            .disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .build();
    private final RestTemplate pdfRestTemplate;

    public PdfService(@Qualifier("pdfRestTemplate") RestTemplate pdfRestTemplate) {
        this.pdfRestTemplate = pdfRestTemplate;
    }


    /**
     * Path prefixes allowed for PDF generation. The frontend only ever requests
     * print/export views of its own application; anything else is rejected so the
     * url parameter cannot be used to make the PDF service render arbitrary
     * pages (SSRF via the headless browser).
     */
    private static final Set<String> ALLOWED_PDF_PATH_PREFIXES = Set.of(
            "/dashboard",
            "/compliance",
            "/data/alert/detail"
    );

    public PdfServiceResponse downloadPdf(String url, String accessKey, String accessType) {
        final String ctx = CLASSNAME + ".getPdf";

        validatePdfUrl(url);

        String urlService = UriComponentsBuilder.fromUriString(Constants.PDF_SERVICE_URL)
                .queryParam("baseUrl", Constants.FRONT_BASE_URL)
                .queryParam("url", url)
                .queryParam("accessKey", accessKey)
                .queryParam("accessType", accessType)
                .build().toUriString();
        try {
            // The accessKey is required by web-pdf for the headless browser session;
            // mask it so the secret does not appear in logs.
            log.info("Requesting PDF creation to URL : {}", urlService.replaceAll("(?i)accessKey=[^&]+", "accessKey=***"));
            HttpHeaders headers = new HttpHeaders();
            headers.add("Content-Type", "application/json");
            headers.add("Accept", "*/*");
            // web-pdf gates /generate-pdf on the deployment internal key (C3
            // hardening). The backend already carries INTERNAL_KEY in its env.
            headers.add("X-Utm-Internal-Key", System.getenv("INTERNAL_KEY") == null ? "" : System.getenv("INTERNAL_KEY"));
            ResponseEntity<PdfServiceResponse> rs =
                    pdfRestTemplate.exchange(urlService, HttpMethod.GET, new HttpEntity<>(headers), PdfServiceResponse.class);

            if (!rs.getStatusCode().is2xxSuccessful()) {
                PdfServiceResponse errorBody = rs.getBody();

                String message = (errorBody != null && errorBody.getMessage() != null)
                        ? errorBody.getMessage()
                        : "Unknown error returned from PDF service";

                // Spring 6: ResponseEntity.getStatusCode() returns HttpStatusCode; ApiException
                // stores HttpStatus, so convert via the int code.
                throw new ApiException(message, HttpStatus.valueOf(rs.getStatusCode().value()));
            }

            PdfServiceResponse body = rs.getBody();

            if (body == null || body.getPdfBytes() == null || body.getPdfBytes().length == 0) {
                log.error("{}: No data returned from PDF service", ctx);

                PdfServiceResponse error = new PdfServiceResponse();
                error.setError(true);
                error.setMessage("No data returned from PDF service");
                return error;
            }

            return body;

        } catch (ApiException e) {
            throw e;
        } catch (HttpStatusCodeException e) {
            HttpStatus status = HttpStatus.resolve(e.getStatusCode().value());
            if (status == null) {
                status = HttpStatus.INTERNAL_SERVER_ERROR;
            }
            String message = extractErrorMessage(e.getResponseBodyAsString(), status);
            log.error("{}: PDF service returned HTTP {}: {}", ctx, status.value(), message);
            throw new ApiException(message, status);
        } catch (ResourceAccessException e) {
            // The PDF service did not answer within the read timeout (issue
            // #2934). Fail fast with a clear message so the UI can close its
            // spinner and show an error instead of hanging.
            log.error("{}: Timed out waiting for the PDF service: {}", ctx, e.getMessage());
            throw new ApiException("PDF generation timed out. The report may be too large; try a narrower time range.", HttpStatus.GATEWAY_TIMEOUT);
        } catch (Exception e){
            log.error("{}: Exception occurred while requesting PDF service: {}", ctx, e.getMessage());
            throw new ApiException(e.getMessage(), HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    static String extractErrorMessage(String responseBody, HttpStatus status) {
        if (StringUtils.hasText(responseBody)) {
            try {
                PdfServiceResponse parsed = ERROR_BODY_MAPPER.readValue(responseBody, PdfServiceResponse.class);
                if (parsed != null && StringUtils.hasText(parsed.getMessage())) {
                    return parsed.getMessage();
                }
            } catch (Exception ignored) {
                // Non-JSON error response; fall back to a concise status-based message below.
            }
        }
        if (status == HttpStatus.REQUEST_TIMEOUT) {
            return "The report took too long to load.";
        }
        return "PDF service returned HTTP " + status.value();
    }

    /**
     * The url must be a relative path into the UTMStack frontend. The frontend
     * always sends its own Angular routes (e.g. {@code /dashboard/overview},
     * {@code /compliance/print-view}); the headless browser in the web-pdf
     * service loads them client-side against the fixed frontend origin.
     *
     * <p>Anything that is not a plain relative route — an absolute URL
     * ({@code http://...}), a protocol-relative target ({@code //host}), or a
     * non-http scheme ({@code javascript:}, {@code file:}, {@code data:}) — is
     * rejected, because it would make the headless browser leave the frontend
     * and fetch an arbitrary (potentially internal) URL (SSRF,
     * CVE-2026-82044). As defense in depth, the route must also fall under one
     * of the known print/export prefixes.
     */
    private void validatePdfUrl(String url) {
        final String ctx = CLASSNAME + ".validatePdfUrl";

        if (!StringUtils.hasText(url)) {
            throw new ApiException("PDF report url is required", HttpStatus.BAD_REQUEST);
        }

        String candidate = url.trim().replace('\\', '/');

        if (candidate.contains("://") || candidate.startsWith("//") || !candidate.startsWith("/")) {
            log.warn("{}: Rejected non-relative PDF url: {}", ctx, candidate);
            throw new ApiException("PDF report url must be a relative path on the UTMStack frontend", HttpStatus.BAD_REQUEST);
        }

        String lowerPath = candidate.toLowerCase();
        if (!ALLOWED_PDF_PATH_PREFIXES.stream().anyMatch(p -> lowerPath.equals(p) || lowerPath.startsWith(p + "/"))) {
            log.warn("{}: Rejected PDF url outside allowed route prefixes: {}", ctx, candidate);
            throw new ApiException("PDF report url is not allowed", HttpStatus.BAD_REQUEST);
        }
    }


    /**
     * Enum used to define type of access used when accessing the PDF microservice
     * */
    public enum PdfAccessTypes {
        PDF_TYPE_INTERNAL("Utm_Internal_Key"),
        PDF_TYPE_TOKEN("Utm_Token");

        private String type;
        PdfAccessTypes (String type) {
            this.type = type;
        }
        public String get() {
            return this.type;
        }
    }
}
