import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  buildForwarderInstallCmd,
  buildForwarderInstallCmdForOs,
  buildForwarderInstallCmdMacos,
  buildForwarderInstallCmdWindows,
  buildForwarderUninstallCmd,
  ForwarderInstall,
  ForwarderUninstallSection,
  type ForwarderOs,
} from './ForwarderGuide'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string) => {
        const map: Record<string, string> = {
          'integrations.setup.collector.forwarder.os.label': 'Platform',
          'integrations.setup.collector.forwarder.os.linux': 'Linux',
          'integrations.setup.collector.forwarder.os.windows': 'Windows',
          'integrations.setup.collector.forwarder.os.macos': 'macOS',
          'integrations.setup.collector.forwarder.install.title': 'Install Forwarder',
          'integrations.setup.collector.forwarder.install.body': 'Install body',
          'integrations.setup.collector.forwarder.install.windowsNote': 'Windows admin note',
          'integrations.setup.collector.forwarder.install.macosNote': 'macOS admin note',
          'integrations.setup.collector.forwarder.install.reuse': 'Reuse note',
          'integrations.setup.collector.forwarder.uninstall.title': 'Uninstall Forwarder',
          'integrations.setup.collector.forwarder.uninstall.body': 'Uninstall body',
        }
        return map[key] ?? key
      },
    }),
  }
})

vi.mock('@/features/integrations/hooks/useConnectionKey', () => ({
  useConectionKey: () => ({
    key: { data: { connectionKey: 'test-token-123' } },
  }),
}))

describe('ForwarderGuide command builders', () => {
  const host = 'siem.example.test'
  const token = 'test-token-123'

  it('builds Linux install command supporting amd64 and arm64', () => {
    const cmd = buildForwarderInstallCmd(host, token)
    expect(cmd).toContain('utmstack_forwarder_linux_amd64')
    expect(cmd).toContain('utmstack_forwarder_linux_arm64')
    expect(cmd).toContain(`https://${host}/private/dependencies/collector/forwarder/$bin`)
    expect(cmd).toContain(`/opt/utmstack-forwarder/utmstack_forwarder install ${host} <secret>${token}</secret> yes`)
  })

  it('builds Windows install command supporting amd64 and arm64', () => {
    const cmd = buildForwarderInstallCmdWindows(host, token)
    expect(cmd).toContain("PROCESSOR_ARCHITECTURE -eq 'ARM64'")
    expect(cmd).toContain(`https://${host}/private/dependencies/collector/forwarder/utmstack_forwarder_windows_$arch.exe`)
    expect(cmd).toContain(`'install', '${host}', '<secret>${token}</secret>', 'yes'`)
  })

  it('builds macOS install command supporting Apple Silicon (arm64) and Intel (amd64)', () => {
    const cmd = buildForwarderInstallCmdMacos(host, token)
    expect(cmd).toContain('utmstack_forwarder_darwin_arm64')
    expect(cmd).toContain('utmstack_forwarder_darwin_amd64')
    expect(cmd).toContain('curl -fsSLk')
    expect(cmd).toContain(`/opt/utmstack-forwarder/utmstack_forwarder install ${host} <secret>${token}</secret> yes`)
  })

  it('dispatches install and uninstall commands per OS', () => {
    expect(buildForwarderInstallCmdForOs('linux', host, token)).toBe(buildForwarderInstallCmd(host, token))
    expect(buildForwarderInstallCmdForOs('windows', host, token)).toBe(buildForwarderInstallCmdWindows(host, token))
    expect(buildForwarderInstallCmdForOs('macos', host, token)).toBe(buildForwarderInstallCmdMacos(host, token))

    expect(buildForwarderUninstallCmd('linux')).toContain('/opt/utmstack-forwarder/utmstack_forwarder uninstall')
    expect(buildForwarderUninstallCmd('windows')).toContain('utmstack_forwarder.exe')
    expect(buildForwarderUninstallCmd('macos')).toContain('launchctl bootout system /Library/LaunchDaemons/UTMStackForwarder.plist')
  })
})

describe('ForwarderGuide OS switcher UI', () => {
  it('switches ForwarderInstall between Linux, Windows, and macOS commands and notes', () => {
    render(<ForwarderInstall source="Firewall" />)

    const linuxBtn = screen.getByRole('button', { name: 'Linux' })
    const windowsBtn = screen.getByRole('button', { name: 'Windows' })
    const macosBtn = screen.getByRole('button', { name: 'macOS' })

    expect(linuxBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/utmstack_forwarder_linux_arm64/)).toBeInTheDocument()
    expect(screen.queryByText('macOS admin note')).not.toBeInTheDocument()

    fireEvent.click(windowsBtn)
    expect(windowsBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/utmstack_forwarder_windows_\$arch\.exe/)).toBeInTheDocument()
    expect(screen.getByText('Windows admin note')).toBeInTheDocument()
    expect(screen.queryByText('macOS admin note')).not.toBeInTheDocument()

    fireEvent.click(macosBtn)
    expect(macosBtn).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/utmstack_forwarder_darwin_arm64/)).toBeInTheDocument()
    expect(screen.getByText('macOS admin note')).toBeInTheDocument()
    expect(screen.queryByText('Windows admin note')).not.toBeInTheDocument()
  })

  it('switches ForwarderUninstallSection across all three platforms', () => {
    let current: ForwarderOs = 'linux'
    const onChange = vi.fn((next: ForwarderOs) => {
      current = next
    })
    const { container, rerender } = render(<ForwarderUninstallSection os={current} onOsChange={onChange} />)

    fireEvent.click(screen.getByRole('button', { name: 'Uninstall Forwarder' }))
    expect(container.querySelector('pre')?.textContent).toContain('/opt/utmstack-forwarder/utmstack_forwarder uninstall')

    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    expect(onChange).toHaveBeenCalledWith('windows')
    rerender(<ForwarderUninstallSection os="windows" onOsChange={onChange} />)
    expect(container.querySelector('pre')?.textContent).toContain('utmstack_forwarder.exe')

    fireEvent.click(screen.getByRole('button', { name: 'macOS' }))
    expect(onChange).toHaveBeenCalledWith('macos')
    rerender(<ForwarderUninstallSection os="macos" onOsChange={onChange} />)
    expect(container.querySelector('pre')?.textContent).toContain(
      'launchctl bootout system /Library/LaunchDaemons/UTMStackForwarder.plist',
    )
  })
})
