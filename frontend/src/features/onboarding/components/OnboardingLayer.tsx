// The onboarding controls on top of the console: guided tour and header indicator.
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '@/features/auth'
import { useBilling } from '@/features/billing/services/billing.context'
import { getDemo, setDemo, startDemo, useDemo, onboardingStep, setOnboardingStep, disableOnboarding, type EntryMode } from '../services/onboarding-state'
import { STEPS } from '../tour/steps'
import { Tour } from '../tour/Tour'
import { Dock } from './Dock'
import { Welcome } from './Welcome'

/**
 * Links from the website can start the demo in a given mode: ?tour=guided, ?tour=auto, ?explore.
 * A first-time visitor still sees the welcome card (with that mode already chosen) so they can
 * change it before the demo starts.
 */
function useEntryLinks() {
  const location = useLocation()
  useEffect(() => {
    const q = new URLSearchParams(location.search)
    const tour = q.get('tour')
    let mode: EntryMode | null = null
    if (tour === 'guided' || tour === 'auto') mode = tour
    else if (q.has('explore')) mode = 'explore'
    if (mode) {
      if (getDemo().welcome) setDemo({ entryMode: mode })
      else startDemo(mode)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

export function OnboardingLayer() {
  const demo = useDemo()
  const { user, isAdmin, isAuthenticated, isPlatformAdmin } = useAuth()
  const { license } = useBilling()
  // The onboarding only exists once the admin email setup created its entry; the visitor's place
  // is remembered there so a reload resumes the tour where it was left.
  const leftStep = onboardingStep()
  useEntryLinks()

  if (!isAuthenticated) return null

  // No onboarding entry: never show, never persist.
  if (leftStep === null) return null

  // The seeded admin ships with the placeholder "admin" (or no email at all); the entry is
  // created by the setup gate, so by the time it exists the email is already real.
  if (!user || !isAdmin) return null

  // Tenant management is a platform-admin feature behind the MSSP license flag (same gate as
  // the sidebar); anyone else never sees that step.
  const steps = isPlatformAdmin && license?.mssp === true ? STEPS : STEPS.filter((s) => s.id !== 'tenants')
  const step = Math.min(leftStep, steps.length - 1)
  if (!demo.tour && !demo.welcome && !demo.resumeSet) setDemo({ tour: 'guided', paused: true, step, resumeSet: true })

  return (
    <>
      {demo.welcome ? (
        <Welcome />
      ) : (
        <>
          {demo.tour && <Tour steps={steps} onStepChange={setOnboardingStep} onFinish={disableOnboarding} />}
          <Dock stepsCount={steps.length} />
        </>
      )}
    </>
  )
}
