// The Live Operations timeline: every loaded alert as a marker (row by severity),
// the one on stage marked, LIVE to follow new alerts, step back and forth, and replay.
// Mouse: drag to pan, wheel to zoom at cursor.
import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, History, Square } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { useDateFormat } from '@/shared/lib/datetime'
import { SEV_META } from '@/features/alerts/lib/alert-meta'
import type { Alert } from '@/features/alerts/types/alert.types'
import { tsMs } from '../model'
import { WINDOW_OPTIONS, WINDOW_MS } from '../liveops-data'
import { useLiveOpsData } from '../liveops-data'

const ROW: Record<string, number> = { high: 0, medium: 1, low: 2 }
const dot = (severity: string) => (SEV_META[severity as keyof typeof SEV_META] ?? SEV_META.low).bar

export function Timeline({
  t,
  selectedId,
  live,
  onPage,
  onSelect,
  onLive,
  replaying,
  onReplay,
}: {
  t: (k: string, o?: Record<string, unknown>) => string
  selectedId: string | null
  live: boolean
  /** 0-based batch jump. */
  onPage: (p: number) => void
  onSelect: (id: string) => void
  onLive: () => void
  replaying: boolean
  onReplay: () => void
}) {
  const { alerts, total, win, setWin, page, pages, rangeEnd } = useLiveOpsData()
  const list = alerts ?? []
  const [hover, setHover] = useState<Alert | null>(null)
  const { prefs, formatDateTime } = useDateFormat()
  const axisTime = useMemo(() => {
    const timeZone = prefs.timezone === 'system' ? undefined : prefs.timezone
    return {
      clock: new Intl.DateTimeFormat(undefined, { timeZone, hour: '2-digit', minute: '2-digit' }),
      day: new Intl.DateTimeFormat(undefined, { timeZone, month: 'short', day: 'numeric' }),
    }
  }, [prefs.timezone])
  const rangeStart = rangeEnd - WINDOW_MS[win]
  const [view, setView] = useState<[number, number] | null>(null)
  useEffect(() => setView(null), [win, page])
  const vFrom = view?.[0] ?? rangeStart
  const vTo = view?.[1] ?? rangeEnd
  const pos = (iso: string) => ((tsMs(iso) - vFrom) / (vTo - vFrom)) * 100

  function boundedView(start: number, span: number): [number, number] | null {
    if (span >= rangeEnd - rangeStart) return null
    const from = Math.max(rangeStart, Math.min(start, rangeEnd - span))
    return [from, from + span]
  }

  const idx = list.findIndex((a) => a.id === selectedId)
  const selectedPos = idx < 0 ? NaN : pos(list[idx]['@timestamp'] ?? '')
  const laneRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<{ from: number; to: number; x: number; w: number } | null>(null)
  const draggedRef = useRef(false)

  useEffect(() => {
    const el = laneRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const span = vTo - vFrom
      const rect = el.getBoundingClientRect()
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / (rect.width || 1)))
      const anchor = vFrom + frac * span
      const factor = Math.exp(e.deltaY * 0.0015)
      const ns = Math.max(span * factor, 60_000)
      setView(boundedView(anchor - frac * ns, ns))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vFrom, vTo, rangeStart, rangeEnd])

  function startPan(e: React.MouseEvent) {
    if (e.button !== 0) return
    e.preventDefault()
    viewRef.current = { from: vFrom, to: vTo, x: e.clientX, w: laneRef.current?.clientWidth || 1 }
    const move = (ev: MouseEvent) => {
      const v = viewRef.current
      if (!v) return
      const dt = ((v.x - ev.clientX) / v.w) * (v.to - v.from)
      if (Math.abs(ev.clientX - v.x) > 3) draggedRef.current = true
      setView(boundedView(v.from + dt, v.to - v.from))
    }
    const up = () => {
      viewRef.current = null
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.setTimeout(() => (draggedRef.current = false), 0)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const ticks = useMemo(() => {
    const span = vTo - vFrom
    const step = span <= 3_600_000 ? 10 * 60_000 : span <= 6 * 3_600_000 ? 3_600_000 : span <= 24 * 3_600_000 ? 3 * 3_600_000 : 24 * 3_600_000
    const out: { left: number; label: string }[] = []
    for (let tt = Math.ceil(vFrom / step) * step; tt < vTo; tt += step) {
      const label = (span > WINDOW_MS['24h'] ? axisTime.day : axisTime.clock).format(tt)
      out.push({ left: ((tt - vFrom) / span) * 100, label })
    }
    return out
  }, [vFrom, vTo, axisTime])

  return (
    <div className="lo-panel rounded-xl px-3 pb-2 pt-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-md border border-border p-0.5">
          {WINDOW_OPTIONS.map((o) => (
            <button key={o.key} type="button" onClick={() => setWin(o.key)} className={cn('rounded px-2 py-0.5 text-[11.5px] font-medium', o.key === win ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {o.label}
            </button>
          ))}
        </div>
        <span className="text-[11.5px] text-muted-foreground">
          {t('liveOps.timCount', { count: total, range: WINDOW_OPTIONS.find((o) => o.key === win)?.label ?? '' })}
          {pages > 1 && <span className="ml-1.5 text-muted-foreground/70">· {t('liveOps.timPage', { p: page + 1, n: pages })}</span>}
          <span className="ml-2">
            <button type="button" disabled={page <= 0} onClick={() => onPage(page - 1)} className="rounded-md border border-border p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" title={t('liveOps.timPagePrev')}>
              <ChevronLeft size={16} />
            </button>
            <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className="rounded-md border border-border p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" title={t('liveOps.timPageNext')}>
              <ChevronRight size={16} />
            </button>
          </span>
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" disabled={idx <= 0} onClick={() => idx > 0 && onSelect(list[idx - 1].id)} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" title={t('liveOps.timPrev')}>
            <ChevronLeft size={16} />
          </button>
          <button type="button" disabled={idx < 0 || idx >= list.length - 1} onClick={() => idx >= 0 && idx < list.length - 1 && onSelect(list[idx + 1].id)} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30" title={t('liveOps.timNext')}>
            <ChevronRight size={16} />
          </button>
          <button type="button" onClick={onReplay} className={cn('flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium', replaying ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')} title={t('liveOps.replayTip')}>
            {replaying ? <Square size={12} /> : <History size={13} />} {replaying ? t('liveOps.timStop') : t('liveOps.timReplay')}
          </button>
          <button type="button" onClick={onLive} className={cn('flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-bold tracking-wide', live ? 'bg-red-500/15 text-red-600 dark:text-red-400' : 'border border-border text-muted-foreground hover:text-foreground')} title={t('liveOps.liveTip')}>
            <span className={cn('h-2 w-2 rounded-full', live ? 'lo-live-dot bg-red-500' : 'bg-muted-foreground')} /> {t('liveOps.timLive')}
          </button>
        </div>
      </div>

      <div ref={laneRef} className="relative mt-2 h-[58px] cursor-grab select-none active:cursor-grabbing" onMouseDown={startPan} onMouseLeave={() => setHover(null)}>
        {[0, 1, 2].map((r) => (
          <div key={r} className="absolute left-0 right-0 border-t border-dashed border-border/70" style={{ top: 10 + r * 16 }} />
        ))}
        {ticks.map((t, i) => (
          <div key={i} className="lo-time-tick absolute top-0 h-[50px] border-l border-border/60" style={{ left: `${t.left}%` }}>
            {t.left < 95 && <span className="absolute top-[46px] -translate-x-1/2 whitespace-nowrap text-[10px] text-muted-foreground">{t.label}</span>}
          </div>
        ))}
        {selectedPos >= 0 && selectedPos <= 100 && <div className="absolute top-0 h-[52px] w-px bg-primary" style={{ left: `${selectedPos}%` }} />}
        {list.map((a) => {
          const selected = a.id === selectedId
          const time = tsMs(a['@timestamp'])
          if (!Number.isFinite(time) || time < vFrom || time > vTo) return null
          const fresh = rangeEnd - time < 5 * 60_000
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => !draggedRef.current && onSelect(a.id)}
              onMouseEnter={() => setHover(a)}
              className={cn('absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform hover:scale-150', dot(String(a.severity)), selected ? 'h-3.5 w-3.5 ring-2 ring-primary ring-offset-1 ring-offset-card' : 'h-2.5 w-2.5 opacity-85', fresh && 'lo-new-dot')}
              style={{ left: `${pos(a['@timestamp'] ?? '')}%`, top: 10 + (ROW[String(a.severity)] ?? 2) * 16 }}
              aria-label={a['@timestamp'] ? t('liveOps.alertAt', { name: a.name, time: formatDateTime(tsMs(a['@timestamp'])) }) : a.name}
            />
          )
        })}
        {vTo === rangeEnd && <div className="absolute right-0 top-0 h-[52px] border-l-2 border-red-500/60">
          <span className="absolute -right-0.5 top-[46px] whitespace-nowrap text-[10px] font-semibold text-red-500">{live ? t('liveOps.timNow') : axisTime.clock.format(rangeEnd)}</span>
        </div>}
        {hover && (
          <div className="pointer-events-none absolute -top-9 z-10 max-w-[360px] -translate-x-1/2 truncate rounded-md border border-border bg-popover px-2 py-1 text-[11.5px] text-popover-foreground shadow-lg" style={{ left: `${Math.min(88, Math.max(12, pos(hover['@timestamp'] ?? '')))}%` }}>
            <span className="font-mono text-muted-foreground">{hover['@timestamp'] ? formatDateTime(tsMs(hover['@timestamp'])) : ''}</span> {hover.name}
          </div>
        )}
      </div>
    </div>
  )
}
