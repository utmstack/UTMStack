package mcp

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"

	mwdto "github.com/utmstack/utmstack/backend/modules/maintenancewindow/dto"
	"github.com/utmstack/utmstack/backend/pkg/authz"
)

func actingTenant(ctx context.Context, actor *authz.Actor) (uuid.UUID, error) {
	tid := authz.TenantIDFromContext(ctx)
	if tid == "" {
		tid = actor.TenantID
	}
	id, err := uuid.Parse(tid)
	if err != nil {
		return uuid.Nil, fmt.Errorf("no usable tenant for this session (%q): %w", tid, err)
	}
	return id, nil
}

type mwListInput struct {
	Weekday *int `json:"weekday,omitempty" jsonschema:"day of the week, 0 (Monday) to 6 (Sunday)"`
	Page    int  `json:"page,omitempty"`
	Size    int  `json:"size,omitempty"`
}

type mwWindowInput struct {
	Weekday   int `json:"weekday" jsonschema:"day of the week, 0 (Monday) to 6 (Sunday)"`
	StartTime int `json:"start_time" jsonschema:"hour 0-23 (UTC)"`
	EndTime   int `json:"end_time" jsonschema:"hour 0-23 (UTC)"`
}

type mwUpsertInput struct {
	Windows []mwWindowInput `json:"windows" jsonschema:"the whole set: existing windows not listed here are deleted"`
}

type mwIDInput struct {
	ID string `json:"id" jsonschema:"window uuid"`
}

func registerMaintenanceWindow(m *Module) {
	if m.deps == nil || m.deps.Maintenance == nil {
		return
	}
	uc := m.deps.Maintenance.GetWindowUsecase()

	Add(m, &mcp.Tool{
		Name: "maintenance_window.list", Title: "List maintenance windows",
		Description: "Recurring maintenance windows for the current tenant: weekday (0=Monday), start_time and end_time as hours 0-23 in UTC. Paged: page starts at 0.",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true},
	}, Gate{Permission: "maintenancewindow.read", Enterprise: true, Platform: true},
		func(ctx context.Context, _ *authz.Actor, in mwListInput) (any, error) {
			f := mwdto.WindowFilter{Weekday: in.Weekday}
			f.Page = in.Page
			f.Size = clampPageSize(in.Size)
			items, total, err := uc.List(ctx, f)
			if err != nil {
				return nil, err
			}
			return map[string]any{"items": items, "total": total}, nil
		})

	Add(m, &mcp.Tool{
		Name: "maintenance_window.upsert", Title: "Replace maintenance windows",
		Description: "ACTION. Replaces the current tenant's whole set of maintenance windows in one go: every window not listed in `windows` is deleted, so read them with maintenance_window.list first and send the ones to keep. An empty list clears them all. Only when the user asks.",
	}, Gate{Permission: "maintenancewindow.write", Enterprise: true, Platform: true},
		func(ctx context.Context, actor *authz.Actor, in mwUpsertInput) (any, error) {
			req := mwdto.UpdateWindowUpsertDto{}
			for _, w := range in.Windows {
				req.Window = append(req.Window, mwdto.WindowDto{
					Weekday: w.Weekday, StartTime: w.StartTime, EndTime: w.EndTime,
				})
			}
			return uc.Upsert(ctx, req)
		})

	Add(m, &mcp.Tool{
		Name: "maintenance_window.delete", Title: "Delete one maintenance window",
		Description: "ACTION. Deletes a single maintenance window by id (from maintenance_window.list). maintenance_window.upsert with the windows to keep is the other way to shrink the set.",
	}, Gate{Permission: "maintenancewindow.write", Enterprise: true, Platform: true},
		func(ctx context.Context, _ *authz.Actor, in mwIDInput) (any, error) {
			id, err := parseID(in.ID)
			if err != nil {
				return nil, err
			}
			if err := uc.Delete(ctx, id); err != nil {
				return nil, err
			}
			return map[string]any{"id": id, "deleted": true}, nil
		})
}
