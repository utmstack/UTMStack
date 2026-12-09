import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, ChevronRight, ChevronsDownUp, ChevronsUpDown, MessageSquareText, Paperclip, Search, UserRound } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/components/ui/input'
import { isManual, type ComplianceStatus, type ControlRow, type Report } from '../types/compliance.types'
import { ControlStatusBadge, scoreTone, StatusBar, StatusPill } from './ControlStatusBadge'
import { EMPTY_SUMMARY } from './ReportView'

type StatusFilter = 'all' | 'COMPLIANT' | 'NON_COMPLIANT' | 'AT_RISK' | 'open'

/** Statuses grouped under "Not decided" in the filter. */
const OPEN: ReadonlySet<ComplianceStatus> = new Set<ComplianceStatus>(['PENDING', 'OUT_OF_SCOPE', 'NOT_COVERED', 'NOT_EVALUATED'])

/**
 * The framework in its own words: sections, the requirements in each, and the
 * controls that answer every requirement. A requirement's status is derived
 * from its controls, so the controls are where the work is done; opening one
 * hands the visible list to the panel as its queue.
 */
export function RequirementsView({
  report,
  selectedId,
  focusSection,
  onOpenControl,
}: {
  report: Report
  selectedId?: string
  /** Section to open and scroll to, set from the overview. */
  focusSection?: string
  onOpenControl: (row: ControlRow, queue: ControlRow[]) => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(focusSection ? [focusSection] : []))
  const [openReqs, setOpenReqs] = useState<Set<string>>(new Set())
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({})

  const byId = useMemo(() => new Map((report.controls ?? []).map((c) => [c.controlId, c])), [report])

  const sections = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (report.sections ?? []).map((sec, i) => {
      const key = sec.key || sec.name || String(i)
      const reqs = (sec.requirements ?? []).filter((r) => {
        if (filter === 'open' ? !OPEN.has(r.status) : filter !== 'all' && r.status !== filter) return false
        if (!q) return true
        if ((r.id + ' ' + r.name).toLowerCase().includes(q)) return true
        return (r.controlIds ?? []).some((cid) => {
          const c = byId.get(cid)
          return cid.toLowerCase().includes(q) || (c?.name ?? '').toLowerCase().includes(q)
        })
      })
      return { key, sec, reqs }
    })
  }, [report, search, filter, byId])

  const filtering = search.trim() !== '' || filter !== 'all'
  const visibleCount = sections.reduce((n, s) => n + s.reqs.length, 0)

  useEffect(() => {
    if (!focusSection) return
    setOpenSections((prev) => new Set(prev).add(focusSection))
    requestAnimationFrame(() => sectionRefs.current[focusSection]?.scrollIntoView({ block: 'start', behavior: 'smooth' }))
  }, [focusSection])

  /** Every control in the visible list, once, in reading order: the panel's queue. */
  const queue = useMemo(() => {
    const seen = new Set<string>()
    const out: ControlRow[] = []
    for (const s of sections)
      for (const r of s.reqs)
        for (const cid of r.controlIds ?? []) {
          const c = byId.get(cid)
          if (c && !seen.has(cid)) {
            seen.add(cid)
            out.push(c)
          }
        }
    return out
  }, [sections, byId])

  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }

  const allOpen = sections.every((s) => openSections.has(s.key))
  const filters: { id: StatusFilter; label: string }[] = [
    { id: 'all', label: t('compliance.req.filterAll') },
    { id: 'NON_COMPLIANT', label: t('compliance.status.NON_COMPLIANT') },
    { id: 'AT_RISK', label: t('compliance.status.AT_RISK') },
    { id: 'COMPLIANT', label: t('compliance.status.COMPLIANT') },
    { id: 'open', label: t('compliance.req.filterOpen') },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('compliance.req.search')}
            className="w-[260px] pl-8"
          />
        </div>
        <div className="inline-flex flex-wrap rounded-lg border border-border p-0.5">
          {filters.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs transition-colors',
                filter === f.id ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => setOpenSections(allOpen ? new Set() : new Set(sections.map((s) => s.key)))}
          className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          {allOpen ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
          {allOpen ? t('compliance.req.collapseAll') : t('compliance.req.expandAll')}
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2 pr-1">
        {visibleCount === 0 && <div className="py-16 text-center text-sm text-muted-foreground">{t('compliance.req.none')}</div>}
        {sections.map(({ key, sec, reqs }) => {
          if (filtering && reqs.length === 0) return null
          const open = filtering || openSections.has(key)
          const ss = sec.summary ?? EMPTY_SUMMARY
          return (
            <div
              key={key}
              ref={(el) => {
                sectionRefs.current[key] = el
              }}
              className="scroll-mt-2 overflow-hidden rounded-xl border border-border bg-card"
            >
              <button
                onClick={() => setOpenSections((s) => toggle(s, key))}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
              >
                <ChevronRight size={16} className={cn('shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold leading-snug">{sec.name}</div>
                  <div className="mt-1.5 flex items-center gap-3">
                    <StatusBar summary={ss} className="h-1.5 max-w-[220px]" />
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {t('compliance.overview.sectionCounts', { met: ss.compliant, total: ss.total })}
                    </span>
                  </div>
                </div>
                {ss.evaluated > 0 ? (
                  <span className={cn('shrink-0 text-sm font-semibold tabular-nums', scoreTone(ss.compliantPct))}>{ss.compliantPct}%</span>
                ) : (
                  <span className="shrink-0 text-[11px] text-muted-foreground">{t('compliance.notEvaluated')}</span>
                )}
              </button>

              {open && (
                <ul className="border-t border-border">
                  {reqs.map((req) => {
                    const rk = `${key}:${req.id}`
                    const reqOpen = filtering ? !openReqs.has(rk) : openReqs.has(rk)
                    const controls = (req.controlIds ?? []).map((cid) => byId.get(cid)).filter(Boolean) as ControlRow[]
                    const files = controls.reduce((n, c) => n + (c.evidences?.length ?? 0), 0)
                    return (
                      <li key={rk} className="border-b border-border last:border-0">
                        <button
                          onClick={() => setOpenReqs((s) => toggle(s, rk))}
                          className="flex w-full items-center gap-3 py-2.5 pl-10 pr-4 text-left transition-colors hover:bg-muted/30"
                        >
                          <ChevronRight
                            size={14}
                            className={cn('shrink-0 text-muted-foreground transition-transform', reqOpen && 'rotate-90')}
                          />
                          <span className="w-28 shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={req.id}>
                            {req.id}
                          </span>
                          <span className="min-w-0 flex-1 text-[13px] leading-snug">{req.name}</span>
                          <span className="hidden shrink-0 items-center gap-3 text-[11px] text-muted-foreground md:flex">
                            <span>{t('compliance.req.controls', { n: controls.length })}</span>
                            {files > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <Paperclip size={11} />
                                {files}
                              </span>
                            )}
                          </span>
                          <StatusPill status={req.status} />
                        </button>
                        {reqOpen && (
                          <ul className="bg-muted/20 pb-1.5">
                            {controls.map((c) => (
                              <ControlLine
                                key={c.controlId}
                                row={c}
                                selected={c.controlId === selectedId}
                                onClick={() => onOpenControl(c, queue)}
                              />
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ControlLine({ row, selected, onClick }: { row: ControlRow; selected: boolean; onClick: () => void }) {
  const { t } = useTranslation()
  const files = row.evidences?.length ?? 0
  return (
    <li>
      <button
        onClick={onClick}
        className={cn(
          'flex w-full items-center gap-3 border-l-2 py-2 pl-[70px] pr-4 text-left transition-colors',
          selected ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-muted/50',
        )}
      >
        <span title={isManual(row) ? t('compliance.work.manual') : t('compliance.work.automatic')} className="shrink-0 text-muted-foreground">
          {isManual(row) ? <UserRound size={13} /> : <Bot size={13} />}
        </span>
        <span className="w-14 shrink-0 font-mono text-[11px] text-muted-foreground">{row.controlId.toUpperCase()}</span>
        <span className="min-w-0 flex-1 truncate text-[13px]">{row.name}</span>
        {row.note && <MessageSquareText size={13} className="shrink-0 text-sky-500" aria-label={t('compliance.req.hasNote')} />}
        {files > 0 && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
            <Paperclip size={11} />
            {files}
          </span>
        )}
        <ControlStatusBadge row={row} />
      </button>
    </li>
  )
}
