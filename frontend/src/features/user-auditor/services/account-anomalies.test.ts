import { afterEach, expect, it, vi } from 'vitest'
import { alertsHttpService } from '@/features/alerts/services/alerts-http.service'
import type { Alert } from '@/features/alerts/types/alert.types'
import { activeAnomalyAccounts, anomalyHistoryPage, matchesAccount, type AnomalyAccount } from './account-anomalies'

const windows: AnomalyAccount = { id: 'ad', tenantId: 'tenant-a', source: 'windows', domain: 'SALES', samAccountName: 'lee', sid: 'S-1-5-21-123' }
const login: Alert = { id: 'alert', tenantId: windows.tenantId, dataType: 'wineventlog', adversary: { user: 'Lee', domain: 'sales' } }

afterEach(() => vi.restoreAllMocks())

it('attributes the profiled Windows login, with domain and SID evidence', () => {
  expect(matchesAccount(windows, login)).toBe(true)
  expect(matchesAccount(windows, { ...login, tenantId: 'tenant-b' })).toBe(false)
  expect(matchesAccount(windows, { ...login, adversary: { user: 'lee', domain: 'HR' } })).toBe(false)
  expect(matchesAccount(windows, { ...login, adversary: { user: 'SALES\\Lee' } })).toBe(true)
  expect(matchesAccount(windows, { ...login, adversary: { user: windows.sid } })).toBe(true)
  expect(matchesAccount(windows, { ...login, adversary: { user: 'Leena' }, target: login.adversary })).toBe(false)
  expect(matchesAccount(windows, { ...login, target: login.adversary, lastEvent: { log: { eventDataTargetUserSid: 'S-1-5-21-999' } } })).toBe(false)
})

it('scopes Linux logins to their machine and preserves case and numeric UID 0', () => {
  const linux: AnomalyAccount = { id: 'linux', tenantId: 'tenant-a', source: 'linux', username: 'root', uidNumber: 0, hostname: 'host-a', machineId: 'machine-a' }
  const alert: Alert = { ...login, dataType: 'linux', dataSource: 'host-a', adversary: { user: '0' } }
  expect(matchesAccount(linux, alert)).toBe(true)
  expect(matchesAccount(linux, { ...alert, dataSource: 'host-b' })).toBe(false)
  expect(matchesAccount(linux, { ...alert, lastEvent: { log: { machineId: 'machine-b' } } })).toBe(false)
  expect(matchesAccount(linux, { ...alert, adversary: { user: 'ROOT' } })).toBe(false)
})

it.each([
  ['azure', 'azure', 'Lee@example.com'],
  ['o365', 'o365', 'Lee@example.com'],
  ['gcp', 'google', 'Lee@example.com'],
  ['aws', 'aws', 'arn:aws:iam::123456789012:user/admins/Lee@example.com'],
] as const)('matches the complete %s principal and its detector data type', (source, dataType, user) => {
  const account: AnomalyAccount = { id: source, source, tenantId: login.tenantId!, username: 'lee@example.com' }
  expect(matchesAccount(account, { ...login, dataType, adversary: { user } })).toBe(true)
  expect(matchesAccount(account, { ...login, dataType, adversary: { user: 'someone-' + user } })).toBe(false)
  expect(matchesAccount(account, { ...login, dataType: 'linux', adversary: { user } })).toBe(false)
})

it('batches active lookups and removes a matched account before reading further pages', async () => {
  const other = { ...windows, id: 'second', sid: 'S-1-5-21-124', samAccountName: 'ann' }
  const list = vi.spyOn(alertsHttpService, 'list')
    .mockResolvedValueOnce({ data: Array(50).fill(login), total: 1000 })
    .mockResolvedValueOnce({ data: [{ ...login, adversary: { user: 'Ann', domain: 'sales' } }], total: 1 })
  const result = await activeAnomalyAccounts([windows, other], new AbortController().signal)
  expect(result).toEqual(['ad', 'second'])
  const first = list.mock.calls[0][0]
  expect(first.filters).toEqual(expect.arrayContaining([
    { field: 'name', operator: 'IS', value: 'User Behavior Anomaly' },
    { field: 'category', operator: 'IS', value: 'User Behavioral Profiling' },
    { field: 'parentId', operator: 'IS', value: '' },
    { field: 'status', operator: 'IS_ONE_OF', value: ['Open', 'In review', 'Automatic review'] },
    { field: 'tenantId', operator: 'IS_ONE_OF', value: ['tenant-a'] },
  ]))
  const next = list.mock.calls[1][0]
  expect(next.page).toBe(0)
  expect(next.filters.find(f => f.field === 'adversary.user')?.value).toContain('ann')
  expect(next.filters.find(f => f.field === 'adversary.user')?.value).not.toContain('lee')
})

it('finds an exact history match beyond a page of namesakes and keeps the next offset', async () => {
  const list = vi.spyOn(alertsHttpService, 'list')
    .mockResolvedValueOnce({ data: Array(25).fill({ ...login, adversary: { user: 'Leena', domain: 'sales' } }), total: 55 })
    .mockResolvedValueOnce({ data: [login], total: 55 })
  const result = await anomalyHistoryPage(windows, 0, new AbortController().signal)
  expect(result.alerts.map(a => a.id)).toEqual([login.id])
  expect(result.nextPage).toBe(2)
  expect(list.mock.calls.map(([params]) => params.page)).toEqual([0, 1])
  expect(list.mock.calls[0][0].filters.map(f => f.field)).not.toContain('status')
})
