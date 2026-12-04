package com.park.utmstack.service.util;

import com.park.utmstack.util.exceptions.ApiException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;

class PdfServiceTest {

    @Test
    void propagates408FromWebPdfWithControlledMessage() {
        String body = "{\"error\":true,\"message\":\"internal host 10.0.1.87 leaked\",\"details\":\"System info: ip: '10.0.1.87'\"}";
        RestTemplate failingRest = new RestTemplate() {
            @Override
            public <T> ResponseEntity<T> exchange(String url, HttpMethod method, HttpEntity<?> requestEntity, Class<T> responseType, Object... uriVariables) {
                throw HttpClientErrorException.create(
                        HttpStatus.REQUEST_TIMEOUT,
                        "Request Timeout",
                        HttpHeaders.EMPTY,
                        body.getBytes(StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8);
            }
        };

        PdfService service = new PdfService(failingRest);
        ApiException ex = assertThrows(ApiException.class, () ->
                service.downloadPdf("/dashboard/export-compliance/1105", "jwt-token", PdfService.PdfAccessTypes.PDF_TYPE_TOKEN.get()));

        assertEquals(HttpStatus.REQUEST_TIMEOUT, ex.getStatus());
        assertEquals("The report took too long to load.", ex.getMessage());
        assertFalse(ex.getMessage().contains("10.0.1.87"));
    }

    @Test
    void fallsBackToCleanMessageOnNonJson408Body() {
        RestTemplate failingRest = new RestTemplate() {
            @Override
            public <T> ResponseEntity<T> exchange(String url, HttpMethod method, HttpEntity<?> requestEntity, Class<T> responseType, Object... uriVariables) {
                throw HttpClientErrorException.create(
                        HttpStatus.REQUEST_TIMEOUT,
                        "Request Timeout",
                        HttpHeaders.EMPTY,
                        "<html>timeout</html>".getBytes(StandardCharsets.UTF_8),
                        StandardCharsets.UTF_8);
            }
        };

        PdfService service = new PdfService(failingRest);
        ApiException ex = assertThrows(ApiException.class, () ->
                service.downloadPdf("/dashboard/export-compliance/1105", "jwt-token", PdfService.PdfAccessTypes.PDF_TYPE_TOKEN.get()));

        assertEquals(HttpStatus.REQUEST_TIMEOUT, ex.getStatus());
        assertEquals("The report took too long to load.", ex.getMessage());
    }

    @Test
    void mapsResourceAccessExceptionToGatewayTimeout() {
        RestTemplate failingRest = new RestTemplate() {
            @Override
            public <T> ResponseEntity<T> exchange(String url, HttpMethod method, HttpEntity<?> requestEntity, Class<T> responseType, Object... uriVariables) {
                throw new ResourceAccessException("Read timed out");
            }
        };

        PdfService service = new PdfService(failingRest);
        ApiException ex = assertThrows(ApiException.class, () ->
                service.downloadPdf("/compliance/print-view", "jwt-token", PdfService.PdfAccessTypes.PDF_TYPE_TOKEN.get()));

        assertEquals(HttpStatus.GATEWAY_TIMEOUT, ex.getStatus());
    }
}
