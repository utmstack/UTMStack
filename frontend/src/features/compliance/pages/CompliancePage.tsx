import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CircleAlert,
  ClipboardList,
  ListChecks,
  Loader2,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { StatusTabs } from '@/shared/components/ui/status-tabs'
import { useDateFormat } from '@/shared/lib/datetime'
import { complianceService } from '../services/compliance-http.service'
import type { Framework, Report } from '../types/compliance.types'
import { scoreTone, StatusBar } from '../components/ControlStatusBadge'
import { workCounts } from '../lib/report-progress'
import { ScheduleTab } from '../components/ScheduleTab'
import { ControlsTab } from '../components/ControlsTab'
import { copyOfFramework } from '../lib/duplicate'
import { StartFromModal } from '@/shared/components/StartFromModal'
import { FrameworkEditor } from '../components/FrameworkEditor'

type PageTab = 'frameworks' | 'controls' | 'schedule'

// The column count follows the card's own width rather than a ladder of
// breakpoints: fixed at two, a wide monitor stretched every card to twice the
// length its content needed.
const CARD_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] gap-4'

export function CompliancePage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<PageTab>('frameworks')

  return (
    <div className="flex h-full min-h-0 w-full flex-col px-3 sm:px-6 pb-6 pt-4">
      <header className="shrink-0">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <ShieldCheck size={18} />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl font-semibold leading-tight">{t('compliance.title')}</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">{t('compliance.subtitle')}</p>
          </div>
        </div>
        <div className="mt-4">
          <StatusTabs<PageTab>
            current={tab}
            onChange={setTab}
            tabs={[
              { id: 'frameworks', label: t('compliance.tabs.frameworks') },
              { id: 'controls', label: t('compliance.tabs.library') },
              { id: 'schedule', label: t('compliance.tabs.schedule') },
            ]}
          />
        </div>
      </header>

      <div className="mt-4 flex min-h-0 flex-1 flex-col">
        {tab === 'frameworks' ? <FrameworksTab /> : tab === 'controls' ? <ControlsTab /> : <ScheduleTab />}
      </div>
    </div>
  )
}

/* ─── Frameworks tab ────────────────────────────────────────────────────── */

function controlCount(f: Framework): number {
  const ids = new Set<string>()
  for (const s of f.sections ?? []) for (const r of s.requirements ?? []) for (const c of r.satisfiedBy ?? []) ids.add(c)
  return ids.size
}

function requirementCount(f: Framework): number {
  return (f.sections ?? []).reduce((n, s) => n + (s.requirements?.length ?? 0), 0)
}

/**
 * Frameworks split by where the tenant is with them: the ones under way, with
 * their position and what is left to do, and the catalogue still to start.
 * A framework is under way once it has a report.
 */
