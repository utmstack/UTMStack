import { fireEvent, render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OnboardingLayer } from './OnboardingLayer'

const auth = { user: { id: 'one', email: 'one@example.test' }, isAuthenticated: true, isAdmin: false, tenantId: 'first' }
vi.mock('@/features/auth', () => ({ useAuth: () => auth }))
vi.mock('@/shared/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/billing/services/billing.context', () => ({ useBilling: () => ({ license: null }) }))

function Location() {
  const location = useLocation()
  return <output>{location.pathname}{location.search}</output>
}

function mount() {
  return render(<MemoryRouter initialEntries={['/home']}><Location /><OnboardingLayer /></MemoryRouter>)
}

beforeEach(() => {
  localStorage.clear()
  Object.assign(auth, { user: { id: 'one', email: 'one@example.test' }, isAuthenticated: true, isAdmin: false })
})
afterEach(cleanup)

describe('first sign-in', () => {
  it('waits for authentication and the required admin account setup', () => {
    auth.isAuthenticated = false
    const view = mount()
    expect(screen.queryByRole('dialog')).toBeNull()
    view.unmount()
    Object.assign(auth, { isAuthenticated: true, isAdmin: true, user: { id: 'admin', email: 'admin' } })
    mount()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it.each(['windows', 'linux'])('walks an administrator through the feature pages and opens the %s guide', (os) => {
    auth.isAdmin = true
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'onboarding.welcome.button.guided' }))
    const visited = []
    while (!screen.queryByRole('button', { name: `onboarding.firstVisit.${os}` })) {
      visited.push(screen.getByRole('status').textContent)
      expect(visited.length).toBeLessThan(20)
      fireEvent.click(screen.getByRole('button', { name: 'onboarding.tour.ui.next' }))
    }
    expect(visited).toEqual(expect.arrayContaining(['/threat-management/alerts', '/threat-management/incidents', '/soar/flows', '/log-explorer', '/dashboards/list']))
    expect(screen.getByRole('status')).toHaveTextContent('/integrations')
    fireEvent.click(screen.getByRole('button', { name: `onboarding.firstVisit.${os}` }))
    expect(screen.getByRole('status')).toHaveTextContent(`/integrations?agent=${os}`)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('hands analysts off to log verification when they skip directly to setup', () => {
    mount()
    fireEvent.click(screen.getByRole('button', { name: 'onboarding.firstVisit.close' }))
    expect(screen.getByRole('status')).toHaveTextContent('/log-explorer')
    expect(screen.getByRole('heading', { name: 'onboarding.tour.steps.firstIntegration.title' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'onboarding.firstVisit.windows' })).toBeNull()
  })

  it('remembers dismissal for this user only', () => {
    const first = mount()
    fireEvent.click(screen.getByRole('button', { name: 'onboarding.welcome.ignore' }))
    expect(screen.getByRole('status')).toHaveTextContent('/log-explorer')
    first.unmount()
    const returning = mount()
    expect(screen.queryByRole('dialog')).toBeNull()
    returning.unmount()
    auth.user = { id: 'two', email: 'two@example.test' }
    mount()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('preserves a previous administrator opt-out', () => {
    auth.isAdmin = true
    localStorage.setItem('utm-demo-welcome', 'done')
    mount()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
