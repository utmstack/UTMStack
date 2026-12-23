import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { UpdateWindowPage } from './UpdateWindowPage'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  upsert: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

vi.mock('@/features/auth/services/auth.context', () => ({
  useAuth: () => ({ tenantId: 'ce66672c-e36d-4761-a8c8-90058fee1a24' }),
}))

vi.mock('../services/update-window-http.service', () => ({
  updateWindowHttpService: {
    list: mocks.list,
    upsert: mocks.upsert,
  },
}))

describe('UpdateWindowPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.list.mockResolvedValue([
      { id: 'win-mon', weekday: 0, startTime: 2, endTime: 4 },
    ])
    mocks.upsert.mockResolvedValue([
      { id: 'win-mon', weekday: 0, startTime: 3, endTime: 5 },
    ])
  })

  it('enables Save when editing hours on an already-enabled weekday and resets dirty when reverted', async () => {
    const { container } = render(<UpdateWindowPage />)

    const saveBtn = await screen.findByRole('button', { name: 'settings.updateWindowPage.save' })
    expect(saveBtn).toBeDisabled()

    const timeInputs = container.querySelectorAll<HTMLInputElement>('input[type="time"]')
    expect(timeInputs.length).toBe(14)

    // Edit Monday start time (already enabled) from 02:00 to 03:00
    fireEvent.change(timeInputs[0], { target: { value: '03:00' } })
    expect(saveBtn).toBeEnabled()

    // Revert back to 02:00 -> no unsaved changes left
    fireEvent.change(timeInputs[0], { target: { value: '02:00' } })
    expect(saveBtn).toBeDisabled()

    // Edit both start & end and save
    fireEvent.change(timeInputs[0], { target: { value: '03:00' } })
    fireEvent.change(timeInputs[1], { target: { value: '05:00' } })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(mocks.upsert).toHaveBeenCalledWith(
        [{ weekday: 0, startTime: 3, endTime: 5 }],
        'ce66672c-e36d-4761-a8c8-90058fee1a24',
      )
    })
  })
})
