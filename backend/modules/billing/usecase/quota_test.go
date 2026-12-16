package usecase

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	datasourcesconnectors "github.com/utmstack/utmstack/backend/modules/datasources/connectors"
)

var (
	tenantA = uuid.MustParse("8f1c1b8e-0000-4000-8000-000000000001")
	tenantB = uuid.MustParse("8f1c1b8e-0000-4000-8000-000000000002")
)

type fakeSourceUsageReader struct {
	sources []datasourcesconnectors.SourceUsage
	err     error
}

func (f *fakeSourceUsageReader) DataSourceUsageByDay(ctx context.Context, day time.Time) ([]datasourcesconnectors.SourceUsage, error) {
	return f.sources, f.err
}

func TestEffectiveDatasourceUnits(t *testing.T) {
	src := func(count int64) datasourcesconnectors.SourceUsage {
		return datasourcesconnectors.SourceUsage{TenantID: tenantA, DataSource: "src", EventCount: count}
	}

	cases := []struct {
		name    string
		sources []datasourcesconnectors.SourceUsage
		want    int64
	}{
		{"no sources", nil, 0},
		{"one quiet source occupies one unit", []datasourcesconnectors.SourceUsage{src(200_000)}, 1},
		{"exactly one million is one unit", []datasourcesconnectors.SourceUsage{src(1_000_000)}, 1},
		{"one over a million is two units", []datasourcesconnectors.SourceUsage{src(1_000_001)}, 2},
		{"three million is three units", []datasourcesconnectors.SourceUsage{src(3_000_000)}, 3},
		{"mixed 200k/1.4M/3M is six units", []datasourcesconnectors.SourceUsage{
			src(200_000),
			{TenantID: tenantA, DataSource: "b", EventCount: 1_400_000},
			{TenantID: tenantB, DataSource: "c", EventCount: 3_000_000},
		}, 6},
		{"same source name in two tenants is two units", []datasourcesconnectors.SourceUsage{
			{TenantID: tenantA, DataSource: "gcp", EventCount: 100},
			{TenantID: tenantB, DataSource: "gcp", EventCount: 100},
		}, 2},
		{"source with no logs that day is inactive", []datasourcesconnectors.SourceUsage{
			{TenantID: tenantA, DataSource: "quiet", EventCount: 0},
		}, 0},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := EffectiveDatasourceUnits(tc.sources); got != tc.want {
				t.Fatalf("EffectiveDatasourceUnits = %d, want %d", got, tc.want)
			}
		})
	}
}

// licenseWithDevSpec builds a LicenseService running on a development
// licence (no signed file needed) — the same path a developer uses to reach
// the enterprise surfaces.
func licenseWithDevSpec(t *testing.T, spec string) *LicenseService {
	t.Helper()
	lic := NewLicenseService(t.TempDir(), "", "")
	lic.UseDevLicense(spec)
	return lic
}

func TestQuotaForDay(t *testing.T) {
	day := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	sources := []datasourcesconnectors.SourceUsage{
		{TenantID: tenantA, DataSource: "small", EventCount: 200_000},
		{TenantID: tenantA, DataSource: "big", EventCount: 1_400_000},
		{TenantID: tenantB, DataSource: "huge", EventCount: 3_000_000},
	} // effective = 1 + 2 + 3 = 6

	t.Run("over the contracted limit", func(t *testing.T) {
		q := NewQuota(licenseWithDevSpec(t, "enterprise,datasources=5"))
		q.SetStats(&fakeSourceUsageReader{sources: sources})

		state, err := q.ForDay(context.Background(), day)
		if err != nil {
			t.Fatalf("ForDay: %v", err)
		}
		if state.Limit != 5 || state.Effective != 6 || !state.Over {
			t.Fatalf("state = %+v, want limit 5 effective 6 over", state)
		}
	})

	t.Run("exactly at the limit is not over", func(t *testing.T) {
		q := NewQuota(licenseWithDevSpec(t, "enterprise,datasources=6"))
		q.SetStats(&fakeSourceUsageReader{sources: sources})

		state, err := q.ForDay(context.Background(), day)
		if err != nil {
			t.Fatalf("ForDay: %v", err)
		}
		if state.Over {
			t.Fatalf("state = %+v, 6 of 6 must not be over", state)
		}
	})

	t.Run("no contracted limit never over", func(t *testing.T) {
		q := NewQuota(licenseWithDevSpec(t, "enterprise"))
		q.SetStats(&fakeSourceUsageReader{sources: sources})

		state, err := q.ForDay(context.Background(), day)
		if err != nil {
			t.Fatalf("ForDay: %v", err)
		}
		if state.Limit != 0 || state.Over {
			t.Fatalf("state = %+v, limit 0 must never be over", state)
		}
	})

	t.Run("community never over", func(t *testing.T) {
		q := NewQuota(licenseWithDevSpec(t, "community"))
		q.SetStats(&fakeSourceUsageReader{sources: sources})

		state, err := q.ForDay(context.Background(), day)
		if err != nil {
			t.Fatalf("ForDay: %v", err)
		}
		if state.Limit != 0 || state.Over {
			t.Fatalf("state = %+v, community has no limit", state)
		}
	})

	t.Run("day with no traffic is not over", func(t *testing.T) {
		q := NewQuota(licenseWithDevSpec(t, "enterprise,datasources=1"))
		q.SetStats(&fakeSourceUsageReader{sources: nil})

		state, err := q.ForDay(context.Background(), day)
		if err != nil {
			t.Fatalf("ForDay: %v", err)
		}
		if state.Effective != 0 || state.Over {
			t.Fatalf("state = %+v, an idle day is not over", state)
		}
	})
}

func TestQuotaForDayWithoutStats(t *testing.T) {
	q := NewQuota(licenseWithDevSpec(t, "enterprise,datasources=5"))

	if _, err := q.ForDay(context.Background(), time.Now()); err == nil {
		t.Fatal("ForDay without stats must fail, not report a false zero")
	}
}

func TestQuotaEffectiveForDayPropagatesStatsError(t *testing.T) {
	want := errors.New("event store down")
	q := NewQuota(licenseWithDevSpec(t, "enterprise,datasources=5"))
	q.SetStats(&fakeSourceUsageReader{err: want})

	if _, err := q.EffectiveForDay(context.Background(), time.Now()); !errors.Is(err, want) {
		t.Fatalf("EffectiveForDay = %v, want the stats error", err)
	}
}
