package com.park.utmstack.web.rest;

import com.park.utmstack.config.Constants;
import com.park.utmstack.domain.UtmConfigurationParameter;
import com.park.utmstack.domain.application_events.enums.ApplicationEventType;
import com.park.utmstack.service.UtmConfigurationParameterQueryService;
import com.park.utmstack.service.UtmConfigurationParameterService;
import com.park.utmstack.service.UtmStackService;
import com.park.utmstack.service.application_events.ApplicationEventService;
import com.park.utmstack.service.dto.UtmConfigurationParameterCriteria;
import com.park.utmstack.service.mail_config.MailConfigService;
import com.park.utmstack.service.validators.allowlist.ThreatIntelAllowlistValidator;
import com.park.utmstack.service.validators.email.EmailValidatorService;
import com.park.utmstack.util.ResponseUtil;
import com.park.utmstack.util.exceptions.UtmMailException;
import com.park.utmstack.web.rest.util.PaginationUtil;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springdoc.core.annotations.ParameterObject;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.util.Assert;
import org.springframework.util.StringUtils;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.validation.Errors;
import org.springframework.web.bind.annotation.*;

import jakarta.mail.MessagingException;
import jakarta.validation.Valid;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * REST controller for managing UtmConfigurationParameter.
 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api")
public class UtmConfigurationParameterResource {

    private final Logger log = LoggerFactory.getLogger(UtmConfigurationParameterResource.class);

    private static final String CLASSNAME = "UtmConfigurationParameterResource";

    private final UtmConfigurationParameterService utmConfigurationParameterService;
    private final UtmConfigurationParameterQueryService utmConfigurationParameterQueryService;
    private final ApplicationEventService applicationEventService;
    private final EmailValidatorService emailValidatorService;
    private final MailConfigService mailConfigService;
    private final UtmStackService utmStackService;

    /**
     * PUT  /utm-configuration-parameters : Updates an existing utmConfigurationParameter.
     *
     * @param parameters the utmConfigurationParameter to update
     * @return the ResponseEntity with status 200 (OK) and with body the updated utmConfigurationParameter,
     * or with status 400 (Bad Request) if the utmConfigurationParameter is not valid,
     * or with status 500 (Internal Server Error) if the utmConfigurationParameter couldn't be updated
     */
    @PutMapping("/utm-configuration-parameters")
    public ResponseEntity<Void> updateConfigurationParameters(@Valid @RequestBody List<UtmConfigurationParameter> parameters) {
        final String ctx = CLASSNAME + ".updateUtmConfigurationParameter";
        try {
            Assert.notEmpty(parameters, "There isn't any parameter to update");
            List<UtmConfigurationParameter> toUpdate = new ArrayList<>(parameters.size());
            for (UtmConfigurationParameter parameter : parameters) {
                UtmConfigurationParameter target = parameter;
                if (parameter.getId() != null) {
                    Optional<UtmConfigurationParameter> existing = utmConfigurationParameterService.findOne(parameter.getId());
                    if (existing.isPresent()) {
                        target = existing.get();
                        target.setConfParamValue(parameter.getConfParamValue());
                    }
                }

                if ("utmstack.tw.allowlist".equals(target.getConfParamShort())
                        || "allowlist".equalsIgnoreCase(target.getConfParamDatatype())) {
                    target.setConfParamValue(
                        ThreatIntelAllowlistValidator.validateAndNormalize(target.getConfParamValue())
                    );
                }

                Errors errors = new BeanPropertyBindingResult(target, "utmConfigurationParameter");

                if (StringUtils.hasText(target.getConfParamRegexp())) {
                    emailValidatorService.validate(target, errors);
                }

                if (errors.hasErrors()) {
                    String msg = String.format("Validation failed for field %s.", target.getConfParamShort());
                    log.error(msg);
                    applicationEventService.createEvent(msg, ApplicationEventType.ERROR);
                    return ResponseUtil.buildBadRequestResponse(msg);
                }

                if ("email_list".equalsIgnoreCase(target.getConfParamDatatype())) {
                    target.setConfParamValue(EmailValidatorService.normalizeEmailList(target.getConfParamValue()));
                }

                toUpdate.add(target);
            }
            utmConfigurationParameterService.saveAll(toUpdate);
            return ResponseEntity.ok().build();
        } catch (UtmMailException e) {
            String msg = ctx + ": " + e.getMessage();
            log.error(msg);
            applicationEventService.createEvent(msg, ApplicationEventType.ERROR);
            return ResponseUtil.buildPreconditionFailedResponse(msg);
        } catch (IllegalArgumentException e) {
            String msg = ctx + ": " + e.getMessage();
            log.error(msg);
            applicationEventService.createEvent(msg, ApplicationEventType.ERROR);
            return ResponseUtil.buildBadRequestResponse(msg);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            log.error(msg);
            applicationEventService.createEvent(msg, ApplicationEventType.ERROR);
            return ResponseUtil.buildInternalServerErrorResponse(msg);
        }
    }

