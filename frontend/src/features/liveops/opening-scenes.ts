import type { Alert } from '@/features/alerts/types/alert.types'
import { SCENES } from './components/scenes'
import { templateFor } from './topics'

/** Pick one alert per drawing, preferring attached evidence and then recency.
 * Input is the current page in time order. The timeline keeps that order. */
export function openingScenes(alerts: Alert[]): Alert[] {
  const seen = new Set<typeof SCENES.generic>()
  const highlights: Alert[] = []
  const candidates = alerts.map(alert => {
    const renderer = SCENES[templateFor(alert)]
    const hasEvidence = !!(alert.events?.length || (alert.lastEvent && Object.keys(alert.lastEvent).length))
    // Prefer real event samples, then a drawing specific to the detected activity.
    const priority = (hasEvidence ? 2 : 0) + (renderer === SCENES.generic ? 0 : 1)
    return { alert, renderer, priority }
  })
  // The sort is stable, so the latest alert wins when two candidates are equally informative.
  candidates.sort((a, b) => b.priority - a.priority)
  for (const { alert, renderer } of candidates) {
    if (seen.has(renderer)) continue
    seen.add(renderer)
    highlights.push(alert)
    if (highlights.length === 6) break
  }
  return highlights
}
