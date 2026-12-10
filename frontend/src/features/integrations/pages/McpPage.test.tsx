import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { McpPage } from './McpPage'

const mocks = vi.hoisted(() => ({ edition: 'community', health: vi.fn() }))
vi.mock('@/features/billing', () => ({ useBilling: () => ({ license: { edition: mocks.edition } }) }))
vi.mock('@/shared/lib/api-client', () => ({ createApiClient: () => ({ get: mocks.health }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe('MCP onboarding', () => {
  beforeEach(() => { mocks.edition = 'community'; mocks.health.mockReset() })
  it('opens the client selected on the card and uses a session token on Community', async () => {
    mocks.health.mockResolvedValue({ enabled: true })
    render(<MemoryRouter initialEntries={['/mcp?client=Codex']}><McpPage /></MemoryRouter>)
    expect(screen.getByLabelText('integrations.ai.client')).toHaveValue('Codex')
    expect(screen.getByLabelText('integrations.ai.auth')).toHaveValue('token')
    expect(screen.queryByRole('option', { name: 'integrations.ai.key' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'integrations.ai.check' }))
    expect(await screen.findByText('integrations.ai.ready')).toBeInTheDocument()
    expect(mocks.health).toHaveBeenCalledWith('/mcp/health')
  })

  it('offers Enterprise API keys alongside access tokens and reports an unavailable server', async () => {
    mocks.edition = 'enterprise'
    mocks.health.mockRejectedValue(new Error('disabled'))
    render(<MemoryRouter><McpPage /></MemoryRouter>)
    const auth = screen.getByLabelText('integrations.ai.auth')
    expect(auth).toHaveValue('key')
    expect(screen.getByRole('link', { name: 'integrations.ai.keys' })).toHaveAttribute('href', '/settings/api-keys')
    fireEvent.change(auth, { target: { value: 'token' } })
    expect(auth).toHaveValue('token')
    fireEvent.click(screen.getByRole('button', { name: 'integrations.ai.check' }))
    expect(await screen.findByText('integrations.ai.unavailable')).toBeInTheDocument()
  })
})
