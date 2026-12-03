package main

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/threatwinds/go-sdk/catcher"
	"github.com/utmstack/UTMStack/plugins/o365/config"
)

const (
	defaultPullInterval = 5 * time.Minute
	defaultCatchUpDelay = 5 * time.Second
	defaultRetryDelay   = 1 * time.Minute
)

type windowPositions struct {
	mu   sync.Mutex
	path string
	at   map[int32]persistedGroup
}

func newWindowPositions(path string) *windowPositions {
	return &windowPositions{path: path, at: loadPositions(path)}
}

func (w *windowPositions) positionFor(groupID int32, seed time.Time) time.Time {
	w.mu.Lock()
	defer w.mu.Unlock()

	position, seen := w.at[groupID]
	if !seen {
		w.at[groupID] = persistedGroup{WindowEnd: seed}
		return seed
	}
	return position.WindowEnd
}

func (w *windowPositions) advanceTo(group *config.ModuleGroup, at time.Time) {
	w.mu.Lock()
	defer w.mu.Unlock()

	w.at[group.Id] = persistedGroup{GroupName: group.GroupName, WindowEnd: at}
	savePositions(w.path, w.at)
}

func (w *windowPositions) retain(groupIDs map[int32]struct{}) {
	// An empty list means the configuration has not loaded yet, so pruning would recreate the gap.
	if len(groupIDs) == 0 {
		return
	}

	w.mu.Lock()
	defer w.mu.Unlock()

	dropped := false
	for id := range w.at {
		if _, configured := groupIDs[id]; !configured {
			delete(w.at, id)
			dropped = true
		}
	}

	if dropped {
		savePositions(w.path, w.at)
	}
}

type pullFunc func(ctx context.Context, startTime, endTime time.Time, group *config.ModuleGroup) error

// collectResult captures whether a single pull step succeeded and reached "now".
type collectResult struct {
	succeeded bool
	caughtUp  bool
}

func collectGroup(ctx context.Context, positions *windowPositions, group *config.ModuleGroup, now, seed time.Time, doPull pullFunc) collectResult {
	position := positions.positionFor(group.Id, seed)

	if oldest := now.Add(-maxCollectionLookback); position.Before(oldest) {
		_ = catcher.Error("collection position was older than the lookback limit, that much backlog was skipped", nil, map[string]any{
			"process":   "plugin_com.utmstack.o365",
			"group":     group.GroupName,
			"skipped":   oldest.Sub(position).String(),
			"from":      position.Format(time.RFC3339),
			"resumedAt": oldest.Format(time.RFC3339),
		})

		position = oldest
		positions.advanceTo(group, oldest)
	}

	start, end, ok := nextWindow(position, now, maxCollectionWindow)
	if !ok {
		return collectResult{succeeded: true, caughtUp: true}
	}

	// Leaving the position at a failed window's start is what makes that range retryable.
	if err := doPull(ctx, start, end, group); err != nil || ctx.Err() != nil {
		return collectResult{succeeded: false, caughtUp: false}
	}

	positions.advanceTo(group, end)
	return collectResult{succeeded: true, caughtUp: !end.Before(now)}
}

type groupWorker struct {
	signature string
	cancel    context.CancelFunc
	done      chan struct{}
}

// groupScheduler runs one independent polling goroutine per configured O365
// group so a slow or failing tenant can never stall other tenants.
type groupScheduler struct {
	mu           sync.Mutex
	parentCtx    context.Context
	positions    *windowPositions
	pullInterval time.Duration
	catchUpDelay time.Duration
	retryDelay   time.Duration
	nowFn        func() time.Time
	newPuller    func(group *config.ModuleGroup) pullFunc
	workers      map[int32]*groupWorker
}

