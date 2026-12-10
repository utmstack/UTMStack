import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { CompliancePage } from './CompliancePage'
import { complianceService } from '../services/compliance-http.service'
import type { Report } from '../types/compliance.types'

it('keeps a framework with an incomplete saved report in progress and leaves the catalog usable', async () => {
  vi.spyOn(complianceService, 'listFrameworks').mockResolvedValue([
    { key: 'active', name: 'Active assessment' },
    { key: 'available', name: 'Available framework' },
  ])
  vi.spyOn(complianceService, 'listReports').mockResolvedValue([
    { id: 'saved', frameworkKey: 'active', frameworkName: 'Active assessment', generatedAt: '', score: 0 },
  ])
  vi.spyOn(complianceService, 'getReport').mockResolvedValue({ frameworkKey: 'active' } as Report)
  try {
    render(<MemoryRouter><CompliancePage /></MemoryRouter>)
    expect(await screen.findByRole('heading', { name: 'Active assessment' })).toBeVisible()
    expect(screen.getByText('Could not load reports')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
    expect(screen.getByRole('heading', { name: 'Available framework' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'View details' })).toBeEnabled()
  } finally {
    vi.restoreAllMocks()
  }
})
