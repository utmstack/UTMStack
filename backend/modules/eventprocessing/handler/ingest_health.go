package handler

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/threatwinds/go-sdk/catcher"

	"github.com/utmstack/utmstack/backend/modules/eventprocessing/infrastructure"
)

type ingestHealthSource interface {
	Read(ctx context.Context) (infrastructure.IngestHealth, error)
}

type IngestHealthHandler struct{ src ingestHealthSource }

func NewIngestHealthHandler(src ingestHealthSource) *IngestHealthHandler {
	return &IngestHealthHandler{src: src}
}

// Get godoc
//
//	@Summary     State of the ingestion queue
//	@Description How long logs wait in the queue before they are processed and how many were discarded because it
//	             was full (it is capped so a flood cannot fill the disk). available is false until the event
//	             processor has published its first reading.
//	@Tags        Event Processing Stats
//	@Security    BearerAuth
//	@Produce     json
//	@Success     200 {object} infrastructure.IngestHealth
//	@Failure     500 {object} map[string]string
//	@Router      /eventprocessing/ingest-health [get]
func (h *IngestHealthHandler) Get(c *gin.Context) {
	out, err := h.src.Read(c.Request.Context())
	if err != nil {
		_ = catcher.Error("cannot read the ingestion queue health", err, nil)
		c.JSON(http.StatusOK, infrastructure.IngestHealth{})
		return
	}
	c.JSON(http.StatusOK, out)
}
