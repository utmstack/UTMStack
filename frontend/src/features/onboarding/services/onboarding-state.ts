import { createContext, useContext, useEffect, useState } from 'react'

export type TourMode = 'guided' | 'auto'
export type EntryMode = TourMode | 'explore'

interface DemoState {
  welcome: boolean
  dismissed: boolean
  tour: TourMode | null
  paused: boolean
  step: number
  tourMinimized: boolean
  entryMode: EntryMode
}

function initialState(key: string, search: string, migrateAdmin: boolean): DemoState {
  const q = new URLSearchParams(search)
  const requested = q.get('tour')
  const entryMode = requested === 'auto' || requested === 'guided' ? requested : q.has('explore') ? 'explore' : null
  const fresh: DemoState = { welcome: true, dismissed: false, tour: null, paused: false, step: 0, tourMinimized: false, entryMode: entryMode ?? 'guided' }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (saved) {
      const tour = saved.tour === 'guided' || saved.tour === 'auto' ? saved.tour : null
      return {
        ...fresh,
        welcome: saved.welcome === true,
        dismissed: saved.dismissed === true,
        step: Number.isSafeInteger(saved.step) && saved.step >= 0 ? saved.step : 0,
        tour: entryMode ? (entryMode === 'explore' ? null : entryMode) : tour,
        paused: !entryMode && tour === 'auto',
      }
    }
    // The old admin-only tour stored one preference for the entire browser.
    // Carry its opt-out forward once, without applying it to subsequent users.
    if (migrateAdmin && [null, key].includes(localStorage.getItem('utm-onboarding-migrated')) &&
        localStorage.getItem('utm-demo-welcome') === 'done') {
      localStorage.setItem('utm-onboarding-migrated', key)
      fresh.dismissed = localStorage.getItem('utm-demo-onboarding') === null
    }
  } catch { /* Storage may be unavailable. The tour still works in memory. */ }
  return fresh
}

export function useOnboardingState(key: string, search: string, migrateAdmin: boolean, onDismiss?: () => void | Promise<void>) {
  const [demo, setState] = useState(() => initialState(key, search, migrateAdmin))
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(demo))
    } catch { /* Keep using the current session. */ }
  }, [demo, key])

  const setDemo = (patch: Partial<DemoState>) => setState((current) => ({ ...current, ...patch }))
  const startTour = (tour: TourMode, step = 0) => setDemo({ welcome: false, tour, step, paused: false, tourMinimized: false })
  const exitTour = () => setDemo({ welcome: false, tour: null, paused: false })
  const dismissOnboarding = () => {
    setDemo({ dismissed: true, welcome: false, tour: null })
    void onDismiss?.()
  }
  return { ...demo, setDemo, startTour, exitTour, dismissOnboarding }
}

export const OnboardingContext = createContext<ReturnType<typeof useOnboardingState> | null>(null)

export function useDemo() {
  const context = useContext(OnboardingContext)
  if (!context) throw new Error('Onboarding context is required')
  return context
}
