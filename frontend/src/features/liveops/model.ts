import type { Alert, AlertEventItem, Side } from '@/features/alerts/types/alert.types'
import fieldsByRule from 'virtual:liveops-rule-fields'
import { templateFor, type TemplateId } from './topics'
export { templateFor, type TemplateId }

export type Role = 'attacker' | 'perimeter' | 'internal' | 'cloud' | 'external'
export type NodeKind =
  | 'globe'
  | 'firewall'
  | 'server'
  | 'dc'
  | 'workstation'
  | 'laptop'
  | 'web'
  | 'k8s'
  | 'cloud'
  | 'skull'
  | 'user'
  | 'sensor'
export interface Party {
  id: string
  role: Role
  kind: NodeKind
  name: string
  sub?: string
  ip?: string
  host?: string
  domain?: string
  user?: string
  flag?: string
  agentId?: string
}
export interface Fact {
  path: string
  value: string
  eventId?: string
  subject?: Party
}
export interface Observation {
  event: AlertEventItem
  time?: string
  origin?: Party
  target?: Party
}
export interface Scene {
  template: TemplateId
  title: string
  duration: number
  parties: Party[]
  target?: Party
  adversary?: Party
  captions: { at: number; text: string }[]
  evidence: Fact[]
  observations: Observation[]
  indicator?: Fact
  description?: string
}

export function tsMs(iso?: string): number {
  if (!iso) return NaN
  if (iso.endsWith('Z') || /([+-]\d{2}:?\d{2})$/.test(iso)) return Date.parse(iso)
  return Date.parse(iso.replace(' ', 'T') + 'Z')
}

// Some older filters leave vendor missing-value markers in identity fields.
function identityValue(v?: string) {
  return typeof v === 'string' && v.trim() && !/^(?:-|n\/a|unknown|\(null\))$/i.test(v.trim()) ? v.trim() : undefined
}

function entity(side: Side | undefined, id: string, role: Role): Party | undefined {
  if (!side) return
  side = {
    ...side,
    host: identityValue(side.host),
    ip: identityValue(side.ip),
    domain: identityValue(side.domain),
    user: identityValue(side.user),
  }
  const name = side.host || side.ip || side.domain || side.user
  if (!name) return
  const kind = side.host ? 'server' : side.ip || side.domain ? 'globe' : 'user'
  const sub = [
    side.ip !== name && side.ip,
    side.domain !== name && side.domain,
    side.geolocation?.city || side.geolocation?.country,
  ]
    .filter(Boolean)
    .join(' · ')
  return { id, role, kind, name, sub, ip: side.ip, host: side.host, domain: side.domain, user: side.user }
}

function recordedValue(obj: unknown, path: string) {
  let value = obj
  for (const key of path.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return
    value = (value as Record<string, unknown>)[key]
  }
  if ((typeof value === 'string' && value.trim()) || typeof value === 'number' || typeof value === 'boolean')
    return String(value)
  // Vendor predicates can match structured fields such as SentinelOne's engine list.
  if (value && typeof value === 'object' && Object.keys(value).length) return JSON.stringify(value)
}

