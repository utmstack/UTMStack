package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/threatwinds/go-sdk/catcher"
	"github.com/tidwall/gjson"
	"github.com/utmstack/go-sdk/v2/store"
	"gorm.io/gorm"

	"github.com/utmstack/utmstack/backend/modules/alerts/connectors"
	"github.com/utmstack/utmstack/backend/modules/alerts/domain"
	"github.com/utmstack/utmstack/backend/pkg/authz"
	"github.com/utmstack/utmstack/backend/pkg/eventstore"
	"github.com/utmstack/utmstack/backend/pkg/tenancy"
)

const (
	patchLimit = 10000
	patchChunk = 250
)

type chAlertRepo struct {
	store  *eventstore.Store
	locker *alertLocker
}

func NewCHAlertRepository(s *eventstore.Store, db *gorm.DB) connectors.AlertRepository {
	return &chAlertRepo{store: s, locker: newAlertLocker(db)}
}

func alertScope(ctx context.Context) (store.Scope, error) {
	tenant := authz.TenantIDFromContext(ctx)
	if tenant == "" {
		if tenancy.Enabled() {
			return store.Scope{}, ErrNoTenantScope
		}
		tenant = store.AllTenants
	}
	return store.Scope{Tenant: tenant, Dataset: eventstore.DatasetAlerts}, nil
}

var ErrNoTenantScope = errors.New("alerts: no tenant in scope")

func idIn(ids []string) store.Filter {
	return store.Filter{Field: "id", Op: store.OpIn, Value: ids}
}

func parentIn(ids []string) store.Filter {
	return store.Filter{Field: "parentId", Op: store.OpIn, Value: ids}
}

