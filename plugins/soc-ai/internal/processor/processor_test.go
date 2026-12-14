package processor

import (
	"errors"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/plugins/soc-ai/config"
	"github.com/utmstack/UTMStack/plugins/soc-ai/schema"
)

func TestStatusCodeForClassification(t *testing.T) {
	cases := []struct {
		classification string
		want           int
	}{
		{schema.ClassificationPossibleFalsePositive, config.API_ALERT_COMPLETED_STATUS_CODE},
		{"Possible False Positive", config.API_ALERT_COMPLETED_STATUS_CODE},
		{"  possible false positive  ", config.API_ALERT_COMPLETED_STATUS_CODE},
		{schema.ClassificationPossibleIncident, config.API_ALERT_IN_REVIEW_STATUS_CODE},
		{schema.ClassificationStandardAlert, config.API_ALERT_IN_REVIEW_STATUS_CODE},
		{"", config.API_ALERT_IN_REVIEW_STATUS_CODE},
	}

	for _, tc := range cases {
		if got := statusCodeForClassification(tc.classification); got != tc.want {
			t.Errorf("statusCodeForClassification(%q) = %d, want %d", tc.classification, got, tc.want)
		}
	}
}

func TestChangeAlertStatusWithRetry(t *testing.T) {
	noSleep := func(time.Duration) {}

	t.Run("succeeds on retry after transient error", func(t *testing.T) {
		attempts := 0
		err := changeAlertStatusWithRetry(
			func(id string, status int, dataSource, observation string) error {
				attempts++
				if attempts < 2 {
					return errors.New("status 500: version_conflict_engine_exception")
				}
				return nil
			},
			noSleep,
			"alert-1",
			config.API_ALERT_COMPLETED_STATUS_CODE,
			"fw-1",
			"possible false positive - benign scan",
		)
		if err != nil {
			t.Fatalf("expected nil after retry, got %v", err)
		}
		if attempts != 2 {
			t.Fatalf("attempts = %d, want 2", attempts)
		}
	})

	t.Run("returns error after exhausting retries", func(t *testing.T) {
		attempts := 0
		err := changeAlertStatusWithRetry(
			func(id string, status int, dataSource, observation string) error {
				attempts++
				return errors.New("status 500: persistent failure")
			},
			noSleep,
			"alert-2",
			config.API_ALERT_COMPLETED_STATUS_CODE,
			"fw-1",
			"obs",
		)
		if err == nil {
			t.Fatal("expected error after exhausting retries")
		}
		if attempts != 3 {
			t.Fatalf("attempts = %d, want 3", attempts)
		}
	})
}
