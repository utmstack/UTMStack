import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { alertsHttpService } from '@/features/alerts/services/alerts-http.service'
import { useLiveOpsAlerts } from './useLiveOpsAlerts'
vi.mock('@/features/alerts/services/alerts-http.service', () => ({ alertsHttpService: { list: vi.fn() } }))
afterEach(() => vi.useRealTimers())
it('moves the time window on follow and holds a pinned alert while investigating', async () => {
  vi.useFakeTimers()
  vi.mocked(alertsHttpService.list).mockImplementation(async (req) => ({
    data: [{ id: req.to!.toISOString() }],
    total: 1,
  }))
  const hook = renderHook(({ follow }) => useLiveOpsAlerts(follow), { initialProps: { follow: true } })
  await act(async () => {})
  expect(vi.mocked(alertsHttpService.list).mock.calls[0][0].filters).toEqual([])
  const first = hook.result.current.alerts?.[0].id
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000)
  })
  expect(hook.result.current.alerts?.[0].id).not.toBe(first)
  hook.rerender({ follow: false })
  const pinned = hook.result.current.alerts?.[0].id
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000)
  })
  expect(hook.result.current.alerts?.[0].id).toBe(pinned)
  expect(alertsHttpService.list).toHaveBeenCalledTimes(2)
  hook.unmount()
})
