import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { PropsWithChildren } from 'react'
import { expect, it, vi } from 'vitest'
import { alertsHttpService as svc } from '../services/alerts-http.service'
import type { Alert } from '../types/alert.types'
import { useAlertAssessment } from './use-alert-assessment'

vi.mock('@/features/auth/services/auth.context', () => ({
  useAuth: () => ({ tenantId: 'one', hasPermission: () => true }),
}))
vi.mock('../services/alerts-http.service', () => ({
  alertsHttpService: { ensureAssessment: vi.fn(), getById: vi.fn() },
}))

function setup(alert: Alert) {
  const client = new QueryClient()
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  return renderHook((row: Alert) => useAlertAssessment(row), { wrapper, initialProps: alert })
}

it('reads a saved historical assessment at its timestamp and leaves an existing model note alone', async () => {
  const row = { id: 'old', '@timestamp': '2020-01-01T12:00:00Z' }
  const assessed = { ...row, statusObservation: '[AI SOC Agent] Reviewed identity' }
  vi.mocked(svc.ensureAssessment).mockReset().mockResolvedValue({ status: 'ready' })
  vi.mocked(svc.getById).mockReset().mockResolvedValue(assessed)
  const hook = setup(row)
  await waitFor(() => expect(hook.result.current.data).toEqual(assessed))
  expect(svc.getById).toHaveBeenCalledWith(row.id, row['@timestamp'], expect.any(AbortSignal))
  hook.rerender({ ...assessed, id: 'other' })
  expect(svc.ensureAssessment).toHaveBeenCalledTimes(1)
})

it('stops waiting when the drawer changes to another alert and skips polling when AI is disabled', async () => {
  vi.useFakeTimers()
  vi.mocked(svc.getById).mockReset()
  vi.mocked(svc.ensureAssessment).mockReset().mockResolvedValueOnce({ status: 'queued' }).mockResolvedValue({ status: 'disabled' })
  try {
    const hook = setup({ id: 'first' })
    await act(async () => {})
    hook.rerender({ id: 'second' })
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000) })
    expect(vi.mocked(svc.ensureAssessment).mock.calls[0][2].aborted).toBe(true)
    expect(svc.getById).not.toHaveBeenCalled()
    expect(hook.result.current.data).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})
