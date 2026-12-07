// State of the demo layer (welcome, tour), shared by its components.
// The visitor's place in the tour survives a page reload (browser storage, when allowed).
import { useSyncExternalStore } from 'react'

export type TourMode = 'guided' | 'auto'

export interface DemoState {
  /** The welcome screen is showing. */
  welcome: boolean
  /** The tour is running (guided: the visitor presses Next; auto: it plays by itself). */
  tour: TourMode | null
  /** Paused autoplay (the visitor clicked on the console). */
  paused: boolean
  step: number
  /** The Ask AI panel is open. */
  askOpen: boolean
  /** A question to send as soon as the Ask AI panel opens. */
  askDraft: string | null
  /** The floating demo bar is folded into a small button. */
  dockMinimized: boolean
  /** The tour card is folded into a small pill. */
  tourMinimized: boolean
  /** The resume was already applied for this load (so re-renders don't restart it). */
  resumeSet: boolean
  /** How the welcome card starts the demo (a website link can pick it: ?tour=guided, ?tour=auto, ?explore). */
  entryMode: EntryMode
}

export type EntryMode = TourMode | 'explore'

const KEY = 'utm-demo-state'
const WELCOME_KEY = 'utm-demo-welcome'

function load(): DemoState {
  const fresh: DemoState = { welcome: true, tour: null, paused: false, step: 0, askOpen: false, askDraft: null, dockMinimized: false, tourMinimized: false, resumeSet: false, entryMode: 'guided' }
  try {
    if (localStorage.getItem('utm-demo-tour') === 'off') return { ...fresh, tour: null }
    if (localStorage.getItem(WELCOME_KEY) === 'done') fresh.welcome = false
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<DemoState> | null
    if (saved) return { ...fresh, tour: saved.tour ?? null, step: saved.step ?? 0, paused: saved.tour === 'auto' ? true : false, dockMinimized: !!saved.dockMinimized, tourMinimized: !!saved.tourMinimized }
  } catch {
    /* storage blocked: start fresh */
  }
  return fresh
}

let state: DemoState = load()
const listeners = new Set<() => void>()

function persist() {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ tour: state.tour, step: state.step, dockMinimized: state.dockMinimized, tourMinimized: state.tourMinimized }))
    if (!state.welcome) localStorage.setItem(WELCOME_KEY, 'done')
  } catch {
    /* storage blocked: the demo still works, it just forgets on reload */
  }
}

export function setDemo(patch: Partial<DemoState> | ((s: DemoState) => Partial<DemoState>)) {
  const next = typeof patch === 'function' ? patch(state) : patch
  state = { ...state, ...next }
  persist()
  listeners.forEach((l) => l())
}

export function getDemo(): DemoState {
  return state
}

export function useDemo(): DemoState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

/* Onboarding entry: the only thing that decides whether the demo ever shows. Created once by
 * enableOnboarding (the admin email setup, after its request succeeds), removed by the ignore
 * button in the header. No entry = no onboarding, ever. */

const ONBOARDING_KEY = 'utm-demo-onboarding'

/** In-memory mirror: the admin email setup must show the onboarding even when
 * localStorage is blocked, so the entry lives here too. */
let memoryStep: number | null = null

/** The step the visitor last left the onboarding on, or null when it is not enabled. */
export function onboardingStep(): number | null {
  if (memoryStep !== null) return memoryStep
  try {
    const v = localStorage.getItem(ONBOARDING_KEY)
    if (v === null) return null
    const n = Number(v)
    return Number.isInteger(n) && n >= 0 ? n : 0
  } catch {
    return null
  }
}

/** Enables the onboarding from the given step. Called only by the admin email setup: the request
 * returned without error, so this is the moment the welcome card shows. */
export function enableOnboarding(step = 0) {
  writeEntry(step)
  // The activation itself re-opens the welcome card, whatever the previous state was.
  setDemo({ welcome: true, tour: null, paused: false, step, resumeSet: true })
}

function writeEntry(step: number) {
  memoryStep = step
  try {
    localStorage.setItem(ONBOARDING_KEY, String(step))
  } catch {
    /* storage blocked: the in-memory entry still shows the onboarding in this session */
  }
}

/** Dismisses the onboarding for good (the ignore button). */
export function disableOnboarding() {
  memoryStep = null
  try {
    localStorage.removeItem(ONBOARDING_KEY)
  } catch {
    /* storage blocked */
  }
}

/** Remembers the step the visitor is leaving (resume starts here on next load). */
export function setOnboardingStep(step: number) {
  writeEntry(step)
}

/** Dismisses the onboarding for good (the ignore button) and re-renders the layer. */
export function dismissOnboarding() {
  disableOnboarding()
  setDemo({})
}

/* Actions used across the demo layer */

export function startTour(mode: TourMode, step = 0) {
  setDemo({ welcome: false, tour: mode, paused: false, step })
}

/** Starts the demo the way the visitor chose on the welcome card. */
export function startDemo(mode: EntryMode) {
  if (mode === 'explore') setDemo({ welcome: false, tour: null })
  else startTour(mode, 0)
}

export function exitTour() {
  setDemo({ tour: null, paused: false })
}

export function openAsk(question?: string) {
  setDemo((s) => ({ askOpen: true, askDraft: question ?? null, paused: s.tour === 'auto' ? true : s.paused }))
}

export function closeAsk() {
  setDemo({ askOpen: false, askDraft: null })
}
