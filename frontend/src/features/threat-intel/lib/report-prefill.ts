import type { ReportAssociationInput, ReportIocInput } from './report'

export type ReportableIocType =
  | 'ip'
  | 'url'
  | 'domain'
  | 'email-address'
  | 'sha256'
  | 'sha1'
  | 'md5'

export interface ReportableSide {
  ip?: string
  url?: string
  domain?: string
  host?: string
  user?: string
  emailAddress?: string
  sha256?: string
  sha1?: string
  md5?: string
}

export interface ReportPrefillCandidate {
  type: ReportableIocType
  value: string
}

export interface ReportPrefillContext {
  alertName?: string
  incidentName?: string
  technique?: string
  category?: string
}

export interface ReportRouteState {
  reportPrefill?: ReportIocInput
}

const INTERNAL_DOMAIN_SUFFIXES = [
  '.local',
  '.localhost',
  '.internal',
  '.lan',
  '.home',
  '.home.arpa',
  '.arpa',
  '.corp',
  '.localdomain',
  '.intranet',
  '.private',
]

const FQDN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,20}$/
const EMAIL_LOCAL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i
const HEX_RE = /^[0-9a-f]+$/i

function parseIPv4(raw: string): [number, number, number, number] | null {
  const parts = raw.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    if (part.length > 1 && part.startsWith('0')) return null
    const n = Number(part)
    if (n < 0 || n > 255) return null
    octets.push(n)
  }
  return [octets[0], octets[1], octets[2], octets[3]]
}

function isPublicIPv4(octets: [number, number, number, number]): boolean {
  const [a, b] = octets
  if (a === 0) return false // 0.0.0.0/8 unspecified / this network
  if (a === 10) return false // 10.0.0.0/8 RFC 1918
  if (a === 100 && b >= 64 && b <= 127) return false // 100.64.0.0/10 CGNAT
  if (a === 127) return false // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return false // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return false // 172.16.0.0/12 RFC 1918
  if (a === 192 && b === 168) return false // 192.168.0.0/16 RFC 1918
  if (a >= 224) return false // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return true
}

function expandIPv6(raw: string): number[] | null {
  let addr = raw.toLowerCase()
  const zoneIdx = addr.indexOf('%')
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx)

  // Handle IPv4-mapped suffix such as ::ffff:192.168.1.1
  const lastColon = addr.lastIndexOf(':')
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = parseIPv4(addr.slice(lastColon + 1))
    if (!v4) return null
    const hi = ((v4[0] << 8) | v4[1]).toString(16)
    const lo = ((v4[2] << 8) | v4[3]).toString(16)
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const halves = addr.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':') : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : []

  if (halves.length === 1 && left.length !== 8) return null
  if (halves.length === 2 && left.length + right.length >= 8) return null

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0
  const groups = [...left, ...Array<string>(missing).fill('0'), ...right]
  if (groups.length !== 8) return null

  const words: number[] = []
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null
    words.push(parseInt(g, 16))
  }
  return words
}

export function isPublicIP(raw: string | undefined | null): boolean {
  if (!raw) return false
  const v = raw.trim()
  if (!v) return false

  const v4 = parseIPv4(v)
  if (v4) return isPublicIPv4(v4)

  if (!v.includes(':')) return false
  const words = expandIPv6(v)
  if (!words) return false

  const isAllZero = words.every((w) => w === 0)
  if (isAllZero) return false // :: unspecified
  if (words.slice(0, 7).every((w) => w === 0) && words[7] === 1) return false // ::1 loopback

  // IPv4-mapped ::ffff:a.b.c.d
  if (
    words[0] === 0 &&
    words[1] === 0 &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0xffff
  ) {
    const v4Mapped: [number, number, number, number] = [
      (words[6] >> 8) & 0xff,
      words[6] & 0xff,
      (words[7] >> 8) & 0xff,
      words[7] & 0xff,
    ]
    return isPublicIPv4(v4Mapped)
  }

  const first = words[0]
  if ((first & 0xfe00) === 0xfc00) return false // fc00::/7 ULA private
  if ((first & 0xffc0) === 0xfe80) return false // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return false // ff00::/8 multicast
  return true
}

export function isReportableDomain(raw: string | undefined | null): boolean {
  if (!raw) return false
  const v = raw.trim().toLowerCase().replace(/\.+$/, '')
  if (!v || v.length > 253) return false
  if (parseIPv4(v) || v.includes(':')) return false
  if (!FQDN_RE.test(v)) return false
  if (INTERNAL_DOMAIN_SUFFIXES.some((suffix) => v.endsWith(suffix))) return false
  return true
}

