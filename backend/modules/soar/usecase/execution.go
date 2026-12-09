package usecase

import (
	"context"
	"encoding/json"
	"net/netip"
	"time"

	"github.com/utmstack/utmstack/backend/pkg/authz"

	"github.com/google/uuid"
	"github.com/threatwinds/go-sdk/catcher"
	"github.com/tidwall/gjson"

	"github.com/utmstack/utmstack/backend/modules/soar/connectors"
	"github.com/utmstack/utmstack/backend/modules/soar/domain"
	"github.com/utmstack/utmstack/backend/modules/soar/dto"
	"github.com/utmstack/utmstack/backend/pkg/database"
)

type executionUsecase struct {
	repo   connectors.ExecutionRepository
	runs   connectors.FlowRunRepository
	flows  *FlowStore
	agents connectors.AgentUsecase
	vars   connectors.VariableUsecase
	notify func() // signals the dispatcher to drain immediately after enqueue (may be nil)
}

func NewExecutionUsecase(
	repo connectors.ExecutionRepository,
	runs connectors.FlowRunRepository,
	flows *FlowStore,
	agents connectors.AgentUsecase,
	vars connectors.VariableUsecase,
	notify func(),
) connectors.ExecutionUsecase {
	return &executionUsecase{repo: repo, runs: runs, flows: flows, agents: agents, vars: vars, notify: notify}
}

func (u *executionUsecase) HandleMatch(ctx context.Context, req dto.MatchRequest) error {
	tenant := authz.TenantIDFromContext(ctx)
	sf := u.flows.Get(tenant, req.RulePath)
	if sf == nil || !sf.Active() {
		return nil
	}
	flow := sf.Flow
	if len(flow.Roots) == 0 || len(flow.Nodes) == 0 {
		return nil
	}
	alertJSON := req.Alert
	if gjson.GetBytes(alertJSON, "parentId").String() != "" {
		return nil
	}
	_, err := u.StartFlow(ctx, req.RulePath, alertJSON, domain.StartFlowOptions{})
	return err
}

