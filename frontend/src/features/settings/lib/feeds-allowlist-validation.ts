// Client-side mirror of the backend's feeds allowlist validation
// (backend/modules/threatintel/domain/allowlist.go), so an invalid entry is
// caught before the PUT. The backend re-validates and is the source of truth.

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const NUMERIC_LABEL = /^\d+$/

export interface AllowlistValidation {
  ok: boolean
  /** First invalid entry, for the error message. */
  invalid?: string
}

function isIpv6(value: string): boolean {
  return (
    value.includes(':') &&
    value.split(':').length >= 3 &&
    value.split('.').length === 1
  )
}

function validateEntry(raw: string): boolean {
  const entry = raw.trim()
  if (!entry) return false
  if (entry.includes('/')) {
    const slash = entry.indexOf('/')
    if (slash <= 0 || slash !== entry.lastIndexOf('/') || slash === entry.length - 1) {
      return false
    }
    const ipPart = entry.slice(0, slash)
    const prefix = Number(entry.slice(slash + 1))
    if (!Number.isInteger(prefix) || entry.slice(slash + 1) !== String(prefix)) return false
    if (IPV4.test(ipPart)) return prefix >= 0 && prefix <= 32
    if (ipPart.includes(':')) return prefix >= 0 && prefix <= 128
    return false
  }
  if (IPV4.test(entry)) return true
  if (entry.includes(':')) return isIpv6(entry)
  const d = entry.toLowerCase().replace(/\.$/, '')
  const wildcard = d.startsWith('*.')
  const host = d.replace(/^\*\./, '')
  if (!host || host.length > 253) return false
  if (wildcard && !host.includes('.')) return false
  const labels = host.split('.')
  if (labels.some((l) => !DOMAIN_LABEL.test(l))) return false
  return !labels.every((l) => NUMERIC_LABEL.test(l))
}

/** Validates a comma/newline-separated list of IPs, CIDRs, domains, wildcards. */
export function validateFeedsAllowlist(value: string): AllowlistValidation {
  for (const token of value.split(/[,\n\r]/)) {
    if (!token.trim()) continue
    if (!validateEntry(token)) return { ok: false, invalid: token.trim() }
  }
  return { ok: true }
}
