import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { alertsHttpService } from '@/features/alerts/services/alerts-http.service'
import type { Alert } from '@/features/alerts/types/alert.types'
import { adAuditHttpService } from '../services/ad-audit-http.service'
import type { ADUser } from '../types/ad-user.types'
import { UserAuditorPage } from './UserAuditorPage'

const { permission } = vi.hoisted(() => ({ permission: vi.fn((p: string) => p === 'loganalyzer.read') }))
vi.mock('@/features/auth/services/auth.context', () => ({ useAuth: () => ({ hasPermission: permission }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const user: ADUser = { id: 'one', source: 'o365', tenantId: 'tenant', active: true, username: 'lee@example.com', accountCreatedAt: '2026-01-01T00:00:00Z', lastLogon: '2026-11-03T12:00:00Z' }
const other: ADUser = { ...user, id: 'two', username: 'anna@example.com' }
const alert: Alert = { id: 'active', tenantId: 'tenant', dataType: 'o365', adversary: { user: 'Lee@example.com' }, name: 'User Behavior Anomaly', description: 'Unfamiliar login IP', status: 'Open', '@timestamp': '2026-11-03 18:00:00.000' }
const completed = { ...alert, id: 'closed', description: 'Unusual login time', status: 'Completed', '@timestamp': '2026-10-01T00:00:00Z' }

function AlertDestination() {
  const { state } = useLocation()
  return <output>{state.dashboardSearch.filters[0].value}</output>
}

function mount() {
  render(
    <MemoryRouter initialEntries={['/user-auditor']}>
      <QueryClientProvider client={new QueryClient()}>
        <Routes>
          <Route path="/user-auditor" element={<UserAuditorPage />} />
          <Route path="/threat-management/alerts" element={<AlertDestination />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.spyOn(adAuditHttpService, 'list').mockResolvedValue({ data: [user, other], total: 2 })
  vi.spyOn(adAuditHttpService, 'identities').mockResolvedValue([])
  vi.spyOn(adAuditHttpService, 'stats').mockRejectedValue(new Error('unavailable'))
})

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('marks the affected list row, card and drawer, and links from chronological history to the exact alert', async () => {
  const list = vi.spyOn(alertsHttpService, 'list').mockImplementation(async ({ filters }) => {
    const data = filters.some(f => f.field === 'status') ? [alert] : [alert, completed]
    return { data, total: data.length }
  })
  mount()
  const badge = await screen.findByRole('img', { name: 'userAuditor.anomalies.active' })
  expect(badge.closest('tr')).toHaveTextContent(user.username!)
  expect(list).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByTitle('userAuditor.layout.cards'))
  const card = screen.getByRole('img', { name: 'userAuditor.anomalies.active' }).closest('button')!
  expect(card).toHaveTextContent(user.username!)
  fireEvent.click(card)
  const drawer = await screen.findByRole('heading', { name: user.username })
  expect(within(drawer.closest('header')!).getByRole('img')).toHaveAccessibleName('userAuditor.anomalies.active')
  const rows = (await screen.findByText(alert.description!)).closest('ol')!
  const events = within(rows).getAllByRole('listitem')
  expect(events.map(e => e.textContent)).toEqual([
    expect.stringContaining(alert.description!), expect.stringContaining('userAuditor.drawer.lastLogon'),
    expect.stringContaining(completed.description), expect.stringContaining('userAuditor.drawer.created'),
  ])
  expect(events[2]).toHaveTextContent('alerts.status.completed')
  fireEvent.click(within(events[2]).getByRole('link'))
  expect(screen.getByText('closed')).toBeInTheDocument()
})

it('keeps the account and its milestones visible if alert history fails, and supports retry', async () => {
  vi.spyOn(alertsHttpService, 'list')
    .mockResolvedValueOnce({ data: [], total: 0 })
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce({ data: [completed], total: 1 })
  mount()
  fireEvent.click(await screen.findByRole('row', { name: /lee@example\.com/ }))
  expect(await screen.findByText('userAuditor.anomalies.unavailable')).toBeInTheDocument()
  expect(screen.getByText('userAuditor.drawer.created')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'userAuditor.retry' }))
  expect(await screen.findByText(completed.description)).toBeInTheDocument()
  expect(screen.queryByRole('img', { name: 'userAuditor.anomalies.active' })).toBeNull()
})

it('renders the account lifecycle for an inventory-only reader without querying alerts', async () => {
  permission.mockReturnValue(false)
  const list = vi.spyOn(alertsHttpService, 'list')
  mount()
  fireEvent.click(await screen.findByRole('row', { name: /lee@example\.com/ }))
  expect(screen.getByText('userAuditor.drawer.created')).toBeInTheDocument()
  expect(list).not.toHaveBeenCalled()
  permission.mockImplementation(p => p === 'loganalyzer.read')
})

it('updates the warning on Refresh after the last active alert is completed', async () => {
  const list = vi.spyOn(alertsHttpService, 'list').mockResolvedValue({ data: [alert], total: 1 })
  mount()
  const badge = await screen.findByRole('img', { name: 'userAuditor.anomalies.active' })
  list.mockResolvedValue({ data: [], total: 0 })
  fireEvent.click(screen.getByTitle('userAuditor.refresh'))
  await vi.waitFor(() => expect(badge).not.toBeInTheDocument())
})
