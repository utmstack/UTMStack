import { describe, expect, it } from 'vitest'
import { buildAgentInstall } from './agentInstallBuilder'

describe('buildAgentInstall multi-arch agent support', () => {
  const ctx = { host: 'siem.example.test', token: 'tok-xyz' }

  it('exposes Linux AMD64 and ARM64 platforms with matching binaries', () => {
    const cfg = buildAgentInstall('Linux Agent', ctx)
    const ids = cfg.platforms.map((p) => p.id)
    expect(ids).toEqual(['ubuntu-amd64', 'ubuntu-arm64', 'fedora-amd64', 'fedora-arm64'])

    const armInstall = cfg.getCommand('install', 'ubuntu-arm64')
    expect(armInstall).toContain('utmstack_agent_service_linux_arm64')
    expect(armInstall).toContain(`install ${ctx.host} <secret>${ctx.token}</secret> yes`)

    const armFedora = cfg.getCommand('install', 'fedora-arm64')
    expect(armFedora).toContain('yum install wget -y')
    expect(armFedora).toContain('utmstack_agent_service_linux_arm64')
  })

  it('exposes Windows AMD64 and ARM64 platforms with matching binaries', () => {
    const cfg = buildAgentInstall('Windows Agent', ctx)
    const ids = cfg.platforms.map((p) => p.id)
    expect(ids).toEqual(['windows-amd64', 'windows-arm64'])

    const armInstall = cfg.getCommand('install', 'windows-arm64')
    expect(armInstall).toContain('utmstack_agent_service_windows_arm64.exe')
    expect(armInstall).toContain(`'install', '${ctx.host}', '<secret>${ctx.token}</secret>', 'yes'`)

    const armUninstall = cfg.getCommand('uninstall', 'windows-arm64')
    expect(armUninstall).toContain('utmstack_agent_service_windows_arm64.exe')
  })

  it('exposes macOS ARM64 platform', () => {
    const cfg = buildAgentInstall('macOS Agent', ctx)
    expect(cfg.platforms.map((p) => p.id)).toEqual(['darwin-arm64'])
    expect(cfg.getCommand('install', 'darwin-arm64')).toContain('utmstack_agent_service_darwin_arm64')
  })
})
