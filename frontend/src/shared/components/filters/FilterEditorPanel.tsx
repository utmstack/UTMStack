import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Loader2, Search } from 'lucide-react'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { useTranslation } from 'react-i18next'
import type {
  CustomFilter,
  FilterBarLabels,
  FilterFieldDef,
  FilterOpDef,
  FilterValue,
} from './custom-filter.types'

const SELECT_CLS =
  'h-9 cursor-pointer rounded-md border border-input bg-popover px-2 text-sm text-popover-foreground transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring'

export function FilterEditorPanel({
  initial,
  fields,
  operators,
  fetchValues,
  labels,
  onSubmit,
  onCancel,
}: {
  initial?: CustomFilter
  fields: FilterFieldDef[]
  operators: FilterOpDef[]
  fetchValues?: (field: string) => Promise<FilterValue[]>
  labels: FilterBarLabels
  onSubmit: (f: CustomFilter) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()

  const initialField = initial?.field ?? fields[0]?.field ?? ''
  const initialFieldDef = fields.find((f) => f.field === initialField)
  const initialFieldLabel = initial?.label
    ? t(initial.label)
    : initialFieldDef
      ? t(initialFieldDef.label)
      : initialField

  const [field, setField] = useState(initialField)
  const [operator, setOperator] = useState(initial?.operator ?? operators[0]?.id ?? 'IS')
  const initialSelectedValues = Array.isArray(initial?.value)
    ? initial.value
    : initial?.value
      ? [initial.value]
      : []
  const [freeValue, setFreeValue] = useState(typeof initial?.value === 'string' ? initial.value : '')
  const [selectedValues, setSelectedValues] = useState<string[]>(initialSelectedValues)
  const [values, setValues] = useState<FilterValue[]>([])
  const [loadingValues, setLoadingValues] = useState(false)
  const [vq, setVq] = useState('')
  const [openFields, setOpenFields] = useState(false)
  const [fq, setFq] = useState(initialFieldLabel)
  const [searchingFields, setSearchingFields] = useState(false)

  // If fields arrive asynchronously after the popover opened, select the first
  // field automatically unless the user has already started typing a field name.
  useEffect(() => {
    if (!field && !searchingFields && fields.length > 0) {
      setField(fields[0].field)
      setFq(t(fields[0].label))
    }
  }, [field, searchingFields, fields, t])

  const op = operators.find((o) => o.id === operator)
  const needsValue = operator === 'NOT_EXIST' ? false : (op?.needsValue ?? true)
  const multiple = op?.multiple ?? (operator === 'IS_ONE_OF' || operator === 'IS_NOT_ONE_OF')

  useEffect(() => {
    if (!needsValue || !fetchValues || !field) {
      setValues([])
      setLoadingValues(false)
      return
    }
    let cancelled = false
    setLoadingValues(true)
    setValues([])
    fetchValues(field)
      .then((res) => {
        if (!cancelled) setValues(res ?? [])
      })
      .catch(() => {
        if (!cancelled) setValues([])
      })
      .finally(() => {
        if (!cancelled) setLoadingValues(false)
      })
    return () => {
      cancelled = true
    }
  }, [field, needsValue, fetchValues])

  const resolvedField = (): { field: string; label: string } | null => {
    const fdef = fields.find((f) => f.field === field)
    if (fdef) return { field: fdef.field, label: fdef.label }
    const typed = fq.trim()
    if (!typed) return null
    const exactMatch = fields.find(
      (f) => f.field.toLowerCase() === typed.toLowerCase() || t(f.label).toLowerCase() === typed.toLowerCase(),
    )
    if (exactMatch) return { field: exactMatch.field, label: exactMatch.label }
    // When the backend field list is empty (e.g. schema unavailable), allow the
    // analyst to type a field name manually instead of blocking all filtering.
    if (fields.length === 0) return { field: typed, label: typed }
    return null
  }

  const canSubmitField = resolvedField() !== null

  const submit = (value: string | string[]) => {
    const target = resolvedField()
    if (!target) return
    onSubmit({ field: target.field, label: target.label, operator, value })
  }

  const toggleValue = (value: string) => {
    setSelectedValues((current) =>
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    )
  }

  const addTypedMultiValue = () => {
    const trimmed = vq.trim()
    if (!trimmed) return
    setSelectedValues((current) => (current.includes(trimmed) ? current : [...current, trimmed]))
    setVq('')
  }

  const vqLower = vq.trim().toLowerCase()
  const filtered = values.filter((v) => (vqLower ? v.value.toLowerCase().includes(vqLower) : true))
  const exactValueMatch = vqLower !== '' && values.some((v) => v.value.toLowerCase() === vqLower)

  const filteredFields = useMemo(() => {
    if (!searchingFields || !fq.trim()) return fields
    const needle = fq.trim().toLowerCase()
    return fields.filter(
      (f) => t(f.label).toLowerCase().includes(needle) || f.field.toLowerCase().includes(needle),
    )
  }, [fields, fq, searchingFields, t])

  const fieldBoxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!openFields) return
    function handleClickOutside(event: MouseEvent) {
      if (fieldBoxRef.current && !fieldBoxRef.current.contains(event.target as Node)) {
        setOpenFields(false)
        setSearchingFields(false)
        const current = fields.find((f) => f.field === field)
        if (current) setFq(t(current.label))
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [openFields, fields, field, t])

  const selectField = (f: FilterFieldDef) => {
    setField(f.field)
    setFq(t(f.label))
    setSearchingFields(false)
    setOpenFields(false)
  }

  return (
    <div className="w-80 rounded-md border border-border bg-popover p-3 shadow-lg">
      <div className="space-y-2">
        <div className="relative" ref={fieldBoxRef}>
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            role="combobox"
            aria-expanded={openFields}
            aria-label="Field"
            value={fq}
            placeholder="Field..."
            onFocus={() => {
              if (fields.length > 0) setOpenFields(true)
            }}
            onClick={() => {
              if (fields.length > 0) setOpenFields(true)
            }}
            onChange={(e) => {
              const next = e.target.value
              setFq(next)
              setSearchingFields(true)
              if (fields.length > 0) setOpenFields(true)
              const exact = fields.find(
                (f) => f.field.toLowerCase() === next.trim().toLowerCase() || t(f.label).toLowerCase() === next.trim().toLowerCase(),
              )
              if (exact) {
                setField(exact.field)
              } else if (fields.length === 0) {
                setField(next.trim())
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpenFields(false)
                setSearchingFields(false)
              } else if (e.key === 'Enter' && openFields && filteredFields.length > 0) {
                e.preventDefault()
                selectField(filteredFields[0])
              }
            }}
            className="h-8 pl-8 pr-7 font-mono text-xs"
            autoFocus={!field}
          />
          {fields.length > 0 && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="Toggle fields"
              onClick={() => {
                setOpenFields((o) => !o)
                setSearchingFields(false)
              }}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <ChevronDown size={13} />
            </button>
          )}

          {openFields && filteredFields.length > 0 && (
            <ul
              role="listbox"
              className="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-auto rounded-md border border-border bg-popover py-1 shadow-lg"
            >
              {filteredFields.map((f) => (
                <li
                  key={f.field}
                  role="option"
                  aria-selected={field === f.field}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    selectField(f)
                  }}
                  className={cn(
                    'cursor-pointer px-3 py-1.5 font-mono text-xs hover:bg-accent',
                    field === f.field && 'bg-accent',
                  )}
                >
                  {t(f.label)}
                </li>
              ))}
            </ul>
          )}
        </div>

        <select
          aria-label="Operator"
          value={operator}
          onChange={(e) => setOperator(e.target.value)}
          className={cn(SELECT_CLS, 'w-full')}
        >
          {operators.map((o) => (
            <option key={o.id} value={o.id}>
              {t(o.label)}
            </option>
          ))}
        </select>

        {needsValue ? (
          fetchValues && !op?.freeText ? (
            <>
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={vq}
                  onChange={(e) => setVq(e.target.value)}
                  placeholder={t(labels.filterValues)}
                  className="h-8 pl-8 text-xs"
                  autoFocus={Boolean(field)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && vq.trim()) {
                      e.preventDefault()
                      if (multiple) {
                        addTypedMultiValue()
                      } else if (canSubmitField) {
                        submit(vq.trim())
                      }
                    }
                  }}
                />
              </div>
              <div className="max-h-48 overflow-y-auto rounded-md border border-border">
                {loadingValues ? (
                  <div className="flex items-center gap-1.5 px-3 py-3 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t(labels.loadingValues)}
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-muted-foreground">{t(labels.noValues)}</div>
                ) : (
                  filtered.map((v) => {
                    const selected = multiple ? selectedValues.includes(v.value) : initial?.value === v.value
                    return (
                      <button
                        key={v.value}
                        type="button"
                        onClick={() => (multiple ? toggleValue(v.value) : submit(v.value))}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-muted',
                          selected && 'bg-primary/10',
                        )}
                      >
                        <span className="truncate font-mono">{v.value || t(labels.empty)}</span>
                        {v.count != null && (
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {v.count.toLocaleString()}
                          </span>
                        )}
                      </button>
                    )
                  })
                )}
              </div>
              {multiple && selectedValues.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {selectedValues.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => toggleValue(val)}
                      className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[10px] hover:bg-primary/20"
                    >
                      {val} ×
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-muted-foreground">{t(labels.pickValue)}</p>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={onCancel}>
                  {t(labels.cancel)}
                </Button>
                {multiple ? (
                  <Button
                    size="sm"
                    disabled={!canSubmitField || (!selectedValues.length && !vq.trim())}
                    onClick={() => {
                      const next = vq.trim() && !selectedValues.includes(vq.trim())
                        ? [...selectedValues, vq.trim()]
                        : selectedValues
                      submit(next)
                    }}
                  >
                    {t(labels.addBtn)}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={!canSubmitField || (!vq.trim() && !exactValueMatch)}
                    onClick={() => submit(vq.trim())}
                  >
                    {t(labels.addBtn)}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <Input
                value={freeValue}
                onChange={(e) => setFreeValue(e.target.value)}
                placeholder={t(labels.filterValues)}
                className="h-8 text-xs"
                autoFocus={Boolean(field)}
                onKeyDown={(e) =>
                  e.key === 'Enter' &&
                  freeValue.trim() &&
                  canSubmitField &&
                  submit(multiple ? freeValue.split(',').map((v) => v.trim()).filter(Boolean) : freeValue.trim())
                }
              />
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={onCancel}>
                  {t(labels.cancel)}
                </Button>
                <Button
                  size="sm"
                  disabled={!canSubmitField || !freeValue.trim()}
                  onClick={() =>
                    submit(multiple ? freeValue.split(',').map((v) => v.trim()).filter(Boolean) : freeValue.trim())
                  }
                >
                  {t(labels.addBtn)}
                </Button>
              </div>
            </>
          )
        ) : (
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" size="sm" onClick={onCancel}>
              {t(labels.cancel)}
            </Button>
            <Button size="sm" disabled={!canSubmitField} onClick={() => submit('')}>
              {t(labels.addBtn)}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
