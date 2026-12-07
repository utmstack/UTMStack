import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The auth gate is what this test pins down, so mock the whole auth feature.
const auth = {
  user: { email: 'admin' },
  isAuthenticated: true,
  isAdmin: true,
  isPlatformAdmin: false,
}
vi.mock('@/features/auth', () => ({
  useAuth: () => auth,
}))

// The tenant step reads the license through this; the gate under test is auth, so the license is constant.
vi.mock('@/features/billing/services/billing.context', () => ({
  useBilling: () => ({ license: { mssp: true } }),
}))

// No i18next instance in the test env: identity t() so the keys render as-is.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string) => k, i18n: { resolvedLanguage: 'en', language: 'en' } }),
}))
vi.mock('@/shared/i18n', () => ({
  default: { t: (k: string) => k },
}))

import { OnboardingLayer } from './OnboardingLayer'
import { setDemo, enableOnboarding, disableOnboarding } from '../services/onboarding-state'

// The demo bar, rendered when the layer shows (the welcome card is not open).
const dock = () => document.querySelector('[data-demo-ui].demo-dock')

beforeEach(() => {
  // The onboarding entry is what makes the layer show; it only exists after the admin email setup.
  disableOnboarding()
  enableOnboarding(0)
  Object.assign(auth, { user: { email: 'ana@northwind.com' }, isAuthenticated: true, isAdmin: true, isPlatformAdmin: false })
  setDemo({ welcome: false, tour: null, paused: false, step: 0, askOpen: false, askDraft: null, dockMinimized: false, tourMinimized: false, resumeSet: false, entryMode: 'guided' })
})

describe('OnboardingLayer', () => {
  it('renders the layer for a signed-in admin with a real email', () => {
    const { unmount } = render(
      <MemoryRouter>
        <OnboardingLayer />
      </MemoryRouter>,
    )
    expect(dock()).not.toBeNull()
    unmount()
  })

  it('renders nothing without an onboarding entry', () => {
    disableOnboarding()
    const { unmount } = render(
      <MemoryRouter>
        <OnboardingLayer />
      </MemoryRouter>,
    )
    expect(dock()).toBeNull()
    unmount()
  })

  it('renders null when not authenticated', () => {
    Object.assign(auth, { isAuthenticated: false, user: null })
    const { unmount } = render(
      <MemoryRouter>
        <OnboardingLayer />
      </MemoryRouter>,
    )
    expect(dock()).toBeNull()
    unmount()
  })
})
