package handler

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/threatwinds/go-sdk/catcher"
	"github.com/utmstack/utmstack/backend/modules/audit"
	audit_connectors "github.com/utmstack/utmstack/backend/modules/audit/connectors"
	audit_domain "github.com/utmstack/utmstack/backend/modules/audit/domain"
	"github.com/utmstack/utmstack/backend/modules/billing/usecase"
)

type quotaProvider interface {
	ForDay(ctx context.Context, day time.Time) (usecase.QuotaState, error)
	EffectiveForDay(ctx context.Context, day time.Time) (int64, error)
}

type QuotaHandler struct {
	quota quotaProvider
}

func NewQuotaHandler(quota *usecase.Quota) *QuotaHandler {
	return &QuotaHandler{quota: quota}
}

func quotaDay(c *gin.Context) (time.Time, bool) {
	day := time.Now().UTC()
	if raw := c.Query("day"); raw != "" {
		parsed, err := time.Parse("2006-01-02", raw)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "day must be YYYY-MM-DD"})
			return time.Time{}, false
		}
		day = parsed
	}
	return time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC), true
}

// Get godoc
//
//	@Summary     Data source quota for the day
//	@Description The day's contracted data source units (each active source occupies one, plus one per full or partial million logs) against the license's datasources limit (0 = unlimited). Metering only — overage is displayed, never blocked. Platform admin only.
//	@Tags        Billing
//	@Security    BearerAuth
//	@Produce     json
//	@Param       day query string false "YYYY-MM-DD, UTC" default(today)
//	@Success     200 {object} usecase.QuotaState
//	@Failure     400 {object} map[string]string
//	@Failure     500 {object} map[string]string
//	@Router      /billing/datasource-quota [get]
func (h *QuotaHandler) Get(c *gin.Context) {
	day, ok := quotaDay(c)
	if !ok {
		return
	}
	state, err := h.quota.ForDay(c.Request.Context(), day)
	if err != nil {
		_ = catcher.Error("billing: data source quota unavailable", err, nil)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, state)
}

// SourceQuota godoc
//
//	@Summary     Effective data source units for a day
//	@Description Internal-only: the installer's daily usage-report job reads this and forwards the number to Customer Manager, which holds the license and does the comparison.
//	@Tags        Billing
//	@Security    InternalKey
//	@Produce     json
//	@Param       day query string false "YYYY-MM-DD, UTC" default(today)
//	@Success     200 {object} map[string]interface{}
//	@Failure     400 {object} map[string]string
//	@Failure     500 {object} map[string]string
//	@Router      /billing/source-quota [get]
func (h *QuotaHandler) SourceQuota(c *gin.Context) {
	day, ok := quotaDay(c)
	if !ok {
		return
	}
	effective, err := h.quota.EffectiveForDay(c.Request.Context(), day)
	audit.Record(c, audit_connectors.Event{Action: "billing.quota_source.read", ResourceType: "quota_source", ResourceID: day.UTC().Format("2006-01-02")},
		audit_domain.QUOTA_SOURCE_ATTEMPT, audit_domain.QUOTA_SOURCE_SUCCESS, err)
	if err != nil {
		_ = catcher.Error("billing: source quota read failed", err, nil)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"day": day.UTC().Format("2006-01-02"), "effective": effective})
}
