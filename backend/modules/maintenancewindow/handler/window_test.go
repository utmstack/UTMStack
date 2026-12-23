package handler

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/domain"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/dto"
	"github.com/utmstack/utmstack/backend/modules/maintenancewindow/usecase"
)

type stubWindowRepo struct {
	upserted []domain.MaintenanceWindow
}

func (s *stubWindowRepo) Save(context.Context, *domain.MaintenanceWindow) error { return nil }
func (s *stubWindowRepo) FindByID(context.Context, uuid.UUID) (*domain.MaintenanceWindow, error) {
	return nil, nil
}
func (s *stubWindowRepo) List(context.Context, dto.WindowFilter) ([]domain.MaintenanceWindow, int64, error) {
	return s.upserted, int64(len(s.upserted)), nil
}
func (s *stubWindowRepo) Delete(context.Context, uuid.UUID) error { return nil }
func (s *stubWindowRepo) Upsert(_ context.Context, windows []domain.MaintenanceWindow) ([]domain.MaintenanceWindow, error) {
	s.upserted = windows
	return windows, nil
}

func TestUpsertReturnsBadRequestOnInvalidWindow(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name string
		body string
	}{
		{
			name: "same start and end hour",
			body: `{"window_dto":[{"weekday":0,"start_time":2,"end_time":2}]}`,
		},
		{
			name: "weekday out of range",
			body: `{"window_dto":[{"weekday":7,"start_time":2,"end_time":4}]}`,
		},
		{
			name: "hour out of range",
			body: `{"window_dto":[{"weekday":0,"start_time":2,"end_time":24}]}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &stubWindowRepo{}
			h := NewWindowHandler(usecase.NewWindowUsecase(repo))
			r := gin.New()
			r.POST("/maintenance-windows", h.Upsert)

			req := httptest.NewRequest(http.MethodPost, "/maintenance-windows", bytes.NewBufferString(tc.body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)

			if rec.Code != http.StatusBadRequest {
				t.Fatalf("POST /maintenance-windows (%s): status = %d, want 400 (body=%s)", tc.name, rec.Code, rec.Body.String())
			}
			if len(repo.upserted) != 0 {
				t.Fatalf("invalid window should not reach repo.Upsert")
			}
		})
	}
}
