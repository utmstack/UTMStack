// The wall supplies the stage insets. Size the heading independently of the drawing
// so a wrapped alert name can never shrink its own available width.
import { useEffect, useRef, useState } from 'react'
import { TextSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useDateFormat } from '@/shared/lib/datetime'
import { cn } from '@/shared/lib/utils'
import { SEV_META } from '@/features/alerts/lib/alert-meta'
import type { Alert } from '@/features/alerts/types/alert.types'
import { tsMs, type Party, type Scene } from '@/features/liveops/model'
import { SceneDefs } from './SceneDefs'
import { SCENES } from './scenes'

const sevPill = (severity: string) => (SEV_META[severity as keyof typeof SEV_META] ?? SEV_META.low).pill

/** Scene time in ms since the alert came on stage. */
function useSceneClock(duration: number) {
  const [t, setT] = useState(0)
  useEffect(() => {
    let raf = 0
    const end = duration + 1500
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      setT(duration)
      const timer = window.setTimeout(() => setT(end), end)
      return () => window.clearTimeout(timer)
    }
    const start = performance.now()
    const tick = (now: number) => {
      const elapsed = Math.min(end, now - start)
      setT(elapsed)
      if (elapsed < end) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [duration])
  return t
}

export interface StageArea {
  top: number
  right: number
  bottom: number
  left: number
}

/** Mount with a key per alert: a new alert (or the same one again) starts its story from the top. */
export function Stage({
  alert,
  scene,
  area,
  selectedParty,
  onSelectParty,
  onEnded,
}: {
  alert: Alert
  scene: Scene
  /** Space (px from each edge) the floating panels leave free for the scene. */
  area: StageArea
  selectedParty?: string
  onSelectParty: (p: Party) => void
  /** Called once when the story has finished (the replay of a time window moves on). */
  onEnded?: () => void
}) {
  const t = useSceneClock(scene.duration)
  const { formatDateTime } = useDateFormat()
  const { t: tr } = useTranslation()
  const ended = useRef(false)
  useEffect(() => {
    if (!ended.current && t >= scene.duration + 1500) {
      ended.current = true
      onEnded?.()
    }
  }, [t, scene.duration, onEnded])

  const Scene = SCENES[scene.template]
  const caption = [...scene.captions].reverse().find(c => t >= c.at) ?? scene.captions[0]
  const stamp = tsMs(alert['@timestamp'])
  const time = Number.isFinite(stamp) ? formatDateTime(stamp) : ''

  return (
    <section className="lo-stage" style={area} role="group" aria-label={scene.title}>
      <div className="lo-stage-content">
        <header className="lo-heading">
          <div className="lo-metadata">
            {alert.severity && (
              <span className={cn('lo-severity ring-1 ring-inset', sevPill(alert.severity))}>{alert.severity}</span>
            )}
            {alert.technique && <span>{alert.technique}</span>}
          </div>
          <h2>{scene.title}</h2>
          <div className="lo-metadata">
            {alert.dataSource && <span>{tr('alerts.fields.dataSource')} · {alert.dataSource}</span>}
            {time && <span>{time}</span>}
          </div>
        </header>

        <svg viewBox="32 62 936 408" className="lo-diagram" preserveAspectRatio="xMidYMid meet">
          <SceneDefs />
          <Scene scene={scene} t={t} tr={tr} selectedId={selectedParty} onSelect={onSelectParty} />
        </svg>

        <div className="lo-caption">
          <TextSearch size={17} aria-hidden="true" />
          <p title={caption.text} className="min-w-0 line-clamp-2">{caption.text}</p>
        </div>
        <div className="lo-compact-identities">
          {[scene.adversary, scene.target].map(p => p && (
            <button type="button" key={p.id} onClick={() => onSelectParty(p)}>
              <span>{p.id === 'target' ? tr('liveOps.targetRole') : p.role === 'attacker' ? tr('liveOps.actorRole') : tr('liveOps.involved')}</span>
              <strong title={p.name}>{p.name}</strong>
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
