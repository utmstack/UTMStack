import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { AlertResponseButton } from '@/features/alerts/components/alert-response-button'
import { buildScene } from './model'
import { AlertActions } from './components/AlertActions'
import { isPublicAlertIp, canBlockAlertIp } from './ip-address'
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
  adversary: { ip: '1.1.1.1' },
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
  expect(soarFlowsService.trigger).toHaveBeenCalledExactlyOnceWith(flow.relPath, record, 'host-7', undefined)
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
  fireEvent.click(screen.getByText('liveOps.lookupEntity 1.1.1.1'))
  expect(await screen.findByText('Indicator entity-8')).toBeInTheDocument()
  expect(threatIntelHttpService.entityLookup).toHaveBeenCalledWith({ type: 'ip', value: '1.1.1.1' })
  fireEvent.click(screen.getByText('liveOps.alertsForIp 1.1.1.1'))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('adversary.ip'))
})

it.each([
  '10.1.2.3',
  '172.31.255.254',
  '192.168.0.1',
  '127.0.0.1',
  '169.254.1.1',
  '100.64.0.1',
  '198.18.0.1',
  '192.0.2.1',
  '224.0.0.1',
  '255.255.255.255',
  '::',
  '::1',
  'fd00::1',
  'fe80::1',
  'ff02::1',
  '2001:db8::1',
  '3fff::123',
  '::ffff:10.0.0.1',
  '64:ff9b::c0a8:101',
  '8.8',
  '08.8.8.8',
  ':::',
  'fe80::1%en0',
  'hostname.example',
])('keeps %s out of public IP investigation', (value) => {
  expect(isPublicAlertIp(value)).toBe(false)
})
it.each(['8.8.8.8', '192.0.0.9', '2606:4700:4700::1111', '::ffff:1.1.1.1'])(
  'recognizes public lookup address %s',
  (value) => {
    expect(isPublicAlertIp(value)).toBe(true)
  },
)
it('scopes bottom-bar investigation and response to the alert roles independently of event direction', async () => {
  const a = {
    ...record,
    adversary: { ip: '1.1.1.1', user: 'peer-local' },
    target: { ip: '10.1.2.3', user: 'workstation-local' },
    lastEvent: { origin: { ip: '10.1.2.3' }, target: { ip: '1.1.1.1' } },
  }
  const applicable: Flow = { ...flow, responseField: 'adversary.ip' }
  const userFlow: Flow = { ...flow, relPath: 'disable.yaml', responseField: 'target.user' }
  vi.mocked(soarFlowsService.list).mockResolvedValue({
    data: [applicable, userFlow, { ...applicable, systemOwner: false, relPath: 'custom.yaml' }],
    total: 3,
  })
  vi.mocked(datasourcesHttpService.list).mockResolvedValue({
    items: [{ id: 'c', name: 'device-9', metadata: { os: 'windows' } }],
    total_items: 1,
    total_pages: 1,
    page_number: 1,
    page_size: 100,
  })
  vi.mocked(soarFlowsService.trigger).mockResolvedValue({ flowRunId: 'role-run' })
  vi.mocked(threatIntelHttpService.entityLookup).mockResolvedValue({
    kind: 'ok',
    value: { id: 'selected-ip' } as never,
  })
  wrapper(<AlertActions alert={a} scene={buildScene(a, (k) => k)} onInspect={() => {}} />)
  expect(screen.getByRole('link', { name: 'liveOps.intelligence' })).toHaveAttribute('href', '/threat-intelligence')
  expect(screen.getByRole('button', { name: 'liveOps.disableAdversary peer-local' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'liveOps.disableTarget workstation-local' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'liveOps.investigateIp 1.1.1.1' }))
  expect(await screen.findByText('Indicator selected-ip')).toBeInTheDocument()
  expect(threatIntelHttpService.entityLookup).toHaveBeenCalledWith({ type: 'ip', value: '1.1.1.1' })
  fireEvent.click(screen.getByRole('button', { name: 'liveOps.blockAdversaryIp 1.1.1.1' }))
  await screen.findByRole('option', { name: /iocMatch-windows/ })
  expect(screen.getAllByRole('option')).toHaveLength(2)
  fireEvent.change(screen.getByLabelText('liveOps.workflow'), { target: { value: flow.relPath } })
  await screen.findByRole('option', { name: /device-9/ })
  fireEvent.change(screen.getByLabelText('soar.trigger.agent'), { target: { value: 'device-9' } })
  fireEvent.click(screen.getByText('soar.trigger.run'))
  await screen.findByText('liveOps.queuedRun role-run')
  expect(soarFlowsService.trigger).toHaveBeenCalledExactlyOnceWith(flow.relPath, a, 'device-9', 'adversary.ip')
})
it('keeps private-IP investigation local and suppresses ambiguous containment', () => {
  const a = { ...record, adversary: { ip: '10.1.2.3', user: 'user@example.test' }, target: { ip: '10.1.2.3' } }
  wrapper(<AlertActions alert={a} scene={buildScene(a, (k) => k)} onInspect={() => {}} />)
  expect(canBlockAlertIp(a.adversary.ip)).toBe(true)
  expect(screen.queryByRole('button', { name: /investigateIp|blockAdversaryIp|disableAdversary/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'liveOps.runResponse' })).toBeInTheDocument()
})

it('offers the literal local account supported by the response command', () => {
  const a = { ...record, adversary: { user: "d'Orazio" }, target: { user: 'Ops’Team' } }
  wrapper(<AlertActions alert={a} scene={buildScene(a, (k) => k)} onInspect={() => {}} />)
  expect(screen.getByRole('button', { name: "liveOps.disableAdversary d'Orazio" })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /liveOps.disableTarget/ })).toBeNull()
})
