package updater

import (
	"crypto/tls"
	"fmt"
	"net/http"
	"time"

	"github.com/utmstack/UTMStack/installer/config"
	"github.com/utmstack/UTMStack/installer/utils"
)

type maintenanceWindow struct {
	ID        string `json:"id"`
	Weekday   int    `json:"weekday"`
	StartTime int    `json:"startTime"`
	EndTime   int    `json:"endTime"`
}

const maintenanceWindowEndpoint = "/api/v1/maintenance-windows"

// StartWindowPoller keeps the local copy of the backend's maintenance windows
// up to date so the update gate can read them without the backend being up at
// apply time.
func StartWindowPoller() {
	transport := &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}
	for {
		windows, err := fetchMaintenanceWindows(transport)
		if err != nil {
			config.Logger().ErrorF("error fetching maintenance windows: %v", err)
		} else if err := utils.WriteJSON(config.MaintenanceWindowsPath, windows); err != nil {
			config.Logger().ErrorF("error saving maintenance windows: %v", err)
		}
		time.Sleep(config.CheckUpdatesEvery)
	}
}

func fetchMaintenanceWindows(transport *http.Transport) ([]maintenanceWindow, error) {
	url := fmt.Sprintf("https://127.0.0.1%s", maintenanceWindowEndpoint)
	windows, _, err := utils.DoReq[[]maintenanceWindow](
		url,
		nil,
		http.MethodGet,
		map[string]string{"X-Internal-Key": config.GetConfig().InternalKey},
		transport,
	)
	if err != nil {
		return nil, err
	}
	return windows, nil
}

// getMaintenanceWindows loads the last fetched maintenance windows from disk.
func getMaintenanceWindows() ([]maintenanceWindow, error) {
	if !utils.CheckIfPathExist(config.MaintenanceWindowsPath) {
		return nil, nil
	}
	var windows []maintenanceWindow
	if err := utils.ReadJson(config.MaintenanceWindowsPath, &windows); err != nil {
		return nil, err
	}
	return windows, nil
}

// withinMaintenanceWindow reports whether now (evaluated in UTC) falls inside
// any configured maintenance window. Empty or unreadable windows are treated as
// "no window", which means the update may be applied at any time.
//
// Each window covers the half-open interval [StartTime, EndTime) in UTC hours:
//   - Same-day (StartTime < EndTime): w.Weekday at StartTime <= hour < EndTime.
//   - Overnight (StartTime > EndTime): w.Weekday at hour >= StartTime, or the
//     following weekday (w.Weekday+1)%7 at hour < EndTime (so EndTime=0 ends at
//     midnight without spilling into the next day).
func withinMaintenanceWindow(now time.Time) (bool, error) {
	windows, err := getMaintenanceWindows()
	if err != nil {
		return false, err
	}
	if len(windows) == 0 {
		return true, nil
	}

	nowUTC := now.UTC()
	weekday := mondayWeekday(nowUTC)
	hour := nowUTC.Hour()
	for _, w := range windows {
		if w.StartTime < w.EndTime {
			if w.Weekday == weekday && hour >= w.StartTime && hour < w.EndTime {
				return true, nil
			}
			continue
		}
		if w.StartTime > w.EndTime {
			if w.Weekday == weekday && hour >= w.StartTime {
				return true, nil
			}
			if (w.Weekday+1)%7 == weekday && hour < w.EndTime {
				return true, nil
			}
		}
	}
	return false, nil
}

// mondayWeekday converts Go weekday numbering (Sunday=0) to backend numbering (Monday=0).
func mondayWeekday(t time.Time) int {
	return (int(t.Weekday()) + 6) % 7
}
