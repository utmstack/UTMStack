import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Loader2,
  RotateCcw,
  UserRound,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/components/ui/button'
import { useDateFormat } from '@/shared/lib/datetime'
import { complianceService, ComplianceHttpError } from '../services/compliance-http.service'
import {
  isEditStale,
  isManual,
  isOverridden,
  VERDICT_STATUSES,
  type CheckResult,
  type ComplianceStatus,
  type Control,
  type ControlRow,
  type Report,
  type ReportRequirement,
} from '../types/compliance.types'
import { FormattedRemediation, FormattedStatement } from '../lib/control-text'
import { STATUS_STYLE, StatusPill } from './ControlStatusBadge'
import { EvidenceUpload } from './EvidenceUpload'

export interface RequirementRef extends ReportRequirement {
  sectionName: string
}

/**
 * One control, start to finish: what it asks for, how to meet it, what the
 * engine measured, and the assessment — status, justification and evidence —
 * saved in one step. Docked beside the list rather than floating over it, so
 * working through a framework is a matter of reading, deciding and pressing
 * "Save and next".
 */
export function ControlWorkspace({
  frameworkKey,
  row,
  control,
  controlLoading,
  requirements,
  position,
  onPrev,
  onNext,
  onClose,
  onChanged,
}: {
  frameworkKey: string
  row: ControlRow
  /** The library entry: statement, remediation, family. Absent while loading or when deleted. */
  control?: Control
  controlLoading?: boolean
  /** The framework's requirements this control answers. */
  requirements: RequirementRef[]
  position?: { index: number; total: number }
  onPrev?: () => void
  onNext?: () => void
  onClose: () => void
  onChanged: (updated: Report) => void
}) {
  const { t } = useTranslation()
  const df = useDateFormat()

  return (
    <aside className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <header className="shrink-0 border-b border-border px-5 pb-3 pt-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono font-medium text-foreground/80">{row.controlId.toUpperCase()}</span>
              {control?.familyName && <span>{control.familyName}</span>}
              <span className="inline-flex items-center gap-1">
                {isManual(row) ? <UserRound size={11} /> : <Bot size={11} />}
                {isManual(row) ? t('compliance.work.manual') : t('compliance.work.automatic')}
              </span>
            </div>
            <h2 className="mt-1.5 text-base font-semibold leading-snug">{control?.name || row.name}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {position && (
              <span className="mr-1 text-[11px] tabular-nums text-muted-foreground">
                {t('compliance.work.position', { n: position.index + 1, total: position.total })}
              </span>
            )}
            <IconButton onClick={onPrev} disabled={!onPrev} label={t('compliance.work.previous')}>
              <ChevronLeft size={16} />
            </IconButton>
            <IconButton onClick={onNext} disabled={!onNext} label={t('compliance.work.next')}>
              <ChevronRight size={16} />
            </IconButton>
            <IconButton onClick={onClose} label={t('compliance.work.close')}>
              <X size={16} />
            </IconButton>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <AssessmentForm mappedCount={requirements.length} key={row.controlId} frameworkKey={frameworkKey} row={row} onChanged={onChanged} onNext={onNext} />

        <Section title={t('compliance.work.requirementText')}>
          {controlLoading ? (
            <Loading />
          ) : control?.statement ? (
            <FormattedStatement text={control.statement} />
          ) : (
            <Muted>{t('compliance.controls.notInLibrary')}</Muted>
          )}
        </Section>

        {control?.remediation && (
          <Section title={t('compliance.work.howToMeet')}>
            <FormattedRemediation text={control.remediation} />
          </Section>
        )}

        {!isManual(row) && (
          <Section title={t('compliance.work.measured')}>
            {row.evidence && <p className="mb-3 text-[13px] leading-relaxed text-foreground/90">{row.evidence}</p>}
            <ul className="space-y-2">
              {(row.checks ?? []).map((c, i) => (
                <CheckLine key={c.key || i} result={c} />
              ))}
            </ul>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Fact label={t('compliance.coverageLabel')} value={t('compliance.coverage', { n: row.coverage })} />
              <Fact label={t('compliance.activityLabel')} value={t('compliance.activity', { n: row.activity })} />
            </div>
            {control?.checks && control.checks.length > 0 && <CheckDefinitions control={control} />}
          </Section>
        )}

        {requirements.length > 0 && (
          <Section title={t('compliance.work.coversRequirements', { n: requirements.length })}>
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              {requirements.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="max-w-[32%] shrink-0 break-all font-mono text-[11px] text-muted-foreground" title={r.id}>
                    {r.id}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] leading-snug">{r.name}</span>
                    <span className="block truncate text-[11px] text-muted-foreground">{r.sectionName}</span>
                  </span>
                  <StatusPill status={r.status} />
                </li>
              ))}
            </ul>
          </Section>
        )}

        {(control?.source || row.editedAt) && (
          <div className="space-y-1 border-t border-border pt-4 text-[11px] text-muted-foreground">
            {control?.source && <div>{t('compliance.work.sourceLine', { source: control.source })}</div>}
            {row.editedAt && (
              <div>{t('compliance.work.lastEdit', { who: row.editedBy || '—', when: df.formatDateTime(row.editedAt) })}</div>
            )}
          </div>
        )}
      </div>
    </aside>
  )
}