func newGroupScheduler(
	parentCtx context.Context,
	positions *windowPositions,
	pullInterval, catchUpDelay, retryDelay time.Duration,
	newPuller func(group *config.ModuleGroup) pullFunc,
) *groupScheduler {
	return &groupScheduler{
		parentCtx:    parentCtx,
		positions:    positions,
		pullInterval: pullInterval,
		catchUpDelay: catchUpDelay,
		retryDelay:   retryDelay,
		nowFn:        func() time.Time { return time.Now().UTC() },
		newPuller:    newPuller,
		workers:      make(map[int32]*groupWorker),
	}
}

func groupConfigSignature(group *config.ModuleGroup) string {
	if group == nil {
		return ""
	}
	parts := make([]string, 0, len(group.ModuleGroupConfigurations)+1)
	parts = append(parts, "name="+group.GroupName)
	for _, c := range group.ModuleGroupConfigurations {
		parts = append(parts, c.ConfKey+"="+c.ConfValue)
	}
	sort.Strings(parts[1:])
	return strings.Join(parts, "\x00")
}

func (s *groupScheduler) sync(newConfig *config.ConfigurationSection) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if newConfig == nil || !newConfig.ModuleActive {
		if len(s.workers) > 0 {
			catcher.Info("Module deactivated, stopping all group workers", map[string]any{
				"process": "plugin_com.utmstack.o365",
			})
		}
		for id, w := range s.workers {
			w.cancel()
			delete(s.workers, id)
		}
		return
	}

	desired := make(map[int32]*config.ModuleGroup, len(newConfig.ModuleGroups))
	configuredIDs := make(map[int32]struct{}, len(newConfig.ModuleGroups))
	for _, grp := range newConfig.ModuleGroups {
		if grp == nil {
			continue
		}
		desired[grp.Id] = grp
		configuredIDs[grp.Id] = struct{}{}
	}
	s.positions.retain(configuredIDs)

	for id, w := range s.workers {
		grp, exists := desired[id]
		if !exists {
			catcher.Info("Group removed from configuration", map[string]any{
				"process": "plugin_com.utmstack.o365",
				"groupId": id,
			})
			w.cancel()
			delete(s.workers, id)
			continue
		}
		if w.signature != groupConfigSignature(grp) {
			catcher.Info("Group configuration changed, restarting worker", map[string]any{
				"process": "plugin_com.utmstack.o365",
				"group":   grp.GroupName,
				"groupId": id,
			})
			w.cancel()
			delete(s.workers, id)
		}
	}

	for id, grp := range desired {
		if _, running := s.workers[id]; running {
			continue
		}
		catcher.Info("New group added to configuration", map[string]any{
			"process": "plugin_com.utmstack.o365",
			"group":   grp.GroupName,
			"groupId": id,
		})
		doPull := s.newPuller(grp)
		ctx, cancel := context.WithCancel(s.parentCtx)
		done := make(chan struct{})
		w := &groupWorker{
			signature: groupConfigSignature(grp),
			cancel:    cancel,
			done:      done,
		}
		s.workers[id] = w
		go s.runGroup(ctx, grp, doPull, done)
	}
}

func (s *groupScheduler) stopAll() {
	s.mu.Lock()
	workers := make([]*groupWorker, 0, len(s.workers))
	for id, w := range s.workers {
		w.cancel()
		workers = append(workers, w)
		delete(s.workers, id)
	}
	s.mu.Unlock()

	for _, w := range workers {
		<-w.done
	}
}

func (s *groupScheduler) runGroup(ctx context.Context, group *config.ModuleGroup, doPull pullFunc, done chan struct{}) {
	defer close(done)

	for {
		if ctx.Err() != nil {
			return
		}

		now := s.nowFn()
		res := collectGroup(ctx, s.positions, group, now, now.Add(-s.pullInterval), doPull)
		if ctx.Err() != nil {
			return
		}

		var wait time.Duration
		switch {
		case !res.succeeded:
			wait = s.retryDelay
		case !res.caughtUp:
			wait = s.catchUpDelay
		default:
			wait = s.pullInterval
		}

		if !sleepWithContext(ctx, wait) {
			return
		}
	}
}
