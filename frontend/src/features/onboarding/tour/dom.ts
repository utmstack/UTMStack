// Finding and driving elements of the real console for the tour: the tour points at what is on
// screen and, when it plays by itself, clicks and types like a person would.
import i18n from '@/shared/i18n'

/** How the tour finds an element: a CSS selector, optionally narrowed to elements whose text matches.
 * A target can also carry an i18n key (`tr`): the tour then resolves the *current* language's
 * string at match time, so it keeps pointing at the right console label no matter the UI language. */
export interface Target {
  selector: string
  text?: string | RegExp
  /** Which match to take when several qualify (default: the first visible one). */
  index?: number
  /** Look only inside the element matched by this selector. */
  within?: string
  /** Highlight an ancestor instead: how many levels to climb, or a selector to climb to. */
  up?: number | string
  /** i18n key of the console text this target stands for (resolved at match time). */
  tr?: string
}

export type TargetSpec = string | Target

function norm(t: TargetSpec): Target {
  return typeof t === 'string' ? { selector: t } : t
}

/** Resolve a target to a concrete selector. When it carries an i18n key (`tr`), the live
 * language's string is dropped into the selector in place of `{tr}`, so the tour keeps pointing
 * at the right console label (a placeholder, an aria-label, …) in whatever language the UI is in. */
function resolveSelector(t: Target): string {
  if (t.tr) {
    const translated = i18n.t(t.tr)
    return t.selector.replace('{tr}', translated)
  }
  return t.selector
}

/** True when the element is rendered and at least partly inside the window. */
export function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const style = window.getComputedStyle(el)
  if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false
  return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth
}

/** Elements belonging to the demo layer itself are never targets. */
const isDemoUi = (el: Element) => !!el.closest('[data-demo-ui]')

export function find(spec: TargetSpec): HTMLElement | null {
  const t = norm(spec)
  const selector = resolveSelector(t)
  const roots: ParentNode[] = t.within ? [...document.querySelectorAll(t.within)] : [document]
  const all: HTMLElement[] = []
  for (const root of roots) {
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      if (isDemoUi(el)) continue
      // A `tr` target matches on the live translation of its key; a `text` target on the literal.
      const needle = t.tr !== undefined ? i18n.t(t.tr) : t.text
      if (needle !== undefined) {
        const text = (el.innerText || el.textContent || '').trim()
        const match = typeof needle === 'string' ? text.toLowerCase().includes(needle.toLowerCase()) : needle.test(text)
        if (!match) continue
      }
      all.push(el)
    }
  }
  const rendered = all.filter((el) => {
    const r = el.getBoundingClientRect()
    return r.width > 1 && r.height > 1
  })
  const byIndex = t.index !== undefined
  const hit = byIndex ? rendered[t.index!] ?? null : rendered.find(isVisible) ?? rendered[0] ?? null
  if (!hit || t.up === undefined) return hit
  if (typeof t.up === 'string') return (hit.closest(t.up) as HTMLElement | null) ?? hit
  let el: HTMLElement = hit
  for (let i = 0; i < t.up && el.parentElement; i++) el = el.parentElement
  return el
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Waits until an element appears (pages load their data first). */
export async function waitFor(spec: TargetSpec, timeout = 8000, signal?: AbortSignal): Promise<HTMLElement | null> {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (signal?.aborted) return null
    const el = find(spec)
    if (el) return el
    await sleep(120)
  }
  return null
}

/** Brings an element into view inside whatever scrolls around it. */
export function reveal(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  const margin = 90
  if (r.top < margin || r.bottom > window.innerHeight - margin || r.left < 0 || r.right > window.innerWidth) {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
  }
}

/** A full pointer + mouse + click sequence, so menus that open on pointer-down react too. */
export function realClick(el: HTMLElement) {
  const r = el.getBoundingClientRect()
  const opts = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, view: window }
  el.dispatchEvent(new PointerEvent('pointerover', { ...opts, pointerType: 'mouse' }))
  el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerType: 'mouse', isPrimary: true }))
  el.dispatchEvent(new MouseEvent('mousedown', opts))
  el.focus?.({ preventScroll: true })
  el.dispatchEvent(new PointerEvent('pointerup', { ...opts, pointerType: 'mouse', isPrimary: true }))
  el.dispatchEvent(new MouseEvent('mouseup', opts))
  el.dispatchEvent(new MouseEvent('click', opts))
}

/** Sets the value of an input or textarea the way React notices it. */
export function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Types text one character at a time (what a visitor watching autoplay sees). */
export async function typeInto(el: HTMLElement, text: string, signal?: AbortSignal, perChar = 28) {
  const field = (el.matches('input, textarea') ? el : el.querySelector('input, textarea')) as HTMLInputElement | HTMLTextAreaElement | null
  if (!field) return
  field.focus({ preventScroll: true })
  if (field.isContentEditable) return
  setValue(field, '')
  let current = ''
  for (const ch of text) {
    if (signal?.aborted) return
    current += ch
    setValue(field, current)
    await sleep(perChar + Math.random() * perChar)
  }
}

export function pressKey(el: HTMLElement | null, key: string) {
  const target = el ?? (document.activeElement as HTMLElement) ?? document.body
  const opts = { key, code: key === 'Enter' ? 'Enter' : key, bubbles: true, cancelable: true }
  target.dispatchEvent(new KeyboardEvent('keydown', opts))
  target.dispatchEvent(new KeyboardEvent('keypress', opts))
  target.dispatchEvent(new KeyboardEvent('keyup', opts))
}
