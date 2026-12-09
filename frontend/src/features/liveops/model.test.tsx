/// <reference types="node" />
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Alert } from '@/features/alerts/types/alert.types'
import fieldsByRule, { targetIsAdversary } from 'virtual:liveops-rule-fields'
import { buildScene, templateFor } from './model'
import { SCENES } from './components/scenes'

vi.mock('@/app/providers', () => ({ useThemeContext: () => ({ theme: 'dark' }) }))
const tr = (key: string) => key
const { loadAll } = createRequire(import.meta.url)('js-yaml')
function files(dir: string): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]))
}
function render(a: Alert) {
  const scene = buildScene(a, tr)
  const View = SCENES[scene.template]
  return renderToStaticMarkup(
    <svg>
      <View scene={scene} tr={tr} t={8200} onSelect={() => {}} />
    </svg>,
  )
}

describe('Live Operations coverage', () => {
  it('renders every shipped definition with sparse data and preserves its recorded rule fields', () => {
    let checked = 0
    for (const file of files('../definitions/rules').filter((f) => /\.ya?ml$/.test(f))) {
      for (const rule of loadAll(fs.readFileSync(file, 'utf8')).flat().filter(Boolean)) {
        for (const dataType of rule.dataTypes) {
          const a = { id: file, name: rule.name, technique: rule.technique, category: rule.category, dataType }
          const fields = fieldsByRule[dataType + '/' + rule.name]
          expect(fields, file).toBeDefined()
          expect(templateFor(a), file).not.toBe('generic')
          const reversed = rule.adversary?.toLowerCase() === 'target'
          expect(targetIsAdversary.has(dataType + '/' + rule.name), file).toBe(reversed)
          const adversary = { ip: '10.10.2.1', host: 'peer-device' }
          const target = { ip: '10.10.2.2', host: 'affected-device' }
          const lastEvent = {
            id: 'trigger',
            origin: reversed ? target : adversary,
            target: reversed ? adversary : target,
          }
          const oriented = buildScene({ ...a, adversary, target, lastEvent }, tr)
          expect(oriented.observations[0].origin, file).toBe(reversed ? oriented.target : oriented.adversary)
          expect(oriented.observations[0].target, file).toBe(reversed ? oriented.adversary : oriented.target)
          const vendorField = fields.find((f) => f.startsWith('log.') && !f.includes('.0.'))
          if (vendorField) {
            const log = vendorField
              .split('.')
              .slice(1)
              .reduceRight<unknown>((value, key) => Object.fromEntries([[key, value]]), 'recorded value') as Record<
              string,
              unknown
            >
            const scene = buildScene({ ...a, lastEvent: { id: 'record', log } }, tr)
            expect(scene.evidence, file).toContainEqual({
              path: vendorField,
              value: 'recorded value',
              eventId: 'record',
            })
          }
          expect(render(a), file).not.toMatch(/NaN|>undefined</)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(700)
  })
  it('retains the recorded structure of vendor fields referenced by the rule', () => {
    const engines = [{ name: 'engine-one' }, { name: 'engine-two' }]
    const a = {
      id: 'a',
      name: 'SentinelOne AI-Based Threat Hunting Alerts',
      dataType: 'antivirus-sentinel-one',
      lastEvent: { id: 'e', log: { engines } },
    }
    expect(buildScene(a, tr).evidence).toContainEqual({
      path: 'log.engines',
      value: JSON.stringify(engines),
      eventId: 'e',
    })
  })
  it('uses lastEvent, keeps individual observed processes, and deduplicates the attached sample by id', () => {
    const e = {
      id: 'e1',
      origin: { host: 'node-27', process: 'real-process' },
      target: { user: 'user-9' },
      actionResult: 'denied',
    }
    const a = { id: 'a', name: 'Example', lastEvent: e, events: [e] }
    const s = buildScene(a, tr)
    expect(s.observations).toHaveLength(1)
    expect(s.evidence).toContainEqual(
      expect.objectContaining({
        path: 'origin.process',
        value: 'real-process',
        eventId: 'e1',
        subject: s.observations[0].origin,
      }),
    )
    expect(s.parties.map((p) => p.name)).toEqual(['node-27', 'user-9'])
    expect(buildScene({ ...a, lastEvent: {} }, tr).observations).toHaveLength(1)
  })
  it.each(['IP', 'Domain', 'Host'])(
    'uses the matched %s field even when the listed party is the outbound destination',
    (type) => {
      const outside = { ip: '198.51.100.24', host: 'listed.example', domain: 'example.test' }
      const inside = { ip: '10.0.1.12', host: 'mail-02' }
      const a = {
        id: 'ti',
        name: 'Known Malicious ' + type + ' Detected',
        category: 'Threat Intelligence',
        dataType: 'aws',
        adversary: outside,
        target: inside,
        events: [{ id: 'e', origin: inside, target: outside, actionResult: 'denied' }],
      }
      const s = buildScene(a, tr)
      expect(s.template).toBe('iocMatch')
      expect(s.indicator?.value).toBe(outside[type.toLowerCase() as keyof typeof outside])
      expect(s.observations[0].origin?.host).toBe('mail-02')
      expect(s.observations[0].target?.id).toBe('adversary')
      const inbound = buildScene({ ...a, events: [{ origin: outside, target: inside }] }, tr)
      expect(inbound.observations[0].origin?.id).toBe('adversary')
    },
  )
  it('draws only measured anomaly signals and works with the detector’s lastEvent-only form', () => {
    const a = {
      id: 'ueba',
      name: 'User Behavior Anomaly',
      category: 'User Behavioral Profiling',
      dataType: 'wineventlog',
      adversary: { user: 'lee' },
      lastEvent: { origin: { user: 'lee' } },
      description:
        'User lee: Logged in from 192.0.2.19, an unfamiliar source IP address. 72 events were recorded today (UTC), compared with a usual average of 8.5 per day.',
    }
    expect(templateFor(a)).toBe('anomaly')
    const svg = render(a)
    for (const value of ['lee', '192.0.2.19', '>72<', '>8.5<']) expect(svg).toContain(value)
    expect(render({ ...a, description: undefined })).not.toContain('liveOps.usualVolume')
  })
  it('shows a same-event source and target image for injection alerts', () => {
    const a = {
      id: 'p',
      name: 'Process injection detected',
      target: { host: 'ws-7' },
      lastEvent: { log: { data: { SourceImage: 'observed-a', TargetImage: 'observed-b' } } },
    }
    const svg = render(a)
    for (const v of ['SourceImage', 'TargetImage', 'observed-a', 'observed-b']) expect(svg).toContain(v)
    const sparse = render({ ...a, lastEvent: { log: { data: { SourceImage: 'only-a' } } } })
    expect(sparse).not.toContain('>TargetImage<')
  })
  it('renders the selected alert’s own target and adversary on every animation, even for the same rule', () => {
    for (const alertId of ['first', 'second']) {
      const a = {
        id: alertId,
        name: 'Same rule',
        dataSource: 'collector-only',
        adversary: { host: 'source-' + alertId },
        target: { host: 'destination-' + alertId },
      }
      for (const [template, View] of Object.entries(SCENES)) {
        const scene = { ...buildScene(a, tr), template: template as keyof typeof SCENES }
        const doc = new DOMParser().parseFromString(
          renderToStaticMarkup(
            <svg>
              <View scene={scene} tr={tr} t={8200} onSelect={() => {}} />
            </svg>,
          ),
          'image/svg+xml',
        )
        expect(doc.querySelector('[data-identity-role="target"]')?.textContent, template).toContain(
          'target.host · destination-' + alertId,
        )
        expect(doc.querySelector('[data-identity-role="adversary"]')?.textContent, template).toContain(
          'adversary.host · source-' + alertId,
        )
        expect(doc.querySelector('[aria-label="collector-only"]'), template).toBeNull()
      }
    }
  })
  it('binds a process or file to the event side that contains it, including a reversed alert role', () => {
    const inside = { host: 'workstation' },
      remote = { host: 'peer' }
    const base = { id: 'a', adversary: remote, target: inside, dataSource: 'collector' }
    for (const [name, detail] of [
      ['PowerShell detected', { command: 'recorded process command' }],
      ['Ransomware detected', { file: 'observed.txt' }],
    ] as const) {
      const a = { ...base, name, lastEvent: { origin: { ...inside, ...detail }, target: remote } }
      const doc = new DOMParser().parseFromString(render(a), 'image/svg+xml')
      expect(doc.querySelector('[role="button"]')?.getAttribute('aria-label')).toBe('workstation')
    }
  })
  it('uses a matching address on the triggering event, and keeps ambiguous or absent names unresolved', () => {
    const target = { ip: '192.0.2.10' }
    const a = {
      id: 'a',
      target,
      adversary: { host: 'peer' },
      dataSource: 'collector',
      events: [{ target: { ...target, host: 'historical' } }],
    }
    expect(
      buildScene({ ...a, lastEvent: { origin: { ...target, host: 'active' }, target: { host: 'peer' } } }, tr).target
        ?.name,
    ).toBe('active')
    expect(
      buildScene({ ...a, lastEvent: { origin: { ...target, host: 'one' }, target: { ...target, host: 'two' } } }, tr)
        .target?.name,
    ).toBe(target.ip)
    expect(buildScene({ ...a, lastEvent: { target: { ip: '192.0.2.33', host: 'another' } } }, tr).target?.name).toBe(
      target.ip,
    )
    expect(buildScene({ id: 'u', target: { host: '-', ip: target.ip } }, tr).target?.host).toBeUndefined()
    expect(buildScene({ id: 'u', dataSource: 'collector', adversary: { host: 'peer' } }, tr).target).toBeUndefined()
  })
  it('does not assign a synthetic device, account, process, location or outcome to alerts without evidence', () => {
    for (const name of [
      'Reverse Shell',
      'Azure AD Impossible Travel Sign-In',
      'Ransomware detected',
      'PowerShell detected',
      'Password spray',
      'Unrecognized tenant rule',
    ]) {
      const a = { id: 'a', name, dataSource: 'collector-33' }
      const s = buildScene(a, tr)
      expect(s.parties).toEqual([])
      expect(s.evidence).toEqual([{ path: 'dataSource', value: 'collector-33' }])
      expect(new DOMParser().parseFromString(render(a), 'image/svg+xml').documentElement.textContent).not.toMatch(
        /Chicago|administrator|powershell\.exe|4444|compromised/,
      )
    }
    expect(templateFor({ id: 'err', category: 'System', name: 'Circuit Breaker: Reverse Shell' })).toBe('system')
  })
})

describe('Live Operations role and location evidence', () => {
  it('follows the shipped reversed rule on the triggering event and leaves a historical shared address ambiguous', () => {
    const a = {
      id: 'same',
      name: 'Microsoft 365 Detection of a connection to a .onion domain',
      dataType: 'o365',
      adversary: { ip: '10.0.0.1' },
      target: { ip: '10.0.0.1' },
      lastEvent: {
        id: 'trigger',
        origin: { ip: '10.0.0.1', host: 'client' },
        target: { ip: '10.0.0.1', host: 'peer' },
      },
      events: [{ id: 'old', origin: { ip: '10.0.0.1' } }],
    }
    const s = buildScene(a, tr)
    expect(s.target?.host).toBe('client')
    expect(s.adversary?.host).toBe('peer')
    expect(s.adversary?.hostSource).toBe('lastEvent.target.host')
    expect(s.target?.hostSource).toBe('lastEvent.origin.host')
    expect(s.observations[0].origin).toBe(s.target)
    expect(s.observations[0].target).toBe(s.adversary)
    expect(s.observations[1].origin?.role).toBe('internal')
    expect(s.observations[1].origin?.host).toBeUndefined()
    const partial = buildScene({ ...a, target: undefined, lastEvent: { origin: a.adversary, target: a.adversary } }, tr)
    expect(partial.observations[0].origin?.role).toBe('internal')
    expect(partial.observations[0].target?.role).toBe('attacker')
  })
  it('never assigns a machine to an event solely by account name', () => {
    const s = buildScene(
      { id: 'a', target: { host: 'target-device', user: 'shared' }, lastEvent: { origin: { user: 'shared' } } },
      tr,
    )
    expect(s.observations[0].origin?.host).toBeUndefined()
  })
  it('connects only timed sign-in origins for the same user and splits paths crossing the date line', () => {
    const make = (id: string, longitude: number, user?: string) => ({
      id,
      timestamp: '2026-12-08T10:0' + id + ':00Z',
      origin: { user, geolocation: { latitude: 0, longitude } },
      target: { user: 'shared-target' },
    })
    const a = {
      id: 'geo',
      name: 'Azure AD Impossible Travel Sign-In',
      events: [make('1', 179, 'a'), make('2', 15, 'b'), make('3', -179, 'a'), make('4', 12)],
    }
    const doc = new DOMParser().parseFromString(render(a), 'image/svg+xml')
    const lines = doc.querySelectorAll('[data-observation-link]')
    expect(lines).toHaveLength(1)
    expect(lines[0].getAttribute('d')?.match(/M/g)).toHaveLength(2)
    expect(render({ ...a, events: [make('1', NaN)] })).toContain('liveOps.noCoordinates')
  })
})

it('reads Azure sign-in location from the exact flattened vendor field and never combines two partial coordinate pairs', () => {
  const location = { city: 'Oslo', geoCoordinates: { latitude: 59.9, longitude: 10.7 } }
  for (const propertiesLocation of [location, JSON.stringify(location)]) {
    const a = {
      id: 'a',
      name: 'Azure AD Impossible Travel Sign-In',
      lastEvent: { dataType: 'azure', origin: { user: 'test' }, log: { azureKind: 'risk', propertiesLocation } },
    }
    expect(render(a)).toContain('log.propertiesLocation.geoCoordinates')
    expect(render(a)).toContain('Oslo')
    expect(render({ ...a, lastEvent: { ...a.lastEvent, log: { azureKind: 'audit', propertiesLocation } } })).toContain(
      'liveOps.noCoordinates',
    )
  }
  const sparse = {
    id: 'a',
    name: 'Azure AD Impossible Travel Sign-In',
    lastEvent: {
      dataType: 'azure',
      origin: { geolocation: { longitude: 12 } },
      log: { azureKind: 'signin', propertiesLocation: { geoCoordinates: { latitude: 0 } } },
    },
  }
  expect(render(sparse)).toContain('liveOps.noCoordinates')
})
