// The onboarding controls on top of the console: guided tour and header indicator.
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAuth } from '@/features/auth'
import { useBilling } from '@/features/billing/services/billing.context'
import { getDemo, setDemo, startDemo, useDemo, onboardingStep, setOnboardingStep, disableOnboarding, type EntryMode } from '../services/onboarding-state'
import { useTourSteps } from '../tour/steps'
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
  const { i18n } = useTranslation()
  const lang = i18n.resolvedLanguage ?? i18n.language
  // The steps are i18n objects that change identity with the language; remember them in a ref
  // so the effect below can read the current list without re-arming on every render.
  const allSteps = useTourSteps()
  const stepsRef = useRef(allSteps)
  stepsRef.current = allSteps
  useEntryLinks()

  // No onboarding entry: never show, never persist. The entry is created by the admin email
  // setup, so by the time it exists the email is already real.
  const visible = isAuthenticated && !!user && isAdmin && onboardingStep() !== null

  // Build the live step list once per language: the tenant stop only exists with the MSSP
  // license (same gate as the sidebar). When the language flips mid-tour, re-apply the resume
  // so the texts and targets switch over.
  useEffect(() => {
    if (!visible) return
    const leftStep = onboardingStep() ?? 0
    const steps = isPlatformAdmin && license?.mssp === true ? stepsRef.current : stepsRef.current.filter((s) => s.id !== 'tenants')
    if (demo.tour) {
      if (demo.step < steps.length) setDemo({ step: Math.min(demo.step, steps.length - 1) })
      return
    }
    const step = Math.min(leftStep, steps.length - 1)
    if (!demo.welcome && !demo.resumeSet) setDemo({ tour: 'guided', paused: true, step, resumeSet: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, visible])

  if (!visible) return null

  // The live step list for this render (the effect above owns the resume math; this is display).
  const steps = isPlatformAdmin && license?.mssp === true ? allSteps : allSteps.filter((s) => s.id !== 'tenants')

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
