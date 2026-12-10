// The demo bar: start or resume the tour. It sits in the empty middle of the console's top bar, so it
// never covers a page, drawer or dialog, and it gets shorter when the top bar has less room
// (narrow windows, SOC-AI panel open).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Compass, Play } from 'lucide-react'
import { X } from 'lucide-react'
import { useDemo } from '../services/onboarding-state'

type Size = 'full' | 'medium' | 'compact' | 'mini'

/** The free space between the left and right groups of the console's top bar. */
function useTopbarGap() {
  const [gap, setGap] = useState<{ left: number; right: number; top: number; height: number } | null>(null)
  useEffect(() => {
    let raf = 0
    let last = ''
    const measure = () => {
      const header = document.querySelector<HTMLElement>('header.h-14')
      const groups = header ? ([...header.children].filter((c) => !c.closest('[data-demo-ui]')) as HTMLElement[]) : []
      if (header && groups.length >= 2) {
        const h = header.getBoundingClientRect()
        const left = groups[0].getBoundingClientRect().right
        const right = groups[groups.length - 1].getBoundingClientRect().left
        const key = `${left}|${right}|${h.top}|${h.height}`
        if (key !== last) {
          last = key
          setGap({ left, right, top: h.top, height: h.height })
        }
      } else if (last !== 'none') {
        last = 'none'
        setGap(null)
      }
      // SAFETY: the browser's setTimeout returns a number (Node's Timeout is excluded by the DOM lib type).
      raf = window.setTimeout(measure, 300) as unknown as number
    }
    measure()
    return () => clearTimeout(raf)
  }, [])
  return gap
}

const WIDTH: Record<Size, number> = { full: 700, medium: 520, compact: 300, mini: 120 }

/** The dock shrinks to fit whatever room the top bar offers (full > medium > compact > mini). */
function sizeFor(room: number): Size {
  if (room >= WIDTH.full) return 'full'
  if (room >= WIDTH.medium) return 'medium'
  if (room >= WIDTH.compact) return 'compact'
  return 'mini'
}

export function Dock({ stepsCount, setupPath }: { stepsCount: number; setupPath: string }) {
  const { t } = useTranslation()
  const demo = useDemo()
  const navigate = useNavigate()
  const { startTour, dismissOnboarding } = demo
  const gap = useTopbarGap()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const inTour = demo.tour !== null
  const canResume = !inTour && demo.step > 0 && demo.step < stepsCount

  const room = gap ? gap.right - gap.left - 24 : window.innerWidth - 32
  const size = sizeFor(room)

  useLayoutEffect(() => {
    if (ref.current) setWidth(ref.current.offsetWidth)
  })

  // Centered in the top bar's free space. When the top bar has no room (phones) it sits just below
  // the top bar on the right; without a top bar (sign-in page) it floats at the bottom.
  const fits = gap !== null && gap.right - gap.left - 24 >= Math.max(width, WIDTH.mini)
  let style: React.CSSProperties
  if (!gap) style = { bottom: 16, left: '50%', transform: 'translateX(-50%)' }
  else if (fits) style = { top: gap.top + gap.height / 2, left: Math.max(gap.left + 12, gap.left + (gap.right - gap.left - width) / 2), transform: 'translateY(-50%)' }
  else style = { top: gap.top + gap.height + 8, right: 12 }

  const label = (full: string, short: string) => (size === 'full' || size === 'medium' ? full : short)

  const resumeLabel = label(t('onboarding.tour.dock.resumeFull', { step: demo.step + 1, total: stepsCount }), t('onboarding.tour.dock.resume'))
  const guidedLabel = label(t('onboarding.tour.dock.guided'), t('onboarding.tour.dock.tour'))
  const guidedTitle = canResume ? t('onboarding.tour.dock.guidedTitleResume') : t('onboarding.tour.dock.guidedTitle')

  return (
    <div
      ref={ref}
      data-demo-ui
      style={style}
      className="demo-dock fixed z-[9400] flex items-center gap-0.5 whitespace-nowrap rounded-full border border-border bg-card p-[3px] text-card-foreground shadow-lg"
    >
      {size === 'full' && (
        <>
          <span className="flex items-center gap-1.5 pl-2.5 pr-1 text-[11px] text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> {t('onboarding.tour.dock.wizard')}
          </span>
          <span className="mx-1 h-4 w-px bg-border" />
        </>
      )}
      {!inTour && size !== 'mini' && (
        <button
          type="button"
          onClick={() => startTour('guided', canResume ? demo.step : 0)}
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium hover:bg-muted"
          title={guidedTitle}
        >
          <Compass size={14} className="text-primary" />
          {canResume ? resumeLabel : guidedLabel}
        </button>
      )}
      {size !== 'mini' && (
        <button
          type="button"
          onClick={() => { dismissOnboarding(); navigate(setupPath) }}
          className="rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          title={t('onboarding.tour.dock.ignore')}
          aria-label={t('onboarding.tour.dock.ignore')}
        >
          <X size={13} />
        </button>
      )}
      {!inTour && size === 'mini' && (
        <button
          type="button"
          onClick={() => startTour('guided', canResume ? demo.step : 0)}
          className="rounded-full p-1.5 hover:bg-muted"
          title={guidedTitle}
        >
          <Compass size={14} className="text-primary" />
        </button>
      )}
      {!inTour && (size === 'full' || size === 'medium') && (
        <button
          type="button"
          onClick={() => startTour('auto', canResume ? demo.step : 0)}
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium hover:bg-muted"
          title={t('onboarding.tour.dock.autoplayTitle')}
        >
          <Play size={13} className="text-primary" /> {t('onboarding.tour.dock.autoplay')}
        </button>
      )}
    </div>
  )
}
