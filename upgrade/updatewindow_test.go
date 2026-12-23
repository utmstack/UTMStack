package upgrade

import (
	"testing"
	"time"
)

func TestDecodeV11UpdateWindowsAllWeekDefaultLeavesUnrestricted(t *testing.T) {
	now := time.Date(2026, 12, 23, 0, 0, 0, 0, time.UTC)
	windows, err := decodeV11UpdateWindows(`{"days":[0,1,2,3,4,5,6],"startTime":"00:00","endTime":"23:59"}`, now)
	if err != nil {
		t.Fatalf("decodeV11UpdateWindows error: %v", err)
	}
	if len(windows) != 0 {
		t.Fatalf("v11 unrestricted default should produce 0 rows, got %d", len(windows))
	}
}

func TestDecodeV11UpdateWindowsMapsWeekdaysAndPreservesOvernightHours(t *testing.T) {
	now := time.Date(2026, 12, 23, 0, 0, 0, 0, time.UTC)
	// v11: 0=Sunday, 1=Monday -> v12: 6=Sunday, 0=Monday.
	windows, err := decodeV11UpdateWindows(`{"days":[0,1,1],"startTime":"22:00","endTime":"04:00"}`, now)
	if err != nil {
		t.Fatalf("decodeV11UpdateWindows error: %v", err)
	}
	if len(windows) != 2 {
		t.Fatalf("got %d windows, want 2", len(windows))
	}
	if windows[0].Weekday != 6 || windows[0].StartTime != 22 || windows[0].EndTime != 4 {
		t.Fatalf("windows[0] = %+v, want weekday=6 22..4", windows[0])
	}
	if windows[1].Weekday != 0 || windows[1].StartTime != 22 || windows[1].EndTime != 4 {
		t.Fatalf("windows[1] = %+v, want weekday=0 22..4", windows[1])
	}
}

func TestDecodeV11UpdateWindowsSkipsEqualStartEnd(t *testing.T) {
	now := time.Date(2026, 12, 23, 0, 0, 0, 0, time.UTC)
	windows, err := decodeV11UpdateWindows(`{"days":[1],"startTime":"02:00","endTime":"02:00"}`, now)
	if err != nil {
		t.Fatalf("decodeV11UpdateWindows error: %v", err)
	}
	if len(windows) != 0 {
		t.Fatalf("equal start/end should be skipped cleanly, got %+v", windows)
	}
}
