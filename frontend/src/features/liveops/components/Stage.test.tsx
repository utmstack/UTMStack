import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Alert, AlertEventItem } from '@/features/alerts/types/alert.types'
import { buildScene } from '../model'
import { Stage } from './Stage'

vi.mock('@/app/providers', () => ({ useThemeContext: () => ({ theme: 'dark' }) }))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => [key, values?.minutes].filter(Boolean).join(' '),
  }),
}))
afterEach(() => vi.useRealTimers())

function stage(alert: Alert) {
  const select = vi.fn()
  const end = vi.fn()
  const scene = buildScene(alert, (k) => k)
  const props = {
    alert,
    scene,
    area: { top: 0, bottom: 0, left: 0, right: 0 },
    onSelectParty: select,
    onEnded: end,
  }
  return { select, end, scene, element: <Stage key={alert.id} {...props} /> }
}

const pair = { origin: { host: 'workstation' }, target: { ip: '192.0.2.22' } }
const scan = {
  id: 'scan',
  name: 'Port scan',
  events: [22, 80, 22].map((port, i) => ({ ...pair, id: String(i), target: { ...pair.target, port } })),
}

it('keeps the radar moving inside a stationary alert card and draws the evidence links one by one', () => {
  vi.useFakeTimers()
  const lastEvent = {
    action: 'execve',
    actionResult: 'success',
    origin: { host: 'test', process: 'service', command: 'status', path: '/' },
  }
  const radar = stage({
    id: 'system',
    name: 'System Linux: System Shutdown or Reboot Command Executed',
    lastEvent,
  })
  const { container, rerender } = render(radar.element)
  const drawing = () => container.querySelector('.story-evidence')!
  const sweep = () => drawing().querySelector('path[transform^="rotate"]')?.getAttribute('transform')
  const first = sweep()
  expect(first).toBe('rotate(0)')
  expect(drawing()).not.toHaveClass('lo-scene')
  expect(drawing().getAttribute('style')).toBeNull()
  act(() => vi.advanceTimersByTime(600))
  expect(sweep()).not.toBe(first)
  const boot = stage({
    id: 'boot',
    name: 'RHEL Boot Loader Attack Detection',
    category: 'Defense Evasion',
    lastEvent,
  })
  rerender(boot.element)
  const offsets = () =>
    [...drawing().querySelectorAll('path[d^="M390 235H440"]')].map((p) =>
      Number(p.getAttribute('stroke-dashoffset')),
    )
  expect(offsets()).toEqual([1, 1, 1])
  act(() => vi.advanceTimersByTime(1400))
  const [firstLink, secondLink, thirdLink] = offsets()
  expect(firstLink).toBe(0)
  expect(secondLink).toBeGreaterThan(0)
  expect(secondLink).toBeLessThan(1)
  expect(thirdLink).toBe(1)
  act(() => vi.advanceTimersByTime(1500))
  expect(offsets()).toEqual([0, 0, 0])
})

it('keeps animated evidence alongside the new details and preserves the replay interval across alert changes', () => {
  vi.useFakeTimers()
  const a = stage(scan)
  const { container, rerender } = render(a.element)
  expect(container.querySelectorAll('.story-ports span')).toHaveLength(2)
  expect(container.querySelector('.story-evidence path[transform^="rotate"]')).toBeInTheDocument()
  fireEvent.click(container.querySelector('.story-scan-target')!)
  expect(a.select).toHaveBeenCalledWith(a.scene.observations[0].target)
  act(() => vi.advanceTimersByTime(500))
  const b = stage({
    id: 'dns',
    name: 'DNS Query to Out-of-Band Interaction Domain',
    technique: 'T1190',
    events: [{ ...pair, protocol: 'dns', target: { ...pair.target, domain: 'callback.example' } }],
  })
  rerender(b.element)
  expect(container.querySelectorAll('.story-hop')).toHaveLength(3)
  expect(container.querySelector('.story-evidence')).toBeInTheDocument()
  expect(container.querySelector('.story-route')).toHaveTextContent('callback.example')
  expect(container.querySelector('.story-ports')).toBeNull()
  act(() => vi.advanceTimersByTime(b.scene.duration + 1499))
  expect(a.end).not.toHaveBeenCalled()
  expect(b.end).not.toHaveBeenCalled()
  act(() => vi.advanceTimersByTime(17))
  expect(b.end).toHaveBeenCalledTimes(1)
})

