import { expect, it } from 'vitest'
import type { Alert } from '@/features/alerts/types/alert.types'
import { openingScenes } from './opening-scenes'

it('prioritizes evidence and shows distinct drawings even when several rules use one drawing', () => {
  const rows: Alert[] = [
    { id: 'generic', name: 'Unclassified detection', events: [{ id: 'g' }] },
    { id: 'sparse', technique: 'T1190' },
    { id: 'network', technique: 'T1071', events: [{ id: 'n' }] },
    { id: 'lateral', technique: 'T1021', events: [{ id: 'l' }] },
    { id: 'mail', name: 'Phishing', lastEvent: { id: 'm' } },
    { id: 'scan', name: 'Port scan' },
  ]
  expect(openingScenes(rows).map(a => a.id)).toEqual(['network', 'mail', 'generic', 'scan'])
  expect(rows[0].id).toBe('generic')
  expect(openingScenes([])).toEqual([])
  expect(openingScenes([rows[0]])).toEqual([rows[0]])
})