    /**
     * GET  /utm-configuration-parameters : get all the utmConfigurationParameters.
     *
     * @param pageable the pagination information
     * @param criteria the criterias which the requested entities should match
     * @return the ResponseEntity with status 200 (OK) and the list of utmConfigurationParameters in body
     */
    @GetMapping("/utm-configuration-parameters")
    public ResponseEntity<List<UtmConfigurationParameter>> getAllUtmConfigurationParameters(@ParameterObject UtmConfigurationParameterCriteria criteria,
                                                                                            @ParameterObject Pageable pageable) {
        log.debug("REST request to get UtmConfigurationParameters by criteria: {}", criteria);
        Page<UtmConfigurationParameter> page = utmConfigurationParameterQueryService.findByCriteria(criteria, pageable);
        HttpHeaders headers = PaginationUtil.generatePaginationHttpHeaders(page, "/api/utm-configuration-parameters");
        page.getContent().forEach(this::maskSensitive);
        return ResponseEntity.ok().headers(headers).body(page.getContent());
    }

    /**
     * GET  /utm-configuration-parameters/:id : get the "id" utmConfigurationParameter.
     *
     * @param id the id of the utmConfigurationParameter to retrieve
     * @return the ResponseEntity with status 200 (OK) and with body the utmConfigurationParameter, or with status 404 (Not Found)
     */
    @GetMapping("/utm-configuration-parameters/{id}")
    public ResponseEntity<UtmConfigurationParameter> getUtmConfigurationParameter(@PathVariable Long id) {
        log.debug("REST request to get UtmConfigurationParameter : {}", id);
        Optional<UtmConfigurationParameter> utmConfigurationParameter = utmConfigurationParameterService.findOne(id);
        utmConfigurationParameter.ifPresent(this::maskSensitive);
        return tech.jhipster.web.util.ResponseUtil.wrapOrNotFound(utmConfigurationParameter);
    }

    private void maskSensitive(UtmConfigurationParameter p) {
        if (Constants.CONF_TYPE_PASSWORD.equalsIgnoreCase(p.getConfParamDatatype())
                && StringUtils.hasText(p.getConfParamValue())) {
            p.setConfParamValue(Constants.MASKED_VALUE);
        }
    }

    @PostMapping ("/checkEmailConfiguration")
    public ResponseEntity<Void> checkEmailConfiguration(@Valid @RequestBody List<UtmConfigurationParameter> parameters) {
        final String ctx = CLASSNAME + ".checkEmailConfiguration";
        try {
            utmStackService.checkEmailConfiguration(this.mailConfigService.getMailConfigFromParameters(parameters));
            return ResponseEntity.ok().build();
        } catch (MessagingException e) {
            String msg = ctx + ": " + e.getLocalizedMessage();
            log.error(msg);
            applicationEventService.createEvent(msg, ApplicationEventType.ERROR);
            return ResponseUtil.buildBadRequestResponse("Check failed with this configuration, review your configuration, save changes and try again");
        } catch (Exception e) {
            String msg = ctx + ": " + e.getLocalizedMessage();
            log.error(msg);
            applicationEventService.createEvent(msg, ApplicationEventType.ERROR);
            return ResponseUtil.buildErrorResponse(HttpStatus.INTERNAL_SERVER_ERROR, msg);
        }
    }
}
