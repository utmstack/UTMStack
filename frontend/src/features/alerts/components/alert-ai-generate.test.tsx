import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { parseAiNote } from '../lib/ai-note'
import { AlertAiGenerate } from './alert-ai-generate'
import { AlertAiAssessment } from './alert-ai-assessment'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it('shows recorded evidence and the rule recommendation while a model assessment is unavailable', () => {
  render(<AlertAiGenerate alert={{ id: 'a', name: 'Ticket requested', target: { host: 'dc-02' }, events: [{ id: 'e' }],
    solution: 'Check the service account with its owner.' }} generating={false} />)
  expect(screen.getByRole('heading')).toHaveTextContent('alerts.ai.preliminary')
  expect(screen.getByText('dc-02')).toBeVisible()
  expect(screen.getByText('1')).toBeVisible()
  expect(screen.getByText('Check the service account with its owner.')).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
})

it('shows the text of legacy SOC AI assessments that have no labeled sections', () => {
  const note = parseAiNote('[AI SOC Agent] Identity verified with available records.')!
  render(<AlertAiAssessment note={note} />)
  expect(screen.getByText(note.headline)).toBeVisible()
})
