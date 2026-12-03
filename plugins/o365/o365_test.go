package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/utmstack/UTMStack/plugins/o365/config"
)

func makeTestGroup(id int32, name, secret string) *config.ModuleGroup {
	return &config.ModuleGroup{
		Id:        id,
		GroupName: name,
		ModuleGroupConfigurations: []*config.Configuration{
			{ConfKey: "office365_tenant_id", ConfValue: "tenant-1"},
			{ConfKey: "office365_client_id", ConfValue: "client-1"},
			{ConfKey: "office365_client_secret", ConfValue: secret},
			{ConfKey: "office365_cloud_environment", ConfValue: "Commercial"},
		},
	}
}

func TestWindowCatchUpOneHourAndLookbackClamp(t *testing.T) {
	if maxCollectionWindow != time.Hour {
		t.Fatalf("expected 1h maxCollectionWindow, got %v", maxCollectionWindow)
	}

	statePath := filepath.Join(t.TempDir(), "o365_state.json")
	positions := newWindowPositions(statePath)
	grp := makeTestGroup(5, "Office 365 ", "sec")

	now := time.Date(2026, 12, 3, 18, 0, 0, 0, time.UTC)
	// Seed 10 days ago to test 6-day clamp + 1h windowing.
	positions.advanceTo(grp, now.Add(-10*24*time.Hour))

	var gotStart, gotEnd time.Time
	res := collectGroup(context.Background(), positions, grp, now, now.Add(-5*time.Minute), func(ctx context.Context, start, end time.Time, g *config.ModuleGroup) error {
		gotStart, gotEnd = start, end
		return nil
	})

	if !res.succeeded || res.caughtUp {
		t.Fatalf("expected succeeded=true, caughtUp=false; got %+v", res)
	}
	expectedStart := now.Add(-maxCollectionLookback)
	if !gotStart.Equal(expectedStart) || !gotEnd.Equal(expectedStart.Add(time.Hour)) {
		t.Fatalf("expected [%v, %v], got [%v, %v]", expectedStart, expectedStart.Add(time.Hour), gotStart, gotEnd)
	}
	if pos := positions.positionFor(grp.Id, now); !pos.Equal(gotEnd) {
		t.Fatalf("expected persisted position %v, got %v", gotEnd, pos)
	}
}

func TestGroupSchedulerIndependentTenantsNoHeadOfLineBlocking(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "o365_state.json")
	positions := newWindowPositions(statePath)

	now := time.Date(2026, 12, 3, 18, 0, 0, 0, time.UTC)
	slowGroup := makeTestGroup(5, "Office 365 ", "sec5")
	fastGroup := makeTestGroup(11, "Office 365 - Tenant Educacion Terciaria", "sec11")

	// Put fastGroup 3 hours behind so it must complete 3 catch-up slices while slowGroup is blocked.
	positions.advanceTo(slowGroup, now.Add(-5*time.Hour))
	positions.advanceTo(fastGroup, now.Add(-3*time.Hour))

	slowStarted := make(chan struct{}, 1)
	releaseSlow := make(chan struct{})
	var fastPulls atomic.Int32
	fastCaughtUp := make(chan struct{})
	var closeOnce sync.Once

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	sched := newGroupScheduler(ctx, positions, 5*time.Minute, 5*time.Millisecond, 50*time.Millisecond, func(grp *config.ModuleGroup) pullFunc {
		if grp.Id == slowGroup.Id {
			return func(pctx context.Context, start, end time.Time, g *config.ModuleGroup) error {
				select {
				case slowStarted <- struct{}{}:
				default:
				}
				select {
				case <-releaseSlow:
					return nil
				case <-pctx.Done():
					return pctx.Err()
				}
			}
		}
		return func(pctx context.Context, start, end time.Time, g *config.ModuleGroup) error {
			if fastPulls.Add(1) >= 3 {
				closeOnce.Do(func() { close(fastCaughtUp) })
			}
			return nil
		}
	})
	sched.nowFn = func() time.Time { return now }

	sched.sync(&config.ConfigurationSection{
		ModuleActive: true,
		ModuleGroups: []*config.ModuleGroup{slowGroup, fastGroup},
	})

	select {
	case <-slowStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("slow group never started")
	}

	// Fast group must catch up all 3 hours while slow group is STILL blocked!
	select {
	case <-fastCaughtUp:
	case <-time.After(2 * time.Second):
		t.Fatalf("fast group was blocked by slow group; fastPulls=%d", fastPulls.Load())
	}

	close(releaseSlow)
	sched.stopAll()

	if pos := positions.positionFor(fastGroup.Id, time.Time{}); !pos.Equal(now) {
		t.Fatalf("expected fast group caught up to %v, got %v", now, pos)
	}
}

