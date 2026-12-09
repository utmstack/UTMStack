import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { logExplorerHttpService } from '@/features/log-explorer/services/log-explorer-http.service'
import { ExampleAlerts } from './ExampleAlerts'

const auth = { user: { id: 'one' }, tenantId: 'first' }
vi.mock('@/features/auth', () => ({ useAuth: () => auth }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/features/log-explorer/services/log-explorer-http.service', () => ({ logExplorerHttpService: { searchSql: vi.fn() } }))
const widgets = { isSuccess: true, isFetchedAfterMount: true, data: { data: [] as unknown[], total: 0 } }
vi.mock('@/features/dashboard/hooks/useVisualizations', () => ({ useVisualizations: () => widgets }))

const search = vi.mocked(logExplorerHttpService.searchSql)
const response = (hasLogs: number, hasAlerts: number) => ({ data: [{ hasLogs, hasAlerts }], total: 1 })
const sample = () => screen.queryByRole('region', { name: 'onboarding.examples.title' })

function mount() {
  const client = new QueryClient()
  const view = render(<MemoryRouter><QueryClientProvider client={client}><ExampleAlerts overview /></QueryClientProvider></MemoryRouter>)
  return { client, ...view }
}

beforeEach(() => {
  localStorage.clear()
  search.mockReset()
  auth.tenantId = 'first'
  widgets.data = { data: [], total: 0 }
})
afterEach(cleanup)

it('renders only read-only examples after confirming empty telemetry and widgets', async () => {
  search.mockResolvedValue(response(0, 0))
  mount()
  expect(sample()).toBeNull()
  await waitFor(() => expect(sample()).toBeInTheDocument())
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  expect(screen.getByRole('figure')).toBeInTheDocument()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

it('keeps shipped visualizations and never substitutes a chart for one', async () => {
  widgets.data = { data: [{}], total: 4 }
  search.mockResolvedValue(response(0, 0))
  mount()
  await waitFor(() => expect(sample()).toBeInTheDocument())
  expect(screen.queryByRole('figure')).toBeNull()
})

it.each([[1, 0], [0, 1]])('retires examples after a real record arrives, including after a reload (%i logs, %i alerts)', async (logs, alerts) => {
  search.mockResolvedValue(response(0, 0))
  const { client, unmount } = mount()
  await waitFor(() => expect(sample()).toBeInTheDocument())
  search.mockResolvedValue(response(logs, alerts))
  await act(() => client.refetchQueries())
  await waitFor(() => expect(sample()).toBeNull())
  unmount()
  search.mockResolvedValue(response(0, 0))
  const second = mount()
  await waitFor(() => expect(second.client.isFetching()).toBe(0))
  expect(sample()).toBeNull()
  expect(search).toHaveBeenCalledTimes(2)
  second.unmount()
  auth.tenantId = 'second'
  mount()
  await waitFor(() => expect(sample()).toBeInTheDocument())
})

it('hides the samples when confirmation fails, including a failed refresh of a previous empty result', async () => {
  search.mockResolvedValue(response(0, 0))
  const { client } = mount()
  await waitFor(() => expect(sample()).toBeInTheDocument())
  search.mockRejectedValue(new Error('unavailable'))
  await act(() => client.refetchQueries())
  await waitFor(() => expect(sample()).toBeNull())
})
