package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/utmstack/utmstack/backend/modules/billing/usecase"
)

func init() { gin.SetMode(gin.TestMode) }

type fakeQuota struct {
	state usecase.QuotaState
	err   error
}

func (f *fakeQuota) ForDay(ctx context.Context, day time.Time) (usecase.QuotaState, error) {
	return f.state, f.err
}

func (f *fakeQuota) EffectiveForDay(ctx context.Context, day time.Time) (int64, error) {
	return f.state.Effective, f.err
}

func quotaEngine(t *testing.T, q *fakeQuota) *gin.Engine {
	t.Helper()
	e := gin.New()
	h := NewQuotaHandler(nil)
	h.quota = q
	e.GET("/billing/datasource-quota", h.Get)
	e.GET("/billing/source-quota", h.SourceQuota)
	return e
}

func TestQuotaDayNormalizesToMidnight(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/billing/datasource-quota?day=2026-12-11", nil)

	day, ok := quotaDay(c)
	if !ok {
		t.Fatal("quotaDay rejected a valid day")
	}
	want := time.Date(2026, 12, 11, 0, 0, 0, 0, time.UTC)
	if !day.Equal(want) {
		t.Fatalf("quotaDay = %s, want midnight UTC %s", day.Format(time.RFC3339), want.Format(time.RFC3339))
	}
}

func TestDatasourceQuotaReturnsState(t *testing.T) {
	day := time.Date(2026, 12, 11, 0, 0, 0, 0, time.UTC)
	e := quotaEngine(t, &fakeQuota{state: usecase.QuotaState{Day: day, Limit: 5, Effective: 6, Over: true}})

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/billing/datasource-quota", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var got usecase.QuotaState
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("body: %v", err)
	}
	if got.Limit != 5 || got.Effective != 6 || !got.Over {
		t.Fatalf("got %+v, want limit 5 effective 6 over", got)
	}
}

func TestDatasourceQuotaRejectsBadDay(t *testing.T) {
	e := quotaEngine(t, &fakeQuota{})

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/billing/datasource-quota?day=11-12-2026", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}

func TestDatasourceQuotaErrors(t *testing.T) {
	e := quotaEngine(t, &fakeQuota{err: errors.New("event store down")})

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/billing/datasource-quota", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
}

func TestSourceQuotaReturnsEffective(t *testing.T) {
	e := quotaEngine(t, &fakeQuota{state: usecase.QuotaState{Limit: 5, Effective: 6, Over: true}})

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/billing/source-quota?day=2026-12-11", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	var got struct {
		Day       string `json:"day"`
		Effective int64  `json:"effective"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("body: %v", err)
	}
	if got.Day != "2026-12-11" || got.Effective != 6 {
		t.Fatalf("got %+v, want day 2026-12-11 effective 6", got)
	}
}

func TestSourceQuotaErrors(t *testing.T) {
	e := quotaEngine(t, &fakeQuota{err: errors.New("no event store")})

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/billing/source-quota", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
}
