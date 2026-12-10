import type { Integration } from '@/features/integrations/types'

// What the release ships for each log data type, read from definitions/:
//   filter    — a parsing filter in definitions/filters lists the data type,
//   rules     — correlation rules in definitions/rules list it,
//   dashboard — a dashboard in definitions/dashboards filters on it.
// integrationLevel.test.ts re-reads definitions/ and fails when this table
// drifts, so a new filter, rule set or dashboard has to be recorded here.
export interface ShippedContent {
  filter: boolean
  rules: number
  dashboard: boolean
}

export const SHIPPED_CONTENT: Record<string, ShippedContent> = {
  aws: { filter: true, rules: 81, dashboard: true },
  azure: { filter: true, rules: 40, dashboard: true },
  'antivirus-bitdefender-gz': { filter: true, rules: 21, dashboard: false },
  'antivirus-esmc-eset': { filter: true, rules: 14, dashboard: true },
  'antivirus-kaspersky': { filter: true, rules: 19, dashboard: false },
  'antivirus-sentinel-one': { filter: true, rules: 19, dashboard: false },
  'cisco-switch': { filter: true, rules: 3, dashboard: false },
  crowdstrike: { filter: true, rules: 17, dashboard: false },
  'deceptive-bytes': { filter: true, rules: 16, dashboard: false },
  'firewall-cisco-asa': { filter: true, rules: 3, dashboard: false },
  'firewall-cisco-firepower': { filter: true, rules: 5, dashboard: false },
  'firewall-fortigate-traffic': { filter: true, rules: 7, dashboard: true },
  'firewall-fortiweb': { filter: true, rules: 10, dashboard: false },
  'firewall-meraki': { filter: true, rules: 7, dashboard: false },
  'firewall-mikrotik': { filter: true, rules: 6, dashboard: false },
  'firewall-paloalto': { filter: true, rules: 11, dashboard: true },
  'firewall-pfsense': { filter: true, rules: 3, dashboard: true },
  'firewall-sonicwall': { filter: true, rules: 7, dashboard: false },
  'firewall-sophos-xg': { filter: true, rules: 9, dashboard: false },
  generic: { filter: true, rules: 1, dashboard: false },
  github: { filter: true, rules: 13, dashboard: false },
  google: { filter: true, rules: 43, dashboard: true },
  'ibm-aix': { filter: true, rules: 10, dashboard: true },
  'ibm-as400': { filter: true, rules: 8, dashboard: false },
  'json-input': { filter: true, rules: 10, dashboard: false },
  linux: { filter: true, rules: 70, dashboard: true },
  macos: { filter: true, rules: 35, dashboard: true },
  netflow: { filter: true, rules: 12, dashboard: true },
  o365: { filter: true, rules: 73, dashboard: true },
  'o365-graph': { filter: true, rules: 20, dashboard: false },
  'sophos-central': { filter: true, rules: 20, dashboard: false },
  suricata: { filter: true, rules: 35, dashboard: false },
  syslog: { filter: true, rules: 3, dashboard: false },
  utmstack: { filter: true, rules: 0, dashboard: true },
  'vmware-esxi': { filter: true, rules: 14, dashboard: false },
  wineventlog: { filter: true, rules: 56, dashboard: true },
}

export type IntegrationLevel = 'advanced' | 'basic'

/**
 * Advanced: the integration's own data type has a dedicated parsing filter and
 * correlation rules. Basic: data storage with parsing by a shared standard
 * (syslog RFC 3164/5424, CEF, LEEF, JSON, Windows events, journald, cloud
 * log formats) and threat intelligence matching, without its own rules.
 *
 * The generic channels (syslog, json-input) do ship a few rules of their own,
 * but they are written for any sender, so a technology that only rides one of
 * them stays Basic. That is why technology cards are Basic by construction
 * and only catalog integrations are looked up here.
 */
export function integrationLevel(i: Pick<Integration, 'dataType' | 'systemOwner' | 'guideOnly'>): IntegrationLevel {
  if (i.guideOnly || i.systemOwner === false) return 'basic'
  const shipped = i.dataType ? SHIPPED_CONTENT[i.dataType] : undefined
  return shipped && shipped.filter && shipped.rules > 0 ? 'advanced' : 'basic'
}

export function shippedContentFor(dataType?: string): ShippedContent | undefined {
  return dataType ? SHIPPED_CONTENT[dataType] : undefined
}
