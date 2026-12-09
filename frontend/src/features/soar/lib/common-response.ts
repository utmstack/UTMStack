import type { Alert } from '@/features/alerts/types/alert.types'
import type { Datasource } from '@/features/datasources/types/datasource.types'
import { templateFor } from '@/features/liveops/topics'
import type { Flow } from '../types/soar.types'

// Automatic trigger conditions are intentionally bypassed by the manual endpoint.
// A title match or the system flow convention only ranks the operator's choices.
export function responseRank(alert: Alert, flow: Flow) {
  if ((flow.conditions ?? []).some((c) => c.field === 'name' && c.operator === 'IS' && c.value === alert.name)) return 0
  if (flow.systemOwner && flow.relPath.startsWith(templateFor(alert) + '-')) return 1
  return 2
}

function platforms(agent: Datasource): string[] {
  const values = [agent.metadata?.os, agent.metadata?.osPlatform]
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.toLowerCase())
  const text = values.join(' ')
  if (/windows/.test(text)) values.push('windows')
  if (/darwin|macos|mac os/.test(text)) values.push('darwin', 'macos')
  if (/linux|ubuntu|debian|rhel|redhat|centos|fedora|suse|rocky|alma/.test(text)) values.push('linux')
  return values
}

export function eligibleAgents(flow: Flow, agents: Datasource[]) {
  const shells = Object.values(flow.nodes).filter((n) => n.executor === 'shell' && !n.agent)
  return agents.filter((agent) =>
    shells.every((n) => {
      const platform = n.platform?.toLowerCase()
      return !n.excludedAgents?.includes(agent.name) && (!platform || platforms(agent).includes(platform))
    }),
  )
}

export function missingInputs(flow: Flow, alert: Alert) {
  const fields = new Set<string>()
  for (const node of Object.values(flow.nodes)) {
    const body = [node.command, node.agent, JSON.stringify(node.params)].join(' ')
    for (const m of body.matchAll(/\$\(alert\.([\w.-]+)\)/g)) {
      let v: unknown = alert
      for (const key of m[1].split('.'))
        v = v && typeof v === 'object' && Object.hasOwn(v, key) ? (v as Record<string, unknown>)[key] : undefined
      if (v == null || v === '') fields.add(m[1])
    }
  }
  return [...fields]
}

export type ResponseField = 'adversary.ip' | 'adversary.user' | 'target.user'
