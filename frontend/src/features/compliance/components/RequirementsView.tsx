import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, ChevronRight, ExternalLink, MessageSquareText, Paperclip, Search, UserRound } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Input } from '@/shared/components/ui/input'
import {
  COMPLIANCE_STATUSES, isManual, type ComplianceStatus, type Control, type ControlRow,
  type Framework, type Report, type ReportRequirement, type ReportSummary,
} from '../types/compliance.types'
import { FormattedRemediation, FormattedStatement } from '../lib/control-text'
import { frameworkSource } from '../lib/framework-source'
import { ControlStatusBadge, scoreTone, StatusBar, StatusPill } from './ControlStatusBadge'

type Item = Omit<ReportRequirement, 'status'> & { status?: ComplianceStatus }
type Section = { key?: string; name: string; requirements?: Item[]; summary?: ReportSummary }

export function RequirementsView({ report, framework, library, selectedId, focusSection, onOpenControl }: {
  report?: Report
  framework: Framework | null
  library: Map<string, Control>
  selectedId?: string
  focusSection?: string
  onOpenControl?: (row: ControlRow, queue: ControlRow[]) => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<ComplianceStatus | ''>('')
  const [level, setLevel] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [openReqs, setOpenReqs] = useState<Record<string, boolean>>({})
  const sectionRefs = useRef(new Map<string, HTMLElement>())
  const systemKey = framework?.system ? framework.key : undefined
  const byId = useMemo(() => new Map(report?.controls?.map((c) => [c.controlId, c])), [report])
  const sections = useMemo<Section[]>(() => report ? report.sections ?? [] : (framework?.sections ?? []).map((s) => ({
    ...s, requirements: s.requirements?.map((r) => ({ id: r.id, name: r.name, controlIds: r.satisfiedBy ?? [] })),
  })), [report, framework])
  const q = search.trim().toLowerCase()
  const filtered = Boolean(q || status || level)
  const visible = useMemo(() => sections.map((s, i) => {
    const items = (s.requirements ?? []).filter((r) => {
      if ((status && r.status !== status) || (level && !r.id.includes('.L' + level + '-'))) return false
      if (!q || [s.name, r.id, r.name].some((v) => v.toLowerCase().includes(q))) return true
      return (r.controlIds ?? []).some((id) =>
        [id, byId.get(id)?.name ?? library.get(id)?.name ?? ''].some((v) => v.toLowerCase().includes(q)))
    })
    return { key: s.key || s.name || String(i), section: s, items }
  }).filter((s) => s.items.length), [sections, status, level, q, byId, library])
  const queue = useMemo(() => {
    const ids = new Set(visible.flatMap((s) => s.items.flatMap((r) => r.controlIds ?? [])))
    return Array.from(ids).map((id) => byId.get(id)).filter((r): r is ControlRow => Boolean(r))
  }, [visible, byId])

  useEffect(() => {
    if (!focusSection) return
    setExpanded((prev) => ({ ...prev, [focusSection]: true }))
    sectionRefs.current.get(focusSection)?.scrollIntoView({ block: 'nearest' })
  }, [focusSection])
  const isOpen = (key: string) => expanded[key] ?? filtered
  const allOpen = visible.length > 0 && visible.every((s) => isOpen(s.key))
  const selectClass = 'h-9 max-w-full rounded-md border border-border bg-background px-2 text-xs'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
        <div className="relative min-w-0 flex-1 sm:max-w-sm">
          <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} aria-label={t('compliance.req.search')} placeholder={t('compliance.req.search')}
            className="pl-8" onChange={(e) => { setSearch(e.target.value); setExpanded({}); setOpenReqs({}) }} />
        </div>
        {systemKey === 'cmmc-2.0' && (
          <select aria-label={t('compliance.req.levels')} className={selectClass} value={level}
            onChange={(e) => { setLevel(e.target.value); setExpanded({}) }}>
            <option value="">{t('compliance.req.levels')}</option>
            {[1, 2, 3].map((n) => <option key={n} value={n}>{t('compliance.req.level', { n })}</option>)}
          </select>
        )}
        {report && (
          <select aria-label={t('compliance.req.statuses')} className={selectClass} value={status}
            onChange={(e) => { setStatus(e.target.value as ComplianceStatus | ''); setExpanded({}) }}>
            <option value="">{t('compliance.req.statuses')}</option>
            {COMPLIANCE_STATUSES.map((s) => <option key={s} value={s}>{t(`compliance.status.${s}`)}</option>)}
          </select>
        )}
        {visible.length > 0 && <button type="button" className="ml-auto rounded-md px-2 py-2 text-xs text-primary hover:underline"
          onClick={() => setExpanded(Object.fromEntries(visible.map((s) => [s.key, !allOpen])))}>
          {t(allOpen ? 'compliance.req.collapseAll' : 'compliance.req.expandAll')}
        </button>}
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2 pr-1">
        {visible.length === 0 && <p className="p-8 text-center text-sm text-muted-foreground">{t('compliance.req.none')}</p>}
        {visible.map(({ key, section, items }) => {
          const open = isOpen(key)
          const ss = section.summary
          return (
            <section key={key} ref={(el) => { if (el) sectionRefs.current.set(key, el); else sectionRefs.current.delete(key) }}
              className="overflow-hidden rounded-xl border border-border bg-card">
              <button type="button" aria-expanded={open} onClick={() => setExpanded((prev) => ({ ...prev, [key]: !open }))}
                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40">
                <ChevronRight size={16} className={cn('shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{section.name}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                    {ss && <StatusBar summary={ss} className="h-1.5 max-w-24" />}
                    {ss ? t('compliance.overview.sectionCounts', { met: ss.compliant, total: ss.total }) : t('compliance.req.visible', { shown: items.length, total: section.requirements?.length ?? 0 })}
                  </span>
                </span>
                {ss && ss.evaluated > 0 && <span className={cn('text-sm font-semibold', scoreTone(ss.compliantPct))}>{ss.compliantPct}%</span>}
              </button>
              {open && <ul className="divide-y divide-border border-t border-border">{items.map((req) => {
                const rk = key + ':' + req.id
                const ids = req.controlIds ?? []
                const matchedControl = q !== '' && ids.some((id) => [id, byId.get(id)?.name ?? library.get(id)?.name ?? '']
                  .some((v) => v.toLowerCase().includes(q)))
                const opened = openReqs[rk] ?? matchedControl
                const href = frameworkSource(systemKey, req.id)
                return (
                  <li key={rk}>
                    <button type="button" aria-expanded={opened} onClick={() => setOpenReqs((prev) => ({ ...prev, [rk]: !opened }))}
                      className="flex w-full items-start gap-2.5 px-4 py-3 text-left hover:bg-muted/30 sm:pl-8">
                      <ChevronRight size={14} className={cn('mt-1 shrink-0 text-muted-foreground transition-transform', opened && 'rotate-90')} />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-mono text-xs font-medium text-primary">{req.id}</span>
                        <span className="mt-1 block text-[13px] leading-relaxed">{req.name}</span>
                      </span>
                      {req.status && <StatusPill status={req.status} />}
                    </button>
                    {opened && <div className="border-t border-border/60 bg-muted/20 px-3 pb-2 sm:pl-8">
                      <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2 text-xs text-muted-foreground">
                        <span>{t('compliance.req.mappings', { n: ids.length })}</span>
                        {href && <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                          {t('compliance.req.source')} <ExternalLink size={12} />
                        </a>}
                      </div>
                      <ul className="divide-y divide-border/60">{ids.map((id) => {
                        const row = byId.get(id)
                        const control = library.get(id)
                        return row && onOpenControl
                          ? <ControlLine key={id} row={row} selected={id === selectedId} onClick={() => onOpenControl(row, queue)} />
                          : <li key={id} className="px-2 text-xs">
                              {control ? <details>
                                <summary className="cursor-pointer py-2.5"><span className="mr-2 font-mono">{id.toUpperCase()}</span>{control.name}</summary>
                                <div className="space-y-3 border-l border-border px-3 pb-3">
                                  {control.statement && <FormattedStatement text={control.statement} />}
                                  {control.remediation && <FormattedRemediation text={control.remediation} />}
                                </div>
                              </details> : <span className="block py-2.5 font-mono">{id.toUpperCase()}</span>}
                            </li>
                      })}</ul>
                    </div>}
                  </li>
                )
              })}</ul>}
            </section>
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
        aria-pressed={selected}
        className={cn(
          'flex w-full items-center gap-2 border-l-2 px-2 py-2.5 text-left transition-colors',
          selected ? 'border-primary bg-primary/5' : 'border-transparent hover:bg-muted/50',
        )}
      >
        <span title={isManual(row) ? t('compliance.work.manual') : t('compliance.work.automatic')} className="shrink-0 text-muted-foreground">
          {isManual(row) ? <UserRound size={13} /> : <Bot size={13} />}
        </span>
        <span className="w-14 shrink-0 font-mono text-[11px] text-muted-foreground">{row.controlId.toUpperCase()}</span>
        <span className="min-w-0 flex-1 break-words text-[13px]">{row.name}</span>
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