func dedupeIDs(ids []string) []string {
	seen := make(map[string]struct{}, len(ids))
	out := make([]string, 0, len(ids))
	for _, id := range ids {
		if id == "" {
			continue
		}
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

// patchByIDs rewrites an explicit set of alert IDs without issuing a
// TopValues("id") aggregation, and fails if any requested alert ID could not
// be found or persisted.
func (r *chAlertRepo) patchByIDs(ctx context.Context, alertIDs []string, mutate func(doc map[string]any) bool) error {
	scope, err := alertScope(ctx)
	if err != nil {
		return err
	}

	ids := dedupeIDs(alertIDs)
	if len(ids) == 0 {
		return domain.ErrMissingAlertID
	}
	if len(ids) > patchLimit {
		return domain.ErrTooManyAlerts
	}

	updated := make(map[string]struct{}, len(ids))
	for start := 0; start < len(ids); start += patchChunk {
		end := min(start+patchChunk, len(ids))
		found, err := r.rewrite(ctx, scope, ids[start:end], mutate)
		if err != nil {
			return err
		}
		for id := range found {
			updated[id] = struct{}{}
		}
	}

	var missing []string
	for _, id := range ids {
		if _, ok := updated[id]; !ok {
			missing = append(missing, id)
		}
	}
	if len(missing) > 0 {
		if len(updated) == 0 {
			return fmt.Errorf("%w: %d of %d alert(s) were not found", domain.ErrAlertNotFound, len(missing), len(ids))
		}
		return fmt.Errorf("%w: %d of %d alert(s) were not found or could not be updated (first missing: %s)",
			domain.ErrAlertsNotUpdated, len(missing), len(ids), missing[0])
	}
	return nil
}

// patch collects matching alert IDs via paginated FetchPage (avoiding
// TopValues("id"), which fails on legacy OpenSearch text-mapped id indices)
// and rewrites each chunk.
func (r *chAlertRepo) patch(ctx context.Context, filters []store.Filter, mutate func(doc map[string]any) bool) error {
	scope, err := alertScope(ctx)
	if err != nil {
		return err
	}

	seen := make(map[string]struct{})
	ids := make([]string, 0)
	for offset := 0; ; offset += patchChunk {
		rows, total, err := r.store.FetchPage(ctx, scope, filters, store.Page{Offset: offset, Limit: patchChunk, Fields: []string{"id"}})
		if err != nil {
			return err
		}
		for _, raw := range rows {
			id := gjson.GetBytes(raw, "id").String()
			if id == "" {
				continue
			}
			if _, dup := seen[id]; dup {
				continue
			}
			seen[id] = struct{}{}
			ids = append(ids, id)
			if len(ids) > patchLimit {
				return domain.ErrTooManyAlerts
			}
		}
		if len(rows) < patchChunk || int64(offset+len(rows)) >= total {
			break
		}
	}
	if len(ids) == 0 {
		return nil
	}

	for start := 0; start < len(ids); start += patchChunk {
		end := min(start+patchChunk, len(ids))
		if _, err := r.rewrite(ctx, scope, ids[start:end], mutate); err != nil {
			return err
		}
	}
	return nil
}

func (r *chAlertRepo) rewrite(ctx context.Context, scope store.Scope, ids []string, mutate func(map[string]any) bool) (map[string]struct{}, error) {
	release, err := r.locker.lock(ctx, ids)
	if err != nil {
		return nil, err
	}
	defer release()

	rows, _, err := r.store.FetchPage(ctx, scope, []store.Filter{idIn(ids)}, store.Page{Offset: 0, Limit: len(ids), SkipCount: true})
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}

	w, err := r.store.BulkWriter(eventstore.DatasetAlerts)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC().Format(time.RFC3339Nano)
	written := 0
	found := make(map[string]struct{}, len(rows))

	for _, raw := range rows {
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			_ = w.Close(ctx)
			return nil, fmt.Errorf("alerts: decode alert for rewrite: %w", err)
		}
		id, _ := doc["id"].(string)
		if !mutate(doc) {
			if id != "" {
				found[id] = struct{}{}
			}
			continue
		}

		// v11 secondary records may omit tenantId: fall back to the caller's
		// scope (including AllTenants in single-tenant mode, which the
		// composite splitWriter maps to SecondaryTenant).
		tenant, _ := doc["tenantId"].(string)
		if tenant == "" {
			tenant = scope.Tenant
		}
		if tenant == "" || id == "" {
			_ = w.Close(ctx)
			return nil, fmt.Errorf("alerts: cannot rewrite alert %q without tenant scope", id)
		}

		doc["lastUpdate"] = now

		out, err := json.Marshal(doc)
		if err != nil {
			_ = w.Close(ctx)
			return nil, fmt.Errorf("alerts: encode alert %q for rewrite: %w", id, err)
		}
		if err := w.Write(store.Scope{Tenant: tenant, Dataset: eventstore.DatasetAlerts}, out); err != nil {
			_ = w.Close(ctx)
			return nil, err
		}
		found[id] = struct{}{}
		written++
	}

	if written == 0 {
		_ = w.Close(ctx)
		return found, nil
	}
	if err := w.Close(ctx); err != nil {
		return nil, err
	}
	return found, nil
}

func (r *chAlertRepo) patchByIDOrParent(ctx context.Context, ids []string, mutate func(map[string]any) bool) error {
	if err := r.patchByIDs(ctx, ids, mutate); err != nil {
		return err
	}
	return r.patch(ctx, []store.Filter{parentIn(ids)}, mutate)
}

func withHistory(entries []connectors.HistoryEntry, mutate func(map[string]any) bool) func(map[string]any) bool {
	if len(entries) == 0 {
		return mutate
	}

	byID := make(map[string][]map[string]any, len(entries))
	for _, e := range entries {
		at := e.At
		if at.IsZero() {
			at = time.Now().UTC()
		}
		byID[e.AlertID] = append(byID[e.AlertID], map[string]any{
			"user":      e.User,
			"action":    string(e.Action),
			"newValue":  e.NewValue,
			"timestamp": at.UTC().Format(time.RFC3339),
		})
	}

	return func(doc map[string]any) bool {
		changed := mutate(doc)

		id, _ := doc["id"].(string)
		pending := byID[id]
		if len(pending) == 0 {
			return changed
		}
		existing, _ := doc["history"].([]any)
		for _, entry := range pending {
			existing = append(existing, entry)
			if tags, ok := entry["tags"]; ok {
				doc["tags"] = tags.([]string)
			}
		}
		doc["history"] = existing
		return true
	}
}

