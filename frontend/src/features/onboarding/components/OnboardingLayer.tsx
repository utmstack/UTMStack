import { useLocation } from 'react-router-dom'
import { useAuth } from '@/features/auth'
import { IS_FEDERATION } from '@/shared/config/mode'
import { useCurrentInstanceId } from '@/shared/lib/current-instance'
import { needsAdminEmail } from '../AdminSetupGate'
import { OnboardingContext, useOnboardingState } from '../services/onboarding-state'
import { useTourSteps } from '../tour/steps'
import { Tour } from '../tour/Tour'
import { Dock } from './Dock'
import { Welcome } from './Welcome'

export function OnboardingLayer() {
  const { user, isAuthenticated, isAdmin, tenantId } = useAuth()
  const instance = useCurrentInstanceId()
  if (!isAuthenticated || !user || (!IS_FEDERATION && isAdmin && needsAdminEmail(user.email))) return null
  const scope = JSON.stringify([instance, tenantId, user.id])
  return <AccountTour key={scope} storageKey={`utm-onboarding:${scope}`} migrateAdmin={isAdmin && !IS_FEDERATION} />
}

function AccountTour({ storageKey, migrateAdmin }: { storageKey: string; migrateAdmin: boolean }) {
  const { search } = useLocation()
  const state = useOnboardingState(storageKey, search, migrateAdmin)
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
