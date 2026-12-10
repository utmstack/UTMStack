package socai

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/utmstack/go-sdk/v2/store"

	alerts "github.com/utmstack/utmstack/backend/modules/alerts/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/eventstore"
)

type assessmentClaims interface {
	ClaimAssessment(context.Context, string, string) (func(context.Context) error, bool, error)
}

// Historical alerts may predate automatic triage. Read the alert within the authenticated
// tenant before charging for work. A drawer request can only add a missing assessment.
func (m *Module) ensureAssessment(c *gin.Context) {
	ctx := c.Request.Context()
	tenant := authz.TenantIDFromContext(ctx)
	if tenant == "" {
		c.AbortWithStatus(http.StatusForbidden)
		return
	}
	status, err := m.assessments.requestAssessment(ctx, tenant, c.Param("id"), c.Query("at"), m.client)
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"message": "Could not request the alert assessment"})
		return
	}
	if status == "quota" {
		c.JSON(http.StatusTooManyRequests, gin.H{"message": "Daily SOC AI allowance reached"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": status})
}

type assessmentService interface {
	StartAssessment(context.Context, []byte) (int, []byte, error)
}

func (t *Triage) requestAssessment(ctx context.Context, tenant, id, at string, ai assessmentService) (string, error) {
	if t == nil {
		return "disabled", nil
	}
	cfg, err := t.config.Get(ctx)
	if err != nil {
		return "", err
	}
	if !cfg.Configured || !cfg.AutoAnalyze {
		return "disabled", nil
	}
	scope := store.Scope{Tenant: tenant, Dataset: eventstore.DatasetAlerts}
	if stamp, err := time.Parse(time.RFC3339Nano, at); err == nil {
		scope.From, scope.To = stamp.Add(-time.Minute), stamp.Add(time.Minute)
	}
	raw, err := t.docs.FetchByID(ctx, scope, id)
	if err != nil {
		return "", err
	}
	var row struct {
		ID                string `json:"id"`
		Timestamp         string `json:"@timestamp"`
		ParentID          string `json:"parentId"`
		Notes             string `json:"notes"`
		StatusObservation string `json:"statusObservation"`
	}
	if err := json.Unmarshal(raw, &row); err != nil || row.ID != id {
		return "", errors.New("alert unavailable")
	}
	if alerts.HasAIAssessment(row.Notes) || alerts.HasAIAssessment(row.StatusObservation) {
		return "ready", nil
	}

	// A newly raised parent already goes through the ingestion hook, including its configured actions.
	// Give it time to finish before the drawer requests a historical assessment.
	if stamp, err := time.Parse(time.RFC3339Nano, row.Timestamp); err == nil && row.ParentID == "" {
		if age := time.Since(stamp); age >= 0 && age < 90*time.Second {
			return "ingesting", nil
		}
	}
	claims, ok := t.pub.(assessmentClaims)
	if !ok {
		return "", errors.New("assessment reservation unavailable")
	}
	release, claimed, err := claims.ClaimAssessment(ctx, tenant, id)
	if err != nil {
		return "", err
	}
	if !claimed {
		return "queued", nil
	}
	submitted := false
	defer func() {
		if !submitted {
			cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
			defer cancel()
			_ = release(cleanup) // If the broker is offline, the reservation also expires on its own.
		}
	}()
	if !t.quota.Check(ctx, tenant).Allowed {
		return "quota", nil
	}
	body, err := json.Marshal(map[string]string{"id": id})
	if err != nil {
		return "", err
	}
	// Once charged, finish submitting even if the viewer closes the drawer.
	dispatch, cancel := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer cancel()
	code, _, err := ai.StartAssessment(dispatch, body)
	if err != nil {
		return "", err
	}
	if code != http.StatusAccepted {
		return "", errors.New("assessment service did not accept the request")
	}
	submitted = true
	return "queued", nil
}
