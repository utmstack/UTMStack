import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ClipboardList, FileCheck2, Gauge, Info, Wrench } from 'lucide-react'
import { cn } from '@/shared/lib/utils'

/*
 * Control statements and remediation are stored as plain text, one clause per
 * line. The shipped library copies NIST's lettered lists without the letters,
 * so "Specify:" is followed by its sub-items on lines of their own and nothing
 * marks where they end. Shown as one block of pre-wrapped text, a 25-line
 * statement reads as a wall. These helpers recover the shape: lists, nested
 * lists, organisation-defined values, and the labelled parts of a remediation.
 *
 * Everything here degrades to plain paragraphs, so a control someone wrote by
 * hand in any other style still shows exactly what they typed.
 */

export interface StatementItem {
  text: string
  children: string[]
}

/**
 * Splits a statement into items, nesting the lines that follow one ending in a
 * colon. NIST closes such a sub-list on the clause after the one ending in
 * "and" / "or", which is the only end marker the flattened text keeps.
 */
export function parseStatement(text: string): StatementItem[] {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  const items: StatementItem[] = []
  let parent: StatementItem | null = null
  let closeAfterNext = false
  for (const line of lines) {
    if (parent) {
      parent.children.push(line)
      if (closeAfterNext) {
        parent = null
        closeAfterNext = false
      } else if (/[;,]\s*(and|or)$/i.test(line)) {
        closeAfterNext = true
      }
      continue
    }
    const item: StatementItem = { text: line, children: [] }
    items.push(item)
    if (line.endsWith(':')) parent = item
  }
  return items
}

/**
 * Renders bracketed NIST parameters ("[frequency]") as a chip: they are the
 * values the organisation is expected to fill in, and the brackets alone read
 * as a typo. Nested brackets ("[[value] | guards]") flatten into one chip.
 */
