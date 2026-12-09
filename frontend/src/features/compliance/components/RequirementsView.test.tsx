import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RequirementsView } from './RequirementsView'
import { EMPTY_SUMMARY, workCounts } from '../lib/report-progress'
import { buildAssessmentCsv } from '../lib/report-export'
import type { Control, ControlRow, Framework, Report } from '../types/compliance.types'

const framework: Framework = {
  key: 'cmmc-2.0', system: true, name: 'CMMC',
  sections: [{ key: 'level-3', name: 'Enhanced requirements', requirements: [
    { id: 'IR.L3-3.6.2e', name: 'Deploy the response team within 24 hours', satisfiedBy: ['ir-8'] },
  ] }],
}
const library = new Map<string, Control>([['ir-8', { id: 'ir-8', name: 'Incident response plan', statement: 'Review the plan.' }]])
const control: ControlRow = {
  controlId: 'ir-8', name: 'Incident response plan', engineStatus: 'OUT_OF_SCOPE', status: 'OUT_OF_SCOPE',
  evidence: '', coverage: 0, activity: 0, note: 'Waiting for the exercise record', editedAt: '2026-01-10',
}
const report: Report = {
  id: 'stored', frameworkKey: framework.key, frameworkName: framework.name,
  generatedAt: '', windowFrom: '', windowTo: '', summary: EMPTY_SUMMARY, controls: [control],
  sections: [{ key: 'level-3', name: 'Enhanced requirements', summary: EMPTY_SUMMARY, requirements: [
    { id: 'IR.L3-3.6.2e', name: 'Earlier published title', status: 'OUT_OF_SCOPE', controlIds: ['ir-8'] },
  ] }],
}

describe('framework requirements', () => {
  it('browses the catalog and supporting statements before the first report', () => {
    render(<RequirementsView framework={framework} library={library} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'incident response plan' } })
    expect(screen.getByText(/Deploy the response team/)).toBeVisible()
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://www.ecfr.gov/current/title-32/section-170.14')
    fireEvent.click(screen.getByText('Incident response plan'))
    expect(screen.getByText(/Review the plan/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /Enhanced requirements/ }))
    expect(screen.queryByText(/Deploy the response team/)).toBeNull()
  })

  it('uses the saved report for assessed controls and restricts the queue to the selected level', () => {
    const open = vi.fn()
    render(<RequirementsView framework={framework} report={report} library={library} onOpenControl={open} />)
    const level = screen.getByRole('combobox', { name: 'compliance.req.levels' })
    fireEvent.change(level, { target: { value: '2' } })
    expect(screen.queryByText('Earlier published title')).toBeNull()
    fireEvent.change(level, { target: { value: '3' } })
    fireEvent.click(screen.getByText('Earlier published title'))
    fireEvent.click(screen.getByRole('button', { name: /IR-8/ }))
    expect(open).toHaveBeenCalledWith(control, [control])
    expect(screen.queryByText(/Deploy the response team/)).toBeNull()
  })

  it('counts a failing verdict as assessed and a note on an unjudged control as awaiting review', () => {
    const counts = workCounts({ ...report, controls: [control, { ...control, controlId: 'ir-4', status: 'NON_COMPLIANT' }] })
    expect(counts).toMatchObject({ total: 2, done: 1, review: 1, action: 1 })
  })

  it('exports every requirement, including absent mappings and missing control rows', () => {
    const section = report.sections[0]
    const req = section.requirements[0]
    const csv = buildAssessmentCsv({
      ...report, sections: [{ ...section, requirements: [
        req, { ...req, id: 'unmapped', controlIds: [] }, { ...req, id: 'missing-row', controlIds: ['missing-control'] },
      ] }],
    }, library, { headers: ['Section'], status: (s) => s, manual: 'Manual', automatic: 'Automatic' })
    expect(csv.split('\r\n')).toHaveLength(4)
    expect(csv).toContain(',unmapped,')
    expect(csv).toContain(',missing-control,')
    expect(csv).toContain(control.note)
  })
})
