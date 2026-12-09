import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CircleAlert, ClipboardList, FileCheck2, Gauge, ListChecks } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/button'
import { isManual, workState, type ControlRow, type Report, type ReportSummary } from '../types/compliance.types'
import { ControlStatusBadge, scoreBg, scoreTone, StatusBar, StatusLegend } from './ControlStatusBadge'

export { scoreBg, scoreTone, STATUS_TONE } from './ControlStatusBadge'

export const EMPTY_SUMMARY: ReportSummary = {
  compliantPct: 0,
  total: 0,
  evaluated: 0,
  compliant: 0,
  nonCompliant: 0,
  atRisk: 0,
  notCovered: 0,
  notEvaluated: 0,
  pending: 0,
  outOfScope: 0,
}

/** Counts that say how far the assessment has gone, all derived from the report. */
export function workCounts(report: Report) {
  const rows = report.controls ?? []
  let action = 0
  let review = 0
  let done = 0
  let manual = 0
  let evidence = 0
  let withEvidence = 0
  for (const r of rows) {
    const w = workState(r)
    if (w === 'action') action++
    else if (w === 'review') review++
    if (w !== 'review') done++
    if (isManual(r)) manual++
    const n = r.evidences?.length ?? 0
    evidence += n
    if (n > 0) withEvidence++
  }
  return { total: rows.length, action, review, done, manual, evidence, withEvidence }
}

/**
 * The framework at a glance: where it stands, how much of the assessment is
 * done, what needs fixing and which sections drag the score down. Every figure
 * is a way into the list behind it.
 */