// StartFlow enqueues one run of the flow at relPath from the raw alert JSON:
// flow run row, then a root execution per root. The dispatcher does the rest.
// agentOverride wins over alert.dataSource for shell roots; triggeredBy is the
// audit login for manual runs (empty when the match plugin fired the flow).
func (u *executionUsecase) StartFlow(ctx context.Context, relPath string, alertJSON []byte, opts domain.StartFlowOptions) (uuid.UUID, error) {
	if len(alertJSON) == 0 {
		alertJSON = json.RawMessage(`{}`)
	}
	tenant := authz.TenantIDFromContext(ctx)
	sf := u.flows.Get(tenant, relPath)
	if sf == nil {
		return uuid.Nil, domain.ErrFlowNotFound
	}
	if opts.ResponseField != "" {
		if !opts.Manual || opts.Agent == "" || sf.ResponseField() != opts.ResponseField {
			return uuid.Nil, domain.ErrResponseBinding
		}
	}
	if opts.ResponseField == "adversary.ip" {
		adversary, aErr := netip.ParseAddr(gjson.GetBytes(alertJSON, "adversary.ip").String())
		target, tErr := netip.ParseAddr(gjson.GetBytes(alertJSON, "target.ip").String())
		if aErr == nil && tErr == nil && adversary.Unmap() == target.Unmap() {
			return uuid.Nil, domain.ErrResponseBinding
		}
	}
	if field := sf.ResponseField(); field != "" {
		value := gjson.GetBytes(alertJSON, field)
		if value.Type != gjson.String || !domain.ValidResponseValue(field, value.String()) {
			return uuid.Nil, domain.ErrResponseBinding
		}
	}
	if !opts.Manual && !sf.Active() {
		return uuid.Nil, domain.ErrFlowNotStarted
	}
	flow := sf.Flow
	if len(flow.Roots) == 0 || len(flow.Nodes) == 0 {
		return uuid.Nil, domain.ErrFlowNotStarted
	}
	alertID := gjson.GetBytes(alertJSON, "id").String()
	tenantUUID, tenantErr := uuid.Parse(tenant)
	if tenantErr != nil {
		return uuid.Nil, catcher.Error("soar: invalid tenant id in context", tenantErr, map[string]any{"tenant": tenant})
	}

	run := &domain.SoarFlowRun{
		TenantID:  tenantUUID,
		RulePath:  relPath,
		AlertID:   alertID,
		AlertJSON: alertJSON,
		MaxDepth:  flow.ResolvedMaxDepth(),
		Status:    domain.ExecutionStatusPending,
		StartedAt: time.Now().UTC(),
	}
	roots := make([]domain.SoarExecution, 0, len(flow.Roots))

	bag := NewRootContext(alertJSON)

	for _, rootID := range flow.Roots {
		node, ok := flow.Nodes[rootID]
		if !ok {
			return uuid.Nil, catcher.Error("soar: root references missing node", nil, map[string]any{"rule": relPath, "root": rootID})
		}
		agent, resErr := u.resolveAgentForNode(ctx, flow, node, bag, alertJSON, opts.Agent)
		if resErr != nil {
			return uuid.Nil, catcher.Error("soar: agent resolution failed", resErr, map[string]any{"rule": relPath, "root": rootID})
		}
		params, ierr := InterpolateJSON(ctx, nil, bag, node.Params)
		if ierr != nil {
			return uuid.Nil, catcher.Error("soar: params interpolation failed", ierr, map[string]any{"rule": relPath, "root": rootID})
		}
		command, ierr := Interpolate(ctx, nil, bag, node.Command, node.Shell)
		if ierr != nil {
			return uuid.Nil, catcher.Error("soar: command interpolation failed", ierr, map[string]any{"rule": relPath, "root": rootID})
		}

		roots = append(roots, domain.SoarExecution{
			TenantID:    tenantUUID,
			Origin:      domain.ExecutionOriginFlow,
			TriggeredBy: opts.TriggeredBy,
			RulePath:    relPath,
			AlertID:     alertID,
			NodeID:      rootID,
			Depth:       0,
			Kind:        node.Kind,
			Executor:    node.Executor,
			Params:      params,
			Context:     json.RawMessage(bag),
			Command:     command,
			Shell:       node.Shell,
			Agent:       agent,
			Status:      domain.ExecutionStatusPending,
			StartedAt:   time.Now().UTC(),
		})
	}
	if err := u.runs.CreateWithRoots(ctx, run, roots); err != nil {
		return uuid.Nil, catcher.Error("soar: failed to enqueue flow run", err, map[string]any{"rule": relPath})
	}
	if u.notify != nil {
		u.notify()
	}
	return run.ID, nil
}

// resolveAgentForNode picks the target agent for a shell node. Non-shell
// executors return "" (no agent needed). agentOverride (manual trigger) wins
// when the node has no explicit Agent; otherwise Node.Agent wins when set;
// otherwise we default to the box that raised the alert (alert.dataSource) —
// the common "restart the service on the affected host" pattern.
// ExcludedAgents only applies in the auto-resolve path: an explicit Agent (or
// operator override) is treated as an override that bypasses the deny list.
func (u *executionUsecase) resolveAgentForNode(ctx context.Context, _ domain.Flow, node domain.FlowNode, bag ContextBag, alertJSON []byte, agentOverride string) (string, error) {
	if node.Executor != "shell" {
		return "", nil
	}
	if node.Agent != "" {
		return Interpolate(ctx, u.vars, bag, node.Agent, "")
	}
	// A manual trigger's agent override wins; the alert's dataSource is
	// only the fallback for when no override was supplied.
	src := agentOverride
	if src == "" {
		src = gjson.GetBytes(alertJSON, "dataSource").String()
	}
	for _, x := range node.ExcludedAgents {
		if x == src {
			return "", nil // returns empty → shell executor fails with ErrAgentNotFound → on_error fires
		}
	}
	return src, nil
}