export function isReportableUrl(raw: string | undefined | null): boolean {
  if (!raw) return false
  const v = raw.trim()
  if (!/^https?:\/\//i.test(v)) return false
  try {
    const parsed = new URL(v)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.replace(/^\[|\]$/g, '')
    return isPublicIP(host) || isReportableDomain(host)
  } catch {
    return false
  }
}

export function isReportableEmail(raw: string | undefined | null): boolean {
  if (!raw) return false
  const v = raw.trim().toLowerCase()
  const at = v.lastIndexOf('@')
  if (at <= 0 || at === v.length - 1 || v.indexOf('@') !== at) return false
  const local = v.slice(0, at)
  const domain = v.slice(at + 1)
  return EMAIL_LOCAL_RE.test(local) && isReportableDomain(domain)
}

function isHexHash(raw: string | undefined | null, length: number): boolean {
  if (!raw) return false
  const v = raw.trim()
  return v.length === length && HEX_RE.test(v)
}

/**
 * Extracts only externally reportable, non-private IOC candidates from an event
 * or alert side. Never extracts usernames, local/internal hostnames, private
 * IPs, MAC addresses, or ports so manual reporting starts from vetted signals.
 */
export function extractReportableIocs(side?: ReportableSide | null): ReportPrefillCandidate[] {
  if (!side) return []
  const candidates: ReportPrefillCandidate[] = []
  const seen = new Set<string>()

  const push = (type: ReportableIocType, raw?: string) => {
    const value = raw?.trim()
    if (!value) return
    const key = `${type}:${value.toLowerCase()}`
    if (seen.has(key)) return
    seen.add(key)
    candidates.push({ type, value })
  }

  if (isPublicIP(side.ip)) push('ip', side.ip)
  if (isReportableUrl(side.url)) push('url', side.url)
  if (isReportableDomain(side.domain)) push('domain', side.domain)
  if (isReportableEmail(side.emailAddress)) push('email-address', side.emailAddress)
  if (isHexHash(side.sha256, 64)) push('sha256', side.sha256)
  if (isHexHash(side.sha1, 40)) push('sha1', side.sha1)
  if (isHexHash(side.md5, 32)) push('md5', side.md5)

  return candidates
}

export function buildReportDescription(context?: ReportPrefillContext): string | undefined {
  if (!context) return undefined
  const parts: string[] = []
  if (context.alertName?.trim()) parts.push(`Alert: ${context.alertName.trim()}`)
  if (context.incidentName?.trim()) parts.push(`Incident: ${context.incidentName.trim()}`)
  if (context.technique?.trim()) parts.push(`Technique: ${context.technique.trim()}`)
  if (context.category?.trim()) parts.push(`Category: ${context.category.trim()}`)
  return parts.length ? parts.join(' · ') : undefined
}

/**
 * Builds an unsubmitted pre-fill payload for ThreatIntelReportPage.
 * Reputation is intentionally left undefined so the analyst must choose a
 * verdict explicitly before clicking submit.
 */
export function buildReportPrefill(
  primary?: ReportPrefillCandidate | null,
  context?: ReportPrefillContext,
  related: readonly ReportPrefillCandidate[] = [],
): ReportIocInput {
  const description = buildReportDescription(context)
  const associations: ReportAssociationInput[] = related
    .filter((r) => !primary || r.type !== primary.type || r.value.toLowerCase() !== primary.value.toLowerCase())
    .slice(0, 3)
    .map((r) => ({
      type: r.type,
      value: r.value,
      mode: 'association',
      visibleBy: ['public'],
    }))

  return {
    value: primary?.value ?? '',
    ...(primary ? { type: primary.type } : {}),
    ...(description ? { description } : {}),
    ...(associations.length ? { associations } : {}),
    visibleBy: ['public'],
  }
}

export function readReportPrefill(state: unknown): ReportIocInput | null {
  if (!state || typeof state !== 'object') return null
  const candidate = (state as ReportRouteState).reportPrefill
  if (!candidate || typeof candidate !== 'object' || typeof candidate.value !== 'string') {
    return null
  }
  return {
    ...candidate,
    tags: candidate.tags ? [...candidate.tags] : undefined,
    attributes: candidate.attributes ? { ...candidate.attributes } : undefined,
    associations: candidate.associations ? candidate.associations.map((a) => ({ ...a })) : undefined,
    correlate: candidate.correlate ? [...candidate.correlate] : undefined,
    visibleBy: candidate.visibleBy ? [...candidate.visibleBy] : ['public'],
  }
}
