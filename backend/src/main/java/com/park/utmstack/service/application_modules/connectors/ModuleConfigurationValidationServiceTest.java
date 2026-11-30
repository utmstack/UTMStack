package com.park.utmstack.service.application_modules.connectors;

import com.park.utmstack.config.Constants;
import com.park.utmstack.config.RestTemplateConfiguration;
import com.park.utmstack.domain.application_modules.UtmModuleGroupConfiguration;
import com.park.utmstack.service.dto.application_modules.GroupConfigurationDTO;
import com.park.utmstack.service.dto.application_modules.UtmModuleGroupConfDTO;
import com.park.utmstack.service.dto.application_modules.UtmModuleGroupConfWrapperDTO;
import com.park.utmstack.service.web_clients.rest_template.RestTemplateService;
import com.park.utmstack.util.exceptions.ApiException;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Regression test for Spring Boot 4 / Jackson 3 RestTemplate deserialization in
 * {@link ModuleConfigurationValidationService}. Uses a real {@link RestTemplate}
 * from {@link RestTemplateConfiguration#rawRestTemplate()} against a local
 * {@link HttpServer} so Jackson 3 message-converter binding is exercised end-to-end.
 */
class ModuleConfigurationValidationServiceTest {

    private HttpServer server;
    private String baseUrl;
    private final AtomicInteger statusCode = new AtomicInteger(200);
    private final AtomicReference<String> responseBody = new AtomicReference<>("{\"status\":\"ok\"}");
    private final AtomicReference<String> receivedQuery = new AtomicReference<>();
    private final AtomicReference<String> receivedInternalKey = new AtomicReference<>();
    private final AtomicReference<String> receivedBody = new AtomicReference<>();

    private ModuleConfigurationValidationService service;

    @BeforeEach
    void setUp() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/v1/modules-config/validate", exchange -> {
            receivedQuery.set(exchange.getRequestURI().getQuery());
            receivedInternalKey.set(exchange.getRequestHeaders().getFirst(Constants.EVENT_PROCESSOR_INTERNAL_KEY_HEADER));
            receivedBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));

            byte[] bytes = responseBody.get().getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(statusCode.get(), bytes.length);
            try (OutputStream os = exchange.getResponseBody()) {
                os.write(bytes);
            }
        });
        server.start();
        baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();

        RestTemplateConfiguration config = new RestTemplateConfiguration();
        RestTemplate rawRestTemplate = config.rawRestTemplate();
        RestTemplateService restTemplateService = new RestTemplateService(rawRestTemplate, rawRestTemplate, rawRestTemplate);
        service = new ModuleConfigurationValidationService(restTemplateService);
    }

    @AfterEach
    void tearDown() {
        if (server != null) {
            server.stop(0);
        }
    }

    private UtmModuleGroupConfWrapperDTO sampleWrapper() {
        return new UtmModuleGroupConfWrapperDTO(List.of(
                new UtmModuleGroupConfDTO("TEXT", "TENANT_ID", "00000000-0000-0000-0000-000000000000"),
                new UtmModuleGroupConfDTO("PASSWORD", "CLIENT_SECRET", "encrypted-secret")
        ));
    }

    @Test
    void returnsTrueOnValidModuleConfigurationResponse() {
        statusCode.set(200);
        responseBody.set("{\"status\":\"ok\"}");

        boolean valid = service.validateModuleConfiguration(baseUrl, "test-internal-key", "O365", sampleWrapper());

        assertTrue(valid);
        assertEquals("nameShort=O365", receivedQuery.get());
        assertEquals("test-internal-key", receivedInternalKey.get());
        assertTrue(receivedBody.get().contains("\"TENANT_ID\""));
    }

    @Test
    void throwsBadRequestApiExceptionOnProviderErrorMessage() {
        statusCode.set(400);
        responseBody.set("{\"error\":\"AADSTS700016: Application not found in directory\"}");

        ApiException ex = assertThrows(ApiException.class, () ->
                service.validateModuleConfiguration(baseUrl, "test-internal-key", "O365", sampleWrapper()));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("AADSTS700016: Application not found in directory", ex.getMessage());
    }

    @Test
    void throwsUnauthorizedApiExceptionOnStructuredMetaError() {
        // plugins/modules-config/handlers.go returns HTTP 400 with {"error": "...{\"meta\":...}"}
        // for all provider validation errors; ModuleConfigurationValidationService promotes
        // structured CrowdStrike-style meta errors to 401 UNAUTHORIZED.
        statusCode.set(400);
        responseBody.set("{\"error\":\"provider failed: {\\\"meta\\\":{\\\"trace_id\\\":\\\"tr-987\\\"},\\\"errors\\\":[{\\\"message\\\":\\\"invalid client credentials\\\"}]}\"}");

        ApiException ex = assertThrows(ApiException.class, () ->
                service.validateModuleConfiguration(baseUrl, "test-internal-key", "CROWDSTRIKE", sampleWrapper()));

        assertEquals(HttpStatus.UNAUTHORIZED, ex.getStatus());
        assertEquals("External provider validation failed: invalid client credentials (traceId=tr-987)", ex.getMessage());
    }

    @Test
    void handlesNonStringErrorNodeWithoutThrowingJsonNodeException() {
        statusCode.set(400);
        responseBody.set("{\"error\":{\"code\":\"INVALID_CONFIG\"}}");

        ApiException ex = assertThrows(ApiException.class, () ->
                service.validateModuleConfiguration(baseUrl, "test-internal-key", "AWS_IAM_USER", sampleWrapper()));

        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatus());
        assertEquals("{\"code\":\"INVALID_CONFIG\"}", ex.getMessage());
    }

    @Test
    void throwsInternalServerErrorOnUnexpectedEmptyJsonBody() {
        statusCode.set(500);
        responseBody.set("{}");

        ApiException ex = assertThrows(ApiException.class, () ->
                service.validateModuleConfiguration(baseUrl, "test-internal-key", "O365", sampleWrapper()));

        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, ex.getStatus());
        assertTrue(ex.getMessage().contains("Unexpected response validating module O365"));
    }

    @Test
    void groupConfigurationDtoDeserializesCleanlyUnderJackson3() {
        JsonMapper mapper = JsonMapper.builder().build();
        String payload = "{\"moduleId\":42,\"keys\":[{\"id\":1,\"groupId\":7,\"confKey\":\"TENANT_ID\",\"confValue\":\"abc\",\"confDataType\":\"TEXT\",\"confRequired\":true,\"confOptions\":\"\",\"confVisibility\":\"VISIBLE\"}]}";

        GroupConfigurationDTO dto = mapper.readValue(payload, GroupConfigurationDTO.class);

        assertEquals(42L, dto.getModuleId());
        assertNotNull(dto.getKeys());
        assertEquals(1, dto.getKeys().size());
        UtmModuleGroupConfiguration cfg = dto.getKeys().get(0);
        assertEquals("TENANT_ID", cfg.getConfKey());
        assertEquals("abc", cfg.getConfValue());
    }
}
