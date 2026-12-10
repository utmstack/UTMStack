import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Compass, EyeOff, MousePointerClick, PlayCircle, X } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { useDemo, type EntryMode } from '../services/onboarding-state'

const MODES = [
  { id: 'guided', label: 'onboarding.welcome.mode.guided', hint: 'onboarding.welcome.mode.guidedHint', icon: Compass },
  { id: 'auto', label: 'onboarding.welcome.mode.auto', hint: 'onboarding.welcome.mode.autoHint', icon: PlayCircle },
  { id: 'explore', label: 'onboarding.firstVisit.setupNow', hint: 'onboarding.firstVisit.skipTour', icon: MousePointerClick },
] as const

export function Welcome({ setupPath, setupStep }: { setupPath: string; setupStep: number }) {
  const { t } = useTranslation()
  const demo = useDemo()
  const navigate = useNavigate()
  const { dismissOnboarding, setDemo } = demo
  const startDemo = (mode: EntryMode) => {
    if (mode === 'explore') demo.startTour('guided', setupStep)
    else demo.startTour(mode)
  }
  const mode = MODES.find((m) => m.id === demo.entryMode) ?? MODES[0]
  const close = () => startDemo('explore')

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[9599] bg-black/25" />
        <div data-demo-ui className="fixed inset-0 z-[9600] flex justify-center overflow-y-auto p-4">
          <Dialog.Content
            className="demo-welcome relative my-auto w-full max-w-[520px] shrink-0 overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl"
          >
            <button
              type="button"
              onClick={close}
              className="absolute right-3 top-3 z-10 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label={t('onboarding.firstVisit.close')}
              title={t('onboarding.firstVisit.close')}
            >
              <X size={18} />
            </button>
            <div className="demo-welcome-hero px-6 pb-4 pt-5">
              <div className="flex items-center gap-2.5">
                <img src="/logo.svg" alt="" className="h-7 w-7" />
                <span className="text-[17px] tracking-tight">UTMStack</span>
              </div>
              <Dialog.Title className="mt-3.5 text-[21px] font-semibold leading-tight">
                {t('onboarding.welcome.title')}
              </Dialog.Title>
              <Dialog.Description className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                {t('onboarding.firstVisit.intro')}
              </Dialog.Description>
            </div>

            <div className="px-6 pb-5 pt-1">
              <div className="text-[12px] font-medium text-muted-foreground">{t('onboarding.welcome.how')}</div>
              <div role="group" aria-label={t('onboarding.welcome.how')} className="mt-2 grid grid-cols-3 gap-2">
                {MODES.map((m) => {
                  const selected = m.id === mode.id
                  const Icon = m.icon
                  return (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setDemo({ entryMode: m.id })}
                      className={cn(
                        'flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition-colors',
                        selected ? 'border-primary bg-primary/[0.08]' : 'border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/40',
                      )}
                    >
                      <Icon size={17} className={cn(selected ? 'text-primary' : 'text-muted-foreground')} />
                      <span className="mt-1.5 text-[13px] font-semibold leading-tight">{t(m.label)}</span>
                      <span className="mt-0.5 text-[11.5px] text-muted-foreground">{t(m.hint)}</span>
                    </button>
                  )
                })}
              </div>
              <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => { dismissOnboarding(); navigate(setupPath) }}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <EyeOff size={13} /> {t('onboarding.welcome.ignore')}
                </button>
                <button
                  type="button"
                  onClick={() => startDemo(mode.id)}
                  className="rounded-lg bg-primary px-3.5 py-2 text-[13px] font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  {mode.id === 'explore' ? t('onboarding.firstVisit.connect') : t(`onboarding.welcome.button.${mode.id}`)}
                </button>
              </div>
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
