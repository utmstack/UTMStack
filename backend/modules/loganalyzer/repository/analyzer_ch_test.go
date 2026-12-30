package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/utmstack/go-sdk/v2/store"

	"github.com/utmstack/utmstack/backend/modules/loganalyzer/dto"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/common_models"
)

type recordedFetch struct {
	scope   store.Scope
	filters []store.Filter
	page    store.Page
}

type recordedTopValues struct {
	scope   store.Scope
	field   string
	filters []store.Filter
	limit   int
}

type spyAnalyzerStore struct {
	store.Store
	docs      []map[string]any
	fetches   []recordedFetch
	topValues []recordedTopValues
}

func (s *spyAnalyzerStore) FetchPage(_ context.Context, scope store.Scope, filters []store.Filter, page store.Page) ([]json.RawMessage, int64, error) {
	s.fetches = append(s.fetches, recordedFetch{scope: scope, filters: filters, page: page})
	var matched []json.RawMessage
	for _, d := range s.docs {
		if !spyMatchScope(d, scope) || !spyMatchAll(d, filters) {
			continue
		}
		b, _ := json.Marshal(d)
		matched = append(matched, b)
	}
	total := int64(len(matched))
	start := page.Offset
	if start > len(matched) {
		start = len(matched)
	}
	end := len(matched)
	if page.Limit > 0 && start+page.Limit < end {
		end = start + page.Limit
	}
	return matched[start:end], total, nil
}

func (s *spyAnalyzerStore) TopValues(_ context.Context, scope store.Scope, field string, filters []store.Filter, n int) ([]store.Bucket, error) {
	s.topValues = append(s.topValues, recordedTopValues{scope: scope, field: field, filters: filters, limit: n})
	counts := map[string]int64{}
	for _, d := range s.docs {
		if !spyMatchScope(d, scope) || !spyMatchAll(d, filters) {
			continue
		}
		v, _ := d[field].(string)
		if v != "" {
			counts[v]++
		}
	}
	out := make([]store.Bucket, 0, len(counts))
	for k, c := range counts {
		out = append(out, store.Bucket{Key: k, Count: c})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Count != out[j].Count {
			return out[i].Count > out[j].Count
		}
		return out[i].Key < out[j].Key
	})
	if n > 0 && len(out) > n {
		out = out[:n]
	}
	return out, nil
}

func spyMatchScope(d map[string]any, sc store.Scope) bool {
	if sc.From.IsZero() && sc.To.IsZero() {
		return true
	}
	tsStr, _ := d["@timestamp"].(string)
	ts, err := time.Parse(time.RFC3339, tsStr)
	if err != nil {
		return true
	}
	if !sc.From.IsZero() && ts.Before(sc.From) {
		return false
	}
	if !sc.To.IsZero() && ts.After(sc.To) {
		return false
	}
	return true
}

func spyMatchAll(d map[string]any, filters []store.Filter) bool {
	for _, f := range filters {
		v, _ := d[f.Field].(string)
		switch f.Op {
		case store.OpEq:
			if v != fmt.Sprint(f.Value) {
				return false
			}
		case store.OpNotEq:
			if v == fmt.Sprint(f.Value) {
				return false
			}
		case store.OpIn:
			list, _ := f.Value.([]string)
			found := false
			for _, x := range list {
				if v == x {
					found = true
					break
				}
			}
			if !found {
				return false
			}
		case store.OpNotIn:
			list, _ := f.Value.([]string)
			for _, x := range list {
				if v == x {
					return false
				}
			}
		}
	}
	return true
}

func docIDs(docs []json.RawMessage) []string {
	ids := make([]string, 0, len(docs))
	for _, raw := range docs {
		var m struct {
			ID string `json:"id"`
		}
		if json.Unmarshal(raw, &m) == nil {
			ids = append(ids, m.ID)
		}
	}
	return ids
}

