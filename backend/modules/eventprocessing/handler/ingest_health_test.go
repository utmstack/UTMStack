package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/utmstack/utmstack/backend/modules/eventprocessing/infrastructure"
)

type fakeHealth struct{ h infrastructure.IngestHealth }

func (f fakeHealth) Read(context.Context) (infrastructure.IngestHealth, error) { return f.h, nil }

func TestIngestHealthReturnsWhatTheEventProcessorPublished(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/h", NewIngestHealthHandler(fakeHealth{infrastructure.IngestHealth{Available: true, DiscardedLast24h: 42, OldestAgeSeconds: 7200}}).Get)

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/h", nil))

	var got infrastructure.IngestHealth
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || !got.Available || got.DiscardedLast24h != 42 || got.OldestAgeSeconds != 7200 {
		t.Fatalf("got %d %+v", w.Code, got)
	}
}
