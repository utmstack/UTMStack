import { BrowserRouter } from 'react-router-dom'
import { AppRoutes } from './routes'
import { AppProviders } from './providers'
import { OnboardingLayer } from '@/features/onboarding/components/OnboardingLayer'

export function App() {
  return (
    <BrowserRouter>
      <AppProviders>
        <AppRoutes />
        <OnboardingLayer />
      </AppProviders>
    </BrowserRouter>
  )
}