export function buildScene(a: Alert, t: (k: string, o?: Record<string, unknown>) => string): Scene {
  const template = templateFor(a)
  const title = a.name || t('liveOps.titleAlert')
  // lastEvent is the triggering record. events can contain historical matches or a copy of lastEvent.
  const events = [a.lastEvent, ...(Array.isArray(a.events) ? a.events : [])].filter(
    (e): e is AlertEventItem => !!e && typeof e === 'object' && Object.keys(e).length > 0,
  )
  const seen = new Set<string>()
  const observations: Observation[] = []
  const parties: Party[] = []
  function register(p?: Party) {
    if (!p) return
    const existing = parties.find(
      (q) => q.host === p.host && q.ip === p.ip && q.domain === p.domain && q.user === p.user,
    )
    if (existing) return existing
    parties.push(p)
    return p
  }
  // The rule or feed can reverse the event sides. Keep the alert roles explicit, even on a loopback event.
  const triggerEvent =
    a.lastEvent && Object.keys(a.lastEvent).length
      ? a.lastEvent
      : template === 'iocMatch' && events.length === 1
        ? events[0]
        : undefined
  function alertEntity(side: Side | undefined, id: string, role: Role) {
    let party = entity(side, id, role)
    if (party?.ip && !party.host && triggerEvent) {
      const hosts = new Set(
        [triggerEvent.origin, triggerEvent.target]
          .filter((candidate) => candidate?.ip === party?.ip)
          .map((candidate) => entity(candidate, id, role)?.host)
          .filter((host): host is string => !!host),
      )
      if (hosts.size === 1) party = entity({ ...side, host: [...hosts][0] }, id, role)
    }
    if (party) parties.push(party)
    return party
  }
  const adversary = alertEntity(a.adversary, 'adversary', template === 'anomaly' ? 'internal' : 'attacker')
  const target = alertEntity(a.target, 'target', 'internal')
  for (const e of events) {
    const key = e.id || JSON.stringify(e)
    if (seen.has(key)) continue
    seen.add(key)
    const i = observations.length
    observations.push({
      event: e,
      time: e.deviceTime || e['@timestamp'] || e.timestamp,
      origin: register(entity(e.origin, 'origin-' + i, 'internal')),
      target: register(entity(e.target, 'destination-' + i, 'internal')),
    })
  }
  const evidence: Fact[] = []
  function add(obj: unknown, path: string, eventId?: string, subject?: Party) {
    const raw = recordedValue(obj, path)
    const value = /^(?:origin|target|adversary)\.(host|ip|domain|user)$/.test(path) ? identityValue(raw) : raw
    if (value && !evidence.some((f) => f.path === path && f.value === value && f.subject === subject))
      evidence.push({ path, value, eventId, subject })
  }
  const ruleFields = fieldsByRule[(a.dataType ?? '') + '/' + a.name] ?? []
  // The trace inspects only normalized fields and the fields actually tested by this rule.
  const eventFields = [
    'origin.process',
    'target.process',
    'origin.command',
    'target.command',
    'origin.file',
    'target.file',
    'origin.emailSubject',
    'target.emailSubject',
    'origin.emailAddress',
    'target.emailAddress',
    'origin.user',
    'target.user',
    'action',
    'actionResult',
    'protocol',
    'target.port',
    'origin.domain',
    'target.domain',
    'target.url',
    'log.eventDataParentProcessName',
    'log.eventDataNewProcessName',
    'log.eventDataCommandLine',
    'log.data.ParentProcessName',
    'log.data.NewProcessName',
    'log.data.CommandLine',
    'log.data.SourceImage',
    'log.data.TargetImage',
    'log.eventDataSourceImage',
    'log.eventDataTargetImage',
    'log.eventDataScriptBlockText',
    'log.data.ScriptBlockText',
    'origin.bytesSent',
    'target.bytesReceived',
    'origin.path',
    'target.path',
    'origin.filename',
    'target.filename',
    'log.eventCode',
    'origin.host',
    'target.host',
    'origin.ip',
    'target.ip',
  ]
  for (const o of observations) {
    for (const path of [...new Set([...ruleFields, ...eventFields])]) {
      const owner = path.startsWith('origin.') ? o.origin : path.startsWith('target.') ? o.target : undefined
      add(o.event, path, o.event.id, owner)
    }
  }
  for (const side of ['adversary', 'target']) {
    for (const key of ['process', 'command', 'file', 'user', 'host', 'ip', 'domain'])
      add(a, side + '.' + key, undefined, side === 'target' ? target : adversary)
  }
  add(a, 'dataSource')
  add(a, 'technique')
  add(a, 'category')
  const indicatorType = a.name?.match(/^Known Malicious (IP|Domain|Host) Detected$/i)?.[1].toLowerCase()
  const indicatorValue = indicatorType && recordedValue(a.adversary, indicatorType)
  const indicator = indicatorValue ? { path: 'adversary.' + indicatorType, value: indicatorValue } : undefined
  const captions = [{ at: 0, text: title }]
  const detail = template === 'anomaly' || indicator ? a.description : undefined
  const primary = evidence.find((f) => !['technique', 'category', 'dataSource'].includes(f.path))
  if (primary) captions.push({ at: 2000, text: primary.path + ' · ' + primary.value })
  if (a.technique && a.technique !== 'Indeterminate') captions.push({ at: 5200, text: a.technique })
  return {
    template,
    title,
    parties,
    target,
    adversary,
    observations,
    evidence,
    indicator,
    description: detail,
    captions,
    duration: 8500,
  }
}
