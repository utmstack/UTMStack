package handler

import (
	"context"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/modules/appconfig/connectors"
	"github.com/utmstack/utmstack/backend/modules/appconfig/domain"
	"github.com/utmstack/utmstack/backend/modules/appconfig/dto"
	"github.com/utmstack/utmstack/backend/modules/audit"
	audit_connectors "github.com/utmstack/utmstack/backend/modules/audit/connectors"
	audit_domain "github.com/utmstack/utmstack/backend/modules/audit/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/common_models"
	"github.com/utmstack/utmstack/backend/pkg/constants"
)

// BulkSMTPHandler handles platform-admin bulk SMTP operations.
type BulkSMTPHandler struct {
	uc           connectors.Usecase
	store        connectors.Store
	tenantLister func(context.Context) ([]string, error)
}

func NewBulkSMTPHandler(uc connectors.Usecase, store connectors.Store, lister func(context.Context) ([]string, error)) *BulkSMTPHandler {
	return &BulkSMTPHandler{uc: uc, store: store, tenantLister: lister}
}

// Update godoc
//
//	@Summary		Bulk update SMTP config across tenants
//	@Tags			Platform Config
//	@Security		BearerAuth
//	@Accept			json
//	@Produce		json
//	@Param			input	body		dto.BulkSMTPUpdateRequest	true	"Fields + selector"
//	@Success		200		{object}	common_models.BulkResult
//	@Router			/platform/config/smtp/bulk/update [post]
func (h *BulkSMTPHandler) Update(c *gin.Context) {
	var req dto.BulkSMTPUpdateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	tenantIDs, err := resolveTenants(c.Request.Context(), req.Selector, h.tenantLister)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	actor := c.GetString("user_email")
	var result common_models.BulkResult
	for _, tid := range tenantIDs {
		ctx := authz.WithTenantID(c.Request.Context(), tid)
		var tenErr error
		for _, kv := range req.Fields {
			if _, err := h.uc.Update(ctx, actor, kv.Key, dto.UpsertRequest{Value: kv.Value}); err != nil {
				tenErr = err
				break
			}
		}
		result.Append(tid, tenErr)
		audit.Record(c, audit_connectors.Event{
			Action:       "bulk.smtp.update",
			ResourceType: "smtp_config",
			ResourceID:   tid,
			Metadata:     map[string]any{"fields": len(req.Fields)},
		}, audit_domain.SMTP_CONFIG_UPDATE_ATTEMPT, audit_domain.SMTP_CONFIG_UPDATE_SUCCESS, tenErr)
	}
	c.JSON(http.StatusOK, result)
}

func (h *BulkSMTPHandler) loadMailConfig(ctx context.Context) domain.MailConfig {
	get := func(key string) string {
		v, _, _ := h.store.GetString(ctx, key)
		return v
	}
	cfg := domain.MailConfig{
		Host:     get(constants.PROP_MAIL_HOST),
		Username: get(constants.PROP_MAIL_USERNAME),
		Password: get(constants.PROP_MAIL_PASSWORD),
		From:     get(constants.PROP_MAIL_FROM),
		AuthType: get(constants.PROP_MAIL_SMTP_AUTH),
	}
	if p, err := strconv.Atoi(get(constants.PROP_MAIL_PORT)); err == nil {
		cfg.Port = p
	}
	return cfg
}

// resolveTenants returns the target tenant IDs, enumerating active ones when AllTenants is set.
// ponytail: DefaultTenantID filtered out of AllTenants — bulk ops must not
// overwrite the platform-plane config; callers can still target it explicitly
// via TenantIDs.
func resolveTenants(ctx context.Context, sel common_models.BulkTenantSelector, lister func(context.Context) ([]string, error)) ([]string, error) {
	if !sel.AllTenants {
		return sel.TenantIDs, nil
	}
	all, err := lister(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(all))
	for _, id := range all {
		if id != authz.DefaultTenantID {
			out = append(out, id)
		}
	}
	return out, nil
}