func (r *chAlertRepo) UpdateStatus(ctx context.Context, alertIDs []string, status domain.AlertStatus, observation string, addFalsePositiveTag bool, history []connectors.HistoryEntry) error {
	return r.patchByIDOrParent(ctx, alertIDs, withHistory(history, func(doc map[string]any) bool {

		old, _ := doc["status"].(string)
		tags := stringSlice(doc["tags"])

		if domain.AlertStatus(old) == domain.AlertStatusCompleted &&
			status == domain.AlertStatusOpen &&
			contains(tags, domain.FalsePositiveTag) {
			newTags := make([]string, 0)
			for _, tag := range tags {
				if tag != domain.FalsePositiveTag {
					newTags = append(newTags, tag)
				}
			}
			doc["tags"] = newTags
		}

		doc["status"] = string(status)
		doc["statusObservation"] = observation

		if addFalsePositiveTag {
			if !contains(tags, domain.FalsePositiveTag) {
				doc["tags"] = append(tags, domain.FalsePositiveTag)
			}
		}
		return true
	}))
}

func (r *chAlertRepo) UpdateNotes(ctx context.Context, alertID, notes string, history []connectors.HistoryEntry) error {
	return r.patchByIDs(ctx, []string{alertID}, withHistory(history, func(doc map[string]any) bool {
		doc["notes"] = notes
		return true
	}))
}

func (r *chAlertRepo) MergeAssessment(ctx context.Context, alertID, assessment string, history []connectors.HistoryEntry) error {
	return r.patchByIDs(ctx, []string{alertID}, withHistory(history, func(doc map[string]any) bool {
		existing, _ := doc["notes"].(string)
		doc["notes"] = domain.MergeAssessment(existing, assessment)
		return true
	}))
}

func (r *chAlertRepo) UpdateAssignee(ctx context.Context, alertID, assignee string, history []connectors.HistoryEntry) error {
	return r.patchByIDs(ctx, []string{alertID}, withHistory(history, func(doc map[string]any) bool {
		doc["assignee"] = assignee
		return true
	}))
}

func (r *chAlertRepo) UpdateTags(ctx context.Context, alertIDs []string, tags []string, history []connectors.HistoryEntry) error {
	return r.patchByIDs(ctx, alertIDs, withHistory(history, func(doc map[string]any) bool {
		if len(tags) == 0 {
			doc["tags"] = []string{}
		} else {
			doc["tags"] = tags
		}
		return true
	}))
}

func contains(vals []string, want string) bool {
	for _, v := range vals {
		if v == want {
			return true
		}
	}
	return false
}

func (r *chAlertRepo) ConvertToIncident(ctx context.Context, alertIDs []string, name, id string, createdAt time.Time, createdBy, source string, history []connectors.HistoryEntry) error {
	filters := []store.Filter{
		idIn(alertIDs),
		{Field: "isIncident", Op: store.OpEq, Value: false},
	}
	return r.patch(ctx, filters, withHistory(history, func(doc map[string]any) bool {
		doc["isIncident"] = true
		doc["incidentDetail"] = map[string]any{
			"incidentName": name,
			"incidentId":   id,
			"creationDate": createdAt.UTC().Format(time.RFC3339),
			"createdBy":    createdBy,
			"source":       source,
		}
		return true
	}))
}

func (r *chAlertRepo) UnConvertFromIncident(ctx context.Context, alertIDs []string, history []connectors.HistoryEntry) error {
	filters := []store.Filter{
		idIn(alertIDs),
		{Field: "isIncident", Op: store.OpEq, Value: true},
	}
	return r.patch(ctx, filters, withHistory(history, func(doc map[string]any) bool {
		doc["isIncident"] = false
		delete(doc, "incidentDetail")
		return true
	}))
}

