import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDateFormat } from '@/shared/lib/datetime'
import { cn } from '@/shared/lib/utils'
import { SEV_META } from '@/features/alerts/lib/alert-meta'
import type { Alert } from '@/features/alerts/types/alert.types'
import { tsMs, type Party, type Scene } from '@/features/liveops/model'
import { H, W } from './geometry'
import { AttackDetails, travelStops } from './AttackDiagram'
import { mapBounds } from './scenes/world'
import { EvidenceFooter } from './scenes/Evidence'
import '../stage.css'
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
  const caption = [...scene.captions].reverse().find((c) => t >= c.at) ?? scene.captions[0]
  const capIndex = scene.captions.indexOf(caption)
  const capEnd = scene.captions[capIndex + 1]?.at ?? scene.duration
  const capStart = caption.at
  const capFill = Math.min(1, Math.max(0, (t - capStart) / Math.max(1, capEnd - capStart)))
  const stamp = tsMs(alert['@timestamp'])
  const time = Number.isFinite(stamp) ? formatDateTime(stamp) : ''

  // Every alert keeps its original animated scene. Supplementary details never drive the clock.
  const stops = useMemo(() => (scene.template === 'travel' ? travelStops(scene) : undefined), [scene])
  const details = useMemo(
    () => (
      <AttackDetails alert={alert} scene={scene} stops={stops} select={onSelectParty} selected={selectedParty} />
    ),
    [alert, scene, stops, onSelectParty, selectedParty],
  )
  const view = stops ? mapBounds : { x: 16, y: 50, width: W - 32, height: H - 76 }

  return (
    <section className="lo-stage story-stage" style={area} role="group" aria-label={scene.title}>
      <div className="story-stage-inner">
        <div className="story-heading">
          <div className="story-meta">
            {alert.severity && (
              <span className={cn('story-severity ring-1 ring-inset', sevPill(alert.severity))}>
                {alert.severity}
              </span>
            )}
            <span>{alert.technique}</span>
          </div>
          <h2>{scene.title}</h2>
          <div className="story-byline">
            {[alert.dataSource && tr('alerts.fields.dataSource') + ' · ' + alert.dataSource, time]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>

        <div className={cn('story-visual', stops && 'story-travel')}>
          <svg
            viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}
            className={stops ? 'story-map' : 'story-evidence'}
            preserveAspectRatio="xMidYMid meet"
          >
            <SceneDefs />
            <Scene
              scene={scene}
              t={t}
              tr={tr}
              selectedId={selectedParty}
              onSelect={onSelectParty}
              expandedMap={!!stops}
            />
          </svg>
          {stops && scene.evidence.length > 0 && (
            <svg className="story-travel-facts" viewBox="42 390 916 66">
              <EvidenceFooter facts={scene.evidence} t={t} />
            </svg>
          )}
          {details}
        </div>

        <div className="story-progress flex items-center gap-3">
          {/* One bar per step of the story; the current one fills as it plays. */}
          <div className="flex shrink-0 gap-1">
            {scene.captions.map((_, i) => (
              <span key={i} className="relative h-1.5 w-4 overflow-hidden rounded-full bg-muted-foreground/25">
                <span
                  className="absolute inset-y-0 left-0 rounded-full bg-primary"
                  style={{ width: `${(i < capIndex ? 1 : i === capIndex ? capFill : 0) * 100}%` }}
                />
              </span>
            ))}
          </div>
          <p
            key={capIndex}
            title={caption.text}
            className={cn(
              'min-w-0 line-clamp-2 break-all text-[13.5px] leading-snug text-foreground',
              capIndex > 0 && 'lo-caption',
            )}
          >
            {caption.text}
          </p>
        </div>
        <div className="lo-compact-identities">
          {[scene.adversary, scene.target].map(
            (p) =>
              p && (
                <button type="button" key={p.id} onClick={() => onSelectParty(p)}>
                  <span>
                    {p.id === 'target'
                      ? tr('liveOps.targetRole')
                      : p.role === 'attacker'
                        ? tr('liveOps.actorRole')
                        : tr('liveOps.involved')}
                  </span>
                  <strong title={p.name}>{p.name}</strong>
                </button>
              ),
          )}
        </div>
      </div>
    </section>
  )
}
