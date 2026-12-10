import { alertsHttpService } from '@/features/alerts/services/alerts-http.service'
import { STATUS_VALUE, type Alert, type FilterType } from '@/features/alerts/types/alert.types'
import type { ADUser, ADUserSource } from '../types/ad-user.types'

const loginType: Record<ADUserSource, string> = {
  windows: 'wineventlog', linux: 'linux', azure: 'azure', o365: 'o365', aws: 'aws', gcp: 'google',
}

export type AnomalyHistoryEntry = Pick<Alert, 'id' | 'name' | '@timestamp' | 'description' | 'status'>

const openStatuses = [STATUS_VALUE.open, STATUS_VALUE.in_review, STATUS_VALUE.auto]

export type AnomalyAccount = Pick<ADUser, 'id' | 'tenantId' | 'source' | 'sid' | 'samAccountName' | 'domain' |
  'username' | 'machineId' | 'uidNumber' | 'hostname'>

export function anomalyAccount(u: ADUser): AnomalyAccount {
  const { id, tenantId, source, sid, samAccountName, domain, username, machineId, uidNumber, hostname } = u
  return { id, tenantId, source, sid, samAccountName, domain, username, machineId, uidNumber, hostname }
}

function loginNames(u: AnomalyAccount): string[] {
  if (u.source === 'windows') return [u.samAccountName, u.sid].filter((v): v is string => !!v)
  const names = u.username ? [u.username] : []
  if (u.source === 'linux' && u.uidNumber != null) names.push(String(u.uidNumber))
  return names
}

// The behavioral detector profiles event.origin.user and writes it to adversary.user.
// An identity alias can span accounts and is never evidence about which login raised an alert.
export function matchesAccount(u: AnomalyAccount, a: Alert): boolean {
  const actor = a.adversary?.user?.trim()
  if (!actor || a.tenantId !== u.tenantId || a.dataType !== loginType[u.source]) return false
  if (u.source === 'linux') {
    const machine = a.lastEvent?.log?.machineId
    const sameMachine = machine && u.machineId ? machine === u.machineId : !!u.hostname && a.dataSource === u.hostname
    return !!sameMachine && loginNames(u).includes(actor)
  }
  const folded = actor.toLowerCase()
  if (u.source === 'windows') {
    if (u.sid && folded === u.sid.toLowerCase()) return true
    const name = u.samAccountName?.toLowerCase()
    if (!name) return false
    const domain = u.domain?.toLowerCase() ?? ''
    const qualified = !!domain && folded === domain + '\\' + name
    if (!qualified && folded !== name) return false
    // Windows 4624 records carry the logon SID. It distinguishes a deleted account
    // from another account subsequently created with the same name in that domain.
    const log = a.lastEvent?.log
    const sid = log?.eventDataTargetUserSid || log?.eventDataTargetSid
    if (sid && u.sid && /^S-\d-/i.test(u.sid) && a.target?.user?.toLowerCase() === folded) {
      return String(sid).toLowerCase() === u.sid.toLowerCase()
    }
    return qualified || (a.adversary?.domain?.toLowerCase() ?? '') === domain
  }
  // Cloud inventory stores lower-case principals. CloudTrail commonly records
  // the full IAM user ARN as the actor and the inventory keeps its user name.
  const iamUser = u.source === 'aws' && /^arn:[^:]+:iam::\d{12}:user\/(?:[^/]+\/)*([^/]+)$/i.exec(actor)
  return (iamUser ? iamUser[1].toLowerCase() : folded) === u.username?.toLowerCase()
}

function candidateFilters(accounts: AnomalyAccount[], activeOnly: boolean): FilterType[] {
  const distinct = (values: string[]) => [...new Set(values)]
  const filters: FilterType[] = [
    { field: 'name', operator: 'IS', value: 'User Behavior Anomaly' },
    { field: 'category', operator: 'IS', value: 'User Behavioral Profiling' },
    { field: 'parentId', operator: 'IS', value: '' },
    { field: 'tenantId', operator: 'IS_ONE_OF', value: distinct(accounts.map(u => u.tenantId)) },
    { field: 'dataType', operator: 'IS_ONE_OF', value: distinct(accounts.map(u => loginType[u.source])) },
    {
      field: 'adversary.user',
      operator: accounts.every(u => u.source === 'linux') ? 'IS_ONE_OF' : 'CONTAIN_ONE_OF',
      value: distinct(accounts.flatMap(loginNames)),
    },
  ]
  if (accounts.every(u => u.source === 'linux' && u.hostname && !u.machineId)) {
    filters.push({ field: 'dataSource', operator: 'IS_ONE_OF', value: distinct(accounts.map(u => u.hostname!)) })
  }
  if (activeOnly) filters.push({ field: 'status', operator: 'IS_ONE_OF', value: openStatuses })
  return filters
}

export async function activeAnomalyAccounts(accounts: AnomalyAccount[], signal: AbortSignal): Promise<string[]> {
  let pending = accounts.filter(u => u.tenantId && loginNames(u).length)
  const found: string[] = []
  let page = 0
  const size = 50
  while (pending.length) {
    const { data, total } = await alertsHttpService.list({ filters: candidateFilters(pending, true), page, size, signal })
    const remaining: AnomalyAccount[] = []
    for (const account of pending) {
      if (data.some(alert => matchesAccount(account, alert))) found.push(account.id)
      else remaining.push(account)
    }
    if (!data.length || (page + 1) * size >= total) break
    // Once a noisy account is marked, stop fetching its alerts to find the others.
    page = remaining.length === pending.length ? page + 1 : 0
    pending = remaining
  }
  return found
}

export async function anomalyHistoryPage(account: AnomalyAccount, page: number, signal: AbortSignal) {
  if (!account.tenantId || !loginNames(account).length) return { alerts: [], nextPage: undefined }
  const filters = candidateFilters([account], false)
  const size = 25
  // The store's case-insensitive filter finds candidates. Skip a page of namesakes
  // so the first history entry shown is actually about the selected account.
  for (let current = page; ; current++) {
    const { data, total } = await alertsHttpService.list({ filters, page: current, size, signal })
    const alerts: AnomalyHistoryEntry[] = data.filter(a => matchesAccount(account, a))
      .map(({ id, name, '@timestamp': timestamp, description, status }) => ({
        id, name, '@timestamp': timestamp, description, status,
      }))
    const nextPage = data.length > 0 && (current + 1) * size < total ? current + 1 : undefined
    if (alerts.length || nextPage === undefined) return { alerts, nextPage }
  }
}
