package upgrade

import (
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/threatwinds/go-sdk/catcher"
	"gorm.io/gorm"
)

type maintenanceWindow struct {
	ID           uuid.UUID `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	TenantID     uuid.UUID `gorm:"column:tenant_id;type:uuid;not null;index" json:"-"`
	Weekday      int       `gorm:"column:weekday;not null;index" json:"weekday"`
	StartTime    int       `gorm:"column:start_time;not null" json:"startTime"`
	EndTime      int       `gorm:"column:end_time;not null" json:"endTime"`
	CreatedDate  time.Time `gorm:"column:created_date" json:"createdDate"`
	ModifiedDate time.Time `gorm:"column:modified_date" json:"modifiedDate"`
}

func (maintenanceWindow) TableName() string { return "maintenance_window" }

type v11UpdateWindow struct {
	Days      []int  `json:"days"`
	StartTime string `json:"startTime"`
	EndTime   string `json:"endTime"`
}

func parseWindowHour(value string) (int, error) {
	t, err := time.Parse("15:04", strings.TrimSpace(value))
	if err != nil {
		return 0, fmt.Errorf("invalid window time %q", value)
	}
	return t.Hour(), nil
}

func v11WeekdayToV12(day int) (int, error) {
	if day < 0 || day > 6 {
		return 0, fmt.Errorf("invalid v11 weekday %d", day)
	}
	return (day + 6) % 7, nil
}

func decodeV11UpdateWindows(raw string, now time.Time) ([]maintenanceWindow, error) {
	var src v11UpdateWindow
	if err := json.Unmarshal([]byte(raw), &src); err != nil {
		return nil, fmt.Errorf("decode v11 update window: %w", err)
	}
	start, err := parseWindowHour(src.StartTime)
	if err != nil {
		return nil, err
	}
	end, err := parseWindowHour(src.EndTime)
	if err != nil {
		return nil, err
	}
	if start < 0 || start > 23 || end < 0 || end > 23 {
		return nil, fmt.Errorf("window hours must be 0-23")
	}

	seen := make(map[int]bool)
	weekdays := make([]int, 0, len(src.Days))
	for _, v11Day := range src.Days {
		weekday, err := v11WeekdayToV12(v11Day)
		if err != nil {
			return nil, err
		}
		if seen[weekday] {
			continue
		}
		seen[weekday] = true
		weekdays = append(weekdays, weekday)
	}

	// v11 ships with all 7 days 00:00-23:59 as its unrestricted default. In v12,
	// an empty window set allows updates at any time without leaving a 23:00-23:59 gap.
	if len(weekdays) == 7 && strings.TrimSpace(src.StartTime) == "00:00" && strings.TrimSpace(src.EndTime) == "23:59" {
		return nil, nil
	}

	// Same start and end hour is rejected by v12; avoid deadlocking or failing upgrade.
	if start == end {
		catcher.Info("v11 upgrade: skipping zero-length update window", map[string]any{
			"startTime": src.StartTime,
			"endTime":   src.EndTime,
		})
		return nil, nil
	}

	windows := make([]maintenanceWindow, 0, len(weekdays))
	for _, weekday := range weekdays {
		windows = append(windows, maintenanceWindow{
			TenantID:     defaultTenantID,
			Weekday:      weekday,
			StartTime:    start,
			EndTime:      end,
			CreatedDate:  now,
			ModifiedDate: now,
		})
	}
	return windows, nil
}

func convertUpdateWindows(db *gorm.DB) error {
	if !tableExists(db, "utm_configuration_parameter") {
		logSkipTable("utm_configuration_parameter")
		return nil
	}

	var value *string
	if err := db.Raw(`SELECT conf_param_value
		FROM utm_configuration_parameter
		WHERE conf_param_short = 'utmstack.instance.update.frequency'
		LIMIT 1`).Scan(&value).Error; err != nil {
		return err
	}
	if value == nil || strings.TrimSpace(*value) == "" {
		catcher.Info("v11 upgrade: update window not configured", nil)
		return nil
	}

	windows, err := decodeV11UpdateWindows(*value, time.Now().UTC())
	if err != nil {
		return err
	}

	if err := db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("tenant_id = ?", defaultTenantID).Delete(&maintenanceWindow{}).Error; err != nil {
			return err
		}
		if len(windows) == 0 {
			return nil
		}
		return tx.Create(&windows).Error
	}); err != nil {
		return err
	}

	catcher.Info("v11 upgrade: update windows converted", map[string]any{"rows": len(windows)})
	return nil
}
