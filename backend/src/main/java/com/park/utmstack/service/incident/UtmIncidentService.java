package com.park.utmstack.service.incident;

import com.park.utmstack.config.Constants;
import com.park.utmstack.domain.application_events.enums.ApplicationEventType;
import com.park.utmstack.domain.incident.UtmIncident;
import com.park.utmstack.domain.incident.UtmIncidentAlert;
import com.park.utmstack.domain.incident.enums.IncidentHistoryActionEnum;
import com.park.utmstack.domain.incident.enums.IncidentStatusEnum;
import com.park.utmstack.domain.shared_types.alert.UtmAlert;
import com.park.utmstack.repository.incident.UtmIncidentRepository;
import com.park.utmstack.service.MailService;
import com.park.utmstack.service.UserService;
import com.park.utmstack.service.UtmAlertService;
import com.park.utmstack.service.application_events.ApplicationEventService;
import com.park.utmstack.service.dto.incident.AddToIncidentDTO;
import com.park.utmstack.service.dto.incident.AlertIncidentStatusChangeDTO;
import com.park.utmstack.service.dto.incident.NewIncidentDTO;
import com.park.utmstack.service.dto.incident.RelatedIncidentAlertsDTO;
import com.park.utmstack.service.incident.util.ResolveIncidentStatus;
import com.park.utmstack.service.validators.email.EmailValidatorService;
import com.park.utmstack.util.exceptions.IncidentAlertConflictException;
import com.park.utmstack.util.exceptions.NoAlertsProvidedException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.CollectionUtils;

import jakarta.validation.Valid;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Service Implementation for managing UtmIncident.
 */
@Service
@Transactional
public class UtmIncidentService {


    private final String CLASSNAME = "UtmIncidentService";
    private final Logger log = LoggerFactory.getLogger(UtmIncidentService.class);

    private final UtmIncidentRepository utmIncidentRepository;
    private final UtmIncidentAlertService utmIncidentAlertService;

    private final UtmIncidentHistoryService utmIncidentHistoryService;

    private final UtmAlertService utmAlertService;

    private final ApplicationEventService eventService;

    private final MailService mailService;

    public UtmIncidentService(UtmIncidentRepository utmIncidentRepository,
                              UtmIncidentAlertService utmIncidentAlertService,
                              UtmIncidentHistoryService utmIncidentHistoryService,
                              UserService userService, UtmAlertService utmAlertService,
                              ApplicationEventService eventService, MailService mailService) {
        this.utmIncidentRepository = utmIncidentRepository;
        this.utmIncidentAlertService = utmIncidentAlertService;
        this.utmIncidentHistoryService = utmIncidentHistoryService;
        this.utmAlertService = utmAlertService;
        this.eventService = eventService;
        this.mailService = mailService;
    }

