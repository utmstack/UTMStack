package dto

import "github.com/utmstack/utmstack/backend/pkg/database"

type WindowFilter struct {
	Name    string `form:"name"`
	Weekday *int   `form:"weekday"`
	database.Params
}
