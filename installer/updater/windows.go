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

// withinMaintenanceWindow reports whether now falls inside any configured
// maintenance window. Empty or unreadable windows are treated as "no window",
// which means the update may be applied at any time.
func withinMaintenanceWindow(now time.Time) (bool, error) {
	windows, err := getMaintenanceWindows()
	if err != nil {
		return false, err
	}
	if len(windows) == 0 {
		return true, nil
	}

	weekday := mondayWeekday(now)
	hour := now.Hour()
	for _, w := range windows {
		if w.Weekday != weekday {
			continue
		}
		if w.StartTime <= w.EndTime {
			if hour >= w.StartTime && hour < w.EndTime {
				return true, nil
			}
		} else {
			// Window crosses midnight: valid from start until end the next day.
			if hour >= w.StartTime || hour < w.EndTime {
				return true, nil
			}
		}
	}
	return false, nil
}

// mondayWeekday converts a time to the weekday index the backend stores,
// where 0=Monday .. 6=Sunday (the frontend lists the week Monday-first).
// Go's time.Weekday is 0=Sunday .. 6=Saturday, so Monday maps to 0 here.
func mondayWeekday(t time.Time) int {
	return (int(t.Weekday()) + 6) % 7
}