    /**
     * Save a utmIncident.
     *
     * @param utmIncident the entity to save
     * @return the persisted entity
     */
    public UtmIncident save(UtmIncident utmIncident) {
        final String ctx = ".save";
        try {
            return utmIncidentRepository.save(utmIncident);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }

    /**
     * Save a utmIncident.
     *
     * @param utmIncident the entity to save
     * @return the persisted entity
     */
    public UtmIncident changeStatus(UtmIncident utmIncident) {
        final String ctx = ".changeStatus";
        try {
            log.debug("Request to save UtmIncident : {}", utmIncident);
            String oldIncident = ResolveIncidentStatus.incidentLabel(utmIncidentRepository.
                    findById(utmIncident.getId())
                    .orElseThrow(() -> new RuntimeException("Incident not found")));

            UtmIncident incident = utmIncidentRepository.save(utmIncident);
            List<UtmIncidentAlert> alerts = utmIncidentAlertService.findAllByIncidentId(incident.getId());

            if (!CollectionUtils.isEmpty(alerts)) {
                List<String> alertIds = alerts.stream().map(UtmIncidentAlert::getAlertId).collect(Collectors.toList());

                AlertIncidentStatusChangeDTO alertIncidentStatusChangeDTO = new AlertIncidentStatusChangeDTO();
                alertIncidentStatusChangeDTO.setAlertIds(alertIds);
                alertIncidentStatusChangeDTO.setIncidentId(incident.getId());
                alertIncidentStatusChangeDTO.setStatus(utmIncident.getIncidentStatus().getValue());
                utmIncidentAlertService.updateAlertStatusByAlertId(alertIncidentStatusChangeDTO);

                utmAlertService.updateStatus(alertIds, ResolveIncidentStatus.getAlertStatus(utmIncident), utmIncident.getIncidentSolution());

            }

            String msg = String.format("Incident status changed from %s to %s ", oldIncident, ResolveIncidentStatus.incidentLabel(utmIncident));
            if (incident.getIncidentStatus().equals(IncidentStatusEnum.COMPLETED)) {
                msg += (" with solution: " + incident.getIncidentSolution());
            }

            utmIncidentHistoryService.createHistory(IncidentHistoryActionEnum.INCIDENT_STATUS_CHANGE, incident.getId(), "Alert change status", msg);

            return incident;
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }

    /**
     * Save a utmIncident.
     *
     * @param newIncidentDTO the entity to save
     * @return the persisted entity
     */
    public UtmIncident createIncident(NewIncidentDTO newIncidentDTO) {
        final String ctx = CLASSNAME + ".createIncident";

        validateAlertsExistOnOpenSearch(newIncidentDTO.getAlertList(), ctx);
        validateAlertsNotAlreadyLinked(newIncidentDTO.getAlertList(), ctx);

        UtmIncident utmIncident = new UtmIncident();
        utmIncident.setIncidentName(newIncidentDTO.getIncidentName());
        utmIncident.setIncidentDescription(newIncidentDTO.getIncidentDescription());
        utmIncident.setIncidentStatus(IncidentStatusEnum.OPEN);
        Integer severity = newIncidentDTO.getAlertList().stream()
                .mapToInt(RelatedIncidentAlertsDTO::getAlertSeverity).max().orElse(0);
        utmIncident.setIncidentSeverity(severity);
        utmIncident.setIncidentAssignedTo(newIncidentDTO.getIncidentAssignedTo());
        utmIncident.setIncidentCreatedDate(new Date().toInstant());

        UtmIncident savedIncident = utmIncidentRepository.save(utmIncident);

        saveRelatedAlerts(newIncidentDTO.getAlertList(), savedIncident.getId());

        sendIncidentsEmail(newIncidentDTO.getAlertList().stream().map(RelatedIncidentAlertsDTO::getAlertId).collect(Collectors.toList()), savedIncident);

        String historyMessage = String.format("Incident created with %d alerts", newIncidentDTO.getAlertList().size());
        utmIncidentHistoryService.createHistory(IncidentHistoryActionEnum.INCIDENT_CREATED, savedIncident.getId(), "Incident Created", historyMessage);

        return savedIncident;

    }

    /**
     * Save a utmIncident.
     *
     * @param addToIncidentDTO the entity to add alerts
     * @return the persisted entity
     */
    public UtmIncident addAlertsIncident(@Valid AddToIncidentDTO addToIncidentDTO) {
        final String ctx = CLASSNAME + ".addAlertsIncident";

        log.debug("Request to add alert to UtmIncident : {}", addToIncidentDTO);

        List<RelatedIncidentAlertsDTO> alertIds = addToIncidentDTO.getAlertList();


        String alertsIds = alertIds.stream().map(RelatedIncidentAlertsDTO::getAlertId).collect(Collectors.joining(","));
        Map<String, Object> extra = Map.of(
                "alertIds", alertsIds,
                "source", "service"
        );
        String attemptMsg = String.format("Attempt to add %d alerts to incident %d", addToIncidentDTO.getAlertList().size(), addToIncidentDTO.getIncidentId());
        eventService.createEvent(attemptMsg, ApplicationEventType.INCIDENT_ALERT_ADD_ATTEMPT, extra);

        validateAlertsExistOnOpenSearch(addToIncidentDTO.getAlertList(), ctx);
        validateAlertsNotAlreadyLinked(addToIncidentDTO.getAlertList(), ctx);
        UtmIncident utmIncident = utmIncidentRepository.findById(addToIncidentDTO.getIncidentId()).orElseThrow(() -> new RuntimeException(ctx + ": Incident not found"));
        saveRelatedAlerts(addToIncidentDTO.getAlertList(), utmIncident.getId());
        String historyMessage = String.format("New %d alerts added to incident", addToIncidentDTO.getAlertList().size());
        utmIncidentHistoryService.createHistory(IncidentHistoryActionEnum.INCIDENT_ALERT_ADD, utmIncident.getId(), "New alerts added to incident", historyMessage);

        eventService.createEvent(historyMessage, ApplicationEventType.INCIDENT_ALERTS_ADDED, extra);

        return utmIncident;

    }

    @Async
    public void saveRelatedAlerts(List<RelatedIncidentAlertsDTO> alertsDTO, Long incidentId) {
        final String ctx = CLASSNAME + ".saveRelatedAlerts";
        try {
            List<UtmIncidentAlert> utmIncidentAlerts = alertsDTO.stream().map(alert -> {
                UtmIncidentAlert utmIncidentAlert = new UtmIncidentAlert();
                utmIncidentAlert.setIncidentId(incidentId);
                utmIncidentAlert.setAlertName(alert.getAlertName());
                utmIncidentAlert.setAlertSeverity(alert.getAlertSeverity());
                utmIncidentAlert.setAlertStatus(alert.getAlertStatus());
                utmIncidentAlert.setAlertId(alert.getAlertId());
                return utmIncidentAlert;
            }).collect(Collectors.toList());

            utmIncidentAlertService.saveAll(utmIncidentAlerts);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }

    /**
     * Get all the utmIncidents.
     *
     * @param pageable the pagination information
     * @return the list of entities
     */
    @Transactional(readOnly = true)
    public Page<UtmIncident> findAll(Pageable pageable) {
        final String ctx = CLASSNAME + ".findAll";
        try {
            log.debug("Request to get all UtmIncidents");
            return utmIncidentRepository.findAll(pageable);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }


    /**
     * Get one utmIncident by id.
     *
     * @param id the id of the entity
     * @return the entity
     */
    @Transactional(readOnly = true)
    public Optional<UtmIncident> findOne(Long id) {
        final String ctx = CLASSNAME + ".findAll";
        try {
            return utmIncidentRepository.findById(id);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }

    /**
     * Delete the utmIncident by id.
     *
     * @param id the id of the entity
     */
    public void delete(Long id) {
        final String ctx = CLASSNAME + ".delete";
        try {
            log.debug("Request to delete UtmIncident : {}", id);
            utmIncidentRepository.deleteById(id);
        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }

    private void sendIncidentsEmail(List<String> alertIds, UtmIncident utmIncident) {
        final String ctx = CLASSNAME + ".sendIncidentsEmail";
        try {
            List<String> addressToNotify = EmailValidatorService.parseEmailList(
                    Constants.CFG.get(Constants.PROP_ALERT_ADDRESS_TO_NOTIFY_INCIDENTS)
            );
            if (addressToNotify.isEmpty()) {
                log.debug("{}: Incident email notifications are disabled (no recipient addresses configured)", ctx);
                return;
            }

            List<UtmAlert> alerts = utmAlertService.getAlertsByIds(alertIds);

            if (CollectionUtils.isEmpty(alerts))
                return;

            mailService.sendIncidentEmail(addressToNotify, alerts, utmIncident);

        } catch (Exception e) {
            String msg = ctx + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
        }
    }

    private void validateAlertsExistOnOpenSearch(List<RelatedIncidentAlertsDTO> alertList, String ctx) {
        final String ctx2 = ctx + ".validateAlertsExistOnOpenSearch";
        try {
            List<String> requestedIds = alertList.stream()
                    .map(RelatedIncidentAlertsDTO::getAlertId)
                    .collect(Collectors.toList());

            Set<String> foundIds = utmAlertService.getAlertsByIds(requestedIds).stream()
                    .map(UtmAlert::getId)
                    .collect(Collectors.toSet());

            List<String> missingIds = requestedIds.stream()
                    .filter(id -> !foundIds.contains(id))
                    .collect(Collectors.toList());

            if (!missingIds.isEmpty()) {
                throw new NoAlertsProvidedException(ctx2 + ": The following alert IDs were not found on OpenSearch: " + String.join(", ", missingIds));
            }
        } catch (NoAlertsProvidedException e) {
            throw e;
        } catch (Exception e) {
            String msg = ctx2 + ": " + e.getMessage();
            eventService.createEvent(msg, ApplicationEventType.ERROR);
            throw new RuntimeException(msg);
        }
    }

    private void validateAlertsNotAlreadyLinked(List<RelatedIncidentAlertsDTO> alertList, String ctx) {

        List<String> alertIds = alertList.stream()
                .map(RelatedIncidentAlertsDTO::getAlertId)
                .collect(Collectors.toList());

        List<String> alertsFound = utmIncidentAlertService.existsAnyAlert(alertIds);

        if (!alertsFound.isEmpty()) {
            String alertIdsList = String.join(", ", alertIds);
            String msg = "Some alerts are already linked to another incident. Alert IDs: " + alertIdsList + ". Check the related incidents for more details.";

            throw new IncidentAlertConflictException(ctx + ": " + msg);
        }
    }
}
