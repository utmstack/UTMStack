// The guided tour: outlines the feature being explained and shows a small card in a free corner of
// the screen, so the console stays fully visible and usable. In autoplay the tour also clicks and
// types for the visitor and moves on by itself. The card folds into a pill when it is in the way.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Compass, Pause, Play, X } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { exitTour, setDemo, useDemo } from '@/features/onboarding/services/onboarding-state'
import { find, isVisible, reveal, sleep, waitFor } from './dom'
import { runActions, type PointerControls } from './director'
import type { Step } from './types'

type Rect = { x: number; y: number; w: number; h: number }

const CARD_W = 540
const MARGIN = 16
// Cards stay below the top bar (the demo bar lives there).
const TOP_SPACE = 68

type Corner = 'bottom-left' | 'bottom-right' | 'top-right' | 'top-left'
const CORNERS: Corner[] = ['bottom-left', 'bottom-right', 'top-right', 'top-left']

function readingTime(step: Step) {
  if (step.hold) return step.hold
  const chars = step.title.length + step.body.length
  return Math.min(15000, Math.max(5500, 3200 + chars * 34))
}

function samePath(route: string, pathname: string) {
  return pathname.replace(/\/$/, '') === route.replace(/\/$/, '')
}

function cornerBox(corner: Corner, w: number, h: number): Rect {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const left = corner.endsWith('left') ? MARGIN : vw - w - MARGIN
  const top = corner.startsWith('top') ? TOP_SPACE : Math.max(TOP_SPACE, vh - h - MARGIN)
  return { x: left, y: top, w, h }
}

function overlap(a: Rect, b: Rect): number {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return x * y
}

/** Panels the card should not cover: the SOC-AI column and the Ask AI panel when they are open. */
function panelRects(): Rect[] {
  const out: Rect[] = []
  for (const el of document.querySelectorAll<HTMLElement>('aside[aria-label="SOC Assistant"], aside.demo-ask')) {
    if (!isVisible(el)) continue
    const r = el.getBoundingClientRect()
    out.push({ x: r.left, y: r.top, w: r.width, h: r.height })
  }
  return out
}

/**
 * Where the card goes: it stays in its corner while that corner covers neither the highlighted
 * feature nor an open panel; otherwise the first free corner; when none is free (the feature fills
 * the page) the corner that covers least, bottom-left first (over the lower part of the menu).
 */
export function pickCorner(target: Rect | null, w: number, h: number, current: Corner): Corner {
  const panels = panelRects()
  const cost = (c: Corner) => {
    const box = cornerBox(c, w, h)
    return (target ? overlap(box, target) : 0) + panels.reduce((sum, p) => sum + overlap(box, p) * 4, 0)
  }
  if (cost(current) === 0) return current
  const costs = CORNERS.map((c) => [c, cost(c)] as const)
  const free = costs.find(([, v]) => v === 0)
  if (free) return free[0]
  const least = Math.min(...costs.map(([, v]) => v))
  return costs.find(([, v]) => v <= least * 1.15)![0]
}

/** The demo pointer that does the clicking during the tour. */
function usePointer() {
  const [pos, setPos] = useState<{ x: number; y: number; visible: boolean; pressed: boolean }>({
    x: window.innerWidth / 2,
    y: window.innerHeight - 120,
    visible: false,
    pressed: false,
  })
  const controls: PointerControls = {
    moveTo: async (el) => {
      const r = el.getBoundingClientRect()
      setPos((p) => ({ ...p, visible: true, x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2 }))
      await sleep(650)
    },
    press: async () => {
      setPos((p) => ({ ...p, pressed: true }))
      await sleep(160)
      setPos((p) => ({ ...p, pressed: false }))
    },
    hide: () => setPos((p) => ({ ...p, visible: false })),
  }
  const ref = useRef(controls)
  ref.current = controls
  return { pos, controls: ref }
}

