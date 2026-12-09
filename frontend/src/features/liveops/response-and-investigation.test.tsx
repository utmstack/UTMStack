import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AlertResponseButton } from '@/features/alerts/components/alert-response-button'
import { Investigation } from './components/Investigation'
import { soarFlowsService } from '@/features/soar/services/soar-flows.service'
import { datasourcesHttpService } from '@/features/datasources/services/datasources-http.service'
import { threatIntelHttpService } from '@/features/threat-intel/services/threat-intel-http.service'
import type { Flow } from '@/features/soar/types/soar.types'

const access = vi.hoisted(() => ({ execute: true }))
vi.mock('@/features/auth/services/auth.context', () => ({
  useAuth: () => ({ tenantId: 't1', hasPermission: (p: string) => p !== 'soar.execute' || access.execute }),
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => [k, ...Object.values(o ?? {})].join(' ') }),
}))
vi.mock('@/features/soar/services/soar-flows.service', () => ({
  soarFlowsService: { list: vi.fn(), trigger: vi.fn() },
}))
vi.mock('@/features/datasources/services/datasources-http.service', () => ({
  datasourcesHttpService: { list: vi.fn() },
}))
vi.mock('@/features/threat-intel/services/threat-intel-http.service', () => ({
  threatIntelHttpService: { entityLookup: vi.fn() },
}))
vi.mock('@/features/threat-intel/components/IocDrawer', () => ({
  IocDrawer: ({ id }: { id: string }) => <div>Indicator {id}</div>,
}))
const record = {
  id: 'alert-9',
  name: 'Known Malicious IP Detected',
  dataType: 'wineventlog',
  dataSource: 'collector-4',
  adversary: { ip: '192.0.2.7' },
}
const flow: Flow = {
  name: 'Response',
  relPath: 'iocMatch-windows-host-block-ip.yaml',
  description: '',
  conditions: [],
  roots: ['start'],
  nodes: {
    start: { kind: 'executor', executor: 'shell', platform: 'windows', command: 'example $(alert.adversary.ip)' },
  },
  systemOwner: true,
  active: false,
}
function Location() {
  const l = useLocation()
  return (
    <output>
      {l.pathname} {JSON.stringify(l.state)}
    </output>
  )
}
function wrapper(child: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        {child}
        <Location />
      </QueryClientProvider>
    </MemoryRouter>,
  )
}
beforeEach(() => {
  vi.clearAllMocks()
  access.execute = true
})
it('dispatches one manual workflow for the selected alert and enrolled endpoint and links the returned run to history', async () => {
  vi.mocked(soarFlowsService.list).mockResolvedValue({ data: [flow], total: 1 })
  vi.mocked(datasourcesHttpService.list).mockResolvedValue({
    items: [{ id: '7', name: 'host-7', metadata: { os: 'windows' } }],
    total_items: 1,
    total_pages: 1,
    page_number: 1,
    page_size: 100,
  })
  vi.mocked(soarFlowsService.trigger).mockResolvedValue({ flowRunId: 'run-13' })
  wrapper(<AlertResponseButton alert={record} extended />)
  fireEvent.click(screen.getByRole('button', { name: 'liveOps.runResponse' }))
  await screen.findByRole('option', { name: /Response · iocMatch/ })
  fireEvent.change(screen.getByLabelText('liveOps.workflow'), { target: { value: flow.relPath } })
  expect(screen.getByText('soar.trigger.run')).toBeDisabled()
  await screen.findByRole('option', { name: /host-7/ })
  fireEvent.change(screen.getByLabelText('soar.trigger.agent'), { target: { value: 'host-7' } })
  fireEvent.click(screen.getByText('soar.trigger.run'))
  expect(await screen.findByText('liveOps.queuedRun run-13')).toBeInTheDocument()
  expect(soarFlowsService.trigger).toHaveBeenCalledExactlyOnceWith(flow.relPath, record, 'host-7')
  fireEvent.click(screen.getByText('liveOps.executionHistory'))
  expect(await screen.findByText(/\/soar\/execution-history/)).toHaveTextContent('alert-9')
})
it('keeps the workflow action out of read-only sessions', () => {
  access.execute = false
  wrapper(<AlertResponseButton alert={record} extended />)
  expect(screen.queryByRole('button', { name: 'liveOps.runResponse' })).toBeNull()
  expect(soarFlowsService.list).not.toHaveBeenCalled()
})
it('looks up exactly the clicked address and filters alerts by its stored side', async () => {
  vi.mocked(threatIntelHttpService.entityLookup).mockResolvedValue({ kind: 'ok', value: { id: 'entity-8' } as never })
  wrapper(
    <Investigation
      party={{ id: 'adversary', role: 'attacker', kind: 'globe', name: 'listed', ip: record.adversary.ip }}
      alert={record}
      onInspect={() => {}}
    />,
  )
  fireEvent.click(screen.getByText('liveOps.lookupEntity 192.0.2.7'))
  expect(await screen.findByText('Indicator entity-8')).toBeInTheDocument()
  expect(threatIntelHttpService.entityLookup).toHaveBeenCalledWith({ type: 'ip', value: '192.0.2.7' })
  fireEvent.click(screen.getByText('liveOps.alertsForIp 192.0.2.7'))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('adversary.ip'))
})
