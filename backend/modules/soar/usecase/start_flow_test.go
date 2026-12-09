package usecase

import (
	"context"
	"errors"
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
			id, err := u.StartFlow(ctx, path, []byte(`{"id":"sample","dataSource":"reporter"}`), "target", "analyst", true)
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