func (r *chAlertRepo) CountOpenAlerts(ctx context.Context) (int64, error) {
	filters := []store.Filter{
		{Field: "status", Op: store.OpEq, Value: string(domain.AlertStatusOpen)},
		{Field: "parentId", Op: store.OpEq, Value: ""},
		{Field: "tags", Op: store.OpNotContains, Value: domain.FalsePositiveTag},
	}
	scope, err := alertScope(ctx)
	if err != nil {
		return 0, err
	}
	return r.store.Count(ctx, scope, filters)
}

func (r *chAlertRepo) CountByStatus(ctx context.Context, status domain.AlertStatus) (int64, error) {
	scope, err := alertScope(ctx)
	if err != nil {
		return 0, err
	}
	filters := []store.Filter{{Field: "status", Op: store.OpEq, Value: string(status)}}
	return r.store.Count(ctx, scope, filters)
}

func (r *chAlertRepo) SearchByIDs(ctx context.Context, alertIDs []string) ([]domain.UtmAlert, error) {
	scope, err := alertScope(ctx)
	if err != nil {
		return nil, err
	}
	rows, _, err := r.store.FetchPage(ctx, scope, []store.Filter{idIn(alertIDs)}, store.Page{Offset: 0, Limit: patchLimit, SkipCount: true})
	if err != nil {
		return nil, err
	}
	return decodeAlerts(rows), nil
}

func (r *chAlertRepo) SearchRecentByIDs(ctx context.Context, alertIDs []string, within time.Duration) ([]domain.UtmAlert, error) {
	scope, err := alertScope(ctx)
	if err != nil {
		return nil, err
	}

	now := time.Now()
	scope.From, scope.To = now.Add(-within), now.Add(time.Minute)

	rows, _, err := r.store.FetchPage(ctx, scope, []store.Filter{idIn(alertIDs)}, store.Page{Offset: 0, Limit: patchLimit, SkipCount: true})
	if err != nil {
		return nil, err
	}

	return decodeAlerts(rows), nil
}

func (r *chAlertRepo) ListEchoes(ctx context.Context, parentID string, from, size int, sortBy, sortOrder string) ([]domain.UtmAlert, int64, error) {
	page := store.Page{
		Offset: from,
		Limit:  size,
		SortBy: sortBy,
		Order:  store.Desc,
	}
	if sortOrder == "asc" {
		page.Order = store.Asc
	}

	scope, err := alertScope(ctx)
	if err != nil {
		return nil, 0, err
	}
	filters := []store.Filter{{Field: "parentId", Op: store.OpEq, Value: parentID}}
	rows, total, err := r.store.FetchPage(ctx, scope, filters, page)
	if err != nil {
		return nil, 0, err
	}
	return decodeAlerts(rows), total, nil
}

func (r *chAlertRepo) GetRawByID(ctx context.Context, alertID string) (json.RawMessage, error) {
	scope, err := alertScope(ctx)
	if err != nil {
		return nil, err
	}
	rows, _, err := r.store.FetchPage(ctx, scope, []store.Filter{idIn([]string{alertID})}, store.Page{Offset: 0, Limit: 1, SkipCount: true})
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, nil
	}
	return rows[0], nil
}

func decodeAlerts(rows []json.RawMessage) []domain.UtmAlert {
	out := make([]domain.UtmAlert, 0, len(rows))
	for _, raw := range rows {
		var a domain.UtmAlert
		if err := json.Unmarshal(raw, &a); err != nil {
			// Left out, but not in silence: an alert that stops decoding is an alert that stops being found.
			catcher.Warn("alerts: a stored alert could not be decoded and was left out", map[string]any{"error": err.Error()})

			continue
		}
		out = append(out, a)
	}
	return out
}

func stringSlice(v any) []string {
	switch t := v.(type) {
	case []string:
		return t
	case []any:
		out := make([]string, 0, len(t))
		for _, e := range t {
			if s, ok := e.(string); ok {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}
