package repository

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/tidwall/gjson"
	"github.com/utmstack/go-sdk/v2/store"

	"github.com/utmstack/utmstack/backend/modules/alerts/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/eventstore"
)

type fakeAlertBulkWriter struct {
	written  map[string]json.RawMessage
	closeErr error
}

func (w *fakeAlertBulkWriter) Write(_ store.Scope, doc []byte) error {
	id := gjson.GetBytes(doc, "id").String()
	w.written[id] = append(json.RawMessage(nil), doc...)
	return nil
}

func (w *fakeAlertBulkWriter) Flush(context.Context) error { return nil }
func (w *fakeAlertBulkWriter) Close(context.Context) error { return w.closeErr }

type fakeAlertStore struct {
	store.Store
	docs           map[string]json.RawMessage
	topValuesCalls int
	countFilters   [][]store.Filter
	pages          []store.Page
	closeErr       error
	written        map[string]json.RawMessage
}

func newFakeAlertStore(docs ...map[string]any) *fakeAlertStore {
	s := &fakeAlertStore{
		docs:    make(map[string]json.RawMessage, len(docs)),
		written: make(map[string]json.RawMessage),
	}
	for _, d := range docs {
		raw, _ := json.Marshal(d)
		s.docs[d["id"].(string)] = raw
	}
	return s
}

func (s *fakeAlertStore) TopValues(context.Context, store.Scope, string, []store.Filter, int) ([]store.Bucket, error) {
	s.topValuesCalls++
	return nil, errors.New("TopValues must not be called for alert patch operations")
}

func (s *fakeAlertStore) FetchPage(_ context.Context, _ store.Scope, filters []store.Filter, page store.Page) ([]json.RawMessage, int64, error) {
	s.pages = append(s.pages, page)
	var matched []json.RawMessage
	for _, raw := range s.docs {
		ok := true
		for _, f := range filters {
			val := gjson.GetBytes(raw, f.Field).String()
			switch f.Op {
			case store.OpIn:
				ids, _ := f.Value.([]string)
				in := false
				for _, want := range ids {
					if val == want {
						in = true
						break
					}
				}
				if !in {
					ok = false
				}
			case store.OpEq:
				if val != f.Value {
					ok = false
				}
			}
		}
		if ok {
			matched = append(matched, raw)
		}
	}
	total := int64(len(matched))
	if page.Offset >= len(matched) {
		return nil, total, nil
	}
	end := len(matched)
	if page.Limit > 0 && page.Offset+page.Limit < end {
		end = page.Offset + page.Limit
	}
	return matched[page.Offset:end], total, nil
}

func (s *fakeAlertStore) Count(_ context.Context, _ store.Scope, filters []store.Filter) (int64, error) {
	s.countFilters = append(s.countFilters, filters)
	var n int64
	for _, raw := range s.docs {
		ok := true
		for _, f := range filters {
			if f.Op == store.OpEq && gjson.GetBytes(raw, f.Field).String() != f.Value {
				ok = false
			}
		}
		if ok {
			n++
		}
	}
	return n, nil
}

func (s *fakeAlertStore) BulkWriter(store.Dataset) (store.BulkWriter, error) {
	return &fakeAlertBulkWriter{written: s.written, closeErr: s.closeErr}, nil
}

func TestUpdateStatusDoesNotPropagateToEchoes(t *testing.T) {
	fs := newFakeAlertStore(
		map[string]any{"id": "a1", "status": "Open", "@timestamp": "2026-12-08T01:00:00Z"},
		map[string]any{"id": "a2", "status": "Open", "@timestamp": "2026-12-10T01:00:00Z"},
		map[string]any{"id": "e1", "parentId": "a2", "status": "Open", "@timestamp": "2026-12-10T02:00:00Z"},
	)
	repo := NewCHAlertRepository(&eventstore.Store{Store: fs}, nil)
	ctx := authz.WithTenantID(context.Background(), "t1")

	if err := repo.UpdateStatus(ctx, []string{"a1", "a2"}, domain.AlertStatusCompleted, "done", false, nil); err != nil {
		t.Fatalf("UpdateStatus: %v", err)
	}
	if fs.topValuesCalls != 0 {
		t.Fatalf("TopValues was called %d times, want 0", fs.topValuesCalls)
	}
	for _, id := range []string{"a1", "a2"} {
		raw, ok := fs.written[id]
		if !ok {
			t.Fatalf("alert %q was not written", id)
		}
		if got := gjson.GetBytes(raw, "status").String(); got != "Completed" {
			t.Fatalf("alert %q status = %q, want Completed", id, got)
		}
	}
	if _, ok := fs.written["e1"]; ok {
		t.Fatalf("echo %q was updated, but status changes must not propagate to echoes", "e1")
	}
}

func TestUpdateStatusFailsWhenSomeOrAllAlertsAreMissing(t *testing.T) {
	fs := newFakeAlertStore(
		map[string]any{"id": "dec08", "status": "Open", "@timestamp": "2026-12-08T01:00:00Z"},
	)
	repo := NewCHAlertRepository(&eventstore.Store{Store: fs}, nil)
	ctx := authz.WithTenantID(context.Background(), "t1")

	// Partial match (1 of 2 found): must NOT silently return nil.
	err := repo.UpdateStatus(ctx, []string{"dec08", "dec09-missing"}, domain.AlertStatusCompleted, "", false, nil)
	if !errors.Is(err, domain.ErrAlertsNotUpdated) {
		t.Fatalf("partial UpdateStatus err = %v, want ErrAlertsNotUpdated", err)
	}

	// Zero matches: must NOT silently return nil.
	err = repo.UpdateStatus(ctx, []string{"dec09-missing"}, domain.AlertStatusCompleted, "", false, nil)
	if !errors.Is(err, domain.ErrAlertNotFound) {
		t.Fatalf("missing UpdateStatus err = %v, want ErrAlertNotFound", err)
	}
}

func TestUpdateStatusFailsWhenBulkWriterCloseFails(t *testing.T) {
	writeErr := errors.New("composite: secondary bulk close: opensearch rejected")
	fs := newFakeAlertStore(
		map[string]any{"id": "a1", "status": "Open", "@timestamp": "2026-12-10T01:00:00Z"},
	)
	fs.closeErr = writeErr
	repo := NewCHAlertRepository(&eventstore.Store{Store: fs}, nil)
	ctx := authz.WithTenantID(context.Background(), "t1")

	err := repo.UpdateStatus(ctx, []string{"a1"}, domain.AlertStatusCompleted, "", false, nil)
	if !errors.Is(err, writeErr) {
		t.Fatalf("UpdateStatus err = %v, want %v", err, writeErr)
	}
}

func TestCountByStatusExcludesEchoes(t *testing.T) {
	fs := newFakeAlertStore(
		map[string]any{"id": "a1", "parentId": "", "status": "Open"},
		map[string]any{"id": "a2", "parentId": "", "status": "Completed"},
		map[string]any{"id": "e1", "parentId": "a2", "status": "Open"},
	)
	repo := NewCHAlertRepository(&eventstore.Store{Store: fs}, nil)
	ctx := authz.WithTenantID(context.Background(), "t1")

	got, err := repo.CountByStatus(ctx, domain.AlertStatusOpen)
	if err != nil {
		t.Fatalf("CountByStatus: %v", err)
	}
	if got != 1 {
		t.Fatalf("CountByStatus(Open) = %d, want 1 (echo of Completed parent must be excluded)", got)
	}
}
