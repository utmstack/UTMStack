package handler

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/modules/datasources/connectors"
	"github.com/utmstack/utmstack/backend/modules/datasources/dto"
)

type volumeStats struct {
	connectors.StatsReader
	rows []connectors.SourceVolume
}

func (v volumeStats) VolumeSince(context.Context, time.Time) ([]connectors.SourceVolume, error) {
	return v.rows, nil
}

func TestAnnotateVolumeFlagsOnlyTheSourceOverTheLimit(t *testing.T) {
	t.Setenv(dailyLogLimitEnv, "1000")

	tenant := uuid.New()
	h := &DatasourceHandler{stats: volumeStats{rows: []connectors.SourceVolume{
		{TenantID: tenant, DataSource: "fw", DataType: "sophos", Events: 600},
		{TenantID: tenant, DataSource: "fw", DataType: "sophos", Events: 600},
		{TenantID: tenant, DataSource: "dc", DataType: "windows", Events: 900},
		{TenantID: uuid.New(), DataSource: "fw", DataType: "sophos", Events: 5000},
	}}}

	items := []dto.DatasourceDTO{
		{Name: "fw", DataType: "sophos", TenantID: tenant},
		{Name: "dc", DataType: "windows", TenantID: tenant},
		{Name: "quiet", DataType: "linux", TenantID: tenant},
	}
	h.annotateVolume(context.Background(), items)

	if !items[0].HighVolume || items[0].EventsLast24h != 1200 {
		t.Errorf("fw = %+v, want 1200 events and high volume", items[0])
	}
	if items[1].HighVolume || items[1].EventsLast24h != 900 {
		t.Errorf("dc = %+v, want 900 events and not high volume", items[1])
	}
	if items[2].HighVolume || items[2].EventsLast24h != 0 {
		t.Errorf("quiet = %+v, want nothing", items[2])
	}
}
