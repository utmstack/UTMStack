package repository

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/utmstack/go-sdk/v2/store"

	"github.com/utmstack/utmstack/backend/pkg/eventstore"
)

// rewritingStore renames the fields it is asked to group by, in place, the way the OpenSearch driver of
// an instance that still reads its v11 alerts does.
type rewritingStore struct {
	store.Store
	saw [][]string
}

func (r *rewritingStore) GroupBy(_ context.Context, _ store.Scope, fields []string, _ []store.Filter, _ store.GroupOpts) ([]store.Group, error) {
	r.saw = append(r.saw, slices.Clone(fields))

	for i := range fields {
		fields[i] += ".keyword"
	}

	return nil, nil
}

// The flood guard failed on every run once a store had rewritten its grouping fields: they live in a
// package variable, so ClickHouse was asked for name.keyword from then on.
func TestFloodGuardGroupsByTheSameFieldsOnEveryRun(t *testing.T) {
	fake := &rewritingStore{}
	repo := NewFloodRepository(&eventstore.Store{Store: fake})

	for i := 0; i < 3; i++ {
		if _, err := repo.FloodBuckets(context.Background(), time.Hour); err != nil {
			t.Fatal(err)
		}
	}

	want := []string{"tenantId", "name", "dataSource"}
	for i, saw := range fake.saw {
		if !slices.Equal(saw, want) {
			t.Errorf("run %d grouped by %v, want %v", i+1, saw, want)
		}
	}

	if !slices.Equal(floodGroupFields, want) {
		t.Errorf("floodGroupFields became %v", floodGroupFields)
	}
}

func TestFloodBucketsFlattenTheNestedGroups(t *testing.T) {
	groups := []store.Group{
		{Field: "tenantId", Key: "t1", Children: []store.Group{
			{Field: "name", Key: "RuleA", Children: []store.Group{
				{Field: "dataSource", Key: "fw", Count: 70},
				{Field: "dataSource", Key: "ids", Count: 5},
			}},
		}},
		{Field: "tenantId", Key: "t2", Children: []store.Group{
			{Field: "name", Key: "RuleA", Children: []store.Group{
				{Field: "dataSource", Key: "fw", Count: 9},
			}},
		}},
	}

	got := floodBucketsFromGroups(groups)
	if len(got) != 3 {
		t.Fatalf("got %d buckets, want 3: %+v", len(got), got)
	}

	if b := got[0]; b.TenantID != "t1" || b.RuleName != "RuleA" || b.DataSource != "fw" || b.Count != 70 {
		t.Errorf("first bucket: %+v", b)
	}

	if b := got[2]; b.TenantID != "t2" || b.Count != 9 {
		t.Errorf("tenants must stay apart: %+v", b)
	}
}

func TestFloodFiltersExcludeFalsePositivesGroupedAndClosedAlerts(t *testing.T) {
	var fields []string
	for _, f := range floodFilters() {
		fields = append(fields, f.Field)
	}

	if len(fields) != 3 || fields[0] != "status" || fields[1] != "tags" || fields[2] != "parentId" {
		t.Errorf("unexpected filters: %v", fields)
	}
}

func TestFloodGroupsByTenantFirst(t *testing.T) {
	if floodGroupFields[0] != "tenantId" {
		t.Error("tenantId is the isolation and must stay in the grouping")
	}
}
