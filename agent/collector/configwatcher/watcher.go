package configwatcher

import (
	"context"
	"path/filepath"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/utmstack/UTMStack/agent/utils"
)

// FallbackInterval is the safety-net reconcile period for watchers whose
// source may miss an event.
const FallbackInterval = 5 * time.Minute

func WatchFile(ctx context.Context, name, filePath string, debounce time.Duration, onConfigChange func()) {
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		utils.Logger.ErrorF("%s: failed to create fsnotify watcher: %v, falling back to polling", name, err)
		runPollingFallback(ctx, name, onConfigChange)
		return
	}
	defer watcher.Close()

	configDir := filepath.Dir(filePath)
	configBase := filepath.Base(filePath)

	if err := watcher.Add(configDir); err != nil {
		utils.Logger.ErrorF("%s: failed to watch config directory: %v, falling back to polling", name, err)
		runPollingFallback(ctx, name, onConfigChange)
		return
	}

	utils.Logger.Info("%s: watching config file for changes", name)

	fallbackTicker := time.NewTicker(FallbackInterval)
	defer fallbackTicker.Stop()

	var debounceTimer *time.Timer
	var debounced <-chan time.Time
	defer func() {
		if debounceTimer != nil {
			debounceTimer.Stop()
		}
	}()

	for {
		select {
		case <-ctx.Done():
			utils.Logger.Info("%s: stopping config watcher", name)
			return

		case event, ok := <-watcher.Events:
			if !ok {
				return
			}
			if filepath.Base(event.Name) != configBase {
				continue
			}
			if event.Op&(fsnotify.Write|fsnotify.Create) == 0 {
				continue
			}
			if debounce <= 0 {
				utils.Logger.Info("%s: config file changed, reconciling", name)
				onConfigChange()
				continue
			}
			if debounceTimer == nil {
				debounceTimer = time.NewTimer(debounce)
			} else {
				debounceTimer.Stop()
				debounceTimer.Reset(debounce)
			}
			debounced = debounceTimer.C

		case <-debounced:
			debounced = nil
			utils.Logger.Info("%s: config file changed, reconciling", name)
			onConfigChange()

		case err, ok := <-watcher.Errors:
			if !ok {
				return
			}
			utils.Logger.ErrorF("%s: fsnotify error: %v", name, err)

		case <-fallbackTicker.C:
			onConfigChange()
		}
	}
}

func runPollingFallback(ctx context.Context, name string, onConfigChange func()) {
	utils.Logger.Info("%s: using polling fallback", name)
	ticker := time.NewTicker(FallbackInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			utils.Logger.Info("%s: stopping config watcher", name)
			return
		case <-ticker.C:
			onConfigChange()
		}
	}
}
