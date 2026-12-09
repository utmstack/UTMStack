package upgrade

import (
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// tenantRow is the v12 tenant table shape, re-declared here so the upgrade
// module has no dependency on the backend.
type tenantRow struct {
	ID            uuid.UUID `gorm:"type:uuid;primaryKey"`
	Name          string    `gorm:"size:255;not null"`
	Status        string    `gorm:"size:16;not null;default:ACTIVE;index"`
	SupportAccess string    `gorm:"size:8;not null;default:NONE"`
	CreatedAt     time.Time
	UpdatedAt     time.Time
}

func (tenantRow) TableName() string { return "tenant" }

func ensureDefaultTenant(db *gorm.DB) error {
	tenant := tenantRow{
		ID:            defaultTenantID,
		Name:          defaultTenantDBName,
		Status:        "ACTIVE",
		SupportAccess: "NONE",
	}
	return db.Clauses(clause.OnConflict{DoNothing: true}).Create(&tenant).Error
}
