package handler

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/utmstack/utmstack/backend/modules/alerts/domain"
)

func TestWriteAlertErrorStatusCodes(t *testing.T) {
	gin.SetMode(gin.TestMode)

	cases := []struct {
		name     string
		err      error
		wantCode int
		wantSub  string
	}{
		{
			name:     "not found returns 404",
			err:      fmt.Errorf("%w: 1 of 1 alert(s) were not found", domain.ErrAlertNotFound),
			wantCode: http.StatusNotFound,
			wantSub:  "alert not found",
		},
		{
			name:     "partial update returns 422 with details",
			err:      fmt.Errorf("%w: 2 of 5 alert(s) were not found or could not be updated", domain.ErrAlertsNotUpdated),
			wantCode: http.StatusUnprocessableEntity,
			wantSub:  "2 of 5 alert(s)",
		},
		{
			name:     "storage write failure returns 500",
			err:      errors.New("composite: secondary bulk close: opensearch rejected"),
			wantCode: http.StatusInternalServerError,
			wantSub:  "operation failed",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(rec)
			writeAlertError(c, tc.err)
			if rec.Code != tc.wantCode {
				t.Fatalf("status = %d, want %d (body: %s)", rec.Code, tc.wantCode, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), tc.wantSub) {
				t.Fatalf("body = %q, want substring %q", rec.Body.String(), tc.wantSub)
			}
		})
	}
}
