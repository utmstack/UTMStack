package dto

import (
	"github.com/google/uuid"

	"github.com/utmstack/utmstack/backend/pkg/database"
)

type WindowFilter struct {
	Name    string `form:"name"`
	Weekday *int   `form:"weekday"`
	database.Params
}

type UpdateWindowUpsertDto struct {
	ID       *uuid.UUID  `json:"id,omitempty"`
	TenantID uuid.UUID   `json:"tenant_id,omitempty"`
	Window   []WindowDto `json:"window_dto"`
}

type WindowDto struct {
	Weekday   int `json:"weekday"`
	StartTime int `json:"start_time"`
	EndTime   int `json:"end_time"`
}
