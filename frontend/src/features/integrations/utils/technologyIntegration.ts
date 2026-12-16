import type { TFunction } from 'i18next'
import type {
  DeployKind,
  Integration,
  Status,
  TechnologyChannel,
  TechnologyEntry,
} from '@/features/integrations/types'

interface ChannelMeta {
  /** Data type the logs are stored under. */
  dataType: string
  ingestType: 'forwarder' | 'agent' | 'plugin'
  kind: DeployKind
  /** Field that tells one sender apart from the others on a shared channel. */
  logFilterField?: Integration['logFilterField']
  /** The built-in integration that does the collecting (cloud channels). */
  cloudModule?: string
}

export const CHANNEL_META: Record<TechnologyChannel, ChannelMeta> = {
  syslog: { dataType: 'syslog', ingestType: 'forwarder', kind: 'other', logFilterField: 'dataSource' },
  'json-tcp': { dataType: 'json-input', ingestType: 'forwarder', kind: 'other', logFilterField: 'dataSource' },
  'application-json': { dataType: 'json-input', ingestType: 'forwarder', kind: 'other' },
  netflow: { dataType: 'netflow', ingestType: 'forwarder', kind: 'other', logFilterField: 'log.exporter' },
  'windows-agent': { dataType: 'wineventlog', ingestType: 'agent', kind: 'agents & syslog' },
  'linux-agent': { dataType: 'linux', ingestType: 'agent', kind: 'agents & syslog' },
  aws: { dataType: 'aws', ingestType: 'plugin', kind: 'cloud', cloudModule: 'AWS_IAM_USER' },
  azure: { dataType: 'azure', ingestType: 'plugin', kind: 'cloud', cloudModule: 'AZURE' },
  gcp: { dataType: 'google', ingestType: 'plugin', kind: 'cloud', cloudModule: 'GCP' },
}

// Cloud services of the three providers, Windows events and Linux services wear the platform's
// mark when they have no logo of their own.
const CHANNEL_LOGO: Partial<Record<TechnologyChannel, { logo: string; logoDark?: string }>> = {
  'windows-agent': { logo: '/integrations/windows.svg' },
  'linux-agent': { logo: '/integrations/linux.png', logoDark: '/integrations/linux-dark.png' },
  aws: { logo: '/integrations/aws.png', logoDark: '/integrations/aws-dark.png' },
  azure: { logo: '/integrations/azure.svg' },
  gcp: { logo: '/integrations/gcp.svg' },
}

// Products from a vendor whose mark the catalog already carries wear it when
// they have no logo of their own. Matched on the start of the vendor name, so
// "Red Hat (SSSD project)" and "Cisco Duo" find their vendor.
const VENDOR_LOGO: { vendor: string; logo: string; logoDark?: string }[] = [
  { vendor: 'crowdstrike', logo: '/integrations/crowdstrike.svg' },
  { vendor: 'eset', logo: '/integrations/eset.svg' },
  { vendor: 'oracle', logo: '/integrations/oracle.svg' },
  { vendor: 'cisco', logo: '/integrations/technologies/cisco.svg' },
  { vendor: 'redhat', logo: '/integrations/technologies/redhat.svg', logoDark: '/integrations/technologies/redhat-dark.svg' },
  { vendor: 'broadcom', logo: '/integrations/technologies/broadcom.svg' },
  { vendor: 'hashicorp', logo: '/integrations/technologies/hashicorp.svg', logoDark: '/integrations/technologies/hashicorp-dark.svg' },
  { vendor: 'datadog', logo: '/integrations/technologies/datadog.svg' },
  { vendor: 'kubernetes', logo: '/integrations/technologies/kubernetes.svg' },
  { vendor: 'progress', logo: '/integrations/technologies/progress.svg' },
]

function vendorLogo(vendor?: string) {
  const key = (vendor ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return key ? VENDOR_LOGO.find((v) => key.startsWith(v.vendor)) : undefined
}

const MONOGRAM_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0d9488', '#0891b2', '#4f46e5']

function hash(text: string): number {
  let h = 0
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0
  return h
}

/** Initials on a colored tile, as an inline SVG image, for products without a logo. */
export function monogramLogo(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean)
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2)).toUpperCase()
  const color = MONOGRAM_COLORS[hash(name) % MONOGRAM_COLORS.length]
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">` +
    `<rect width="96" height="96" rx="20" fill="${color}"/>` +
    `<text x="48" y="50" dy=".35em" text-anchor="middle" font-family="Inter,Arial,sans-serif" font-size="38" font-weight="600" fill="#fff">${initials}</text>` +
    `</svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

/** A technology card, shaped like a catalog integration so the grid treats it the same.
 *  `id` is the backend catalog row id, `status` the live configured state. */
export function technologyToIntegration(tech: TechnologyEntry, t: TFunction, id: string, status: Status = 'available'): Integration {
  const meta = CHANNEL_META[tech.channel]
  const fallback = vendorLogo(tech.vendor) ?? CHANNEL_LOGO[tech.channel]
  const logo = tech.logo ? `/integrations/technologies/${tech.logo}` : fallback?.logo ?? monogramLogo(tech.name)
  const logoDark = tech.logo
    ? tech.logoDark && `/integrations/technologies/${tech.logoDark}`
    : fallback?.logoDark

  return {
    id,
    name: tech.name,
    dataType: meta.dataType,
    ingestType: meta.ingestType,
    kind: meta.kind,
    status,
    description: t(`integrations.technology.description.${tech.channel}`, {
      name: tech.name,
      format: t(`integrations.technology.format.${tech.format}`),
    }),
    category: tech.category,
    logo,
    logoDark,
    systemOwner: true,
    technology: tech,
    logFilterField: meta.logFilterField,
    aliases: [tech.vendor],
  }
}
