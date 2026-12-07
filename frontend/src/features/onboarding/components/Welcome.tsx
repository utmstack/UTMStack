// First screen of the onboarding: a small card over the live console (still visible behind it)
// that asks how the visitor wants to start: the guided tour (the default), watching it play by
// itself, or exploring alone. It shows once, right after the admin email setup; the visitor can
// also dismiss the onboarding for good with "Never show this again".
import { useEffect } from 'react'
import { Compass, EyeOff, MousePointerClick, PlayCircle, X } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { dismissOnboarding, setDemo, startDemo, useDemo, type EntryMode } from '../services/onboarding-state'

const MODES: { id: EntryMode; label: string; hint: string; button: string; icon: typeof Compass }[] = [
  { id: 'guided', label: 'Guided tour', hint: 'At your own pace', button: 'Start the tour', icon: Compass },
  { id: 'auto', label: 'Watch it play', hint: 'Hands-free', button: 'Play the demo', icon: PlayCircle },
  { id: 'explore', label: 'Explore alone', hint: 'Click around freely', button: 'Go to the console', icon: MousePointerClick },
]

export function Welcome() {
  const demo = useDemo()
  const mode = MODES.find((m) => m.id === demo.entryMode) ?? MODES[0]
  const close = () => startDemo('explore')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div data-demo-ui className="fixed inset-0 z-[9600] flex justify-center overflow-y-auto bg-black/25 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="demo-welcome-title"
        className="demo-welcome relative my-auto w-full max-w-[520px] shrink-0 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl"
      >
        <button
          type="button"
          onClick={close}
          className="absolute right-3 top-3 z-10 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label="Close and see the demo"
          title="Close and see the demo"
        >
          <X size={18} />
        </button>
        <div className="demo-welcome-hero px-6 pb-4 pt-5">
          <div className="flex items-center gap-2.5">
            <img src="/logo.svg" alt="" className="h-7 w-7" />
            <span className="text-[17px] tracking-tight">UTMStack</span>
            <span className="ml-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">Online demo</span>
          </div>
          <h1 id="demo-welcome-title" className="mt-3.5 text-[21px] font-semibold leading-tight">
            Explore the UTMStack console
          </h1>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
            The real console, running on your real data. The tour only points and explains — it never changes anything:
          </p>
          {typeof window !== 'undefined' && window.innerWidth < 900 && (
            <p className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px] text-foreground">
              The console is made for computer screens. It works here, but a laptop or desktop shows it best.
            </p>
          )}
        </div>

        <div className="px-6 pb-5 pt-1">
          <div className="text-[12px] font-medium text-muted-foreground">How do you want to start?</div>
          <div role="radiogroup" aria-label="How do you want to start?" className="mt-2 grid grid-cols-3 gap-2">
            {MODES.map((m) => {
              const selected = m.id === mode.id
              const Icon = m.icon
              return (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => (selected ? startDemo(m.id) : setDemo({ entryMode: m.id }))}
                  className={cn(
                    'flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors',
                    selected ? 'border-primary bg-primary/[0.08]' : 'border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/40',
                  )}
                >
                  <Icon size={17} className={cn(selected ? 'text-primary' : 'text-muted-foreground')} />
                  <span className="mt-1.5 text-[13px] font-semibold leading-tight">{m.label}</span>
                  <span className="mt-0.5 text-[11.5px] text-muted-foreground">{m.hint}</span>
                  <span className={cn('mt-2 text-[12px] font-medium', selected ? 'text-primary' : 'text-muted-foreground')}>{m.button}</span>
                </button>
              )
            })}
          </div>
          <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3">
            <button
              type="button"
              onClick={() => dismissOnboarding()}
              className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <EyeOff size={13} /> Never show this again
            </button>
            <button
              type="button"
              onClick={() => startDemo(mode.id)}
              className="rounded-lg bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
            >
              {mode.button}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
