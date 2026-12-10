package domain

import (
	"time"

	"github.com/google/uuid"
)

type TenantStatus string

const (
	StatusActive     TenantStatus = "ACTIVE"
	StatusSuspended  TenantStatus = "SUSPENDED"
	StatusTerminated TenantStatus = "TERMINATED"
)

type Tenant struct {
	ID            uuid.UUID     `gorm:"type:uuid;primaryKey;default:gen_random_uuid()" json:"id"`
	Name          string        `gorm:"size:255;not null" json:"name"`
	Status        TenantStatus  `gorm:"size:16;not null;default:ACTIVE;index" json:"status"`
	Limits        Limits        `gorm:"embedded;embeddedPrefix:limit_" json:"limits"`
	CreatedAt     time.Time     `json:"createdAt"`
	UpdatedAt     time.Time     `json:"updatedAt"`
}

type Limits struct {
	MaxAIRequests *int `gorm:"column:max_ai_requests" json:"maxAIRequests"`
}

func (l Limits) Valid() bool {
	return l.MaxAIRequests == nil || *l.MaxAIRequests >= 0
}

func (l Limits) AllowanceOf(instanceLimit int) int {
	if l.MaxAIRequests == nil {
		return instanceLimit
	}
	if instanceLimit < 0 {
		return *l.MaxAIRequests
	}
	// A tenant is never handed more of the instance's quota than it has.
	if *l.MaxAIRequests > instanceLimit {
		return instanceLimit
	}
	return *l.MaxAIRequests
}

func (Tenant) TableName() string { return "tenant" }
