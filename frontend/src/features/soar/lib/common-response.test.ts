import { expect, it } from 'vitest'
import { eligibleAgents, missingInputs, responseRank } from './common-response'
import type { Flow } from '../types/soar.types'
import type { Datasource } from '@/features/datasources/types/datasource.types'

const flow: Flow = {
  name: 'Host response',
  relPath: 'iocMatch-windows-host-block-ip.yaml',
  conditions: [],
  systemOwner: true,
  active: false,
  description: '',
  roots: ['start'],
  nodes: {
    start: { kind: 'executor', executor: 'shell', platform: 'windows', command: 'example $(alert.adversary.ip)' },
  },
}
it('ranks a feed alert independently of dataType, with exact rule names first', () => {
  const a = { id: 'a', dataType: 'o365', name: 'Known Malicious IP Detected' }
  expect(responseRank(a, flow)).toBe(1)
  expect(responseRank(a, { ...flow, conditions: [{ field: 'name', operator: 'IS', value: a.name }] })).toBe(0)
})
it('requires each input the selected flow reads from the alert', () => {
  expect(missingInputs(flow, { id: 'a' })).toEqual(['adversary.ip'])
  expect(missingInputs(flow, { id: 'a', adversary: { ip: '192.0.2.2' } })).toEqual([])
})
it('matches the enrolled OS and the node’s exclusions independently of host names', () => {
  const agents: Datasource[] = [
    { id: '1', name: 'db1', metadata: { os: 'windows' } },
    { id: '2', name: 'windows-test', metadata: { os: 'linux', osPlatform: 'ubuntu' } },
  ]
  expect(eligibleAgents(flow, agents).map((a) => a.name)).toEqual(['db1'])
  expect(
    eligibleAgents({ ...flow, nodes: { start: { ...flow.nodes.start, excludedAgents: ['db1'] } } }, agents),
  ).toEqual([])
})
