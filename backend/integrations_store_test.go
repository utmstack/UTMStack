package main

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestTheBackendWaitsForNATSInsteadOfGivingUp(t *testing.T) {
	calls := 0
	want := new(int)

	got := waitForConfigStore(context.Background(), func(context.Context) (*int, error) {
		calls++
		if calls < 4 {
			return nil, errors.New("context deadline exceeded")
		}

		return want, nil
	}, time.Millisecond)

	if got != want || calls != 4 {
		t.Fatalf("got %p after %d attempts", got, calls)
	}
}

func TestWaitingForNATSStopsWhenTheContextEnds(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	got := waitForConfigStore(ctx, func(context.Context) (*int, error) { return nil, errors.New("down") }, time.Hour)
	if got != nil {
		t.Fatal("expected nil once the context is done")
	}
}
