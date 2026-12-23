package handler

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/audit"
	audit_connectors "github.com/utmstack/utmstack/backend/modules/audit/connectors"
	audit_domain "github.com/utmstack/utmstack/backend/modules/audit/domain"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/connectors"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/domain"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/dto"
)

type WindowHandler struct{ uc connectors.WindowUsecase }

func NewWindowHandler(uc connectors.WindowUsecase) *WindowHandler {
	return &WindowHandler{uc: uc}
}

func writeError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, domain.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
	case errors.Is(err, domain.ErrIDForbidden), errors.Is(err, domain.ErrIDRequired), errors.Is(err, domain.ErrInvalidWindow):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
	}
}

func pathID(c *gin.Context) (uuid.UUID, bool) {
	id, err := uuid.Parse(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return uuid.Nil, false
	}
	return id, true
}

func writeList[T any](c *gin.Context, items []T, total int64) {
	c.Header("X-Total-Count", strconv.FormatInt(total, 10))
	if items == nil {
		items = []T{}
	}
	c.JSON(http.StatusOK, items)
}

// Upsert godoc
//
//	@Summary		Upsert maintenance windows
//	@Description	Replaces all maintenance windows for a tenant in one transaction. If windows are provided, they replace the existing set; if empty, all windows are deleted.
//	@Tags			MaintenanceWindows
//	@Security		BearerAuth
//	@Accept			json
//	@Produce		json
//	@Param			input	body		dto.UpdateWindowUpsertDto	true	"Windows to upsert"
//	@Success		200		{array}		domain.MaintenanceWindow
//	@Failure		400		{object}	map[string]string
//	@Failure		500		{object}	map[string]string
//	@Router			/maintenance-windows [post]
func (h *WindowHandler) Upsert(c *gin.Context) {
	var req dto.UpdateWindowUpsertDto
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	res, err := h.uc.Upsert(c.Request.Context(), req)
	audit.Record(c, audit_connectors.Event{Action: "maintenance_window.upsert", ResourceType: "maintenance_window"},
		audit_domain.MAINTENANCE_WINDOW_CREATE_ATTEMPT, audit_domain.MAINTENANCE_WINDOW_CREATE_SUCCESS, err)
	if err != nil {
		writeError(c, err)
		return
	}
	c.JSON(http.StatusOK, res)
}

// List godoc
//
//	@Summary		List maintenance windows
//	@Description	Lists maintenance windows, optionally filtered by weekday, paginated.
//	@Tags			MaintenanceWindows
//	@Security		BearerAuth
//	@Produce		json
//	@Param			weekday		query		int		false	"Filter by weekday (0-6)"
//	@Param			page		query		int		false	"Page (0-based)"
//	@Param			size		query		int		false	"Page size"
//	@Success		200			{array}		domain.MaintenanceWindow
//	@Header			200			{string}	X-Total-Count	"Total records"
//	@Failure		500			{object}	map[string]string
//	@Router			/maintenance-windows [get]
func (h *WindowHandler) List(c *gin.Context) {
	var f dto.WindowFilter
	if err := c.ShouldBindQuery(&f); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	items, total, err := h.uc.List(c.Request.Context(), f)
	if err != nil {
		writeError(c, err)
		return
	}
	writeList(c, items, total)
}

// Delete godoc
//
//	@Summary		Delete a maintenance window by id
//	@Tags			MaintenanceWindows
//	@Security		BearerAuth
//	@Param			id	path	int	true	"Window id"
//	@Success		200	"Deleted"
//	@Failure		404	{object}	map[string]string
//	@Failure		500	{object}	map[string]string
//	@Router			/maintenance-windows/{id} [delete]
func (h *WindowHandler) Delete(c *gin.Context) {
	id, ok := pathID(c)
	if !ok {
		return
	}
	err := h.uc.Delete(c.Request.Context(), id)
	audit.Record(c, audit_connectors.Event{Action: "maintenance_window.delete", ResourceType: "maintenance_window", ResourceID: id.String()},
		audit_domain.MAINTENANCE_WINDOW_DELETE_ATTEMPT, audit_domain.MAINTENANCE_WINDOW_DELETE_SUCCESS, err)
	if err != nil {
		writeError(c, err)
		return
	}
	c.Status(http.StatusOK)
}
