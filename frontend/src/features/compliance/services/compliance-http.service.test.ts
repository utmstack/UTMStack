import { beforeEach, describe, expect, it, vi } from 'vitest'
import { complianceService } from './compliance-http.service'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('@/shared/lib/api-client', () => ({
  ApiError: class extends Error {},
  createApiClient: () => ({ get }),
}))

describe('compliance evidence downloads', () => {
  const filename = '0123456789abcdef0123456789abcdef-fedcba9876543210fedcba9876543210.enc'
  beforeEach(() => { get.mockReset() })

  it('loads stored evidence through the authenticated file endpoint', async () => {
    const blob = new Blob(['evidence'])
    get.mockResolvedValue(blob)
    for (const base of ['/api/v1/file/', '/file/', window.location.origin + '/api/v1/file/']) {
      expect(await complianceService.fetchFile(base + filename)).toBe(blob)
      expect(get).toHaveBeenLastCalledWith('/file/' + filename, { responseType: 'blob' })
    }
  })

  it('rejects unrelated references before requesting a file', async () => {
    for (const url of ['https://example.invalid/api/v1/file/' + filename, '/compliance/reports', '/file/']) {
      await expect(complianceService.fetchFile(url)).rejects.toThrow()
    }
    expect(get).not.toHaveBeenCalled()
  })
})
