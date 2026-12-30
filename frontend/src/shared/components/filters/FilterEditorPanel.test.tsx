import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { FilterEditorPanel } from './FilterEditorPanel'
import type { FilterBarLabels, FilterFieldDef, FilterOpDef } from './custom-filter.types'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({ t: (k: string) => k }),
  }
})

const FIELDS: FilterFieldDef[] = [
  { field: 'action', label: 'action' },
  { field: 'origin.ip', label: 'origin.ip' },
  { field: 'dataType', label: 'dataType' },
]

const OPERATORS: FilterOpDef[] = [
  { id: 'IS', label: 'is', needsValue: true },
  { id: 'IS_NOT', label: 'is not', needsValue: true },
  { id: 'CONTAIN', label: 'contains', needsValue: true, freeText: true },
  { id: 'IS_ONE_OF', label: 'is one of', needsValue: true, multiple: true },
  { id: 'EXIST', label: 'exists', needsValue: false },
]

const LABELS: FilterBarLabels = {
  add: 'Add Filter',
  clearAll: 'Clear all',
  filterValues: 'Filter values...',
  loadingValues: 'Loading values...',
  noValues: 'No values found',
  pickValue: 'Pick or type a value',
  empty: '(empty)',
  cancel: 'Cancel',
  addBtn: 'Add',
}

describe('FilterEditorPanel', () => {
  it('renders a single operator select and supports case-insensitive field search', async () => {
    const fetchValues = vi.fn().mockResolvedValue([{ value: '10.0.0.1', count: 42 }])
    const onSubmit = vi.fn()

    const { container } = render(
      <FilterEditorPanel
        fields={FIELDS}
        operators={OPERATORS}
        fetchValues={fetchValues}
        labels={LABELS}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    )

    // Regression: previously rendered a broken duplicate <select> with h-0 whose
    // onChange set field to e.target.value.field (undefined).
    expect(container.querySelectorAll('select')).toHaveLength(1)

    const fieldInput = screen.getByRole('combobox', { name: 'Field' })
    expect(fieldInput).toHaveValue('action')

    // Clicking the field input shows all fields even though 'action' is selected.
    fireEvent.click(fieldInput)
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(3)

    // Case-insensitive search finds origin.ip.
    fireEvent.change(fieldInput, { target: { value: 'ORIGIN.IP' } })
    const options = within(screen.getByRole('listbox')).getAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]).toHaveTextContent('origin.ip')

    fireEvent.mouseDown(options[0])
    expect(fieldInput).toHaveValue('origin.ip')
    await waitFor(() => expect(fetchValues).toHaveBeenCalledWith('origin.ip'))

    fireEvent.click(await screen.findByText('10.0.0.1'))
    expect(onSubmit).toHaveBeenCalledWith({
      field: 'origin.ip',
      label: 'origin.ip',
      operator: 'IS',
      value: '10.0.0.1',
    })
  })

  it('allows typing and submitting a manual value when topValues is empty or fails', async () => {
    const fetchValues = vi.fn().mockRejectedValue(new Error('timeout'))
    const onSubmit = vi.fn()

    render(
      <FilterEditorPanel
        fields={FIELDS}
        operators={OPERATORS}
        fetchValues={fetchValues}
        labels={LABELS}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    )

    await screen.findByText('No values found')

    const valInput = screen.getByPlaceholderText('Filter values...')
    fireEvent.change(valInput, { target: { value: 'SERVICE_STOP' } })
    fireEvent.keyDown(valInput, { key: 'Enter' })

    expect(onSubmit).toHaveBeenCalledWith({
      field: 'action',
      label: 'action',
      operator: 'IS',
      value: 'SERVICE_STOP',
    })
  })

  it('allows manual field and value entry even if schema fields failed to load', async () => {
    const fetchValues = vi.fn().mockResolvedValue([])
    const onSubmit = vi.fn()

    render(
      <FilterEditorPanel
        fields={[]}
        operators={OPERATORS}
        fetchValues={fetchValues}
        labels={LABELS}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByRole('combobox', { name: 'Field' }), {
      target: { value: 'origin.hostname' },
    })
    const valInput = screen.getByPlaceholderText('Filter values...')
    fireEvent.change(valInput, { target: { value: 'web-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(onSubmit).toHaveBeenCalledWith({
      field: 'origin.hostname',
      label: 'origin.hostname',
      operator: 'IS',
      value: 'web-01',
    })
  })

  it('auto-selects first field when fields arrive asynchronously after mount', async () => {
    const fetchValues = vi.fn().mockResolvedValue([])
    const { rerender } = render(
      <FilterEditorPanel
        fields={[]}
        operators={OPERATORS}
        fetchValues={fetchValues}
        labels={LABELS}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    expect(screen.getByRole('combobox', { name: 'Field' })).toHaveValue('')

    rerender(
      <FilterEditorPanel
        fields={FIELDS}
        operators={OPERATORS}
        fetchValues={fetchValues}
        labels={LABELS}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Field' })).toHaveValue('action'))
    expect(fetchValues).toHaveBeenCalledWith('action')
  })

  it('supports adding typed values in IS_ONE_OF multi-value mode', async () => {
    const fetchValues = vi.fn().mockResolvedValue([{ value: 'linux', count: 10 }])
    const onSubmit = vi.fn()

    render(
      <FilterEditorPanel
        fields={FIELDS}
        operators={OPERATORS}
        fetchValues={fetchValues}
        labels={LABELS}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByRole('combobox', { name: 'Operator' }), {
      target: { value: 'IS_ONE_OF' },
    })

    fireEvent.click(await screen.findByText('linux'))
    const valInput = screen.getByPlaceholderText('Filter values...')
    fireEvent.change(valInput, { target: { value: 'windows' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(onSubmit).toHaveBeenCalledWith({
      field: 'action',
      label: 'action',
      operator: 'IS_ONE_OF',
      value: ['linux', 'windows'],
    })
  })
})
