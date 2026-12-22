package main

import (
	"context"
	"time"

	"github.com/threatwinds/go-sdk/catcher"

	"github.com/utmstack/utmstack/backend/modules/integrations/connectors"
	"github.com/utmstack/utmstack/backend/modules/integrations/repository"
	"github.com/utmstack/utmstack/backend/pkg/env"
)

// natsStartWait is how long the backend waits for NATS when it starts.
const natsStartWait = 90 * time.Second

// natsRetryDelay is the pause between rounds of waiting for NATS.
const natsRetryDelay = 10 * time.Second

// waitForConfigStore keeps trying to open the store until it can, telling the log why each round failed.
// It only returns early if ctx ends, and then returns nil.
func waitForConfigStore[T any](ctx context.Context, open func(context.Context) (*T, error), delay time.Duration) *T {
	for attempt := 1; ; attempt++ {
		store, err := open(ctx)
		if err == nil {
			return store
		}

		_ = catcher.Error("integrations: NATS is not ready for the module configuration, waiting", err, map[string]any{"attempt": attempt})

		select {
		case <-ctx.Done():
			return nil
		case <-time.After(delay):
		}
	}
}

// integrationsConfigStore returns where the module groups of the integrations are kept. With NATS_URL
// it is NATS, encrypted, which is where the integrations' containers read them; the files an earlier
// version left in the pipeline folder are moved there. Without it, the folder is used, as before.
func integrationsConfigStore(cipher connectors.Cipher) connectors.ConfigRepository {
	configDir := env.String("INTEGRATIONS_CONFIG_DIR", "/workdir/pipeline", false)

	url := env.String("NATS_URL", "", false)
	if url == "" {
		catcher.Info("integrations: NATS_URL is not set, keeping the module configuration in files", nil)

		return repository.NewConfigStore(configDir)
	}

	// Falling back to files would split the configuration in two places, which is worse than not
	// starting. Panicking was not better: after a reboot NATS can spend a long while rebuilding its
	// streams, and a backend that exits meanwhile is only restarted into the same wait.
	store := waitForConfigStore(context.Background(), func(ctx context.Context) (*repository.NATSConfigStore, error) {
		return repository.NewNATSConfigStore(ctx, url, cipher, natsStartWait)
	}, natsRetryDelay)

	imported, err := store.MigrateFiles(context.Background(), configDir)
	if err != nil {
		_ = catcher.Error("integrations: some configuration files could not be moved to NATS; they were left in place", err, nil)
	}

	if imported > 0 {
		catcher.Info("integrations: moved the module configuration files into NATS", map[string]any{"integrations": imported})
	}

	return store
}
