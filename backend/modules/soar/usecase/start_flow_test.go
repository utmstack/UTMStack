package usecase

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/utmstack/utmstack/backend/modules/soar/connectors"
	"github.com/utmstack/utmstack/backend/modules/soar/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
)

type captureEnqueue struct {
	connectors.FlowRunRepository
	roots []domain.SoarExecution
	fail  error
}

func (r *captureEnqueue) CreateWithRoots(_ context.Context, run *domain.SoarFlowRun, roots []domain.SoarExecution) error {
	r.roots = roots
	run.ID = uuid.New()
	return r.fail
}

func TestStartFlowEnqueuesAllRootsBeforeAcknowledging(t *testing.T) {
	for _, tc := range []struct {
		name        string
		second      string
		writeErr    error
		wantStored  int
		wantSuccess bool
	}{
		{"complete", "second", nil, 2, true},
		{"missing root", "missing", nil, 0, false},
		{"uncommitted write", "second", errors.New("write failed"), 2, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const path = "fixture.yaml"
			store := NewFlowStore("", "")
			store.index[flowKey{"", path}] = &domain.StoredFlow{RelPath: path, Flow: domain.Flow{
				Roots: []string{"first", tc.second},
				Nodes: map[string]domain.FlowNode{"first": {Executor: "shell"}, "second": {Executor: "shell"}},
			}}
			runRepo := &captureEnqueue{fail: tc.writeErr}
			notified := false
			u := NewExecutionUsecase(nil, runRepo, store, nil, nil, func() { notified = true })
			ctx := authz.WithTenantID(context.Background(), uuid.NewString())
			id, err := u.StartFlow(ctx, path, []byte(`{"id":"sample","dataSource":"reporter"}`), domain.StartFlowOptions{Manual: true, Agent: "target", TriggeredBy: "analyst"})
			if (err == nil) != tc.wantSuccess || (id != uuid.Nil) != tc.wantSuccess || notified != tc.wantSuccess || len(runRepo.roots) != tc.wantStored {
				t.Fatalf("id %v, error %v, notified %t, roots %d", id, err, notified, len(runRepo.roots))
			}
			for _, root := range runRepo.roots {
				if root.Agent != "target" || root.AlertID != "sample" || root.TriggeredBy != "analyst" || root.Status != domain.ExecutionStatusPending {
					t.Fatalf("incorrect root context for %s", root.NodeID)
				}
			}
		})
	}
}

func TestResponseWorkflowBindings(t *testing.T) {
	const tenant = "9d616823-883a-426c-941c-647d4dd9160e"
	ctx := authz.WithTenantID(context.Background(), tenant)
	store := NewFlowStore("../../../../definitions/soar", t.TempDir())
	if err := store.Load(); err != nil {
		t.Fatal(err)
	}
	const record = `{"id":"bound","adversary":{"ip":"10.9.8.7","user":"origin-user"},"target":{"ip":"10.9.8.9","user":"destination-user"}}`
	for _, platform := range []string{"linux", "macos", "windows"} {
		for _, tc := range []struct{ path, field, chosen, other string }{
			{"iocMatch-" + platform + "-host-block-ip.yaml", "adversary.ip", "10.9.8.7", "10.9.8.9"},
			{platform + "-disable-adversary-user.yaml", "adversary.user", "origin-user", "destination-user"},
			{platform + "-disable-target-user.yaml", "target.user", "destination-user", "origin-user"},
		} {
			t.Run(tc.path, func(t *testing.T) {
				flow := store.Get(tenant, tc.path)
				if flow == nil || flow.ResponseField() != tc.field {
					t.Fatal("missing shipped response field")
				}
				runRepo := &captureEnqueue{}
				u := NewExecutionUsecase(nil, runRepo, store, nil, nil, nil)
				opts := domain.StartFlowOptions{Manual: true, Agent: "selected", ResponseField: tc.field}
				_, err := u.StartFlow(ctx, tc.path, []byte(record), opts)
				if err != nil || len(runRepo.roots) != 1 {
					t.Fatalf("unexpected roots or error: %v", err)
				}
				step := runRepo.roots[0]
				if step.Agent != "selected" || !strings.Contains(step.Command, "'"+tc.chosen+"'") || strings.Contains(step.Command, tc.other) || strings.Contains(step.Command, "$(alert.") {
					t.Fatal("wrong field or endpoint")
				}
			})
		}
	}
	const path = "iocMatch-linux-host-block-ip.yaml"
	for _, tc := range []struct {
		field, agent, record string
		shadow               bool
	}{
		{"target.user", "selected", record, false}, {"adversary.ip", "", record, false}, {"adversary.ip", "selected", `{"target":{"ip":"1.1.1.1"}}`, false},
		{"adversary.ip", "selected", `{"adversary":{"ip":"::ffff:10.1.2.3"},"target":{"ip":"10.1.2.3"}}`, false}, {"adversary.ip", "selected", record, true},
	} {
		if tc.shadow {
			store.index[flowKey{tenant, path}] = &domain.StoredFlow{RelPath: path}
		}
		runs := &captureEnqueue{}
		u := NewExecutionUsecase(nil, runs, store, nil, nil, nil)
		_, err := u.StartFlow(ctx, path, []byte(tc.record), domain.StartFlowOptions{Manual: true, Agent: tc.agent, ResponseField: tc.field})
		if !errors.Is(err, domain.ErrResponseBinding) || len(runs.roots) != 0 {
			t.Errorf("unexpected queue result for field %s: %v", tc.field, err)
		}
	}
}

func TestLocalResponseAccountArguments(t *testing.T) {
	const user = "d'Orazio"
	for _, candidate := range []string{user, "müller", "local.user-1", "Service Account"} {
		if !domain.ValidResponseValue("target.user", candidate) {
			t.Fatalf("expected local account %q", candidate)
		}
	}
	for _, candidate := range []string{"domain/user", "user@example.test", "Ops’Team", "Ops“Team", "group*", "a\nb", "-group", ".."} {
		if domain.ValidResponseValue("adversary.user", candidate) {
			t.Fatalf("unexpected local account %q", candidate)
		}
	}
	for shell, want := range map[string]string{"powershell": "'d''Orazio'", "sh": `'d'\''Orazio'`} {
		arg, err := Interpolate(context.Background(), nil, NewRootContext([]byte(`{"target":{"user":"d'Orazio"}}`)), "$(alert.target.user)", shell)
		if err != nil || arg != want {
			t.Fatalf("%s argument %q, error %v", shell, arg, err)
		}
	}
}