it('links valid, timed observations for one user and keeps each sign-in selectable', () => {
  vi.useFakeTimers()
  const point = (city: string, longitude: number, timestamp: string, user: string) => ({
    timestamp,
    origin: { user, host: city, geolocation: { latitude: 35, longitude, city } },
    actionResult: 'success',
  })
  const events = [
    point('East', -179, '2026-12-08 09:38:00', 'sam'),
    point('Other', 20, '2026-12-08 09:15:00', 'lee'),
    point('West', 179, '2026-12-08 09:00:00', 'sam'),
  ]
  const alert = { id: 'travel', name: 'Impossible travel', events, dataSource: 'identity' }
  const a = stage(alert)
  const { container, rerender } = render(a.element)
  expect(container.querySelector('[data-observation-link]')?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
  expect(screen.getByText('liveOps.diagram.travel 38')).toBeInTheDocument()
  expect(container.querySelectorAll('.story-travel-facts g[opacity]')).toHaveLength(
    Math.min(a.scene.evidence.length, 3),
  )
  const fact = container.querySelector('.story-travel-facts g[opacity]')
  expect(fact).toHaveAttribute('opacity', '0')
  act(() => vi.advanceTimersByTime(760))
  expect(fact).toHaveAttribute('opacity', '1')
  fireEvent.click(container.querySelector('.story-stops button')!)
  expect(a.select).toHaveBeenCalledWith(a.scene.observations[2].origin)
  fireEvent.click(screen.getByRole('button', { name: 'liveOps.diagram.inspect' }))
  expect(a.select).toHaveBeenCalledWith(a.scene.observations[0].origin)
  rerender(stage({ ...alert, events: events.slice(0, 2) }).element)
  expect(container.querySelector('.story-map')).toBeNull()
  expect(container.querySelector('.story-evidence')).toBeInTheDocument()
})

it('displays the mail envelope sender when the mailbox owner occupies both event sides', () => {
  const user = 'recipient@example.org'
  const sender = 'sender@example.org'
  const a = stage({
    id: 'mail',
    name: 'Phishing',
    dataSource: 'Mail',
    adversary: { user: sender },
    lastEvent: {
      origin: { user },
      target: { user },
      log: { P1Sender: sender, Recipients: [user], DeliveryAction: 'Blocked' },
    },
  })
  render(a.element)
  fireEvent.click(document.querySelector('.story-hop button')!)
  expect(a.select).toHaveBeenCalledWith(a.scene.adversary)
  expect(document.querySelector('.story-route')).toHaveTextContent(user)
})

it('only branches from a recorded process parent on the same endpoint', () => {
  const process = (host: string, parent: string, child: string) => ({
    origin: { host },
    log: { data: { ParentImage: parent, Image: child } },
  })
  const a = stage({
    id: 'process',
    technique: 'T1204',
    events: [
      process('pc', 'parent', 'child1'),
      process('pc', 'parent', 'child2'),
      process('elsewhere', 'parent', 'foreign'),
      process('pc', 'other', 'unrelated'),
    ],
  })
  const { container } = render(a.element)
  const names = [...container.querySelectorAll('.story-leaves strong')].map((el) => el.textContent)
  expect(names).toEqual(['child1', 'child2'])
})

it('keeps one marker per recorded event and falls back when timing is missing', () => {
  const first: AlertEventItem = { ...pair, id: 'a', actionResult: 'failure', timestamp: '2026-01-03 01:00:00' }
  const last = { ...first, id: 'b', actionResult: 'success', timestamp: '2026-01-03 01:01:00' }
  const alert = { id: 'a', name: 'Password spray', lastEvent: last, events: [first, last] }
  const { container, rerender } = render(stage(alert).element)
  expect(container.querySelectorAll('.story-strip i')).toHaveLength(2)
  expect(container.querySelector('.story-strip i')?.getAttribute('data-result')).toBe('failure')
  const outbound = { ...alert, technique: 'T1071', name: 'Outbound connections', dataSource: 'sensor' }
  rerender(stage(outbound).element)
  expect(container.querySelectorAll('[data-family="beacon"] .story-strip i')).toHaveLength(2)
  rerender(stage({ ...outbound, events: [{ ...first, timestamp: undefined }, last] }).element)
  expect(container.querySelector('.story-evidence')).toBeInTheDocument()
})
