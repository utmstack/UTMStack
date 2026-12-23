import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdversaryDrawer } from '@/features/adversaries/components/adversary-drawer'
import { PartyCard } from '@/features/alerts/components/party-card'
import { IncidentAlertPreview } from '@/features/incidents/components/incident-alert-preview'
import { ReportToThreatWindsButton } from '../components/ReportToThreatWindsButton'
import { ThreatIntelReportPage } from './ThreatIntelReportPage'

const mocks = vi.hoisted(() => ({
  isConfigured: true as boolean | undefined,
  reportIoc: vi.fn(),
  listEntityDefinitions: vi.fn(),
  getAlertById: vi.fn(),
}))

vi.mock('@/features/alerts/services/alerts-http.service', () => ({
  alertsHttpService: {
    getById: mocks.getAlertById,
  },
}))

vi.mock('@/features/log-explorer/components/log-results', () => ({
  LogResults: () => <div data-testid="log-results" />,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('../hooks/use-ti-config-status', () => ({
  useTiConfigStatus: () => ({ isConfigured: mocks.isConfigured, isLoading: false }),
}))

vi.mock('../lib/report', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/report')>()
  return {
    ...actual,
    reportIoc: mocks.reportIoc,
    listEntityDefinitions: mocks.listEntityDefinitions,
  }
})

function renderWithRouter(initialEntries: Parameters<typeof MemoryRouter>[0]['initialEntries'], element: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/source" element={element} />
          <Route path="/threat-intelligence/report" element={<ThreatIntelReportPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Contextual Report to ThreatWinds pre-fill flow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.isConfigured = true
    mocks.listEntityDefinitions.mockResolvedValue([
      { type: 'ip', label: 'IP', attributes: [] },
      { type: 'domain', label: 'Domain', attributes: [] },
      { type: 'url', label: 'URL', attributes: [] },
    ])
    mocks.reportIoc.mockResolvedValue({
      type: 'ip',
      value: '198.51.100.42',
      reputation: -3,
      tags: [],
      associations: [],
      skippedAssociations: [],
      message: 'accepted',
    })
  })

  it('pre-fills ThreatIntelReportPage from router state without auto-submitting', async () => {
    renderWithRouter(
      [
        {
          pathname: '/threat-intelligence/report',
          state: {
            reportPrefill: {
              type: 'ip',
              value: '198.51.100.42',
              description: 'Alert: Suspicious C2',
              tags: ['c2'],
              visibleBy: ['public'],
            },
          },
        },
      ],
      <div />,
    )

    expect(screen.getByLabelText('threatIntel.report.value.label')).toHaveValue('198.51.100.42')
    expect(screen.getByLabelText('threatIntel.report.type.label')).toHaveValue('ip')
    expect(screen.getByLabelText('threatIntel.report.description.label')).toHaveValue('Alert: Suspicious C2')
    expect(screen.getByLabelText('threatIntel.report.tags.label')).toHaveValue('c2')
    expect(mocks.reportIoc).not.toHaveBeenCalled()

    // Analyst explicitly chooses a verdict and submits
    fireEvent.click(screen.getByRole('button', { name: /threatIntel\.report\.reputation\.alarming/ }))
    fireEvent.click(screen.getByRole('button', { name: 'threatIntel.report.submit' }))

    await waitFor(() => {
      expect(mocks.reportIoc).toHaveBeenCalledTimes(1)
    })
    expect(mocks.reportIoc.mock.calls[0][0]).toMatchObject({
      type: 'ip',
      value: '198.51.100.42',
      reputation: -3,
      description: 'Alert: Suspicious C2',
      tags: ['c2'],
    })
  })

  it('hides ReportToThreatWindsButton for private-only sides or unconfigured ThreatWinds', () => {
    const { rerender } = renderWithRouter(
      ['/source'],
      <ReportToThreatWindsButton
        side={{ ip: '10.0.2.58', user: 'alice@example.org', host: 'srv01.example.org' }}
      />,
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()

    mocks.isConfigured = false
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/source']}>
          <Routes>
            <Route
              path="/source"
              element={<ReportToThreatWindsButton side={{ ip: '198.51.100.42' }} />}
            />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('navigates from PartyCard inline report icon to pre-filled ThreatIntelReportPage', async () => {
    renderWithRouter(
      ['/source'],
      <PartyCard
        title="Adversary"
        ep={{
          ip: '198.51.100.42',
          domain: 'evil.example.org',
          user: 'alice@example.org',
          host: 'srv01.example.org',
        }}
        reportContext={{ alertName: 'Gateway AV', technique: 'T1105' }}
      />,
    )

    // Inline icons exist only for public IP and reportable domain — never for user/host
    const ipBtn = screen.getByRole('button', { name: 'threatIntel.report.submit: 198.51.100.42' })
    expect(screen.getByRole('button', { name: 'threatIntel.report.submit: evil.example.org' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /alice@example\.org/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /srv01\.example\.org/ })).not.toBeInTheDocument()

    fireEvent.click(ipBtn)

    await waitFor(() => {
      expect(screen.getByLabelText('threatIntel.report.value.label')).toHaveValue('198.51.100.42')
    })
    expect(screen.getByLabelText('threatIntel.report.type.label')).toHaveValue('ip')
    expect(screen.getByLabelText('threatIntel.report.description.label')).toHaveValue(
      'Alert: Gateway AV · Technique: T1105',
    )
    expect(mocks.reportIoc).not.toHaveBeenCalled()
  })

  it('navigates from AdversaryDrawer to pre-filled ThreatIntelReportPage', async () => {
    renderWithRouter(
      ['/source'],
      <AdversaryDrawer
        entry={{
          label: '198.51.100.42',
          side: {
            ip: '198.51.100.42',
            domain: 'evil.example.org',
            user: 'internal@example.org',
            geolocation: { country: 'Germany', countryCode: 'DE', asn: 64500, aso: 'Example Net' },
          },
          alerts: [{ id: 'a1', name: 'SSH Brute Force', severity: 'high', technique: 'T1110' }],
          targets: ['10.0.1.5'],
        }}
        onClose={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'threatIntel.report.submit' }))

    await waitFor(() => {
      expect(screen.getByLabelText('threatIntel.report.value.label')).toHaveValue('198.51.100.42')
    })
    expect(screen.getByLabelText('threatIntel.report.type.label')).toHaveValue('ip')
    expect(screen.getByLabelText('threatIntel.report.description.label')).toHaveValue(
      'Alert: SSH Brute Force · Technique: T1110',
    )
    expect(mocks.reportIoc).not.toHaveBeenCalled()
  })

  it('navigates from IncidentAlertPreview to pre-filled ThreatIntelReportPage with incident context', async () => {
    mocks.getAlertById.mockResolvedValue({
      id: 'alert-99',
      name: 'Suspicious C2 Callback',
      technique: 'T1071',
      adversary: { ip: '198.51.100.77', user: 'victim@example.org' },
      target: { ip: '10.0.1.9' },
    })

    renderWithRouter(
      ['/source'],
      <IncidentAlertPreview alertId="alert-99" incidentName="Outbound C2 Investigation" />,
    )

    const reportBtn = await screen.findByRole('button', { name: 'threatIntel.report.submit' })
    fireEvent.click(reportBtn)

    await waitFor(() => {
      expect(screen.getByLabelText('threatIntel.report.value.label')).toHaveValue('198.51.100.77')
    })
    expect(screen.getByLabelText('threatIntel.report.type.label')).toHaveValue('ip')
    expect(screen.getByLabelText('threatIntel.report.description.label')).toHaveValue(
      'Alert: Suspicious C2 Callback · Incident: Outbound C2 Investigation · Technique: T1071',
    )
    expect(mocks.reportIoc).not.toHaveBeenCalled()
  })
})
