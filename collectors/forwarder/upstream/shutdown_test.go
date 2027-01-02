package upstream

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/collectors/forwarder/utils"
)

func TestHandleGRPCStreamErrorContextReturnsImmediatelyWhenCancelled(t *testing.T) {
	utils.InitLogger(os.DevNull)

	origSleep := timeToSleep
	timeToSleep = 5 * time.Second
	t.Cleanup(func() { timeToSleep = origSleep })

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	logged := false
	start := time.Now()
	HandleGRPCStreamErrorContext(ctx, errors.New("EOF"), "test stream", &logged)
	if elapsed := time.Since(start); elapsed > 200*time.Millisecond {
		t.Fatalf("HandleGRPCStreamErrorContext took %v on cancelled ctx, want immediate return", elapsed)
	}
}

func TestHandleGRPCStreamErrorContextUnblocksMidBackoffOnCancel(t *testing.T) {
	utils.InitLogger(os.DevNull)

	origSleep := timeToSleep
	timeToSleep = 5 * time.Second
	t.Cleanup(func() { timeToSleep = origSleep })

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(50 * time.Millisecond)
		cancel()
	}()

	logged := false
	start := time.Now()
	HandleGRPCStreamErrorContext(ctx, errors.New("EOF"), "test stream", &logged)
	if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
		t.Fatalf("HandleGRPCStreamErrorContext took %v after cancel, want <500ms", elapsed)
	}
}
