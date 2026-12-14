package processor

import (
	"fmt"
	"strings"
	"time"

	"github.com/threatwinds/go-sdk/catcher"
	"github.com/utmstack/UTMStack/plugins/soc-ai/config"
	"github.com/utmstack/UTMStack/plugins/soc-ai/elastic"
	"github.com/utmstack/UTMStack/plugins/soc-ai/schema"
)

// statusCodeForClassification maps an LLM classification to the alert status
// code when automatic status changes are enabled: only possible false positives
// are closed as Completed (5); possible incidents and standard alerts move to
// In Review (3) for analyst investigation.
func statusCodeForClassification(classification string) int {
	if strings.EqualFold(strings.TrimSpace(classification), schema.ClassificationPossibleFalsePositive) {
		return config.API_ALERT_COMPLETED_STATUS_CODE
	}
	return config.API_ALERT_IN_REVIEW_STATUS_CODE
}

func changeAlertStatusWithRetry(
	fn func(id string, status int, dataSource, observation string) error,
	sleep func(time.Duration),
	id string,
	status int,
	dataSource string,
	observation string,
) error {
	const maxAttempts = 3
	var err error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		if err = fn(id, status, dataSource, observation); err == nil {
			return nil
		}
		if attempt < maxAttempts && sleep != nil {
			sleep(time.Duration(attempt) * time.Second)
		}
	}
	return err
}

// SaveToElastic processes and saves the alert analysis to Elasticsearch
func SaveToElastic(alert *schema.AlertFields) error {
	resp := elastic.ConvertFromAlertDBToGPTResponse(alert)
	resp.Status = "Completed"

	err := elastic.ElasticQuery(config.SOC_AI_INDEX, resp, "update")
	if err != nil {
		if strings.Contains(err.Error(), "index_not_found_exception") || strings.Contains(err.Error(), "no such index") {

			if createErr := elastic.CreateIndexIfNotExist(config.SOC_AI_INDEX); createErr != nil {
				return fmt.Errorf("error updating alert in elastic: %v (failed to create index: %v)", err, createErr)
			}

			if retryErr := elastic.ElasticQuery(config.SOC_AI_INDEX, resp, "update"); retryErr != nil {
				return fmt.Errorf("error updating alert in elastic after index creation: %v", retryErr)
			}
		} else {
			return fmt.Errorf("error updating alert in elastic: %v", err)
		}
	}

	if config.GetConfig().ChangeAlertStatus {
		targetStatus := statusCodeForClassification(alert.GPTClassification)
		err = changeAlertStatusWithRetry(
			elastic.ChangeAlertStatus,
			time.Sleep,
			alert.Id,
			targetStatus,
			alert.DataSource,
			alert.GPTClassification+" - "+alert.GPTReasoning,
		)
		if err != nil {
			_ = catcher.Error("error while changing alert status in elastic: %v", err, map[string]any{"process": "plugin_com.utmstack.soc-ai"})
		}
	}

	if config.GetConfig().AutomaticIncidentCreation && alert.GPTClassification == schema.ClassificationPossibleIncident {
		incidentsDetails, err := elastic.GetIncidentsByPattern("Incident in " + alert.DataSource)
		if err != nil {
			_ = catcher.Error("error while getting incidents by pattern: %v", err, map[string]any{"process": "plugin_com.utmstack.soc-ai"})
		}

		incidentExists := false
		if len(incidentsDetails) != 0 {
			for _, incident := range incidentsDetails {
				if strings.HasSuffix(incident.IncidentName, "Incident in "+alert.DataSource) {
					incidentExists = true
					err = elastic.AddAlertToIncident(incident.ID, alert)
					if err != nil {
						_ = catcher.Error("error while adding alert to incident: %v", err, map[string]any{"process": "plugin_com.utmstack.soc-ai"})
					}
				}
			}
		}

		if !incidentExists {
			err = elastic.CreateNewIncident(alert)
			if err != nil {
				_ = catcher.Error("error while creating incident: %v", err, map[string]any{"process": "plugin_com.utmstack.soc-ai"})
			}
		}
	}
	return nil
}
