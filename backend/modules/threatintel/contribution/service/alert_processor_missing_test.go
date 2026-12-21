package service

import (
	"context"
	"fmt"
	"testing"

	"github.com/utmstack/go-sdk/v2/store"
	"github.com/utmstack/utmstack/backend/modules/threatintel/contribution/models"
)

type countingAlerts struct {
	calls int
	err   error
}

func (c *countingAlerts) AlertByID(context.Context, string, string) (*models.Alert, error) {
	c.calls++

	return nil, c.err
}

func TestAnAlertThatNoLongerExistsIsSkippedAndNotLookedForAgain(t *testing.T) {
	src := &countingAlerts{err: fmt.Errorf("alert a1: %w", store.ErrNotFound)}
	p := NewAlertProcessor(src, nil, nil)
	link := &models.IncidentAlert{AlertID: "a1", AlertName: "rule"}

	for i := 0; i < 3; i++ {
		if err := p.ProcessAlertWithAssociations(context.Background(), link, &models.Incident{ID: "i1"}, nil); err != nil {
			t.Fatalf("cycle %d: a missing alert must not be an error: %v", i, err)
		}
	}

	if src.calls != 1 {
		t.Fatalf("the store was asked %d times, want 1", src.calls)
	}
}

func TestOtherFailuresStillSurfaceAndAreRetried(t *testing.T) {
	src := &countingAlerts{err: fmt.Errorf("clickhouse down")}
	p := NewAlertProcessor(src, nil, nil)
	link := &models.IncidentAlert{AlertID: "a2"}

	for i := 0; i < 2; i++ {
		if err := p.ProcessAlertWithAssociations(context.Background(), link, &models.Incident{ID: "i1"}, nil); err == nil {
			t.Fatal("a store failure must be reported")
		}
	}

	if src.calls != 2 {
		t.Fatalf("calls = %d, want 2", src.calls)
	}
}