function FrameworksTab() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [frameworks, setFrameworks] = useState<Framework[]>([])
  const [reports, setReports] = useState<Record<string, Report | null>>({})
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [starting, setStarting] = useState(false)
  const [editing, setEditing] = useState<{ framework?: Framework; creating: boolean } | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    setError(false)
    Promise.all([complianceService.listFrameworks(), complianceService.listReports()])
      .then(async ([catalog, metas]) => {
        const visible = catalog ?? []
        const accessible = new Set(visible.filter((f) => !f.locked).map((f) => f.key))
        const pairs = await Promise.all((metas ?? []).filter((m) => accessible.has(m.frameworkKey)).map(async (m) => {
          const report = await complianceService.getReport(m.frameworkKey).catch(() => null)
          return [m.frameworkKey, report?.summary ? report : null] as const
        }))
        setFrameworks(visible)
        setReports(Object.fromEntries(pairs))
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false))
  }, [])
  useEffect(() => {
    load()
  }, [load])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return q ? frameworks.filter((f) => (f.name + ' ' + f.key + ' ' + (f.description ?? '')).toLowerCase().includes(q)) : frameworks
  }, [frameworks, search])
  const active = shown.filter((f) => Object.hasOwn(reports, f.key))
  const available = shown.filter((f) => !Object.hasOwn(reports, f.key))

  const totals = useMemo(() => {
    const all = Object.values(reports)
    const rs = all.filter((r): r is Report => r !== null)
    const complete = rs.length === all.length
    let action = 0
    let review = 0
    for (const r of rs) {
      const w = workCounts(r)
      action += w.action
      review += w.review
    }
    const scored = rs.filter((r) => r.summary?.evaluated > 0)
    const avg = complete && scored.length ? Math.round(scored.reduce((sum, r) => sum + r.summary.compliantPct, 0) / scored.length) : null
    return { count: all.length, complete, avg, action, review }
  }, [reports])

  const open = (f: Framework) => navigate(`/compliance/frameworks/${encodeURIComponent(f.key)}`)

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {totals.count > 0 && (
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Summary icon={ShieldCheck} label={t('compliance.home.active')} value={String(totals.count)} />
            <Summary icon={ListChecks} label={t('compliance.home.avgScore')} value={totals.avg === null ? '—' : `${totals.avg}%`} tone={totals.avg === null ? undefined : scoreTone(totals.avg)} />
            <Summary icon={CircleAlert} label={t('compliance.home.needsAction')} value={totals.complete ? String(totals.action) : '—'} tone={totals.action ? 'text-red-500' : undefined} />
            <Summary icon={ClipboardList} label={t('compliance.home.awaitingReview')} value={totals.complete ? String(totals.review) : '—'} tone={totals.review ? 'text-sky-500' : undefined} />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('compliance.search')} placeholder={t('compliance.search')} className="w-full max-w-[280px] pl-8" />
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={loading} title={t('compliance.refresh')} aria-label={t('compliance.refresh')}>
            <RefreshCw size={14} className={cn(loading && 'animate-spin')} />
          </Button>
          <div className="ml-auto">
            <Button size="sm" onClick={() => setStarting(true)}>
              <Plus size={14} className="mr-1.5" /> {t('compliance.frameworks.new')}
            </Button>
          </div>
        </div>

        {loading && frameworks.length === 0 ? (
          <Center>
            <Loader2 className="h-4 w-4 animate-spin" /> {t('compliance.loading')}
          </Center>
        ) : error ? (
          <Center>
            <AlertTriangle size={16} className="text-amber-500" /> {t('compliance.loadError')}
            <Button variant="outline" size="sm" className="ml-2" onClick={load}>
              {t('compliance.retry')}
            </Button>
          </Center>
        ) : shown.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-muted-foreground">{t('compliance.empty')}</div>
        ) : (
          <>
            {active.length > 0 && (
              <Group title={t('compliance.home.inProgress')} hint={t('compliance.home.inProgressHint')}>
                <div className={CARD_GRID}>
                  {active.map((f) => {
                    const report = reports[f.key]
                    const actions = { f, onOpen: () => open(f), onEdit: () => setEditing({ framework: f, creating: false }) }
                    return report
                      ? <ActiveCard key={f.key} {...actions} report={report} />
                      : <AvailableCard key={f.key} {...actions} reportUnavailable />
                  })}
                </div>
              </Group>
            )}
            {available.length > 0 && (
              <Group title={t('compliance.home.available')} hint={t('compliance.home.availableHint')}>
                <div className={CARD_GRID}>
                  {available.map((f) => (
                    <AvailableCard key={f.key} f={f} onOpen={() => open(f)} onEdit={() => setEditing({ framework: f, creating: false })} />
                  ))}
                </div>
              </Group>
            )}
          </>
        )}
      </div>

      {starting && (
        <StartFromModal
          title={t('compliance.frameworks.new')}
          options={frameworks.map((f) => ({ id: f.key, name: f.name }))}
          onScratch={() => {
            setStarting(false)
            setEditing({ creating: true })
          }}
          onCopy={(key) => {
            const src = frameworks.find((f) => f.key === key)
            setStarting(false)
            if (src) setEditing({ framework: copyOfFramework(src), creating: true })
          }}
          onClose={() => setStarting(false)}
        />
      )}

      {editing && (
        <FrameworkEditor
          framework={editing.framework}
          creating={editing.creating}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            load()
          }}
        />
      )}
    </>
  )
}