func TestSearchAlertsIncludeParentAlertsUsesTopValuesSkipCountAndAvoidsStarvation(t *testing.T) {
	now := time.Now().UTC()
	oldTS := now.Add(-72 * time.Hour).Format(time.RFC3339)
	newTS := now.Add(-5 * time.Minute).Format(time.RFC3339)

	docs := []map[string]any{
		{"id": "recent-1", "parentId": "", "status": "Open", "@timestamp": newTS},
		{"id": "old-1", "parentId": "", "status": "Open", "@timestamp": oldTS},
		{"id": "old-2", "parentId": "", "status": "Open", "@timestamp": oldTS},
		{"id": "old-3", "parentId": "", "status": "Open", "@timestamp": oldTS},
	}
	// 20 echoes for old-1 must NOT starve old-2 and old-3 when room = 4.
	for i := 1; i <= 20; i++ {
		docs = append(docs, map[string]any{
			"id": fmt.Sprintf("e1-%d", i), "parentId": "old-1", "status": "Open", "@timestamp": newTS,
		})
	}
	docs = append(docs,
		map[string]any{"id": "e2-1", "parentId": "old-2", "status": "Open", "@timestamp": newTS},
		map[string]any{"id": "e3-1", "parentId": "old-3", "status": "Open", "@timestamp": newTS},
	)

	spy := &spyAnalyzerStore{docs: docs}
	repo := &chAnalyzerRepository{store: spy}
	ctx := authz.WithTenantID(context.Background(), "t1")
	from := now.Add(-24 * time.Hour)
	to := now

	res, err := repo.Search(ctx, dto.SearchRequest{
		Dataset: "alerts",
		From:    &from,
		To:      &to,
		Page:    0,
		Size:    5,
		Filters: []common_models.FilterType{{Field: "parentId", Operator: common_models.OpEquals, Value: ""}},
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}

	// Must have ONLY 2 FetchPage calls: main page + extra roots (NO unprojected echo FetchPage!).
	if len(spy.fetches) != 2 {
		t.Fatalf("FetchPage calls = %d, want 2 (echoes must use TopValues, not FetchPage)", len(spy.fetches))
	}
	if !spy.fetches[1].page.SkipCount {
		t.Fatalf("extra roots FetchPage must set SkipCount=true")
	}
	if spy.fetches[1].page.Limit != 4 {
		t.Fatalf("extra roots FetchPage Limit = %d, want 4 (room)", spy.fetches[1].page.Limit)
	}
	// Must have 2 TopValues calls: distinct parent discovery + echo count enrichment.
	if len(spy.topValues) != 2 {
		t.Fatalf("TopValues calls = %d, want 2", len(spy.topValues))
	}

	got := docIDs(res.Data)
	if len(got) != 4 {
		t.Fatalf("returned ids = %v (len %d), want all 4 roots (recent-1, old-1, old-2, old-3)", got, len(got))
	}
}

func TestSearchAlertsStatusFilterIncludesActiveOpenRootsAndExcludesClosedRootsWithOpenEchoes(t *testing.T) {
	now := time.Now().UTC()
	oldTS := now.Add(-72 * time.Hour).Format(time.RFC3339)
	newTS := now.Add(-5 * time.Minute).Format(time.RFC3339)

	docs := []map[string]any{
		{"id": "old-closed", "parentId": "", "status": "Completed", "@timestamp": oldTS},
		{"id": "old-open", "parentId": "", "status": "Open", "@timestamp": oldTS},
		// Per #3359, echoes keep status="Open" even after parent is Completed.
		{"id": "e-closed-1", "parentId": "old-closed", "status": "Open", "@timestamp": newTS},
		{"id": "e-closed-2", "parentId": "old-closed", "status": "Open", "@timestamp": newTS},
		{"id": "e-open-1", "parentId": "old-open", "status": "Open", "@timestamp": newTS},
	}

	spy := &spyAnalyzerStore{docs: docs}
	repo := &chAnalyzerRepository{store: spy}
	ctx := authz.WithTenantID(context.Background(), "t1")
	from := now.Add(-24 * time.Hour)
	to := now

	res, err := repo.Search(ctx, dto.SearchRequest{
		Dataset: "alerts",
		From:    &from,
		To:      &to,
		Page:    0,
		Size:    10,
		Filters: []common_models.FilterType{
			{Field: "parentId", Operator: common_models.OpEquals, Value: ""},
			{Field: "status", Operator: common_models.OpEquals, Value: "Open"},
		},
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}

	got := docIDs(res.Data)
	if len(got) != 1 || got[0] != "old-open" {
		t.Fatalf("returned ids = %v, want [old-open] (must surface active Open root and exclude Completed root)", got)
	}
}

func TestSearchAlertsPage1EnrichesEchoCountsWithoutExtraParentLookup(t *testing.T) {
	now := time.Now().UTC()
	newTS := now.Add(-5 * time.Minute).Format(time.RFC3339)

	docs := []map[string]any{
		{"id": "r1", "parentId": "", "status": "Open", "@timestamp": newTS},
		{"id": "r2", "parentId": "", "status": "Open", "@timestamp": newTS},
		{"id": "r3", "parentId": "", "status": "Open", "@timestamp": newTS},
		{"id": "e3-1", "parentId": "r3", "status": "Open", "@timestamp": newTS},
		{"id": "e3-2", "parentId": "r3", "status": "Open", "@timestamp": newTS},
	}

	spy := &spyAnalyzerStore{docs: docs}
	repo := &chAnalyzerRepository{store: spy}
	ctx := authz.WithTenantID(context.Background(), "t1")
	from := now.Add(-24 * time.Hour)
	to := now

	res, err := repo.Search(ctx, dto.SearchRequest{
		Dataset: "alerts",
		From:    &from,
		To:      &to,
		Page:    1,
		Size:    2,
		Filters: []common_models.FilterType{{Field: "parentId", Operator: common_models.OpEquals, Value: ""}},
	})
	if err != nil {
		t.Fatalf("Search: %v", err)
	}
	if len(spy.fetches) != 1 {
		t.Fatalf("page 1 FetchPage calls = %d, want 1", len(spy.fetches))
	}
	if len(res.Data) != 1 {
		t.Fatalf("page 1 len(Data) = %d, want 1", len(res.Data))
	}
	var m map[string]any
	if err := json.Unmarshal(res.Data[0], &m); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if m["echoes"] != float64(2) {
		t.Fatalf("page 1 echoes = %v, want 2", m["echoes"])
	}
}
