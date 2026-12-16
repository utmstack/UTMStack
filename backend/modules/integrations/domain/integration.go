package domain

import (
	"time"

	"github.com/google/uuid"

	"gorm.io/datatypes"
)

type IngestType string

const (
	IngestTypeAgent     IngestType = "agent"
	IngestTypeCollector IngestType = "collector"
	IngestTypeForwarder IngestType = "forwarder"
	IngestTypePlugin    IngestType = "plugin"
)

func (t IngestType) Valid() bool {
	switch t {
	case IngestTypeAgent, IngestTypeCollector, IngestTypeForwarder, IngestTypePlugin:
		return true
	default:
		return false
	}
}

type IntegrationType string

const (
	IntegrationTypeBasic    IntegrationType = "basic"
	IntegrationTypeAdvanced IntegrationType = "advanced"
)

type Integration struct {
	ID          uuid.UUID      `gorm:"column:id;type:uuid;primaryKey;default:gen_random_uuid()"`
	TenantID    uuid.UUID      `gorm:"column:tenant_id;type:uuid;not null;uniqueIndex:idx_integration_tenant_name,priority:1;"`
	Name        string         `gorm:"column:name;size:128;not null;uniqueIndex:idx_integration_tenant_name,priority:2"`
	DataType    string         `gorm:"column:data_type;size:250;not null;"`
	Description string         `gorm:"column:description"`
	Icon        string         `gorm:"column:icon"`
	IngestType  IngestType     `gorm:"column:ingest_type;type:varchar(32);not null;check:chk_integration_ingest_type,ingest_type IN ('agent','collector','forwarder','plugin')"`
	Type        string         `gorm:"column:type;size:16;not null;default:'basic'"`
	SystemOwner bool           `gorm:"column:system_owner;not null;default:false"`
	Technology  datatypes.JSON `gorm:"column:technology;type:jsonb" json:"technology,omitempty"`
	CreatedAt   time.Time      `gorm:"column:created_at;not null;default:now()" json:"createdAt"`
}

func (Integration) TableName() string { return "integrations" }

func (Integration) SystemFlagColumn() string { return "system_owner" }
