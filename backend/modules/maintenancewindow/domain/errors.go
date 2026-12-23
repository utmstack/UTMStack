package domain

import (
	"errors"
	"fmt"
)

var (
	ErrNotFound      = errors.New("not found")
	ErrIDForbidden   = errors.New("id must be absent on create")
	ErrIDRequired    = errors.New("id is required for update")
	ErrInvalidWindow = errors.New("invalid maintenance window")
)

func (w MaintenanceWindow) Validate() error {
	if w.Weekday < 0 || w.Weekday > 6 {
		return fmt.Errorf("%w: weekday must be 0-6, got %d", ErrInvalidWindow, w.Weekday)
	}
	if w.StartTime < 0 || w.StartTime > 23 {
		return fmt.Errorf("%w: startTime must be 0-23, got %d", ErrInvalidWindow, w.StartTime)
	}
	if w.EndTime < 0 || w.EndTime > 23 {
		return fmt.Errorf("%w: endTime must be 0-23, got %d", ErrInvalidWindow, w.EndTime)
	}
	if w.StartTime == w.EndTime {
		return fmt.Errorf("%w: startTime and endTime must differ, got %d", ErrInvalidWindow, w.StartTime)
	}
	return nil
}
