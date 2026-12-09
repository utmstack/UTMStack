import type { Alert, AlertEventItem, Side } from '@/features/alerts/types/alert.types'
import fieldsByRule, { targetIsAdversary } from 'virtual:liveops-rule-fields'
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
  alertSide?: 'adversary' | 'target'
  hostSource?: string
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
  // The rule or feed can reverse the event sides. Keep the alert roles explicit, even on a loopback event.
  const triggerEvent =
    a.lastEvent && Object.keys(a.lastEvent).length
      ? a.lastEvent
      : template === 'iocMatch' && events.length === 1
        ? events[0]
        : undefined
  const ruleKey = (a.dataType ?? '') + '/' + a.name
  const ruleKnown = Object.hasOwn(fieldsByRule, ruleKey)
  const reversed = targetIsAdversary.has(ruleKey)
  function alertEntity(side: Side | undefined, id: string, role: Role) {
    let party = entity(side, id, role)
    if (party?.ip && !party.host && triggerEvent) {
      const matchingSides = [triggerEvent.origin, triggerEvent.target].filter((q) => q?.ip === party?.ip)
      const declared = (id === 'adversary') !== reversed ? triggerEvent.origin : triggerEvent.target
      const candidate = ruleKnown ? declared : matchingSides.length === 1 ? matchingSides[0] : undefined
      if (
        candidate?.ip === party.ip &&
        candidate.host &&
        (!side?.user || !candidate.user || candidate.user === side.user)
      ) {
        party = entity({ ...side, host: candidate.host }, id, role)
        if (party?.host) {
          const eventPath = triggerEvent === a.lastEvent ? 'lastEvent' : 'events.0'
          party.hostSource = eventPath + (candidate === triggerEvent.origin ? '.origin.host' : '.target.host')
        }
      }
    }
    if (party) parties.push(party)
    return party
  }
  const adversary = alertEntity(a.adversary, 'adversary', template === 'anomaly' ? 'internal' : 'attacker')
  const target = alertEntity(a.target, 'target', 'internal')
  function eventParty(side: Side | undefined, id: string, preferred?: Party) {
    const p = entity(side, id, 'internal')
    if (!p) return
    const keys = ['ip', 'host', 'domain', 'user'] as const
    const matches = [adversary, target].filter(
      (q): q is Party =>
        !!q &&
        !!(
          (p.ip && p.ip === q.ip) ||
          (p.host && p.host === q.host) ||
          (!p.ip &&
            !p.host &&
            !q.ip &&
            !q.host &&
            ((p.domain && p.domain === q.domain) || (p.user && p.user === q.user)))
        ) &&
        keys.every((k) => !p[k] || !q[k] || p[k] === q[k]),
    )
    // Keep fields supplied only by this event on its own node. Ambiguous historical
    // identities never inherit an alert role merely because they appeared first.
    const matched = preferred
      ? matches.includes(preferred)
        ? preferred
        : undefined
      : matches.length === 1
        ? matches[0]
        : undefined
    if (matched && keys.every((k) => !p[k] || matched[k] === p[k])) return matched
    if (matched) {
      p.alertSide = matched === target ? 'target' : 'adversary'
      p.role = matched.role
    }
    const existing = parties.find(
      (q) => q !== target && q !== adversary && q.alertSide === p.alertSide && keys.every((k) => q[k] === p[k]),
    )
    if (existing) return existing
    parties.push(p)
    return p
  }
  for (const e of events) {
    const key = e.id || JSON.stringify(e)
    if (seen.has(key)) continue
    seen.add(key)
    const i = observations.length
    const orient = ruleKnown && e === triggerEvent
    observations.push({
      event: e,
      time: e.deviceTime || e['@timestamp'] || e.timestamp,
      origin: eventParty(e.origin, 'origin-' + i, orient ? (reversed ? target : adversary) : undefined),
      target: eventParty(e.target, 'destination-' + i, orient ? (reversed ? adversary : target) : undefined),
    })
  }
  const evidence: Fact[] = []
  function add(obj: unknown, path: string, eventId?: string, subject?: Party) {
    const raw = recordedValue(obj, path)
    const value = /^(?:origin|target|adversary)\.(host|ip|domain|user)$/.test(path) ? identityValue(raw) : raw
    if (value && !evidence.some((f) => f.path === path && f.value === value && f.subject === subject))
      evidence.push({ path, value, eventId, subject })
  }
  const ruleFields = fieldsByRule[ruleKey] ?? []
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
  const indicatorValue = indicatorType && identityValue(recordedValue(a.adversary, indicatorType))
  const indicator = indicatorValue ? { path: 'adversary.' + indicatorType, value: indicatorValue } : undefined
  const sample = observations[0]?.event
  const captions = [{ at: 0, text: sample?.id ? t('liveOps.observedEvent') + ' · ' + sample.id : title }]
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
