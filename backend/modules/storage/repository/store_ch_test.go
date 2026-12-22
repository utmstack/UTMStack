package repository

import (
	"context"
	"encoding/json"
	"sync/atomic"
	"testing"

	"github.com/utmstack/go-sdk/v2/store"
	"github.com/utmstack/utmstack/backend/modules/storage/domain"
	"github.com/utmstack/utmstack/backend/pkg/eventstore"
)

type stubUsageStore struct {
	store.Store
	usageCalls atomic.Int32
	rows       []store.DatasetUsage
}

func (s *stubUsageStore) Usage(context.Context) ([]store.DatasetUsage, error) {
	s.usageCalls.Add(1)
	return s.rows, nil
}

func (s *stubUsageStore) FetchQuery(context.Context, store.Scope, string) ([]json.RawMessage, error) {
	return nil, nil
}

func TestUsageDoesNotDoubleCountDatasets(t *testing.T) {
	stub := &stubUsageStore{
		rows: []store.DatasetUsage{
			{Dataset: eventstore.DatasetLogs, Documents: 1200, Bytes: 4096},
			{Dataset: eventstore.DatasetAlerts, Documents: 35, Bytes: 512},
		},
	}
	repo := NewStoreRepository(&eventstore.Store{Store: stub})

	got, err := repo.Usage(context.Background())
	if err != nil {
		t.Fatalf("Usage: %v", err)
	}
	if calls := stub.usageCalls.Load(); calls != 1 {
		t.Fatalf("store.Usage called %d times, want 1", calls)
	}

	byDS := make(map[domain.Dataset]domain.Usage, len(got))
	for _, u := range got {
		byDS[u.Dataset] = u
	}
	if u := byDS[domain.DatasetLogs]; u.Documents != 1200 || u.Bytes != 4096 {
		t.Fatalf("logs usage = %+v, want Documents=1200 Bytes=4096", u)
	}
	if u := byDS[domain.DatasetAlerts]; u.Documents != 35 || u.Bytes != 512 {
		t.Fatalf("alerts usage = %+v, want Documents=35 Bytes=512", u)
	}
}
