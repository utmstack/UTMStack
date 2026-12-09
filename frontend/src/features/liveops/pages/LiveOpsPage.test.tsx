import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { alertsHttpService } from '@/features/alerts/services/alerts-http.service'
import { LiveOpsPage } from './LiveOpsPage'

vi.mock('@/features/alerts/services/alerts-http.service', () => ({ alertsHttpService: { list: vi.fn() } }))
vi.mock('@/features/alerts/hooks/use-alert-count', () => ({
  useAlertCount: () => ({ newCount: 0, removeHandler: vi.fn(), registerHandler: vi.fn() }),
}))
vi.mock('@/features/soc-ai', () => ({ useSocAi: () => ({}), useSocAiFocus: vi.fn() }))
vi.mock('@/features/auth/services/auth.context', () => ({
  useAuth: () => ({ tenantId: 'tenant', hasPermission: () => false }),
}))
vi.mock('@/app/providers', () => ({ useThemeContext: () => ({ theme: 'dark' }) }))
vi.mock('@/shared/lib/datetime', () => ({ useDateFormat: () => ({ formatDateTime: String }) }))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))
afterEach(() => vi.unstubAllGlobals())

it('changes the stage to the selected child alert’s devices when both alerts have the same rule and sensor', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const sensor = 'collector-' + crypto.randomUUID().slice(0, 8)
  const rows = ['parent', 'child'].map((id, index) => ({
    id,
    parentId: index ? 'parent' : '',
    name: 'Same endpoint rule',
    dataSource: sensor,
    '@timestamp': new Date(Date.now() - index * 1000).toISOString(),
    target: { host: 'device-' + crypto.randomUUID().slice(0, 8) },
    adversary: { ip: index ? '192.0.2.56' : '192.0.2.23' },
  }))
  vi.mocked(alertsHttpService.list).mockResolvedValue({ data: rows, total: rows.length })
  render(
    <MemoryRouter>
      <LiveOpsPage />
    </MemoryRouter>,
  )
  const stage = await screen.findByRole('group', { name: rows[0].name })
  expect(stage.querySelector('[data-identity-role="target"]')).toHaveTextContent('target.host · ' + rows[0].target.host)
  const childEntry = screen.getByRole('button', { name: new RegExp(rows[1].target.host) })
  fireEvent.click(childEntry)
  const next = screen.getByRole('group', { name: rows[1].name })
  expect(next.querySelector('[data-identity-role="target"]')).toHaveTextContent('target.host · ' + rows[1].target.host)
  expect(next.querySelector('[data-identity-role="adversary"]')).toHaveTextContent(
    'adversary.ip · ' + rows[1].adversary.ip,
  )
  expect(next).not.toHaveTextContent(rows[0].target.host)
  expect(screen.getByText(new RegExp('alerts.fields.dataSource · ' + sensor))).toBeInTheDocument()
  expect(vi.mocked(alertsHttpService.list).mock.calls[0][0].filters).toEqual([])
})

it('places a recent alert near the end of the selected search window even when it is the only result', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.mocked(alertsHttpService.list).mockImplementation(async ({ to }) => ({
    data: [{ id: 'recent', name: 'Network observation', '@timestamp': new Date(to!.getTime() - 60_000).toISOString() }],
    total: 1,
  }))
  render(
    <MemoryRouter>
      <LiveOpsPage />
    </MemoryRouter>,
  )
  const marker = await screen.findByRole('button', { name: 'liveOps.alertAt' })
  expect(parseFloat(marker.style.left)).toBeCloseTo(100 * (1 - 1 / 1440))
  fireEvent.click(screen.getByRole('button', { name: '1h' }))
  await vi.waitFor(() => expect(parseFloat(marker.style.left)).toBeCloseTo(100 * (1 - 1 / 60)))
  const lane = marker.parentElement!
  fireEvent.wheel(lane, { clientX: 0, deltaY: -1200 })
  expect(screen.queryByRole('button', { name: 'liveOps.alertAt' })).not.toBeInTheDocument()
  expect(screen.queryByText('liveOps.timNow')).not.toBeInTheDocument()
})
