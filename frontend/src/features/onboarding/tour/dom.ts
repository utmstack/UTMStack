/** True when the element is rendered and at least partly inside the window. */
export function isVisible(el: Element): boolean {
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const style = window.getComputedStyle(el)
  if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false
  return r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth
}

export function find(selector: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(selector)
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Waits until an element appears (pages load their data first). */
export async function waitFor(selector: string, timeout = 8000, signal?: AbortSignal): Promise<HTMLElement | null> {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (signal?.aborted) return null
    const el = find(selector)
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
