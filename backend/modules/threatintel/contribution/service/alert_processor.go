package service

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/threatwinds/go-sdk/catcher"
	"github.com/utmstack/go-sdk/v2/store"
	"github.com/utmstack/utmstack/backend/modules/threatintel/contribution/association"
	"github.com/utmstack/utmstack/backend/modules/threatintel/contribution/extractor"
	"github.com/utmstack/utmstack/backend/modules/threatintel/contribution/models"
)

// missingAlertTTL is how long an alert that was not found is not looked for again. An alert that is gone
// (retention, deletion) does not come back, but one linked a moment before it became readable could.
const missingAlertTTL = time.Hour

// maxMissingAlerts bounds the memory of missing alerts; past it the oldest half is forgotten.
const maxMissingAlerts = 100_000

type AlertProcessor struct {
	alerts         AlertSource
	missingMu      sync.Mutex
	missing        map[string]time.Time
	fieldExtractor *extractor.FieldExtractor
	entityBuilder  *EntityBuilder
}

func NewAlertProcessor(
	alerts AlertSource,
	fieldExtractor *extractor.FieldExtractor,
	entityBuilder *EntityBuilder,
) *AlertProcessor {
	return &AlertProcessor{
		missing:        map[string]time.Time{},
		alerts:         alerts,
		fieldExtractor: fieldExtractor,
		entityBuilder:  entityBuilder,
	}
}

func (p *AlertProcessor) ProcessAlertWithAssociations(
	ctx context.Context,
	incidentAlert *models.IncidentAlert,
	incident *models.Incident,
	associationBuilder *association.AssociationBuilder,
) error {
	if p.isMissing(incidentAlert.AlertID) {
		return nil
	}

	alert, err := p.alerts.AlertByID(ctx, incidentAlert.AlertID, incidentAlert.AlertName)
	if errors.Is(err, store.ErrNotFound) {
		p.remember(incidentAlert.AlertID)
		catcher.Info("threat intelligence contribution: an alert linked to an incident no longer exists, skipping it", map[string]any{
			"alert_id":    incidentAlert.AlertID,
			"incident_id": incident.ID,
		})

		return nil
	}

	if err != nil {
		return catcher.Error("failed to get alert", err, map[string]any{
			"alert_id":    incidentAlert.AlertID,
			"incident_id": incident.ID,
		})
	}

	for _, event := range alert.Events {
		eventFields := p.fieldExtractor.ExtractFromEvent(event)

		p.entityBuilder.MapAndRegisterFieldsToEntities(
			eventFields,
			incident,
			alert,
			event,
			associationBuilder,
		)
	}

	return nil
}

func (p *AlertProcessor) isMissing(alertID string) bool {
	p.missingMu.Lock()
	defer p.missingMu.Unlock()

	at, ok := p.missing[alertID]
	if ok && time.Since(at) > missingAlertTTL {
		delete(p.missing, alertID)

		return false
	}

	return ok
}

func (p *AlertProcessor) remember(alertID string) {
	p.missingMu.Lock()
	defer p.missingMu.Unlock()

	if len(p.missing) >= maxMissingAlerts {
		cutoff := time.Now().Add(-missingAlertTTL / 2)
		for id, at := range p.missing {
			if at.Before(cutoff) {
				delete(p.missing, id)
			}
		}

		if len(p.missing) >= maxMissingAlerts {
			clear(p.missing)
		}
	}

	p.missing[alertID] = time.Now()
}
