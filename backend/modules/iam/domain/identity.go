package domain

import (
	"time"

	"github.com/google/uuid"
)

type Identity struct {
	ID           uuid.UUID `gorm:"type:uuid;primaryKey;default:gen_random_uuid()"`
	Email        string    `gorm:"size:254;not null;uniqueIndex"`
	PasswordHash *string   `gorm:"size:60"`
	CreatedAt    time.Time
	UpdatedAt    time.Time
}

func (Identity) TableName() string { return "identity" }
