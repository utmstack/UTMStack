package updater

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/utils"
)

func writeTestWindows(t *testing.T, windows []maintenanceWindow) {
	t.Helper()
	prev := config.MaintenanceWindowsPath
	config.MaintenanceWindowsPath = filepath.Join(t.TempDir(), "maintenance-windows.json")
	t.Cleanup(func() { config.MaintenanceWindowsPath = prev })
	if err := utils.WriteJSON(config.MaintenanceWindowsPath, windows); err != nil {
		t.Fatalf("write maintenance windows: %v", err)
	}
}

func TestWithinMaintenanceWindowBoundariesAndUTC(t *testing.T) {
	// Monday (weekday=0) 02:00-04:00 UTC.
	writeTestWindows(t, []maintenanceWindow{
		{ID: "1", Weekday: 0, StartTime: 2, EndTime: 4},
	})

	// 2026-12-21 is a Monday.
	madrid := time.FixedZone("CET", 3600)

	cases := []struct {
		name string
		now  time.Time
		want bool
	}{
		{
			name: "inside window at start hour UTC",
			now:  time.Date(2026, 12, 21, 2, 0, 0, 0, time.UTC),
			want: true,
		},
		{
			name: "inside window last minute before end UTC",
			now:  time.Date(2026, 12, 21, 3, 59, 0, 0, time.UTC),
			want: true,
		},
		{
			name: "outside window at end hour UTC (half-open [2, 4))",
			now:  time.Date(2026, 12, 21, 4, 0, 0, 0, time.UTC),
			want: false,
		},
		{
			name: "outside window after end hour UTC",
			now:  time.Date(2026, 12, 21, 4, 30, 0, 0, time.UTC),
			want: false,
		},
		{
			name: "non-UTC host clock converted to UTC (03:30 CET == 02:30 UTC -> inside)",
			now:  time.Date(2026, 12, 21, 3, 30, 0, 0, madrid),
			want: true,
		},
		{
			name: "non-UTC host clock converted to UTC (02:30 CET == 01:30 UTC -> outside)",
			now:  time.Date(2026, 12, 21, 2, 30, 0, 0, madrid),
			want: false,
		},
		{
			name: "non-UTC host clock crossing midnight into Monday UTC (Sun 23:30 UTC-3 == Mon 02:30 UTC -> inside)",
			now:  time.Date(2026, 12, 20, 23, 30, 0, 0, time.FixedZone("BRT", -3*3600)),
			want: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := withinMaintenanceWindow(tc.now)
			if err != nil {
				t.Fatalf("withinMaintenanceWindow error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("withinMaintenanceWindow(%s) = %v, want %v", tc.now.Format(time.RFC3339), got, tc.want)
			}
		})
	}
}

func TestWithinMaintenanceWindowOvernight(t *testing.T) {
	// Friday (weekday=4) 22:00-02:00 UTC spills into Saturday 00:00-01:59 UTC, NOT Friday 00:00-01:59 UTC.
	// Sunday (weekday=6) 23:00-01:00 UTC wraps to Monday (weekday=0) 00:00-00:59 UTC.
	writeTestWindows(t, []maintenanceWindow{
		{ID: "fri", Weekday: 4, StartTime: 22, EndTime: 2},
		{ID: "sun", Weekday: 6, StartTime: 23, EndTime: 1},
	})

	// 2026-12-25 is Friday, 2026-12-26 is Saturday, 2026-12-27 is Sunday, 2026-12-28 is Monday.
	cases := []struct {
		name string
		now  time.Time
		want bool
	}{
		{"Friday 01:00 must NOT match Friday 22-02", time.Date(2026, 12, 25, 1, 0, 0, 0, time.UTC), false},
		{"Friday 21:59 before start", time.Date(2026, 12, 25, 21, 59, 0, 0, time.UTC), false},
		{"Friday 22:00 start", time.Date(2026, 12, 25, 22, 0, 0, 0, time.UTC), true},
		{"Friday 23:59 before midnight", time.Date(2026, 12, 25, 23, 59, 0, 0, time.UTC), true},
		{"Saturday 00:00 after midnight", time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC), true},
		{"Saturday 01:59 before end", time.Date(2026, 12, 26, 1, 59, 0, 0, time.UTC), true},
		{"Saturday 02:00 at end", time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC), false},
		{"Sunday 23:30 before week wrap", time.Date(2026, 12, 27, 23, 30, 0, 0, time.UTC), true},
		{"Monday 00:30 across week wrap", time.Date(2026, 12, 28, 0, 30, 0, 0, time.UTC), true},
		{"Monday 01:00 after week wrap", time.Date(2026, 12, 28, 1, 0, 0, 0, time.UTC), false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := withinMaintenanceWindow(tc.now)
			if err != nil {
				t.Fatalf("withinMaintenanceWindow error: %v", err)
			}
			if got != tc.want {
				t.Fatalf("withinMaintenanceWindow(%s) = %v, want %v", tc.now.Format(time.RFC3339), got, tc.want)
			}
		})
	}
}

func TestWithinMaintenanceWindowEndAtMidnight(t *testing.T) {
	// Friday (weekday=4) 22:00-00:00 UTC covers Friday 22:00-23:59 only, never Saturday 00:00.
	writeTestWindows(t, []maintenanceWindow{
		{ID: "fri", Weekday: 4, StartTime: 22, EndTime: 0},
	})
	if ok, err := withinMaintenanceWindow(time.Date(2026, 12, 25, 23, 30, 0, 0, time.UTC)); err != nil || !ok {
		t.Fatalf("Friday 23:30 = (%v, %v), want (true, nil)", ok, err)
	}
	if ok, err := withinMaintenanceWindow(time.Date(2026, 12, 26, 0, 0, 0, 0, time.UTC)); err != nil || ok {
		t.Fatalf("Saturday 00:00 = (%v, %v), want (false, nil)", ok, err)
	}
}

func TestCheckUpdateDeferredOutsideWindowDoesNotWritePendingUpdate(t *testing.T) {
	// Pick a weekday guaranteed NOT to be today in UTC.
	nowUTC := time.Now().UTC()
	otherWeekday := (mondayWeekday(nowUTC) + 2) % 7
	writeTestWindows(t, []maintenanceWindow{
		{ID: "other", Weekday: otherWeekday, StartTime: 2, EndTime: 4},
	})

	prevPending := config.PendingUpdatesPath
	config.PendingUpdatesPath = filepath.Join(t.TempDir(), "pending-updates.json")
	t.Cleanup(func() { config.PendingUpdatesPath = prevPending })

	prevConnected := config.ConnectedToInternet
	config.ConnectedToInternet = true
	t.Cleanup(func() { config.ConnectedToInternet = prevConnected })

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]UpdateDTO{
			{
				ID: "upd-1",
				Version: VersionDTO{
					Version:   "v12.0.8",
					Changelog: "test",
				},
				Instance: InstanceDTOInput{Edition: "enterprise"},
			},
		})
	}))
	defer srv.Close()

	client := &UpdaterClient{
		Config: InstanceConfig{
			Server:      srv.URL,
			InstanceID:  "inst-1",
			InstanceKey: "key-1",
		},
	}

	if err := client.CheckUpdate(); err != nil {
		t.Fatalf("CheckUpdate returned error: %v", err)
	}

	if p, err := GetPendingUpdate(); err != nil {
		t.Fatalf("GetPendingUpdate error: %v", err)
	} else if p != nil {
		t.Fatalf("deferred update outside maintenance window must not write pending-updates.json (got %+v)", p)
	}
}
