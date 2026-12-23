import { describe, expect, it } from 'vitest'
import {
  buildReportPrefill,
  extractReportableIocs,
  isPublicIP,
  isReportableDomain,
  isReportableEmail,
  isReportableUrl,
  readReportPrefill,
} from './report-prefill'

describe('report-prefill safety filters', () => {
  it('accepts public IPv4/IPv6 and rejects private, loopback, CGNAT, link-local, and multicast IPs', () => {
    expect(isPublicIP('198.51.100.42')).toBe(true)
    expect(isPublicIP('8.8.8.8')).toBe(true)
    expect(isPublicIP('2001:4860:4860::8888')).toBe(true)
    expect(isPublicIP('::ffff:8.8.8.8')).toBe(true)

    for (const nonPublic of [
      '',
      '0.0.0.0',
      '10.0.2.58',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.1.2',
      '172.16.90.10',
      '192.168.30.6',
      '224.0.0.1',
      '255.255.255.255',
      '010.0.0.1',
      '999.1.1.1',
      '::',
      '::1',
      'fc00::1',
      'fd12:3456::1',
      'fe80::1',
      'ff02::1',
      '::ffff:10.0.0.1',
      '::ffff:192.168.1.5',
    ]) {
      expect(isPublicIP(nonPublic), `expected ${nonPublic} to be rejected`).toBe(false)
    }
  })

  it('rejects internal/local domains, bare hostnames, and IP literals', () => {
    expect(isReportableDomain('evil.example.org')).toBe(true)
    expect(isReportableDomain('c2.sub.example.net.')).toBe(true)

    for (const rejected of [
      '',
      'workstation01',
      'dc01.corp.local',
      'app.internal',
      'router.lan',
      'printer.home.arpa',
      'ad.corp',
      '198.51.100.42',
      'not a domain',
    ]) {
      expect(isReportableDomain(rejected), `expected ${rejected} to be rejected`).toBe(false)
    }
  })

  it('validates HTTP(S) URLs with public hosts only', () => {
    expect(isReportableUrl('https://evil.example.org/dropper.bin')).toBe(true)
    expect(isReportableUrl('http://198.51.100.9:8080/stage')).toBe(true)

    for (const rejected of [
      'http://10.0.0.5/internal',
      'https://192.168.1.1/login',
      'http://localhost:3000',
      'https://intranet.local/app',
      'javascript:alert(1)',
      'ftp://evil.example.org/file',
    ]) {
      expect(isReportableUrl(rejected), `expected ${rejected} to be rejected`).toBe(false)
    }
  })

  it('validates external email addresses only', () => {
    expect(isReportableEmail('sender@evil.example.org')).toBe(true)
    expect(isReportableEmail('user@host.local')).toBe(false)
    expect(isReportableEmail('CORP\\alice')).toBe(false)
  })

  it('never extracts usernames, host FQDNs, or private IPs from a Side', () => {
    const internalOnly = extractReportableIocs({
      ip: '192.168.30.6',
      host: 'srv01.example.org',
      user: 'alice@example.org',
    })
    expect(internalOnly).toEqual([])

    const mixed = extractReportableIocs({
      ip: '198.51.100.42',
      url: 'https://evil.example.org/p.exe',
      domain: 'evil.example.org',
      host: 'srv01.example.org',
      user: 'bob@example.org',
      emailAddress: 'phish@evil.example.org',
      sha256: 'a'.repeat(64),
    })
    expect(mixed).toEqual([
      { type: 'ip', value: '198.51.100.42' },
      { type: 'url', value: 'https://evil.example.org/p.exe' },
      { type: 'domain', value: 'evil.example.org' },
      { type: 'email-address', value: 'phish@evil.example.org' },
      { type: 'sha256', value: 'a'.repeat(64) },
    ])
  })

  it('builds an unsubmitted pre-fill with reputation unset and optional associations', () => {
    const prefill = buildReportPrefill(
      { type: 'ip', value: '198.51.100.42' },
      {
        alertName: 'Suspicious C2 Beacon',
        incidentName: 'Incident #42',
        technique: 'T1071',
      },
      [
        { type: 'ip', value: '198.51.100.42' }, // duplicate skipped
        { type: 'domain', value: 'evil.example.org' },
      ],
    )

    expect(prefill).toEqual({
      type: 'ip',
      value: '198.51.100.42',
      description: 'Alert: Suspicious C2 Beacon · Incident: Incident #42 · Technique: T1071',
      associations: [
        {
          type: 'domain',
          value: 'evil.example.org',
          mode: 'association',
          visibleBy: ['public'],
        },
      ],
      visibleBy: ['public'],
    })
    expect(prefill.reputation).toBeUndefined()
  })

  it('reads valid router state and ignores malformed values', () => {
    expect(readReportPrefill(null)).toBeNull()
    expect(readReportPrefill({})).toBeNull()
    expect(readReportPrefill({ reportPrefill: { value: 123 } })).toBeNull()

    const parsed = readReportPrefill({
      reportPrefill: { type: 'ip', value: '198.51.100.42', tags: ['c2'] },
    })
    expect(parsed).toEqual({
      type: 'ip',
      value: '198.51.100.42',
      tags: ['c2'],
      attributes: undefined,
      associations: undefined,
      correlate: undefined,
      visibleBy: ['public'],
    })
  })
})
