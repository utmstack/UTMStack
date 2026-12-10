import { useTranslation } from 'react-i18next'
import { PenLine } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { isOverridden, type ComplianceStatus, type ControlRow, type ReportSummary } from '../types/compliance.types'

/*
 * Status display, shared by every compliance view. Changing a status is done in
 * the control panel, where there is room for the reason and the evidence; a pill
 * that is also a 10-pixel dropdown was too small to hit and too easy to hit by
 * accident.
 */

export const STATUS_STYLE: Record<ComplianceStatus, { pill: string; dot: string; bar: string }> = {
  COMPLIANT: {
    pill: 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-400',
    dot: 'bg-emerald-500',
    bar: 'bg-emerald-500',
  },
  NON_COMPLIANT: {
    pill: 'bg-red-500/10 text-red-700 ring-red-500/30 dark:text-red-400',
    dot: 'bg-red-500',
    bar: 'bg-red-500',
  },
  AT_RISK: {
    pill: 'bg-amber-500/10 text-amber-700 ring-amber-500/30 dark:text-amber-400',
    dot: 'bg-amber-500',
    bar: 'bg-amber-500',
  },
  PENDING: {
    pill: 'bg-sky-500/10 text-sky-700 ring-sky-500/30 dark:text-sky-400',
    dot: 'bg-sky-500',
    bar: 'bg-sky-500',
  },
  OUT_OF_SCOPE: {
    pill: 'bg-violet-500/10 text-violet-700 ring-violet-500/30 dark:text-violet-400',
    dot: 'bg-violet-500',
    bar: 'bg-violet-400',
  },
  NOT_COVERED: {
    pill: 'bg-zinc-500/10 text-zinc-700 ring-zinc-500/30 dark:text-zinc-300',
    dot: 'bg-zinc-400',
    bar: 'bg-zinc-400',
  },
  NOT_EVALUATED: {
    pill: 'bg-slate-500/10 text-slate-700 ring-slate-500/30 dark:text-slate-300',
    dot: 'bg-slate-400',
    bar: 'bg-slate-300 dark:bg-slate-600',
  },
}

/** Kept for callers that only need a text colour per status. */
export const STATUS_TONE: Record<ComplianceStatus, string> = Object.fromEntries(
  Object.entries(STATUS_STYLE).map(([k, v]) => [k, v.pill]),
) as Record<ComplianceStatus, string>

export function scoreTone(score: number): string {
  if (score >= 80) return 'text-emerald-500'
  if (score >= 50) return 'text-amber-500'
  return 'text-red-500'
}

export function scoreBg(score: number): string {
  if (score >= 80) return 'bg-emerald-500'
  if (score >= 50) return 'bg-amber-500'
  return 'bg-red-500'
}

export function StatusPill({
  status,
  size = 'sm',
  className,
}: {
  status: ComplianceStatus
  size?: 'sm' | 'md'
  className?: string
}) {
  const { t } = useTranslation()
  const s = STATUS_STYLE[status]
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-medium ring-1 ring-inset',
        size === 'md' ? 'px-2.5 py-1 text-xs' : 'px-2 py-0.5 text-[11px]',
        s.pill,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', s.dot)} />
      {t(`compliance.status.${status}`)}
    </span>
  )
}

/** The status of a report row, marked when a person set it instead of the engine. */
export function ControlStatusBadge({ row, size, className }: { row: ControlRow; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useTranslation()
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      {row.status === 'OUT_OF_SCOPE' && row.engineStatus === 'OUT_OF_SCOPE' && !isOverridden(row)
        ? <span className="rounded-full bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">{t('compliance.work.manualReview')}</span>
        : <StatusPill status={row.status} size={size} />}
      {isOverridden(row) && (
        <span
          title={t('compliance.work.setByPerson', { status: t(`compliance.status.${row.engineStatus}`) })}
          className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-muted text-muted-foreground"
        >
          <PenLine size={11} />
        </span>
      )}
    </span>
  )
}

const BAR_ORDER: { key: keyof ReportSummary; status: ComplianceStatus }[] = [
  { key: 'compliant', status: 'COMPLIANT' },
  { key: 'atRisk', status: 'AT_RISK' },
  { key: 'nonCompliant', status: 'NON_COMPLIANT' },
  { key: 'pending', status: 'PENDING' },
  { key: 'notCovered', status: 'NOT_COVERED' },
  { key: 'outOfScope', status: 'OUT_OF_SCOPE' },
  { key: 'notEvaluated', status: 'NOT_EVALUATED' },
]

/** One bar split by status, so the whole position reads at a glance. */
export function StatusBar({ summary, className }: { summary: ReportSummary; className?: string }) {
  const { t } = useTranslation()
  const total = summary.total || 0
  return (
    <span className={cn('flex h-2 w-full overflow-hidden rounded-full bg-muted', className)}>
      {total > 0 &&
        BAR_ORDER.map(({ key, status }) => {
          const n = summary[key] as number
          if (!n) return null
          return (
            <span
              key={key}
              title={`${t(`compliance.status.${status}`)}: ${n}`}
              className={STATUS_STYLE[status].bar}
              style={{ width: `${(n / total) * 100}%` }}
            />
          )
        })}
    </span>
  )
}

/** Legend for StatusBar, with counts; only the statuses present are listed. */
export function StatusLegend({ summary, className }: { summary: ReportSummary; className?: string }) {
  const { t } = useTranslation()
  return (
    <div className={cn('flex flex-wrap gap-x-4 gap-y-1.5', className)}>
      {BAR_ORDER.map(({ key, status }) => {
        const n = summary[key] as number
        if (!n) return null
        return (
          <span key={key} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className={cn('h-2 w-2 rounded-sm', STATUS_STYLE[status].bar)} />
            {t(`compliance.status.${status}`)}
            <span className="font-semibold tabular-nums text-foreground">{n}</span>
          </span>
        )
      })}
    </div>
  )
}
