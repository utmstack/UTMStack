import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ThreatWindsPage } from './ThreatWindsPage'

const mocks = vi.hoisted(() => ({
  feedsStatus: vi.fn(),
  setFeedsStatus: vi.fn(),
  feedsAllowlist: vi.fn(),
  setFeedsAllowlist: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

vi.mock('@/features/threat-intel/services/threat-intel-http.service', () => ({
  threatIntelHttpService: {
    feedsStatus: mocks.feedsStatus,
    setFeedsStatus: mocks.setFeedsStatus,
    feedsAllowlist: mocks.feedsAllowlist,
    setFeedsAllowlist: mocks.setFeedsAllowlist,
  },
}))

describe('ThreatWindsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.feedsStatus.mockResolvedValue({
      feeds_enabled: true,
      feeds_contribution_enabled: false,
    })
    mocks.setFeedsStatus.mockResolvedValue({
      feeds_enabled: false,
      feeds_contribution_enabled: false,
    })
    mocks.feedsAllowlist.mockResolvedValue({ allowlist: ['8.8.8.8'] })
    mocks.setFeedsAllowlist.mockResolvedValue({ allowlist: ['8.8.8.8', '1.1.1.1'] })
  })

  it('does not render the automated contribution switch and keeps feeds toggle and allowlist', async () => {
    render(<ThreatWindsPage />)

    await waitFor(() => {
      expect(screen.getByText('threatwinds.feeds')).toBeInTheDocument()
    })

    expect(screen.queryByText('threatwinds.contribute')).not.toBeInTheDocument()
    expect(screen.queryByText('threatwinds.contributeHint')).not.toBeInTheDocument()
    expect(screen.queryByText('threatwinds.subtitle')).not.toBeInTheDocument()
    expect(screen.getAllByRole('switch')).toHaveLength(1)
    expect(screen.getByText('threatwinds.allowlist')).toBeInTheDocument()
  })

  it('always sends feeds_contribution_enabled: false when toggling feeds', async () => {
    render(<ThreatWindsPage />)

    const toggle = await screen.findByRole('switch')
    expect(toggle).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(toggle)

    await waitFor(() => {
      expect(mocks.setFeedsStatus).toHaveBeenCalledWith({
        feeds_enabled: false,
        feeds_contribution_enabled: false,
      })
    })
  })
})
