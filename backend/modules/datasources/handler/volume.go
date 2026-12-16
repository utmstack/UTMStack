package handler

import (
	"context"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/threatwinds/go-sdk/catcher"

	"github.com/utmstack/utmstack/backend/modules/datasources/dto"
)

const (
	// defaultDailyLogLimit is how many logs one data source may send in 24 hours before it is flagged.
	defaultDailyLogLimit = 5_000_000
	dailyLogLimitEnv     = "DATASOURCE_DAILY_LOG_LIMIT"
	volumeWindow         = 24 * time.Hour
)

func dailyLogLimit() int64 {
	if n, err := strconv.ParseInt(strings.TrimSpace(os.Getenv(dailyLogLimitEnv)), 10, 64); err == nil && n > 0 {
		return n
	}
	return defaultDailyLogLimit
}

// annotateVolume fills in what each data source sent over the last 24 hours and whether that passes the
// daily limit. It is a hint for the list: when the statistics cannot be read the sources are shown
// without it rather than failing the list.
func (h *DatasourceHandler) annotateVolume(ctx context.Context, items []dto.DatasourceDTO) {
	if h.stats == nil || len(items) == 0 {
		return
	}

	volumes, err := h.stats.VolumeSince(ctx, time.Now().Add(-volumeWindow))
	if err != nil {
		_ = catcher.Error("datasources: cannot read source volume", err, nil)
		return
	}

	type key struct {
		tenant, source, dataType string
	}
	events := make(map[key]int64, len(volumes))
	for _, v := range volumes {
		events[key{v.TenantID.String(), v.DataSource, v.DataType}] += v.Events
	}

	limit := dailyLogLimit()
	for i := range items {
		n := events[key{items[i].TenantID.String(), items[i].Name, items[i].DataType}]
		items[i].EventsLast24h = n
		items[i].HighVolume = n > limit
	}
}
