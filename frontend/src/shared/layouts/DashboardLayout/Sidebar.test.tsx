import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Sidebar } from './Sidebar'

const mocks = vi.hoisted(() => ({
  auth: { isAdmin: true, isPlatformAdmin: true },
  license: { edition: 'enterprise', mssp: true } as { edition: string; mssp?: boolean } | null,
  supportTenant: null as string | null,
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('@/features/auth', () => ({
  useAuth: () => mocks.auth,
}))

vi.mock('@/features/billing', () => ({
  useBilling: () => ({ license: mocks.license }),
}))

vi.mock('@/features/settings/services/storage-enabled.context', () => ({
  useStorageEnabled: () => ({ enabled: false }),
}))

vi.mock('@/shared/lib/current-tenant', () => ({
  useSupportTenant: () => mocks.supportTenant,
}))

vi.mock('@/shared/config/mode', () => ({
  IS_FEDERATION: false,
}))

describe('SettingsSidebar update-window visibility', () => {
  beforeEach(() => {
    mocks.auth = { isAdmin: true, isPlatformAdmin: true }
    mocks.license = { edition: 'enterprise', mssp: true }
    mocks.supportTenant = null
  })

  function renderSettingsSidebar() {
    return render(
      <MemoryRouter initialEntries={['/settings/email']}>
        <Sidebar />
      </MemoryRouter>,
    )
  }

  it('shows Update Frequency for a platform admin on Enterprise outside a support session', () => {
    renderSettingsSidebar()
    expect(screen.getByText('settings.updateWindow')).toBeInTheDocument()
  })

  it('hides Update Frequency for a non-platform tenant admin on Enterprise', () => {
    mocks.auth = { isAdmin: true, isPlatformAdmin: false }
    renderSettingsSidebar()
    expect(screen.queryByText('settings.updateWindow')).not.toBeInTheDocument()
  })

  it('hides Update Frequency for a non-admin user on Enterprise', () => {
    mocks.auth = { isAdmin: false, isPlatformAdmin: false }
    renderSettingsSidebar()
    expect(screen.queryByText('settings.updateWindow')).not.toBeInTheDocument()
  })

  it('hides Update Frequency for a platform admin inside a support session', () => {
    mocks.supportTenant = 'tenant-123'
    renderSettingsSidebar()
    expect(screen.queryByText('settings.updateWindow')).not.toBeInTheDocument()
  })

  it('hides Update Frequency on Community edition', () => {
    mocks.license = { edition: 'community', mssp: false }
    renderSettingsSidebar()
    expect(screen.queryByText('settings.updateWindow')).not.toBeInTheDocument()
  })
})
