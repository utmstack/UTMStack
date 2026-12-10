import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Button } from '@/shared/components/ui/button'
import { InfiniteScrollSentinel } from '@/shared/components/ui/infinite-scroll'
import { ConfirmDialog } from '@/shared/components/ui/confirm-dialog'
import { presetRange, type TimeRange, resolveRange } from '@/shared/components/ui/time-range-picker'
import { ResizableDataTable } from '@/shared/components/ui/resizable-data-table'
import { FILTER_OPS, TS } from '../lib/alert-meta'
import { alertToRuleConditions } from '../lib/tagging-rule-meta'
import {
  STATUS_VALUE,
  SEVERITY_VALUE,
  type Alert,
  type CustomFilter,
  type FilterType,
  type SeverityKey,
  type StatusKey,
  type StatusTab,
} from '../types/alert.types'
import { useAlertsList } from '../hooks/use-alerts-list'
import { useListScrollReset } from '@/shared/hooks/use-list-scroll-reset'
import { combineUserNote, parseAiNote, userNotePart } from '../lib/ai-note'
import { hasAiSummary } from '../lib/ai-analysis'
import { useAlertAssessment } from '../hooks/use-alert-assessment'
import { useAlertStats } from '../hooks/use-alert-stats'
import { useAlertTagCatalog } from '../hooks/use-alert-tag-catalog'
import { useAlertMutations } from '../hooks/use-alert-mutations'
import { useSocAiConfigured } from '@/features/soc-ai'
import { useTaggingRuleMutations } from '../hooks/use-tagging-rule-mutations'
import { AlertsHeader, type AlertsView } from '../components/alerts-header'
import { AlertsToolbar } from '../components/alerts-toolbar'
import { AlertsFilterBar } from '../components/alerts-filter-bar'
import { AlertsStatusTabs } from '../components/alerts-status-tabs'
import { AlertsVolumeCard } from '../components/alerts-volume-card'
import { AlertsBreakdownCard } from '../components/alerts-breakdown-card'
import { AlertsBulkBar } from '../components/alerts-bulk-bar'
import { ALERTS_FLEX_COLUMN, buildAlertColumns } from '../components/alerts-table-columns'
import { EchoesTimeline } from '../components/echoes-timeline'
import { AlertDrawer } from '../components/alert-drawer'
import { AlertIncidentModal } from '../components/alert-incident-modal'
import { TaggingRuleDrawer } from '../components/tagging-rule-drawer'
import { Center } from '../components/center'
import { taggingRulesHttpService } from '../services/tagging-rules-http.service'
import type { TaggingRule } from '../types/tagging-rule.types'
import type { AlertTag } from '../types/alert.types'

/**
 * What a navigation seeded on the router state, resolved to the page's own
 * initial filter + time range. Read synchronously at mount (not in an effect)
 * so the first fetch already carries the filters — an effect-based seed raced
 * the initial unseeded request and its late response clobbered the result.
 */
function readSeed(location: ReturnType<typeof useLocation>): {
  filters: CustomFilter[]
  range: TimeRange
  queryFilters?: FilterType[]
} | null {
  const state = location.state as {
    dashboardSearch?: { filters: FilterType[]; range: TimeRange }
    socaiFilters?: (FilterType & { label?: string })[]
    socaiTime?: string
  } | null
  if (state?.dashboardSearch) {
    return {
      filters: state.dashboardSearch.filters
        .filter((filter) => filter.field !== TS)
        .map((filter) => ({
          field: filter.field,
          label: filter.field,
          operator:
            filter.operator === 'IS_ONE_OF_TERMS'
              ? 'IS'
              : filter.operator === 'IS_NOT_ONE_OF_TERMS'
                ? 'IS_NOT'
                : filter.operator,
          value: Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value ?? ''),
        })),
      range: state.dashboardSearch.range,
      queryFilters: state.dashboardSearch.filters,
    }
  }
  if (!state?.socaiFilters?.length) return null

  // @timestamp filters drive the dedicated time picker, not the custom filter bar.
  const tsFilter = state.socaiFilters.find((f) => f.field === TS && Array.isArray(f.value))
  const rest = tsFilter ? state.socaiFilters.filter((f) => f !== tsFilter) : state.socaiFilters
  const filters: CustomFilter[] = rest.map((f) => ({
    field: f.field,
    label: f.label ?? f.field,
    operator: f.operator,
    value: Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? ''),
  }))

  let range: TimeRange | null = null
  if (tsFilter) {
    const [from, to] = tsFilter.value as [string, string]
    const m = /^now-(\d+[mhdwM])$/.exec(from)
    range = m && to === 'now' ? presetRange(m[1]) : { from, to, interval: 'day' }
  } else if (state.socaiTime) {
    range = presetRange(state.socaiTime)
  }
  if (!range) range = presetRange('7d')

  return { filters, range }
}