func TestGroupSchedulerRestartsOnConfigChangeAndStopsOnRemoval(t *testing.T) {
	statePath := filepath.Join(t.TempDir(), "o365_state.json")
	positions := newWindowPositions(statePath)

	var created atomic.Int32
	v2Seen := make(chan struct{})
	var v2Once sync.Once

	sched := newGroupScheduler(context.Background(), positions, 10*time.Millisecond, 5*time.Millisecond, 10*time.Millisecond, func(grp *config.ModuleGroup) pullFunc {
		created.Add(1)
		secret := ""
		for _, c := range grp.ModuleGroupConfigurations {
			if c.ConfKey == "office365_client_secret" {
				secret = c.ConfValue
			}
		}
		return func(ctx context.Context, start, end time.Time, g *config.ModuleGroup) error {
			if secret == "secret-v2" {
				v2Once.Do(func() { close(v2Seen) })
			}
			return nil
		}
	})

	sched.sync(&config.ConfigurationSection{
		ModuleActive: true,
		ModuleGroups: []*config.ModuleGroup{makeTestGroup(10, "Tenant", "secret-v1")},
	})

	// Unchanged config must not restart the worker.
	sched.sync(&config.ConfigurationSection{
		ModuleActive: true,
		ModuleGroups: []*config.ModuleGroup{makeTestGroup(10, "Tenant", "secret-v1")},
	})
	if got := created.Load(); got != 1 {
		t.Fatalf("expected 1 worker for unchanged config, got %d", got)
	}

	// Secret rotation must restart the worker.
	sched.sync(&config.ConfigurationSection{
		ModuleActive: true,
		ModuleGroups: []*config.ModuleGroup{makeTestGroup(10, "Tenant", "secret-v2")},
	})
	select {
	case <-v2Seen:
	case <-time.After(2 * time.Second):
		t.Fatal("restarted worker with secret-v2 never ran")
	}

	// Deactivating stops all workers cleanly.
	sched.sync(&config.ConfigurationSection{ModuleActive: false})
	sched.stopAll()
}

