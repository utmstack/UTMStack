package domain

import (
	"errors"
	"fmt"
)

var (
	ErrNotFound     = errors.New("not found")
	ErrIDForbidden  = errors.New("id must be absent on create")
	ErrIDRequired   = errors.New("id is required for update")
	ErrNameRequired = errors.New("name is required")
)

func (w MaintenanceWindow) Validate() error {
	if w.Name == "" {
		return ErrNameRequired
	}
	if w.Weekday < 0 || w.Weekday > 6 {
		return fmt.Errorf("weekday must be 0-6, got %d", w.Weekday)
	}
	if w.StartTime < 0 || w.StartTime > 23 {
		return fmt.Errorf("startTime must be 0-23, got %d", w.StartTime)
	}
	if w.EndTime < 0 || w.EndTime > 23 {
		return fmt.Errorf("endTime must be 0-23, got %d", w.EndTime)
	}
	return nil
}
