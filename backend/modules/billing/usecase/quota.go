package usecase

import (
	"context"
	"fmt"
	"math"
	"time"

	datasourcesconnectors "github.com/utmstack/utmstack/backend/modules/datasources/connectors"
)

const logsPerDatasourceDay = 1_000_000

type SourceUsageReader interface {
	DataSourceUsageByDay(ctx context.Context, day time.Time) ([]datasourcesconnectors.SourceUsage, error)
}

func EffectiveDatasourceUnits(sources []datasourcesconnectors.SourceUsage) int64 {
	var total int64
	for _, s := range sources {
		if s.EventCount <= 0 {
			continue
		}
		units := int64(math.Ceil(float64(s.EventCount) / float64(logsPerDatasourceDay)))
		if units < 1 {
			units = 1
		}
		total += units
	}
	return total
}

type QuotaState struct {
	Day       time.Time `json:"day"`
	Limit     int64     `json:"limit"`
	Effective int64     `json:"effective"`
	Over      bool      `json:"over"`
}

type Quota struct {
	license *LicenseService
	stats   SourceUsageReader
}

func NewQuota(license *LicenseService) *Quota {
	return &Quota{license: license}
}

func (q *Quota) SetStats(stats SourceUsageReader) { q.stats = stats }

func (q *Quota) ForDay(ctx context.Context, day time.Time) (QuotaState, error) {
	effective, err := q.EffectiveForDay(ctx, day)
	if err != nil {
		return QuotaState{}, err
	}
	limit := q.license.Current().Datasources

	return QuotaState{
		Day:       day.UTC(),
		Limit:     limit,
		Effective: effective,
		Over:      limit > 0 && effective > limit,
	}, nil
}

func (q *Quota) EffectiveForDay(ctx context.Context, day time.Time) (int64, error) {
	if q.stats == nil {
		return 0, fmt.Errorf("datasource usage is unavailable (no event store)")
	}

	sources, err := q.stats.DataSourceUsageByDay(ctx, day)
	if err != nil {
		return 0, err
	}
	return EffectiveDatasourceUnits(sources), nil
}