export function Tour({ steps, onStepChange, onFinish }: { steps: Step[]; onStepChange?: (step: number) => void; onFinish?: () => void }) {
  const { t } = useTranslation()
  const demo = useDemo()
  const navigate = useNavigate()
  const location = useLocation()
  const step = steps[Math.min(demo.step, steps.length - 1)]
  // The step counter is spoken in the visitor's language.
  const stepAria = (title: string) => t('onboarding.tour.ui.stepAria', { step: demo.step + 1, total: steps.length, title })
  const [phase, setPhase] = useState<'working' | 'showing'>('working')
  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null)
  const [rect, setRect] = useState<Rect | null>(null)
  const [cardH, setCardH] = useState(220)
  const [progress, setProgress] = useState(0)
  const cornerRef = useRef<Corner>('bottom-left')
  const cardRef = useRef<HTMLDivElement>(null)
  const { pos, controls } = usePointer()
  const locationRef = useRef(location.pathname)
  locationRef.current = location.pathname
  const auto = demo.tour === 'auto'
  const playing = auto && !demo.paused && !demo.askOpen

  const go = useCallback(
    (index: number) => {
      if (index >= steps.length) {
        onFinish?.()
        exitTour()
        return
      }
      onStepChange?.(index)
      setDemo({ step: Math.max(0, index) })
    },
    [steps.length, onStepChange, onFinish],
  )

  // Run the step: open its page, do its actions, then find what to highlight.
  useEffect(() => {
    const ac = new AbortController()
    setPhase('working')
    setTargetEl(null)
    setRect(null)
    setProgress(0)
    ;(async () => {
      if (step.route && !samePath(step.route, locationRef.current)) {
        navigate(step.route)
        await sleep(700)
      }
      if (step.before?.length) await runActions(step.before, controls.current, ac.signal)
      if (ac.signal.aborted) return
      controls.current.hide()
      let el: HTMLElement | null = null
      if (step.target) {
        el = await waitFor(step.target, 6000, ac.signal)
        if (el) {
          reveal(el)
          await sleep(350)
        }
      }
      if (ac.signal.aborted) return
      setTargetEl(el)
      setPhase('showing')
    })()
    return () => ac.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.id])

  // Keep the highlight on the element while the page scrolls, resizes or re-renders.
  useEffect(() => {
    if (phase !== 'showing') return
    let raf = 0
    let current = targetEl
    const tick = () => {
      if (step.target && (!current || !current.isConnected)) current = find(step.target)
      if (current && isVisible(current)) {
        const r = current.getBoundingClientRect()
        const pad = step.padding ?? 6
        setRect((prev) => {
          const next = { x: r.left - pad, y: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 }
          if (prev && Math.abs(prev.x - next.x) < 0.5 && Math.abs(prev.y - next.y) < 0.5 && Math.abs(prev.w - next.w) < 0.5 && Math.abs(prev.h - next.h) < 0.5) return prev
          return next
        })
      } else {
        setRect(null)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [phase, targetEl, step])

  useLayoutEffect(() => {
    if (cardRef.current) setCardH(cardRef.current.offsetHeight)
  })

  // Autoplay: move on after the reading time, with a progress bar on the card.
  useEffect(() => {
    if (!playing || phase !== 'showing') return
    const total = readingTime(step)
    const started = Date.now()
    const timer = setInterval(() => {
      const p = (Date.now() - started) / total
      setProgress(Math.min(1, p))
      if (p >= 1) {
        clearInterval(timer)
        go(demo.step + 1)
      }
    }, 100)
    return () => clearInterval(timer)
  }, [playing, phase, step, demo.step, go])

  // A real click on the console while autoplay runs hands control to the visitor.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!e.isTrusted) return
      const t = e.target as Element | null
      if (t?.closest?.('[data-demo-ui]')) return
      if (auto && !demo.paused) setDemo({ paused: true })
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [auto, demo.paused])

  // Keyboard: arrows move, Escape leaves the tour, space pauses autoplay.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      if (demo.askOpen) return
      if (e.key === 'Escape') exitTour()
      else if (e.key === 'ArrowRight') go(demo.step + 1)
      else if (e.key === 'ArrowLeft') go(demo.step - 1)
      else if (e.key === ' ' && auto) {
        e.preventDefault()
        setDemo({ paused: !demo.paused })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [demo.step, demo.paused, demo.askOpen, auto, go])

  const minimized = demo.tourMinimized
  const cardW = Math.min(CARD_W, window.innerWidth - MARGIN * 2)
  // While a step sets itself up the card stays where it was, so it does not jump around.
  if (phase === 'showing') cornerRef.current = pickCorner(rect, cardW, minimized ? 48 : cardH, cornerRef.current)
  const box = cornerBox(cornerRef.current, cardW, minimized ? 48 : cardH)
  const isLast = demo.step >= steps.length - 1

  return (
    <div data-demo-ui className="demo-tour">
      {/* An outline around the feature being explained; the console itself is never covered. */}
      {rect && (
        <div
          className="demo-ring pointer-events-none fixed z-[9001] rounded-[10px]"
          style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
        />
      )}

      {minimized && (
        <div
          role="dialog"
          aria-label={stepAria(step.title)}
          className="demo-card demo-pill fixed z-[9100] flex items-center gap-1 rounded-full border border-border bg-card p-1 pl-3 text-card-foreground shadow-xl"
          style={{ left: cornerRef.current.endsWith('left') ? MARGIN : undefined, right: cornerRef.current.endsWith('right') ? MARGIN : undefined, top: box.y }}
        >
          <Compass size={14} className="shrink-0 text-primary" />
          <span className="font-mono text-[11px] text-muted-foreground">
            {demo.step + 1}/{steps.length}
          </span>
          <span className="max-w-[200px] truncate px-1 text-[12.5px] font-medium">{step.title}</span>
          {auto && (
            <button
              type="button"
              onClick={() => setDemo({ paused: !demo.paused })}
              className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              title={demo.paused ? t('onboarding.tour.ui.resume') : t('onboarding.tour.ui.pause')}
            >
              {demo.paused ? <Play size={13} /> : <Pause size={13} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => go(demo.step + 1)}
            className="flex items-center gap-1 rounded-full bg-primary px-3 py-1 text-[12px] font-semibold text-primary-foreground hover:bg-primary/90"
          >
            {isLast ? t('onboarding.tour.ui.finish') : t('onboarding.tour.ui.next')} {!isLast && <ArrowRight size={12} />}
          </button>
          <button
            type="button"
            onClick={() => setDemo({ tourMinimized: false })}
            className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            title={t('onboarding.tour.ui.showCard')}
          >
            <ChevronUp size={14} />
          </button>
        </div>
      )}

      {/* The step card */}
      {!minimized && (
      <div
        ref={cardRef}
        role="dialog"
        aria-label={stepAria(step.title)}
        className="demo-card fixed z-[9100] overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-2xl"
        style={{ left: box.x, top: box.y, width: cardW }}
      >
        <div className="h-[3px] w-full bg-muted">
          <div
            className="h-full bg-primary transition-[width] duration-100"
            style={{ width: `${playing && phase === 'showing' ? progress * 100 : ((demo.step + 1) / steps.length) * 100}%` }}
          />
        </div>
        <div className="px-4 pb-3 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-primary">
              <span className="truncate">{step.chapter}</span>
              <span className="font-mono font-normal normal-case tracking-normal text-muted-foreground">
                {demo.step + 1} / {steps.length}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setDemo({ tourMinimized: true })}
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title={t('onboarding.tour.ui.foldCard')}
              >
                <ChevronDown size={14} />
              </button>
              <button
                type="button"
                onClick={() => exitTour()}
                className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title={t('onboarding.tour.ui.exitTitle')}
              >
                <X size={13} /> {t('onboarding.tour.ui.exit')}
              </button>
            </div>
          </div>
          <h3 className="mt-1.5 text-[15px] font-semibold leading-snug">{step.title}</h3>
          {phase === 'working' ? (
            <p className="mt-1.5 flex items-center gap-2 text-[13px] text-muted-foreground">
              <span className="demo-dots" aria-hidden>
                <i />
                <i />
                <i />
              </span>
              {t('onboarding.tour.ui.working')}
            </p>
          ) : (
            <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-muted-foreground">{step.body}</p>
          )}
          {step.links && phase === 'showing' && (
            <div className="mt-3 flex flex-wrap gap-2">
              {step.links.map((l) => (
                <a
                  key={l.href}
                  href={l.href}
                  target="_blank"
                  rel="noreferrer"
                  className={cn(
                    'rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors',
                    l.primary ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'border border-border hover:bg-muted',
                  )}
                >
                  {l.label}
                </a>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-border bg-muted/30 px-3 py-2">
          <button
            type="button"
            onClick={() => setDemo({ tour: auto ? 'guided' : 'auto', paused: false })}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-medium transition-colors',
              auto ? 'text-primary hover:bg-primary/10' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
            title={auto ? t('onboarding.tour.ui.autoplayTitleOn') : t('onboarding.tour.ui.autoplayTitleOff')}
          >
            {auto ? <Pause size={13} /> : <Play size={13} />}
            {auto ? t('onboarding.tour.ui.autoplayOn') : t('onboarding.tour.ui.autoplay')}
          </button>
          <div className="flex items-center gap-1.5">
            {auto && demo.paused && (
              <button
                type="button"
                onClick={() => setDemo({ paused: false })}
                className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-[12px] font-medium hover:bg-muted"
              >
                <Play size={13} /> {t('onboarding.tour.ui.resume')}
              </button>
            )}
            <button
              type="button"
              disabled={demo.step === 0}
              onClick={() => go(demo.step - 1)}
              className="flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-[12px] font-medium transition-colors hover:bg-muted disabled:opacity-40"
            >
              <ArrowLeft size={13} /> {t('onboarding.tour.ui.back')}
            </button>
            <button
              type="button"
              onClick={() => go(demo.step + 1)}
              className="flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-[12px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {isLast ? t('onboarding.tour.ui.finish') : t('onboarding.tour.ui.next')} {!isLast && <ArrowRight size={13} />}
            </button>
          </div>
        </div>
      </div>
      )}

      {/* The pointer that clicks and types for the visitor */}
      <div
        className={cn('demo-pointer pointer-events-none fixed left-0 top-0 z-[9200]', pos.visible ? 'opacity-100' : 'opacity-0', pos.pressed && 'is-pressed')}
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
        aria-hidden
      >
        <svg width="26" height="26" viewBox="0 0 24 24">
          <path d="M4 2.5 L4 19.5 L8.6 15.2 L11.6 21.5 L14.4 20.2 L11.5 14 L17.8 14 Z" fill="white" stroke="#0b1220" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
        <span className="demo-pointer-ripple" />
      </div>
    </div>
  )
}