export function ReportOverview({
  report,
  onOpenControl,
  onShowQueue,
  onShowSection,
}: {
  report: Report
  onOpenControl: (row: ControlRow, queue: ControlRow[]) => void
  onShowQueue: (state: 'action' | 'review' | 'all') => void
  onShowSection: (sectionKey: string) => void
}) {
  const { t } = useTranslation()
  const s = report.summary ?? EMPTY_SUMMARY
  const w = useMemo(() => workCounts(report), [report])
  const assessedPct = w.total > 0 ? Math.round((w.done / w.total) * 100) : 0

  const attention = useMemo(
    () =>
      (report.controls ?? [])
        .filter((r) => workState(r) === 'action')
        .sort((a, b) => (a.status === b.status ? 0 : a.status === 'NON_COMPLIANT' ? -1 : 1)),
    [report],
  )

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi icon={Gauge} label={t('compliance.complianceScore')}>
          <div className={cn('text-3xl font-bold tabular-nums', s.evaluated > 0 && scoreTone(s.compliantPct))}>{s.evaluated > 0 ? `${s.compliantPct}%` : '—'}</div>
          <Bar pct={s.compliantPct} className={scoreBg(s.compliantPct)} />
          <Sub>{t('compliance.scoredOver', { compliant: s.compliant, evaluated: s.evaluated, total: s.total })}</Sub>
        </Kpi>
        <Kpi icon={ListChecks} label={t('compliance.overview.progress')}>
          <div className="text-3xl font-bold tabular-nums">{assessedPct}%</div>
          <Bar pct={assessedPct} className="bg-primary" />
          <Sub>{t('compliance.overview.progressSub', { done: w.done, total: w.total })}</Sub>
        </Kpi>
        <Kpi icon={CircleAlert} label={t('compliance.overview.needsAction')} onClick={w.action ? () => onShowQueue('action') : undefined}>
          <div className={cn('text-3xl font-bold tabular-nums', w.action ? 'text-red-500' : 'text-emerald-500')}>{w.action}</div>
          <Sub>{t('compliance.overview.needsActionSub')}</Sub>
          <Sub>{t('compliance.overview.awaitingReview', { n: w.review })}</Sub>
        </Kpi>
        <Kpi icon={FileCheck2} label={t('compliance.overview.evidence')}>
          <div className="text-3xl font-bold tabular-nums">{w.evidence}</div>
          <Sub>{t('compliance.overview.evidenceSub', { n: w.withEvidence, total: w.total })}</Sub>
        </Kpi>
      </div>

      {w.review > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
          <ClipboardList size={18} className="shrink-0 text-primary" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{t('compliance.overview.nextStepTitle', { n: w.review })}</div>
            <div className="text-[12px] text-muted-foreground">{t('compliance.overview.nextStepBody')}</div>
          </div>
          <Button size="sm" onClick={() => onShowQueue('review')}>
            {t('compliance.overview.startReview')} <ArrowRight size={14} className="ml-1.5" />
          </Button>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('compliance.overview.requirementStatus')}</h3>
          <span className="text-[11px] text-muted-foreground">{t('compliance.overview.requirementsTotal', { n: s.total })}</span>
        </div>
        <StatusBar summary={s} className="h-3" />
        <StatusLegend summary={s} className="mt-3" />
        <p className="mt-3 text-xs text-muted-foreground">{t('compliance.req.rollup')}</p>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-5">
        <div className="overflow-hidden rounded-xl border border-border bg-card xl:col-span-3">
          <div className="border-b border-border px-4 py-3 text-sm font-semibold">{t('compliance.overview.bySection')}</div>
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2 font-medium">{t('compliance.overview.section')}</th>
                <th className="hidden w-[34%] px-2 py-2 font-medium sm:table-cell">{t('compliance.overview.status')}</th>
                <th className="px-4 py-2 text-right font-medium">{t('compliance.overview.score')}</th>
              </tr>
            </thead>
            <tbody>
              {(report.sections ?? []).map((sec, i) => {
                const ss = sec.summary ?? EMPTY_SUMMARY
                return (
                  <tr
                    key={sec.key || i}
                    onClick={() => onShowSection(sec.key || sec.name)}
                    className="cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-muted/40"
                  >
                    <td className="px-4 py-2.5">
                      <button type="button" onClick={(e) => { e.stopPropagation(); onShowSection(sec.key || sec.name) }} className="text-left text-[13px] font-medium leading-snug hover:underline">{sec.name}</button>
                      <div className="text-[11px] text-muted-foreground">
                        {t('compliance.overview.sectionCounts', { met: ss.compliant, total: ss.total })}
                      </div>
                    </td>
                    <td className="hidden px-2 py-2.5 sm:table-cell">
                      <StatusBar summary={ss} />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {ss.evaluated > 0 ? (
                        <span className={cn('text-sm font-semibold tabular-nums', scoreTone(ss.compliantPct))}>{ss.compliantPct}%</span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">{t('compliance.notEvaluated')}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="overflow-hidden rounded-xl border border-border bg-card xl:col-span-2">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-sm font-semibold">{t('compliance.overview.attention')}</span>
            {attention.length > 0 && (
              <button onClick={() => onShowQueue('action')} className="text-[12px] font-medium text-primary hover:underline">
                {t('compliance.overview.viewAll', { n: attention.length })}
              </button>
            )}
          </div>
          {attention.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted-foreground">{t('compliance.overview.nothingFailing')}</div>
          ) : (
            <ul className="divide-y divide-border">
              {attention.slice(0, 8).map((r) => (
                <li key={r.controlId}>
                  <button
                    onClick={() => onOpenControl(r, attention)}
                    className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-muted/40"
                  >
                    <span className="w-14 shrink-0 font-mono text-[11px] text-muted-foreground">{r.controlId.toUpperCase()}</span>
                    <span className="min-w-0 flex-1 truncate text-[13px]">{r.name}</span>
                    <ControlStatusBadge row={r} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

function Kpi({
  icon: Icon,
  label,
  children,
  onClick,
}: {
  icon: typeof Gauge
  label: string
  children: React.ReactNode
  onClick?: () => void
}) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      className={cn(
        'flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-left',
        onClick && 'cursor-pointer transition-colors hover:border-primary/40',
      )}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Icon size={13} /> {label}
      </div>
      {children}
    </Tag>
  )
}

function Bar({ pct, className }: { pct: number; className: string }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={cn('h-full rounded-full', className)} style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
    </div>
  )
}

function Sub({ children }: { children: React.ReactNode }) {
  return <div className="text-[11px] leading-snug text-muted-foreground">{children}</div>
}
