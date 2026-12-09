import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, MessageSquareText, Paperclip, Search, UserRound } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/components/ui/input'
import { useDateFormat } from '@/shared/lib/datetime'
import { isManual, workState, type Control, type ControlRow, type Report, type WorkState } from '../types/compliance.types'
import { ControlStatusBadge } from './ControlStatusBadge'

export type QueueFilter = WorkState | 'all'
type KindFilter = 'all' | 'manual' | 'automatic'

/**
 * Every control in the framework once, as a work list: what needs fixing, what
 * nobody has looked at, what is settled. The filtered list is the queue the
 * panel steps through with "Save and next".
 */
export function ControlQueue({
  report,
  library,
  requirementCount,
  selectedId,
  compact,
  filter,
  onFilter,
  onOpenControl,
}: {
  report: Report
  library: Map<string, Control>
  /** How many of the framework's requirements each control answers. */
  requirementCount: Map<string, number>
  selectedId?: string
  /** The control panel is open beside the list: keep only the columns that fit. */
  compact?: boolean
  filter: QueueFilter
  onFilter: (f: QueueFilter) => void
  onOpenControl: (row: ControlRow, queue: ControlRow[]) => void
}) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<KindFilter>('all')
  const [family, setFamily] = useState('')

  const rows = report.controls ?? []
  const counts = useMemo(() => {
    const c = { all: rows.length, action: 0, review: 0, done: 0 }
    for (const r of rows) c[workState(r)]++
    return c
  }, [rows])

  const families = useMemo(() => {
    const m = new Map<string, string>()
    for (const r of rows) {
      const lib = library.get(r.controlId)
      if (lib?.family) m.set(lib.family, lib.familyName || lib.family.toUpperCase())
    }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [rows, library])

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows
      .filter((r) => filter === 'all' || workState(r) === filter)
      .filter((r) => kind === 'all' || (kind === 'manual') === isManual(r))
      .filter((r) => !family || library.get(r.controlId)?.family === family)
      .filter((r) => {
        if (!q) return true
        const lib = library.get(r.controlId)
        return (r.controlId + ' ' + r.name + ' ' + (lib?.statement ?? '') + ' ' + (r.note ?? '')).toLowerCase().includes(q)
      })
      .sort((a, b) => a.controlId.localeCompare(b.controlId, undefined, { numeric: true }))
  }, [rows, filter, kind, family, search, library])

  const tabs: { id: QueueFilter; label: string; n: number; tone?: string }[] = [
    { id: 'all', label: t('compliance.queue.all'), n: counts.all },
    { id: 'action', label: t('compliance.queue.action'), n: counts.action, tone: 'text-red-500' },
    { id: 'review', label: t('compliance.queue.review'), n: counts.review, tone: 'text-sky-500' },
    { id: 'done', label: t('compliance.queue.done'), n: counts.done, tone: 'text-emerald-500' },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
        <div className="inline-flex rounded-lg border border-border p-0.5">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              aria-pressed={filter === tb.id}
              onClick={() => onFilter(tb.id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors',
                filter === tb.id ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tb.label}
              <span className={cn('font-semibold tabular-nums', tb.n > 0 && tb.tone)}>{tb.n}</span>
            </button>
          ))}
        </div>
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t('compliance.queue.search')} placeholder={t('compliance.queue.search')} className="w-[220px] pl-8" />
        </div>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as KindFilter)}
          className="h-9 rounded-md border border-input bg-transparent px-2 text-xs"
          aria-label={t('compliance.queue.type')}
        >
          <option value="all">{t('compliance.queue.anyType')}</option>
          <option value="manual">{t('compliance.work.manual')}</option>
          <option value="automatic">{t('compliance.work.automatic')}</option>
        </select>
        {families.length > 1 && (
          <select
            value={family}
            onChange={(e) => setFamily(e.target.value)}
            className="h-9 max-w-[220px] rounded-md border border-input bg-transparent px-2 text-xs"
            aria-label={t('compliance.controls.family')}
          >
            <option value="">{t('compliance.controls.allFamilies')}</option>
            {families.map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
          </select>
        )}
        <span className="ml-auto text-[11px] text-muted-foreground">{t('compliance.controls.showingOf', { shown: shown.length, total: rows.length })}</span>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-border bg-card">
        <table className={cn('w-full table-fixed text-left', !compact && 'min-w-[640px]')}>
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">{t('compliance.queue.control')}</th>
              <th className="w-[150px] px-2 py-2.5 font-medium">{t('compliance.overview.status')}</th>
              <th className={cn('hidden w-[110px] px-2 py-2.5 text-center font-medium', !compact && 'lg:table-cell')}>{t('compliance.queue.requirements')}</th>
              <th className="w-[90px] px-2 py-2.5 text-center font-medium">{t('compliance.queue.evidence')}</th>
              <th className={cn('hidden w-[200px] px-4 py-2.5 font-medium', !compact && 'xl:table-cell')}>{t('compliance.queue.updated')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-16 text-center text-sm text-muted-foreground">
                  {filter === 'action' ? t('compliance.overview.nothingFailing') : t('compliance.controls.empty')}
                </td>
              </tr>
            ) : (
              shown.map((r) => {
                const lib = library.get(r.controlId)
                const files = r.evidences?.length ?? 0
                return (
                  <tr
                    key={r.controlId}
                    onClick={() => onOpenControl(r, shown)}
                    className={cn(
                      'cursor-pointer border-b border-border transition-colors last:border-0',
                      r.controlId === selectedId ? 'bg-primary/5 shadow-[inset_2px_0_0_var(--color-primary)]' : 'hover:bg-muted/40',
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <button type="button" aria-pressed={r.controlId === selectedId}
                        onClick={(event) => { event.stopPropagation(); onOpenControl(r, shown) }}
                        className="flex w-full items-center gap-2 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-primary">
                        <span className="shrink-0 text-muted-foreground" title={isManual(r) ? t('compliance.work.manual') : t('compliance.work.automatic')}>
                          {isManual(r) ? <UserRound size={13} /> : <Bot size={13} />}
                        </span>
                        <span className="w-14 shrink-0 font-mono text-[11px] text-muted-foreground">{r.controlId.toUpperCase()}</span>
                        <span className="min-w-0 flex-1">
                          <span className={cn('block text-[13px] font-medium', compact ? 'line-clamp-2' : 'truncate')}>{r.name}</span>
                          {lib?.familyName && <span className="block truncate text-[11px] text-muted-foreground">{lib.familyName}</span>}
                        </span>
                        {r.note && <MessageSquareText size={13} className="shrink-0 text-sky-500" />}
                      </button>
                    </td>
                    <td className="px-2 py-2.5">
                      <ControlStatusBadge row={r} />
                    </td>
                    <td className={cn('hidden px-2 py-2.5 text-center text-[12px] tabular-nums text-muted-foreground', !compact && 'lg:table-cell')}>
                      {requirementCount.get(r.controlId) ?? 0}
                    </td>
                    <td className="px-2 py-2.5 text-center">
                      {files > 0 ? (
                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
                          <Paperclip size={12} />
                          {files}
                        </span>
                      ) : (
                        <span className="text-[12px] text-muted-foreground/50">—</span>
                      )}
                    </td>
                    <td className={cn('hidden px-4 py-2.5 text-[11px] text-muted-foreground', !compact && 'xl:table-cell')}>
                      {r.editedAt ? (
                        <>
                          <div className="truncate">{r.editedBy || '—'}</div>
                          <div>{df.formatDate(r.editedAt)}</div>
                        </>
                      ) : (
                        <span>{t('compliance.queue.engineOnly')}</span>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