/* ── Assessment ──────────────────────────────────────────────────────────── */

function AssessmentForm({
  mappedCount,
  frameworkKey,
  row,
  onChanged,
  onNext,
}: {
  mappedCount: number
  frameworkKey: string
  row: ControlRow
  onChanged: (updated: Report) => void
  onNext?: () => void
}) {
  const { t } = useTranslation()
  const df = useDateFormat()
  const [status, setStatus] = useState<ComplianceStatus>(row.status)
  const [note, setNote] = useState(row.note ?? '')
  const [files, setFiles] = useState<string[]>(row.evidences ?? [])
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)

  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  // A save brings back the stored row; take it as the new starting point.
  useEffect(() => {
    setStatus(row.status)
    setNote(row.note ?? '')
    setFiles(row.evidences ?? [])
  }, [row.status, row.note, row.evidences, row.editedAt])

  const dirty =
    status !== row.status ||
    note.trim() !== (row.note ?? '').trim() ||
    files.join('|') !== (row.evidences ?? []).join('|')
  const canSave = dirty && note.trim().length > 0 && !busy && !uploading

  // The engine status is offered too, because choosing it is how an override
  // is withdrawn; it may be one the person would not otherwise pick.
  const choices = useMemo(() => {
    const list = [...VERDICT_STATUSES]
    if (!list.includes(row.engineStatus)) list.push(row.engineStatus)
    return list
  }, [row.engineStatus])

  const save = async (thenNext: boolean) => {
    if (!canSave) return
    setBusy(true)
    try {
      // The backend reads the request as a whole: a status equal to the
      // engine's is an annotation, anything else an override, and the evidence
      // list replaces the stored one. Sending all three every time is what
      // keeps a note edit from silently withdrawing an override.
      const updated = await complianceService.editControl(frameworkKey, row.controlId, {
        status,
        note: note.trim(),
        evidences: files,
      })
      onChanged(updated)
      toast.success(t('compliance.work.saved'))
      if (thenNext && mounted.current) onNext?.()
    } catch (e) {
      toast.error(e instanceof ComplianceHttpError ? e.message : t('compliance.overrideError'))
    } finally {
      setBusy(false)
    }
  }

  const reset = () => {
    setStatus(row.status)
    setNote(row.note ?? '')
    setFiles(row.evidences ?? [])
  }

  return (
    <section className="rounded-xl border border-border bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ClipboardCheck size={15} className="text-primary" />
          {t('compliance.work.assessment')}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {isOverridden(row) ? (
            <span className="inline-flex items-center gap-1">
              <UserRound size={11} />
              {t('compliance.work.setByPerson', { status: t(`compliance.status.${row.engineStatus}`) })}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Bot size={11} />
              {isManual(row) ? t('compliance.work.manualReview') : t('compliance.work.engineSays', { status: t(`compliance.status.${row.engineStatus}`) })}
            </span>
          )}
        </div>
      </div>

      {mappedCount > 1 && <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t('compliance.req.shared', { n: mappedCount })}</p>}

      {isEditStale(row) && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-400">
          <AlertTriangle size={14} className="mt-px shrink-0" />
          {t('compliance.editStale', {
            was: t(`compliance.status.${row.originalStatus}`),
            now: t(`compliance.status.${row.engineStatus}`),
          })}
        </div>
      )}

      <div className="mt-4">
        <Label>{t('compliance.work.statusLabel')}</Label>
        <div role="radiogroup" aria-label={t('compliance.work.statusLabel')} className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {choices.map((s) => {
            const active = s === status
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => setStatus(s)}
                className={cn(
                  'flex min-h-[52px] flex-col items-start justify-center gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border bg-card hover:border-primary/40 hover:bg-muted/50',
                )}
              >
                <span className="flex items-center gap-1.5 text-[13px] font-medium">
                  <span className={cn('h-2 w-2 rounded-full', STATUS_STYLE[s].dot)} />
                  {t(`compliance.status.${s}`)}
                </span>
                <span className="text-[11px] leading-tight text-muted-foreground">
                  {t(`compliance.work.statusHint.${s}`)}
                  {s === row.engineStatus && (
                    <span className="ml-1 font-semibold uppercase tracking-wide text-[9px] text-primary/80">· {t('compliance.work.engineTag')}</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>
        {isOverridden(row) && status !== row.engineStatus && (
          <button
            type="button"
            onClick={() => setStatus(row.engineStatus)}
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
          >
            <RotateCcw size={12} />
            {t('compliance.work.useEngine', { status: t(`compliance.status.${row.engineStatus}`) })}
          </button>
        )}
      </div>

      <div className="mt-4">
        <Label htmlFor={`note-${row.controlId}`}>
          {t('compliance.work.noteLabel')} <span className="text-red-500">*</span>
        </Label>
        <textarea
          id={`note-${row.controlId}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          maxLength={4000}
          disabled={busy}
          placeholder={t('compliance.work.notePlaceholder')}
          className="w-full resize-y rounded-lg border border-input bg-card p-3 text-[13px] leading-relaxed focus-visible:border-ring focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
          <span>{t('compliance.work.noteHint')}</span>
          <span className="tabular-nums">{note.length}/4000</span>
        </div>
      </div>

      <div className="mt-3">
        <Label>
          {t('compliance.work.evidenceLabel')}
          {files.length > 0 && <span className="ml-1 font-normal text-muted-foreground">({files.length})</span>}
        </Label>
        <EvidenceUpload
          files={files}
          uploading={uploading}
          onUploading={setUploading}
          onUploaded={(urls) => setFiles((prev) => [...prev, ...urls.filter((u) => !prev.includes(u))])}
          onRemove={(url) => setFiles((prev) => prev.filter((u) => u !== url))}
          disabled={busy}
        />
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {dirty && <span className="mr-auto text-[11px] font-medium text-amber-600 dark:text-amber-400">{t('compliance.work.unsaved')}</span>}
        {!dirty && row.editedAt && (
          <span className="mr-auto text-[11px] text-muted-foreground">
            {t('compliance.work.lastEdit', { who: row.editedBy || '—', when: df.formatDateTime(row.editedAt) })}
          </span>
        )}
        {dirty && (
          <Button variant="ghost" size="sm" onClick={reset} disabled={busy || uploading}>
            {t('compliance.work.discard')}
          </Button>
        )}
        {onNext && (
          <Button variant="outline" size="sm" onClick={() => void save(true)} disabled={!canSave}>
            {t('compliance.work.saveNext')}
          </Button>
        )}
        <Button size="sm" onClick={() => void save(false)} disabled={!canSave}>
          {busy && <Loader2 size={13} className="mr-1.5 animate-spin" />}
          {t('compliance.work.save')}
        </Button>
      </div>
      {dirty && !note.trim() && <p className="mt-2 text-right text-[11px] text-muted-foreground">{t('compliance.work.noteRequired')}</p>}
    </section>
  )
}

/* ── Automatic checks ────────────────────────────────────────────────────── */

const OUTCOME_STYLE: Record<CheckResult['outcome'], string> = {
  PASSED: 'bg-emerald-500/10 text-emerald-700 ring-emerald-500/30 dark:text-emerald-400',
  FAILED: 'bg-red-500/10 text-red-700 ring-red-500/30 dark:text-red-400',
  NOT_APPLICABLE: 'bg-slate-500/10 text-slate-600 ring-slate-500/30 dark:text-slate-300',
  ERROR: 'bg-amber-500/10 text-amber-700 ring-amber-500/30 dark:text-amber-400',
}

function CheckLine({ result }: { result: CheckResult }) {
  const { t } = useTranslation()
  let detail: string
  if (result.outcome === 'NOT_APPLICABLE') {
    detail = t('compliance.work.check.noData', { dataType: result.dataType || result.dataset || 'logs' })
  } else if (result.outcome === 'ERROR') {
    detail = result.error || t('compliance.outcome.ERROR')
  } else if (result.rule === 'THRESHOLD_MAX') {
    detail = t('compliance.work.check.max', { hits: result.hits, n: result.required ?? 0 })
  } else {
    detail = t('compliance.work.check.min', { hits: result.hits, n: result.required ?? 1 })
  }
  return (
    <li className="flex items-start gap-3 rounded-lg border border-border bg-card px-3 py-2.5">
      <span className={cn('mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset', OUTCOME_STYLE[result.outcome])}>
        {t(`compliance.outcome.${result.outcome}`)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[13px] leading-snug">{result.name}</div>
        <div className="mt-0.5 text-[11px] text-muted-foreground">{detail}</div>
      </div>
    </li>
  )
}

/** The queries behind the checks, folded away: auditors ask, most people do not. */
function CheckDefinitions({ control }: { control: Control }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronDown size={13} className={cn('transition-transform', open && 'rotate-180')} />
        {open ? t('compliance.work.hideQueries') : t('compliance.work.showQueries')}
      </button>
      {open && (
        <ul className="mt-2 space-y-2">
          {(control.checks ?? []).map((c, i) => (
            <li key={c.key || i} className="rounded-lg border border-border bg-background/40 p-3">
              <div className="text-[12px] font-medium">{c.name}</div>
              <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                {c.dataset ?? 'logs'}
                {c.dataType ? ` · ${c.dataType}` : ''}
                {c.rule ? ` · ${c.rule}${c.ruleValue != null ? ` ${c.ruleValue}` : ''}` : ''}
              </div>
              {(c.filters ?? []).length > 0 && (
                <ul className="mt-1.5 space-y-0.5">
                  {c.filters!.map((f, fi) => (
                    <li key={fi} className="break-all font-mono text-[10px] text-muted-foreground">
                      {f.field} <span className="text-foreground/70">{f.operator}</span>{' '}
                      {Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? '')}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ── Small parts ─────────────────────────────────────────────────────────── */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      {children}
    </section>
  )
}

function Label({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[12px] font-medium text-foreground/80">
      {children}
    </label>
  )
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-[13px]">{value}</div>
    </div>
  )
}

function IconButton({
  onClick,
  disabled,
  label,
  children,
}: {
  onClick?: () => void
  disabled?: boolean
  label: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  )
}

function Loading() {
  return (
    <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
    </div>
  )
}

function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-muted-foreground">{children}</p>
}