func TestStreamLogsConcurrentFetchTokenRefreshAndSSRFGuard(t *testing.T) {
	origDelay := contentRetryDelay
	contentRetryDelay = 1 * time.Millisecond
	defer func() { contentRetryDelay = origDelay }()

	var tokenCalls atomic.Int32
	var blobCalls atomic.Int32
	var subCalls atomic.Int32

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/tenant-1/oauth2/v2.0/token":
			n := tokenCalls.Add(1)
			_ = json.NewEncoder(w).Encode(MicrosoftLoginResponse{
				TokenType:   "Bearer",
				Expires:     3600,
				AccessToken: fmt.Sprintf("tok-%d", n),
			})
		case r.URL.Path == "/api/v1.0/tenant-1/activity/feed/subscriptions/start":
			subCalls.Add(1)
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"code":"AF20024","message":"The subscription is already enabled."}}`))
		case r.URL.Path == "/api/v1.0/tenant-1/activity/feed/subscriptions/content":
			if r.URL.Query().Get("page") == "" {
				w.Header().Set("NextPageUri", srv.URL+"/api/v1.0/tenant-1/activity/feed/subscriptions/content?page=2")
				list := make([]ContentList, 10)
				for i := range list {
					list[i] = ContentList{ContentUri: fmt.Sprintf("%s/api/v1.0/tenant-1/activity/feed/audit/blob-%d", srv.URL, i)}
				}
				_ = json.NewEncoder(w).Encode(list)
			} else {
				list := make([]ContentList, 10)
				for i := range list {
					list[i] = ContentList{ContentUri: fmt.Sprintf("%s/api/v1.0/tenant-1/activity/feed/audit/blob-%d", srv.URL, 10+i)}
				}
				_ = json.NewEncoder(w).Encode(list)
			}
		default:
			// Simulate token expiry on first blob hit with tok-1, forcing a coalesced refresh to tok-2.
			if r.Header.Get("Authorization") == "Bearer tok-1" && blobCalls.Add(1) >= 3 {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"expired token"}`))
				return
			}
			_ = json.NewEncoder(w).Encode(ContentDetailsResponse{
				{"Id": r.URL.Path, "Operation": "UserLoggedIn"},
			})
		}
	}))
	defer srv.Close()

	proc := &OfficeProcessor{
		GroupName:     "Office 365 ",
		TenantId:      "tenant-1",
		ClientId:      "client-1",
		ClientSecret:  "secret-1",
		Subscriptions: []string{"Audit.AzureActiveDirectory"},
		CloudConfig: CloudConfig{
			LoginAuthority:     srv.URL + "/",
			ManagementEndpoint: srv.URL + "/",
			Scope:              srv.URL + "/.default",
		},
	}

	var emittedMu sync.Mutex
	var emitted []string
	start := time.Date(2026, 12, 3, 17, 0, 0, 0, time.UTC)
	end := time.Date(2026, 12, 3, 18, 0, 0, 0, time.UTC)

	if err := proc.PullWindow(context.Background(), start, end, func(raw string) {
		emittedMu.Lock()
		emitted = append(emitted, raw)
		emittedMu.Unlock()
	}); err != nil {
		t.Fatalf("PullWindow failed: %v", err)
	}

	if len(emitted) != 20 {
		t.Fatalf("expected 20 streamed events across 2 pages, got %d", len(emitted))
	}
	if calls := tokenCalls.Load(); calls != 2 {
		t.Fatalf("expected exactly 2 OAuth calls (initial + 1 coalesced 401 refresh), got %d", calls)
	}

	// Second PullWindow should skip redundant StartSubscriptions call.
	if err := proc.PullWindow(context.Background(), start, end, func(string) {}); err != nil {
		t.Fatalf("second PullWindow failed: %v", err)
	}
	if got := subCalls.Load(); got != 1 {
		t.Fatalf("expected StartSubscriptions called once across windows, got %d", got)
	}

	// SSRF guard: reject ContentUri pointing to a different host before sending Bearer token.
	if _, err := proc.GetContentDetails(context.Background(), "https://evil.example.com/steal"); err == nil {
		t.Fatal("expected error for off-origin ContentUri")
	}
}

func TestRetryWaitHonorsRetryAfterHeaderAndCapsAtMax(t *testing.T) {
	h := http.Header{}
	h.Set("Retry-After", "7")
	if got := retryWait(h, 2*time.Second); got != 7*time.Second {
		t.Fatalf("expected 7s, got %v", got)
	}
	h.Set("Retry-After", "999")
	if got := retryWait(h, 2*time.Second); got != maxRetryAfterWait {
		t.Fatalf("expected %v cap, got %v", maxRetryAfterWait, got)
	}
	if got := retryWait(nil, 4*time.Second); got != 4*time.Second {
		t.Fatalf("expected fallback 4s, got %v", got)
	}
}
