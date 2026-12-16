import { fireEvent, render, screen, cleanup, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminSetupGate } from '../AdminSetupGate'
import { OnboardingLayer } from './OnboardingLayer'

const auth = { user: { id: 'one', email: 'one@example.test', tfa_enabled: true }, isAuthenticated: true, isAdmin: false, tenantId: 'first', changePassword: vi.fn(), updateMe: vi.fn() }
vi.mock('@/features/auth', () => ({ useAuth: () => auth }))
vi.mock('@/shared/i18n', () => ({ default: { t: (key: string) => key } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/billing/services/billing.context', () => ({ useBilling: () => ({ license: null }) }))

function Location() {
  const location = useLocation()
  return <output>{location.pathname}{location.search}</output>
}

function consoleView(path: string) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <AdminSetupGate>
        <Location />
        <OnboardingLayer />
      </AdminSetupGate>
    </MemoryRouter>
  )
}

function mount(path = '/home') {
  return render(consoleView(path))
}

beforeEach(() => {
  localStorage.clear()
  vi.resetAllMocks()
  Object.assign(auth, { user: { id: 'one', email: 'one@example.test', tfa_enabled: true }, isAuthenticated: true, isAdmin: false })
})
afterEach(cleanup)

describe('first sign-in', () => {
  it('waits for authentication and the required admin account setup', () => {
    auth.isAuthenticated = false
    const view = mount()
    expect(screen.queryByRole('dialog')).toBeNull()
    view.unmount()
    Object.assign(auth, { isAuthenticated: true, isAdmin: true, user: { id: 'admin', email: 'admin', tfa_enabled: true } })
    localStorage.setItem('utm-demo-onboarding', '7')
    mount('/integrations?tour=auto')
    expect(screen.getByLabelText('onboarding.adminEmail.emailLabel')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lets an admin skip TFA setup and enter the dashboard', async () => {
    Object.assign(auth, {
      isAdmin: true,
      user: { id: 'admin', email: 'admin@example.test', tfa_enabled: false, onboarding_dismissed: false },
    })
    auth.updateMe.mockResolvedValue({ ...auth.user, onboarding_dismissed: true })
    mount()

    expect(screen.getByRole('heading', { name: 'onboarding.tfa.title' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'onboarding.tfa.skip' }))

    await waitFor(() => expect(screen.getByRole('heading', { name: 'onboarding.welcome.title' })).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'onboarding.tfa.skip' })).toBeNull()
    expect(auth.updateMe).toHaveBeenCalledWith({ onboarding_dismissed: true })
  })

  it('keeps setup open on failure and retries only the unsaved account change', async () => {
    Object.assign(auth, { isAdmin: true, user: { id: 'admin', email: 'admin', tfa_enabled: true } })
    auth.changePassword.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined)
    auth.updateMe.mockRejectedValueOnce(new Error()).mockImplementationOnce(async ({ email }) => {
      auth.user = { ...auth.user, email }
    })
    const view = mount()
    const submit = screen.getByRole('button', { name: 'onboarding.adminEmail.save' })
    const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText('onboarding.adminEmail.' + label), { target: { value } })
    fill('emailLabel', 'owner@example.test')
    fill('currentPasswordLabel', 'current')
    fill('newPasswordLabel', 'New-password1')
    expect(submit).toBeDisabled()
    fill('repeatPasswordLabel', 'New-password1')
    fireEvent.click(submit)
    await screen.findByRole('alert')
    expect(auth.updateMe).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(submit)
    await waitFor(() => expect(auth.updateMe).toHaveBeenCalledTimes(1))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByLabelText('onboarding.adminEmail.newPasswordLabel')).toBeNull()
    fireEvent.click(submit)
    await waitFor(() => expect(auth.user.email).toBe('owner@example.test'))
    view.rerender(consoleView('/home'))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(auth.changePassword).toHaveBeenCalledTimes(2)
  })

  it('replaces an active legacy tour with one welcome screen', () => {
    auth.isAdmin = true
    localStorage.setItem('utm-demo-welcome', 'done')
    localStorage.setItem('utm-demo-onboarding', '24')
    mount()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'onboarding.welcome.button.guided' }))
    expect(screen.getByRole('heading', { name: 'onboarding.tour.steps.overviewKpis.title' })).toBeInTheDocument()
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
    auth.user = { id: 'two', email: 'two@example.test', tfa_enabled: true }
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