func (u *executionUsecase) List(ctx context.Context, f dto.ExecutionFilters) (*database.List[dto.ExecutionResponse], error) {
	executions, total, err := u.repo.List(ctx, connectors.ExecutionFilters{
		Origin:            f.Origin,
		RulePath:          f.RulePath,
		AlertID:           f.AlertID,
		Agent:             f.Agent,
		TriggeredBy:       f.TriggeredBy,
		Status:            f.Status,
		NonExecutionCause: f.NonExecutionCause,
		StartedAtGTE:      f.StartedAtGTE,
		StartedAtLTE:      f.StartedAtLTE,
		Params:            f.Params,
	})
	if err != nil {
		return nil, err
	}

	items := make([]dto.ExecutionResponse, len(executions))
	for i, e := range executions {
		CommandSummary(ctx, u.vars, &e)

		items[i] = dto.ExecutionResponse{
			ID:                e.ID,
			Origin:            e.Origin,
			RulePath:          e.RulePath,
			AlertID:           e.AlertID,
			TriggeredBy:       e.TriggeredBy,
			Agent:             e.Agent,
			Command:           e.Command,
			Result:            e.Result,
			Status:            e.Status,
			StartedAt:         e.StartedAt,
			FinishedAt:        e.FinishedAt,
			NonExecutionCause: e.NonExecutionCause,
			Retries:           e.Retries,
			NodeID:            e.NodeID,
			Kind:              e.Kind,
			Executor:          e.Executor,
			FlowRunID:         e.FlowRunID,
			Depth:             e.Depth,
		}
	}

	return &database.List[dto.ExecutionResponse]{Items: items, Total: total}, nil
}

// StartManual records a console-triggered command. The caller (command_ws.go)
// has already substituted any $[variables.NAME] secret for real dispatch to
// the agent before calling this — `command` here is that same, already-
// interpolated string, which still has the real secret value inline.
//
// SOAR-F6: this used to mask it (MaskSecrets) before storing, but
// MaskSecrets's own first pass also blanks any *unmasked* `$[variables.NAME]`
// placeholder it finds to "****" — and since this value was already
// substituted, no such placeholder remains, so that pass was a no-op; its
// second pass (replacing the real secret's plaintext) is what actually fired,
// baking "****" into the persisted row in place of the real value. That is
// merely cosmetic for the row's own `Command` column today (manual rows are
// never re-read for re-dispatch — they're created straight into EXECUTING,
// bypassing the pending-dispatch queue), but it was also wrong were any
// retry/resume path to ever reuse this field in the future, and it threw the
// real value away for no benefit: CommandSummary (list/get display) now masks
// every origin's `Command`, not just flow ones, so storing it raw here does
// not leak anything that display masking won't catch.
func (u *executionUsecase) StartManual(ctx context.Context, agent, command, triggeredBy string) (uuid.UUID, error) {
	e, err := u.repo.Create(ctx, &domain.SoarExecution{
		Origin:      domain.ExecutionOriginManual,
		TriggeredBy: triggeredBy,
		Agent:       agent,
		Command:     command,
		Executor:    "shell",
		Kind:        domain.NodeKindExecutor,
		NodeID:      "manual",
		Status:      domain.ExecutionStatusExecuting,
		StartedAt:   time.Now().UTC(),
	})
	if err != nil {
		return uuid.Nil, catcher.Error("soar: failed to record a manual execution", err,
			map[string]any{"agent": agent, "by": triggeredBy})
	}
	return e.ID, nil
}

func (u *executionUsecase) FinishManual(ctx context.Context, id uuid.UUID, status domain.ExecutionStatus, result string) error {
	now := time.Now().UTC()
	if err := u.repo.UpdateStatus(ctx, id, connectors.ExecutionStatusUpdate{
		Status:     &status,
		Result:     &result,
		FinishedAt: &now,
	}); err != nil {
		return catcher.Error("soar: failed to close a manual execution", err, map[string]any{"execution": id})
	}
	return nil
}
