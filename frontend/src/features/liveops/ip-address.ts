import ipaddr from 'ipaddr.js'

// Use only IP literals. The parser also accepts abbreviated/octal IPv4 and interface zones.
export function parseAlertIp(value?: string) {
  if (!value || value.includes('%')) return
  if (value.includes(':')) {
    if (!ipaddr.IPv6.isValid(value)) return
    const embedded = value.slice(value.lastIndexOf(':') + 1)
    if (embedded.includes('.') && !ipaddr.IPv4.isValidFourPartDecimal(embedded)) return
    return ipaddr.IPv6.parse(value)
  }
  if (ipaddr.IPv4.isValidFourPartDecimal(value)) return ipaddr.IPv4.parse(value)
}

export function addressKey(value?: string) {
  const ip = parseAlertIp(value)
  if (ip instanceof ipaddr.IPv6 && ip.isIPv4MappedAddress()) return ip.toIPv4Address().toString()
  return ip?.toNormalizedString()
}

// IANA IPv4/IPv6 special-purpose registries. Only globally reachable unicast is eligible for TI.
const globalV6Exceptions = [
  '2001:1::1/128',
  '2001:1::2/128',
  '2001:1::3/128',
  '2001:3::/32',
  '2001:4:112::/48',
  '2001:20::/28',
  '2001:30::/28',
].map((block) => ipaddr.IPv6.parseCIDR(block))
const excludedV6 = ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'].map((block) => ipaddr.IPv6.parseCIDR(block))
const globalUnicast = ipaddr.IPv6.parseCIDR('2000::/3')
const nat64 = ipaddr.IPv6.parseCIDR('64:ff9b::/96')

export function isPublicAlertIp(value?: string): boolean {
  const ip = parseAlertIp(value)
  if (!ip) return false
  if (ip instanceof ipaddr.IPv4) {
    return ['unicast', 'as112', 'amt'].includes(ip.range()) || value === '192.0.0.9' || value === '192.0.0.10'
  }
  if (ip.isIPv4MappedAddress()) return isPublicAlertIp(ip.toIPv4Address().toString())
  if (ip.match(nat64)) return isPublicAlertIp(ip.toByteArray().slice(-4).join('.'))
  return (
    globalV6Exceptions.some((cidr) => ip.match(cidr)) ||
    (ip.match(globalUnicast) && !excludedV6.some((cidr) => ip.match(cidr)))
  )
}

export function canBlockAlertIp(value?: string) {
  const ip = parseAlertIp(value)
  return !!ip && (isPublicAlertIp(value) || ['private', 'uniqueLocal', 'carrierGradeNat'].includes(ip.range()))
}