function ActiveCard({ f, report, onOpen, onEdit }: { f: Framework; report: Report; onOpen: () => void; onEdit: () => void }) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const s = report.summary
  const w = workCounts(report)
  const assessed = w.total ? Math.round((w.done / w.total) * 100) : 0
  return (
    <div
      onClick={f.locked ? undefined : onOpen}
      className={cn(
        'group flex cursor-pointer flex-col rounded-xl border border-border bg-card p-5 transition-all hover:border-primary/40 hover:shadow-sm',
        f.locked && 'cursor-default opacity-60',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-[15px] font-semibold">{f.name}</h3>
          <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground">{f.description || f.key}</p>
        </div>
        <div className="shrink-0 text-right">
          <div className={cn('text-3xl font-bold leading-none tabular-nums', s.evaluated > 0 && scoreTone(s.compliantPct))}>{s.evaluated > 0 ? `${s.compliantPct}%` : '—'}</div>
          <div className="mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">{t('compliance.complianceScore')}</div>
        </div>
      </div>

      <div className="mt-4">
        <div className="mb-1.5 flex justify-between text-[11px] text-muted-foreground">
          <span>{t('compliance.home.requirementsMet', { met: s.compliant, total: s.total })}</span>
        </div>
        <StatusBar summary={s} />
      </div>
      <div className="mt-3">
        <div className="mb-1.5 flex justify-between text-[11px] text-muted-foreground">
          <span>{t('compliance.home.assessed', { done: w.done, total: w.total })}</span>
          <span className="tabular-nums">{assessed}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${assessed}%` }} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Chip tone={w.action ? 'text-red-600 dark:text-red-400 bg-red-500/10' : undefined} icon={CircleAlert}>
          {t('compliance.home.chipAction', { n: w.action })}
        </Chip>
        <Chip tone={w.review ? 'text-sky-600 dark:text-sky-400 bg-sky-500/10' : undefined} icon={ClipboardList}>
          {t('compliance.home.chipReview', { n: w.review })}
        </Chip>
        <Chip icon={Paperclip}>{t('compliance.home.chipEvidence', { n: w.evidence })}</Chip>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-border pt-3" onClick={(e) => e.stopPropagation()}>
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <CalendarClock size={12} />
          {t('compliance.generatedAt', { date: df.formatDate(report.generatedAt) })}
        </span>
        <div className="flex items-center gap-1">
          {!f.locked && !f.system && (
            <Button variant="ghost" size="sm" onClick={onEdit} aria-label={t('compliance.frameworks.edit')} title={t('compliance.frameworks.edit')}>
              <Pencil size={13} />
            </Button>
          )}
          <Button size="sm" onClick={onOpen} disabled={f.locked}>
            {t('compliance.home.continue')} <ArrowRight size={13} className="ml-1" />
          </Button>
        </div>
      </div>
    </div>
  )
}

function AvailableCard({ f, onOpen, onEdit, reportUnavailable }: { f: Framework; onOpen: () => void; onEdit: () => void; reportUnavailable?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className={cn('flex flex-col rounded-xl border border-dashed border-border bg-card/60 p-5', f.locked && 'opacity-60')}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="min-w-0 break-words text-[15px] font-semibold">{f.name}</h3>
        {f.locked && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
            <Lock size={10} /> {t('compliance.locked.badge')}
          </span>
        )}
      </div>
      <p className="mt-1 line-clamp-3 flex-1 text-[12px] leading-snug text-muted-foreground">{f.description || f.key}</p>
      <div className="mt-3 text-[11px] text-muted-foreground">
        {reportUnavailable ? t('compliance.loadError') : t('compliance.home.size', { req: requirementCount(f), controls: controlCount(f) })}
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-border pt-3">
        {f.locked ? (
          <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">{t('compliance.locked.upgrade')}</span>
        ) : !f.system ? (
          <Button variant="ghost" size="sm" onClick={onEdit} aria-label={t('compliance.frameworks.edit')} title={t('compliance.frameworks.edit')}>
            <Pencil size={13} className="mr-1.5" /> {t('compliance.frameworks.edit')}
          </Button>
        ) : null}
        <Button size="sm" className="ml-auto" variant="outline" onClick={onOpen} disabled={f.locked}>
          {t(reportUnavailable ? 'compliance.home.continue' : 'compliance.home.view')} <ArrowRight size={13} className="ml-1" />
        </Button>
      </div>
    </div>
  )
}

function Group({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <div className="mb-3 flex items-baseline gap-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        <span className="text-[12px] text-muted-foreground">{hint}</span>
      </div>
      {children}
    </section>
  )
}

function Summary({ icon: Icon, label, value, tone }: { icon: typeof ShieldCheck; label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon size={13} /> {label}
      </div>
      <div className={cn('mt-1 text-2xl font-bold tabular-nums', tone)}>{value}</div>
    </div>
  )
}

function Chip({ children, icon: Icon, tone }: { children: React.ReactNode; icon: typeof ShieldCheck; tone?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground', tone)}>
      <Icon size={11} />
      {children}
    </span>
  )
}

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex items-center justify-center gap-2 px-6 py-16 text-sm text-muted-foreground">{children}</div>
}
