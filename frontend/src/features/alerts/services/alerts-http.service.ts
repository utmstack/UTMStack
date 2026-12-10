import { ApiError, createApiClient } from '@/shared/lib/api-client'
import { downloadCsv } from '@/shared/lib/csv'
import { aiAnalysisPayload } from '../lib/ai-analysis'
import type { Alert, AlertTag, FilterType, RelatedLogsResponse } from '../types/alert.types'

const api = createApiClient()

export { ApiError as AlertsHttpError }

// The alerts dataset of the event store. It used to be an OpenSearch index
// pattern; the store has named datasets and knows its own columns.
const ALERT_DATASET = 'alerts'
const CSV_MAX = 10_000

// The search endpoint caps a page at 500, so the export walks pages rather than
// asking for everything at once — a single oversized request comes back
// silently truncated, which is the one thing an export must not do.
const SEARCH_PAGE_MAX = 500

// RFC3339 instant for the backend's *time.Time from/to (UTC "…Z", Go's default parse).
const rfc3339 = (d: Date | null | undefined) => (d ? d.toISOString() : undefined)

interface TopValues {
  total: number
  top: { value: string; count: number; percent: number }[]
}
interface ChartView {
  categories: string[]
  values: number[]
}

export interface AlertListParams {
  signal?: AbortSignal
  page: number // 0-based, like the search endpoint
  size: number
  filters: FilterType[]
  // @timestamp window as request scope (search endpoint's from/to), not a filter.
  from?: Date | null
  to?: Date | null
}

