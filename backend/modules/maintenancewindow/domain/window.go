package domain

import (
	"time"

	"github.com/google/uuid"
)

type MaintenanceWindow struct {
	ID           uuid.UUID `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	TenantID     uuid.UUID `gorm:"column:tenant_id;type:uuid;not null;index" json:"-"`
	Name         string    `gorm:"column:name;size:100;not null;uniqueIndex:idx_maintenance_window_tenant_name,priority:1" json:"name"`
	Weekday      int       `gorm:"column:weekday;not null;index" json:"weekday"`
	StartTime    int       `gorm:"column:start_time;not null" json:"startTime"`
	EndTime      int       `gorm:"column:end_time;not null" json:"endTime"`
	CreatedDate  time.Time `gorm:"column:created_date" json:"createdDate"`
	ModifiedDate time.Time `gorm:"column:modified_date" json:"modifiedDate"`
}

func (MaintenanceWindow) TableName() string { return "maintenance_window" }
