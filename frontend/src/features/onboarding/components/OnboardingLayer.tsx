import { useLocation } from 'react-router-dom'
import { useAuth } from '@/features/auth'
import { IS_FEDERATION } from '@/shared/config/mode'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { OnboardingContext, useOnboardingState } from '../services/onboarding-state'
import { useTourSteps } from '../tour/steps'
import { Tour } from '../tour/Tour'
import { Dock } from './Dock'
import { Welcome } from './Welcome'

export function OnboardingLayer() {
  const { user, isAuthenticated, isAdmin, tenantId, updateMe } = useAuth()
  const instance = useCurrentInstanceId()
  if (!isAuthenticated || !user) return null
  const scope = JSON.stringify([instance, tenantId, user.id])
  if (user.onboarding_dismissed) return null
  return (
    <AccountTour
      key={scope}
      storageKey={`utm-onboarding:${scope}`}
      migrateAdmin={isAdmin && !IS_FEDERATION}
      onDismiss={async () => {
        try {
          await updateMe({ onboarding_dismissed: true })
        } catch { /* The choice is still kept in this browser. */ }
      }}
    />
  )
}

function AccountTour({ storageKey, migrateAdmin, onDismiss }: { storageKey: string; migrateAdmin: boolean; onDismiss: () => void | Promise<void> }) {
  const { search } = useLocation()
  const state = useOnboardingState(storageKey, search, migrateAdmin, onDismiss)
  const steps = useTourSteps()
  const setupPath = steps[steps.length - 1].route
  if (state.dismissed) return null
  return (
    <OnboardingContext.Provider value={state}>
      {state.welcome ? <Welcome setupPath={setupPath} setupStep={steps.length - 1} /> : (
        <>
          {state.tour && <Tour steps={steps} />}
          <Dock stepsCount={steps.length} setupPath={setupPath} />
        </>
      )}
    </OnboardingContext.Provider>
  )
}
