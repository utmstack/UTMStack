package main

import "time"

const (
	// Keep catch-up slices to 1h so high-volume tenants finish quickly, stay well within
	// Entra ID token lifetimes, and make steady checkpoint progress across restarts.
	maxCollectionWindow = 1 * time.Hour
	// Clamp short of the API's 7 day retention: the request is issued seconds after now is captured.
	maxCollectionLookback = 6 * 24 * time.Hour
)

func nextWindow(position, now time.Time, size time.Duration) (time.Time, time.Time, bool) {
	if size <= 0 || !position.Before(now) {
		return time.Time{}, time.Time{}, false
	}

	end := position.Add(size)
	if end.After(now) {
		end = now
	}

	return position, end, true
}