export const alertsHttpService = {
  // Flat, paginated alert list, newest first.
  list: async ({ page, size, filters, from, to, signal }: AlertListParams) => {
    const r = await api.post<{ data: Alert[]; total: number }>('/log-analyzer/search', {
      dataset: ALERT_DATASET,
      filters,
      from: rfc3339(from),
      to: rfc3339(to),
      page,
      size,
      sortBy: '@timestamp',
      order: 'desc',
    }, { signal })
    return { data: r.data ?? [], total: r.total ?? 0 }
  },

  // Counts by a field (severity / status) honouring the current filters.
  counts: (field: 'severity' | 'status', filters: FilterType[]) =>
    api.post<TopValues>(
      `/log-analyzer/top-x-values/${ALERT_DATASET}/${encodeURIComponent(field)}/10`,
      filters
    ),

  // Existing distinct values of an arbitrary field — to populate the filter
  // value picker (so the user selects real values, not free text). There is no
  // .keyword variant to fall back to: that was an Elasticsearch multi-field, and
  // the columns it stood in for are LowCardinality(String) here. Asking for one
  // is not an empty result but an unknown identifier, so the retry only ever
  // turned no values into an error.
  fieldValues: async (field: string, top = 100): Promise<{ value: string; count: number }[]> => {
    // An alert with no parent has parentId '', not a missing parentId: the column
    // is a plain String, so "has no parent" is an equality test and an existence
    // test matches nothing.
    const body: FilterType[] = [{ field: 'parentId', operator: 'IS', value: '' }]
    try {
      const r = await api.post<TopValues>(
        `/log-analyzer/top-x-values/${ALERT_DATASET}/${encodeURIComponent(field)}/${top}`,
        body
      )
      return r.top ?? []
    } catch {
      return []
    }
  },

  // Alerts-over-time histogram.
  timeline: (filters: FilterType[], interval: string) =>
    api.post<ChartView>('/log-analyzer/chart-view', {
      dataset: ALERT_DATASET,
      field: '@timestamp',
      fieldDataType: 'date',
      filters,
      interval,
      top: 60,
    }),

  // Re-fetch a single alert (e.g. to refresh its history after an action).
  getById: async (id: string, at?: string, signal?: AbortSignal): Promise<Alert | null> => {
    const timestamp = Date.parse(at ?? '')
    const knownTime = Number.isFinite(timestamp)
    const r = await api.post<{ data: Alert[] }>('/log-analyzer/search', {
      dataset: ALERT_DATASET,
      filters: [{ field: 'id', operator: 'IS', value: id }],
      from: new Date(knownTime ? timestamp - 60_000 : Date.now() - 30 * 24 * 60 * 60 * 1000),
      to: new Date(knownTime ? timestamp + 60_000 : Date.now()),
      page: 0,
      size: 1,
    }, { signal })
    return r.data?.[0] ?? null
  },

  countOpen: () => api.get<number>('/utm-alerts/count-open-alerts'),

  // Paginated child "echoes" of a parent alert (the dedup children the main
  // list hides). Backend sorts newest-first by default.
  echoes: (parentId: string, page: number, size: number) =>
    api.getPaged<Alert[]>(
      `/utm-alerts/${encodeURIComponent(parentId)}/echoes?page=${page}&size=${size}`,
    ),

  // All logs the Event Processor correlated for this alert (reproduced server-side
  // without the engine's 10-hit cap) — for the "view all related logs" deep-link.
  relatedLogs: (alertId: string) =>
    api.get<RelatedLogsResponse>(`/utm-alerts/related-logs?alertId=${encodeURIComponent(alertId)}`),

  // Tag catalog (for the tag picker).
  tags: () => api.get<AlertTag[]>('/utm-alert-tags?page=1&size=500'),

  // Register a brand-new tag in the catalog (name + color).
  createTag: (tagName: string, tagColor: string) =>
    api.post<AlertTag>('/utm-alert-tags', { tagName, tagColor }),

  // Rename / recolor an existing catalog tag. The backend rejects system-owned
  // tags (e.g. "False positive") with 403.
  updateTag: (id: string, tagName: string, tagColor: string) =>
    api.put<AlertTag>('/utm-alert-tags', { id, tagName, tagColor }),

  // Remove a catalog tag. Backend rejects system-owned tags with 403.
  deleteTag: (id: string) => api.delete<void>(`/utm-alert-tags/${id}`),

  // CSV export of the current alert list (honours the active scope filters).
  // CSV of the current alert list. Built here rather than server-side: the
  // event store has no CSV endpoint, and the export is the page's own view of
  // the data — the same rows, the same columns, in the order shown.
  exportCsv: async (filters: FilterType[], from?: Date | null, to?: Date | null) => {
    const columns: { label: string; field: keyof Alert | 'tags' }[] = [
      { label: 'Timestamp', field: '@timestamp' },
      { label: 'Name', field: 'name' },
      { label: 'Severity', field: 'severity' },
      { label: 'Status', field: 'status' },
      { label: 'Category', field: 'category' },
      { label: 'Technique', field: 'technique' },
      { label: 'Source', field: 'dataSource' },
      { label: 'Tags', field: 'tags' },
      { label: 'Notes', field: 'notes' },
    ]

    const rows: Alert[] = []
    // From 0: the endpoint's first page. Starting at 1 dropped the newest
    // SEARCH_PAGE_MAX alerts from every export.
    for (let page = 0; rows.length < CSV_MAX; page++) {
      const r = await api.post<{ data: Alert[] }>('/log-analyzer/search', {
        dataset: ALERT_DATASET,
        filters,
        from: rfc3339(from),
        to: rfc3339(to),
        page,
        size: Math.min(SEARCH_PAGE_MAX, CSV_MAX - rows.length),
        sortBy: '@timestamp',
        order: 'desc',
      })
      const batch = r.data ?? []
      rows.push(...batch)
      if (batch.length < SEARCH_PAGE_MAX) break
    }

    downloadCsv(
      'alerts',
      columns.map((c) => c.label),
      rows.map((a) => columns.map((c) => a[c.field as keyof Alert])),
    )
  },

  // Asks SOC-AI to investigate an alert. It answers "queued" at once; the
  // assessment lands on the alert's notes when the agent finishes.
  analyzeWithAi: (alert: Alert) => api.post<{ status: string; message?: string }>('/soc-ai/analyze', aiAnalysisPayload(alert)),

  ensureAssessment: (id: string, at: string | undefined, signal: AbortSignal) =>
    api.post<{ status: 'ready' | 'queued' | 'disabled' | 'ingesting' }>(
      `/soc-ai/assessments/${encodeURIComponent(id)}${at ? `?at=${encodeURIComponent(at)}` : ''}`, undefined, { signal },
    ),

  // Actions (operate on one or many alert ids).
  updateStatus: (alertIds: string[], status: string, statusObservation = '', addFalsePositiveTag = false) =>
    api.post<void>('/utm-alerts/status', { alertIds, status, statusObservation, addFalsePositiveTag }),

  updateTags: (alertIds: string[], tags: string[], createRule = false) =>
    api.post<void>('/utm-alerts/tags', { alertIds, tags, createRule }),

  // Notes is a raw-string body keyed by alertId query param.
  updateNotes: (alertId: string, notes: string) =>
    api.post<void>(`/utm-alerts/notes?alertId=${encodeURIComponent(alertId)}`, notes, {
      headers: { 'Content-Type': 'text/plain' },
    }),

  // Assign / unassign an alert (empty assignee clears it).
  updateAssignee: (alertId: string, assignee: string) =>
    api.post<void>('/utm-alerts/assignee', { alertId, assignee }),

  // Flag alert docs as belonging to an incident (after the incident exists).
  convertToIncident: (eventIds: string[], incidentName: string, incidentId: string) =>
    api.post<void>('/utm-alerts/convert-to-incident', {
      eventIds,
      incidentName,
      incidentId,
      incidentSource: 'incidents',
    }),
}