export function AlertsPage() {
  const { t } = useTranslation()

  // Read the router state synchronously (before any useState initializer) so the
  // seeded filters drive the very first fetch. Applying them in a post-mount
  // useEffect raced the initial (unseeded) request and its late response could
  // overwrite the filtered one — the classic "seeded, then it shows everything".
  const location = useLocation()
  const seeded = readSeed(location)

  const [view, setView] = useState<AlertsView>('alerts')
  const [statusTab, setStatusTab] = useState<StatusTab>('all')
  const [severity, setSeverity] = useState<SeverityKey | 'all'>('all')
  const [range, setRange] = useState<TimeRange>(() => seeded?.range ?? presetRange('7d'))
  const [search, setSearch] = useState('')
  const [debounced, setDebounced] = useState('')
  const [tagFilter, setTagFilter] = useState<string[]>([])
  const [dashboardSeedFilters, setDashboardSeedFilters] = useState<FilterType[] | null>(
    () => seeded?.queryFilters ?? null,
  )
  const [customFilters, setCustomFiltersState] = useState<CustomFilter[]>(() => seeded?.filters ?? [])
  const setCustomFilters = (
    next: CustomFilter[] | ((previous: CustomFilter[]) => CustomFilter[]),
  ) => {
    setDashboardSeedFilters(null)
    setCustomFiltersState(next)
  }

  const [page, setPage] = useState(0)
  const [pageSize] = useState(50)

  const scrollRef = useRef<HTMLDivElement>(null)
  useListScrollReset(page, 0, scrollRef)

  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [expandedEchoes, setExpandedEchoes] = useState<Set<string>>(new Set())
  const [openAlert, setOpenAlert] = useState<Alert | null>(null)
  const [incidentTargets, setIncidentTargets] = useState<Alert[] | null>(null)
  // Tagging-rule drawer is rendered here so the tag editor / rule button don't
  // have to bounce through the tagging-rules page.
  const [ruleDrawer, setRuleDrawer] = useState<
    | { kind: 'edit'; rule: TaggingRule; startInEdit: boolean }
    | { kind: 'create'; tags?: AlertTag[]; conditions?: FilterType[] }
    | null
  >(null)
  const [pendingDelete, setPendingDelete] = useState<TaggingRule | null>(null)
  const [deleting, setDeleting] = useState(false)

  const toggleEchoes = (id: string) =>
    setExpandedEchoes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const navigate = useNavigate()
  const { id: routeAlertName } = useParams<{ id: string }>()
  const pendingOpenNameRef = useRef<string | null>(null)

  // Deep-link (/threat-management/alerts/:alertName): seed as name filter + open drawer once loaded.
  useEffect(() => {
    if (!routeAlertName) return
    const decoded = decodeURIComponent(routeAlertName)
    pendingOpenNameRef.current = decoded
    setCustomFilters((c) =>
      c.some((f) => f.field === 'name' && f.value === decoded)
        ? c
        : [...c, { field: 'name', label: 'name', operator: 'IS', value: decoded }],
    )
    setPage(0)
    // Drop the name from the URL so future edits to filters aren't fought by re-seeding.
    navigate('/threat-management/alerts', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeAlertName,navigate,location])
  // Drop the router state after the first seed so a later navigation (or a
  // refresh that somehow keeps it) doesn't re-apply it over the user's edits.
  // The filters themselves are already applied synchronously at mount.
  useEffect(() => {
    if (!seeded) return
    navigate(location.pathname, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const h = setTimeout(() => {
      setDebounced(search.trim())
      setPage(0)
    }, 300)
    return () => clearTimeout(h)
  }, [search])

  // Scope filters (time + search). `parentId IS ''` hides deduplicated
  // child "echoes" — they roll up under their parent (matches the legacy default).
  const scopeFilters = useMemo<FilterType[]>(() => {
    const f: FilterType[] = dashboardSeedFilters
      ? []
      : [{ field: 'parentId', operator: 'IS', value: '' }]
    const abs = resolveRange(range)
    if (abs.from) f.push({ field: TS, operator: 'IS_BETWEEN', value: [abs.from, abs.to] })
    if (dashboardSeedFilters) {
      f.push(...dashboardSeedFilters)
    } else if (debounced) {
      f.push({ field: 'name', operator: 'CONTAIN', value: debounced })
    }
    // Tag selector: match alerts carrying ANY of the chosen tags (OR semantics).
    if (tagFilter.length) f.push({ field: 'tags', operator: 'CONTAIN_ONE_OF', value: tagFilter })
    if (!dashboardSeedFilters) {
      for (const cf of customFilters) {
        const needsValue = FILTER_OPS.find((o) => o.id === cf.operator)?.needsValue ?? true
        f.push({ field: cf.field, operator: cf.operator, value: needsValue ? cf.value : undefined })
      }
    }
    return f
  }, [range.from, range.to, debounced, tagFilter, customFilters, dashboardSeedFilters])

  // List filters add the tab (status) + severity refinement. @timestamp goes on
  // the search request as from/to, not as a filter — strip it from the scope.
  const listFilters = useMemo<FilterType[]>(() => {
    const f = scopeFilters.filter((filter) => filter.field !== TS)
    if (statusTab !== 'all') f.push({ field: 'status', operator: 'IS', value: STATUS_VALUE[statusTab as StatusKey] })
    if (severity !== 'all') f.push({ field: 'severity', operator: 'IS', value: SEVERITY_VALUE[severity] })
    return f
  }, [scopeFilters, statusTab, severity])

  // Time picker window as request scope (the search endpoint's from/to), resolved once.
  const rangeScope = useMemo(() => {
    const abs = resolveRange(range)
    return { from: abs.from ? new Date(abs.from) : null, to: new Date(abs.to) }
  }, [range.from, range.to])

  const { alerts, total, hasMore, loading, error, refresh: refreshList, patchAlerts } = useAlertsList(
    page,
    pageSize,
    listFilters,
    rangeScope.from,
    rangeScope.to,
  )

  useEffect(() => {
    const name = pendingOpenNameRef.current
    if (!name) return
    const match = alerts.find((a) => a.name === name)
    if (!match) return
    pendingOpenNameRef.current = null
    setOpenAlert(match)
  }, [alerts])
  const { sevCounts, statusCounts, timeline, openCount, refresh: refreshStats } = useAlertStats(scopeFilters, range.interval)
  const { tagCatalog, createTag, updateTag, deleteTag } = useAlertTagCatalog((deletedName) =>
    setTagFilter((tf) => tf.filter((tn) => tn !== deletedName))
  )

  const refresh = useCallback(() => {
    if (page === 0) refreshList()
    else setPage(0)
    refreshStats()

  }, [page, refreshList, refreshStats])

  const assessment = useAlertAssessment(openAlert)
  useEffect(() => {
    const fresh = assessment.data
    if (!fresh || !openAlert || fresh.id !== openAlert.id || hasAiSummary(openAlert)) return
    // A cached result may predate an analyst's edits. Copy only the generated block.
    const patch = parseAiNote(fresh.notes)
      ? { notes: combineUserNote(userNotePart(openAlert.notes), fresh.notes) }
      : { statusObservation: combineUserNote(userNotePart(openAlert.statusObservation), fresh.statusObservation) }
    setOpenAlert({ ...openAlert, ...patch })
    patchAlerts([fresh.id], patch)
  }, [assessment.data, openAlert, patchAlerts])
  const socAiConfigured = useSocAiConfigured()
  const { applyStatus, applyTags, updateNotes, updateAssignee, exportCsv, generateAiSummary, aiGenerating } = useAlertMutations({
    refresh,
    clearSelection: () => setSelected(new Set()),
    openAlert,
    setOpenAlert,
    patcher: patchAlerts,
    refreshAfterMutation: refreshStats,
  })
  // Rule mutations don't need to refresh anything on this page (no rules list
  // is rendered) — pass a noop.
  const { createRule, updateRule, deleteRule } = useTaggingRuleMutations(() => {})

  // Open the tagging-rule drawer with a tag pre-selected. If a rule already
  // references this tag, jump straight into edit mode on the first match;
  // otherwise open create mode with the tag pre-filled.
  const openRuleForTag = async (tg: AlertTag) => {
    try {
      const { data } = await taggingRulesHttpService.list({
        page: 1,
        size: 1,
        tagIds: [tg.id],
        ruleDeleted: false,
      })
      if (data && data.length > 0) {
        setRuleDrawer({ kind: 'edit', rule: data[0], startInEdit: true })
        return
      }
    } catch {
      /* fall through to create */
    }
    setRuleDrawer({ kind: 'create', tags: [tg] })
  }

  const submitRule = async (
    input: { name: string; description: string; conditions: any[]; tags: any[] },
    id?: string,
  ) => {
    const ok = id != null ? await updateRule({ id, ...input }) : await createRule(input)
    if (ok) setRuleDrawer(null)
  }

  const removeRule = async (r: TaggingRule) => setPendingDelete(r)

  const confirmDelete = async () => {
    if (!pendingDelete) return
    setDeleting(true)
    try {
      const ok = await deleteRule(pendingDelete.id, pendingDelete.name)
      if (ok) setRuleDrawer(null)
    } finally {
      setDeleting(false)
      setPendingDelete(null)
    }
  }

  const selectedAlerts = useMemo(() => alerts.filter((a) => selected.has(a.id)), [alerts, selected])

  const toggleSel = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const allChecked = alerts.length > 0 && alerts.every((a) => selected.has(a.id))
  const togglePage = () =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (allChecked) alerts.forEach((a) => next.delete(a.id))
      else alerts.forEach((a) => next.add(a.id))
      return next
    })

  const alertColumns = buildAlertColumns({
    t,
    tagCatalog,
    selected,
    expandedEchoes,
    allChecked,
    onTogglePage: togglePage,
    onToggle: toggleSel,
    onCreateRule: (alert) => setRuleDrawer({ kind: 'create', conditions: alertToRuleConditions(alert) }),
    onIncident: (alert) => setIncidentTargets([alert]),
    onToggleEchoes: toggleEchoes,
    onStatus: (alert, status, observation, fp) => void applyStatus([alert.id], status, observation, fp),
  })

  const addFilter = (cf: CustomFilter) => { setCustomFilters((c) => [...c, cf]); setPage(0) }
  const updateFilter = (i: number, cf: CustomFilter) => { setCustomFilters((c) => c.map((f, idx) => (idx === i ? cf : f))); setPage(0) }
  const removeFilter = (i: number) => { setCustomFilters((c) => c.filter((_, idx) => idx !== i)); setPage(0) }

  // Register a new tag in the catalog, then apply it to the given alerts.
  const createAndApplyTag = async (ids: string[], tagName: string, tagColor: string, existing: string[]) => {
    const tag = await createTag(tagName, tagColor)
    if (tag) await applyTags(ids, [...existing, tagName])
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-col px-6 pb-6 pt-3">
      <AlertsHeader total={total} openCount={openCount} view={view} onView={setView} />

      <div className="mt-3 shrink-0">
        <AlertsToolbar
          search={search}
          onSearch={setSearch}
          severity={severity}
          onSeverity={(s) => { setSeverity(s); setPage(0) }}
          range={range}
          onRange={(r) => { setRange(r); setPage(0) }}
          tagCatalog={tagCatalog}
          tagFilter={tagFilter}
          onTagFilter={(tags) => { setTagFilter(tags); setPage(0) }}
          onCreateTag={(name, color) => void createTag(name, color)}
          onUpdateTag={(id, name, color) => void updateTag(id, name, color)}
          onDeleteTag={(id, name) => void deleteTag(id, name)}
          onCreateRule={(tg) => void openRuleForTag(tg)}
          onRefresh={refresh}
          onExport={() => void exportCsv(listFilters, rangeScope.from, rangeScope.to)}
          loading={loading}
          showSeverity={view === 'alerts'}
        />
      </div>

      <div className="mt-2 shrink-0">
        <AlertsFilterBar
          filters={customFilters}
          onAdd={addFilter}
          onUpdate={updateFilter}
          onRemove={removeFilter}
          onClear={() => { setCustomFilters([]); setPage(0) }}
        />
      </div>

      {view === 'overview' ? (
        <div className="mt-4 grid min-h-0 flex-1 grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-7">
            <AlertsVolumeCard values={timeline} total={total} />
          </div>
          <div className="col-span-12 lg:col-span-5">
            <AlertsBreakdownCard sevCounts={sevCounts} statusCounts={statusCounts} />
          </div>
        </div>
      ) : (
        <>
          <div className="mt-4 shrink-0">
            <AlertsStatusTabs
              current={statusTab}
              counts={statusCounts}
              onChange={(s) => { setStatusTab(s); setPage(0) }}
            />
          </div>

          {selected.size > 0 && (
            <AlertsBulkBar
              count={selected.size}
              tagCatalog={tagCatalog}
              onClear={() => setSelected(new Set())}
              onStatus={(s) => void applyStatus([...selected], s)}
              onTag={(tag) => void applyTags([...selected], [tag])}
              onIncident={() => setIncidentTargets(selectedAlerts)}
            />
          )}

          <div className={`mt-3 flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card ${loading && '[&_*]:cursor-wait'}`}
          onClickCapture={(ev)=>{
            if(loading){
              ev.stopPropagation();
              ev.preventDefault();
            }
          }}
          >
            <div className="min-h-0 flex-1 overflow-auto" ref={scrollRef}>
              <ResizableDataTable
                columns={alertColumns}
                data={alerts}
                flexColumnId={ALERTS_FLEX_COLUMN}
                storageKey="alerts-table-sizing"
                getRowId={(a, index) => `${a.id}-${index}`}
                onRowClick={setOpenAlert}
                rowClassName={() => 'border-border/50 text-[13px] last:border-b-0 hover:bg-muted/20'}
                loading={loading && alerts.length === 0}
                loadingContent={
                  <Center>
                    <Loader2 className="h-4 w-4 animate-spin" /> {t('alerts.list.loading')}
                  </Center>
                }
                error={error}
                errorContent={
                  <Center>
                    <AlertTriangle size={16} className="text-amber-500" /> {t('alerts.list.loadError')}
                    <Button variant="outline" size="sm" className="ml-2" onClick={refresh}>
                      {t('alerts.list.retry')}
                    </Button>
                  </Center>
                }
                emptyContent={
                  <div className="px-6 py-16 text-center text-sm text-muted-foreground">{t('alerts.list.empty')}</div>
                }
                renderExpandedRow={(a) =>
                  expandedEchoes.has(a.id) ? <EchoesTimeline parentId={a.id} onClose={() => toggleEchoes(a.id)} /> : null
                }
              />
              {alerts.length > 0 && (
                <InfiniteScrollSentinel
                  onReach={() => setPage((p) => p + 1)}
                  hasMore={hasMore}
                  loading={loading}
                  endLabel={t('common.allLoaded', { count: total })}
                />
              )}
            </div>
          </div>
        </>
      )}

      {openAlert && (
        <AlertDrawer
          key={openAlert.id}
          alert={openAlert}
          tagCatalog={tagCatalog}
          onClose={() => setOpenAlert(null)}
          onStatus={(s, obs, fp) => void applyStatus([openAlert.id], s, obs, fp)}
          onTags={(tags) => void applyTags([openAlert.id], tags)}
          onCreateTag={(name, color) => void createAndApplyTag([openAlert.id], name, color, openAlert.tags ?? [])}
          onUpdateTag={(id, name, color) => void updateTag(id, name, color)}
          onDeleteTag={(id, name) => void deleteTag(id, name)}
          onCreateRule={(tg) => void openRuleForTag(tg)}
          onIncident={() => setIncidentTargets([openAlert])}
          onNotes={(notes) => void updateNotes(openAlert.id, notes)}
          onAssign={(assignee) => void updateAssignee(openAlert.id, assignee)}
          onGenerateAi={socAiConfigured ? () => void generateAiSummary(openAlert) : undefined}
          aiError={assessment.error?.message}
          aiGenerating={aiGenerating.has(openAlert.id) || assessment.isFetching}
        />
      )}

      {incidentTargets && (
        <AlertIncidentModal
          alerts={incidentTargets}
          onClose={() => setIncidentTargets(null)}
          onDone={() => {
            setIncidentTargets(null)
            setSelected(new Set())
            refresh()
          }}
        />
      )}

      {ruleDrawer?.kind === 'edit' && (
        <TaggingRuleDrawer
          rule={ruleDrawer.rule}
          startInEdit={ruleDrawer.startInEdit}
          tagCatalog={tagCatalog}
          onClose={() => setRuleDrawer(null)}
          onSubmit={(input, id) => submitRule(input, id ?? ruleDrawer.rule.id)}
          onDelete={removeRule}
          onCreateTag={createTag}
        />
      )}
      {ruleDrawer?.kind === 'create' && (
        <TaggingRuleDrawer
          create
          initialTags={ruleDrawer.tags}
          initialConditions={ruleDrawer.conditions}
          tagCatalog={tagCatalog}
          onClose={() => setRuleDrawer(null)}
          onSubmit={(input) => submitRule(input)}
          onCreateTag={createTag}
        />
      )}

      <ConfirmDialog
        open={pendingDelete != null}
        title={t('taggingRules.deleteTitle') ?? 'Delete rule'}
        body={pendingDelete ? t('taggingRules.deleteConfirm', { name: pendingDelete.name }) : ''}
        confirmLabel={t('common.actions.delete') ?? undefined}
        danger
        busy={deleting}
        onClose={() => !deleting && setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