export function InlineText({ text }: { text: string }) {
  // Cross-references are stored as Markdown anchors ("[AU-2a](#au-2_smt.a)")
  // that point nowhere in the product; show the name, drop the anchor.
  const chunks = text.split(/(\[[^[\]]+\]\(#[^)\s]*\))/g)
  return (
    <>
      {chunks.map((c, i) => {
        const ref = c.match(/^\[([^[\]]+)\]\(#[^)\s]*\)$/)
        return ref ? (
          <span key={i} className="font-medium text-foreground">
            {ref[1]}
          </span>
        ) : (
          <ParamText key={i} text={c} />
        )
      })}
    </>
  )
}

function ParamText({ text }: { text: string }) {
  const { t } = useTranslation()
  const parts: { param: boolean; text: string }[] = []
  let depth = 0
  let buf = ''
  for (const ch of text) {
    if (ch === '[') {
      if (depth === 0 && buf) {
        parts.push({ param: false, text: buf })
        buf = ''
      }
      depth++
      continue
    }
    if (ch === ']' && depth > 0) {
      depth--
      if (depth === 0) {
        parts.push({ param: true, text: buf.trim() })
        buf = ''
      }
      continue
    }
    buf += ch
  }
  if (buf) parts.push({ param: depth > 0, text: buf })

  return (
    <>
      {parts.map((p, i) =>
        p.param ? (
          <span
            key={i}
            title={t('compliance.text.paramHint')}
            className="mx-0.5 inline-block rounded border border-dashed border-primary/40 bg-primary/5 px-1 text-[0.92em] italic text-primary"
          >
            {p.text}
          </span>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  )
}

/** The control statement: a paragraph when it is one, a list when it is not. */
export function FormattedStatement({ text, className }: { text?: string; className?: string }) {
  if (!text?.trim()) return null
  const items = parseStatement(text)
  if (items.length === 1 && items[0].children.length === 0) {
    return (
      <p className={cn('text-[13px] leading-relaxed text-foreground/90', className)}>
        <InlineText text={items[0].text} />
      </p>
    )
  }
  // "Manage authenticators by:" followed by every clause: the lead is a
  // sentence, the clauses are the list.
  if (items.length === 1) {
    return (
      <div className={className}>
        <p className="mb-2 text-[13px] leading-relaxed text-foreground/90">
          <InlineText text={items[0].text} />
        </p>
        <FormattedStatement text={items[0].children.join('\n')} />
      </div>
    )
  }
  return (
    <ol className={cn('space-y-1.5 text-[13px] leading-relaxed text-foreground/90', className)}>
      {items.map((it, i) => (
        <li key={i} className="flex gap-2.5">
          <span className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted text-[9px] font-semibold tabular-nums text-muted-foreground">
            {String.fromCharCode(97 + (i % 26))}
          </span>
          <div className="min-w-0 flex-1">
            <InlineText text={it.text} />
            {it.children.length > 0 && (
              <ul className="mt-1 space-y-1 border-l border-border pl-3">
                {it.children.map((c, ci) => (
                  <li key={ci} className="flex gap-2 text-foreground/80">
                    <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground/60" />
                    <span className="min-w-0 flex-1">
                      <InlineText text={c} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

/* ── Remediation ─────────────────────────────────────────────────────────── */

export type GuidanceKind = 'check' | 'fix' | 'manual' | 'evidence' | 'note'

export interface GuidancePart {
  kind: GuidanceKind
  text: string
  /** Items to collect, pulled out of "Keep the evidence …, for example a, b and c." */
  checklist?: string[]
}

const PREFIXES: { kind: GuidanceKind; re: RegExp; keep: boolean }[] = [
  { kind: 'fix', re: /^if it fails\s*[:,]?\s*/i, keep: false },
  { kind: 'manual', re: /^manual control\s*:\s*/i, keep: false },
  { kind: 'check', re: /^measured\s*:\s*/i, keep: false },
  { kind: 'check', re: /^passes when\b/i, keep: true },
  { kind: 'evidence', re: /^keep the evidence\b/i, keep: true },
]

const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** Splits "a, b and c." into ["A", "B", "C"]. */
function splitList(s: string): string[] {
  return s
    .replace(/\.\s*$/, '')
    .split(/,\s*(?:and\s+|or\s+)?|\s+and\s+(?=[^,]*$)/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map(capitalise)
}

export function parseRemediation(text: string): GuidancePart[] {
  const parts: GuidancePart[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const hit = PREFIXES.find((p) => p.re.test(line))
    const kind = hit?.kind ?? 'note'
    const body = hit && !hit.keep ? capitalise(line.replace(hit.re, '')) : line
    const part: GuidancePart = { kind, text: body }
    if (kind === 'evidence') {
      const m = body.match(/for example[:,]?\s+(.+)$/i)
      if (m) {
        const list = splitList(m[1])
        if (list.length > 1) part.checklist = list
      }
    }
    // A second line of the same kind continues the first.
    const prev = parts[parts.length - 1]
    if (prev && prev.kind === kind && kind !== 'evidence') prev.text += ' ' + body
    else parts.push(part)
  }
  return parts
}

/**
 * Finds "(Windows: …; Linux: …)" inside a sentence and returns the platform
 * steps, so per-platform instructions read as a list instead of one long
 * parenthesis.
 */
function splitPlatforms(text: string): { before: string; steps: [string, string][]; after: string } | null {
  const m = text.match(/\(([^()]*?:[^()]*?;[^()]*?)\)/)
  if (!m || m.index == null) return null
  const segs = m[1].split(/;\s*/)
  const steps: [string, string][] = []
  for (const s of segs) {
    const kv = s.match(/^([A-Z][\w .+/-]{1,30}?):\s*(.+)$/)
    if (!kv) return null
    steps.push([kv[1], kv[2]])
  }
  if (steps.length < 2) return null
  return { before: text.slice(0, m.index).trim(), steps, after: text.slice(m.index + m[0].length).trim() }
}

function GuidanceText({ text }: { text: string }) {
  const p = splitPlatforms(text)
  if (!p) return <InlineText text={text} />
  return (
    <>
      <InlineText text={p.before} />
      <ul className="my-1.5 space-y-1">
        {p.steps.map(([k, v]) => (
          <li key={k} className="flex gap-2">
            <span className="mt-px shrink-0 self-start rounded bg-muted px-1.5 py-px text-[11px] font-medium text-foreground/80">{k}</span>
            <span className="min-w-0 flex-1">
              <InlineText text={v} />
            </span>
          </li>
        ))}
      </ul>
      {p.after && <InlineText text={p.after} />}
    </>
  )
}

const KIND_STYLE: Record<GuidanceKind, { icon: typeof Info; tone: string }> = {
  check: { icon: Gauge, tone: 'text-sky-600 dark:text-sky-400' },
  fix: { icon: Wrench, tone: 'text-amber-600 dark:text-amber-400' },
  manual: { icon: ClipboardList, tone: 'text-violet-600 dark:text-violet-400' },
  evidence: { icon: FileCheck2, tone: 'text-emerald-600 dark:text-emerald-400' },
  note: { icon: Info, tone: 'text-muted-foreground' },
}

/** The remediation as labelled steps: how it is measured, what to do, what to keep. */
export function FormattedRemediation({ text }: { text?: string }) {
  const { t } = useTranslation()
  if (!text?.trim()) return null
  const parts = parseRemediation(text)
  return (
    <div className="space-y-3">
      {parts.map((p, i) => {
        const { icon: Icon, tone } = KIND_STYLE[p.kind]
        return (
          <div key={i} className="flex gap-3">
            <div className={cn('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted', tone)}>
              <Icon size={13} />
            </div>
            <div className="min-w-0 flex-1">
              <div className={cn('text-[11px] font-semibold uppercase tracking-wide', tone)}>
                {t(`compliance.text.kind.${p.kind}`)}
              </div>
              {p.checklist ? (
                <ul className="mt-1 space-y-1">
                  {p.checklist.map((c) => (
                    <li key={c} className="flex items-start gap-2 text-[13px] leading-relaxed text-foreground/90">
                      <CheckCircle2 size={13} className="mt-[3px] shrink-0 text-emerald-500/70" />
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-0.5 text-[13px] leading-relaxed text-foreground/90">
                  <GuidanceText text={p.text} />
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
