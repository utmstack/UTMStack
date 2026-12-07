// Runs a step's actions on the real console, moving the demo pointer to each element first.
import { find, isVisible, pressKey, realClick, reveal, sleep, typeInto, waitFor } from './dom'
import type { Action } from './types'

export interface PointerControls {
  moveTo: (el: HTMLElement) => Promise<void>
  press: () => Promise<void>
  hide: () => void
}

export async function runActions(actions: Action[], pointer: PointerControls, signal: AbortSignal): Promise<void> {
  for (const a of actions) {
    if (signal.aborted) return
    switch (a.do) {
      case 'wait':
        await sleep(a.ms)
        break
      case 'waitFor':
        await waitFor(a.target, a.timeout ?? 8000, signal)
        break
      case 'navigate':
        // Handled by the tour component (it owns the router); kept for completeness.
        break
      case 'key': {
        const el = a.target ? await waitFor(a.target, 3000, signal) : null
        pressKey(el, a.key)
        await sleep(250)
        break
      }
      case 'point': {
        const el = await waitFor(a.target, a.optional ? 2500 : 8000, signal)
        if (!el) break
        reveal(el)
        await sleep(250)
        await pointer.moveTo(el)
        break
      }
      case 'click': {
        if (a.skipIf && find(a.skipIf)) break
        if (a.onlyIfVisible) {
          // Tidy-up clicks (close a panel or drawer left open) only happen when there is something to close.
          const now = find(a.target)
          if (!now || !isVisible(now)) break
        }
        const el = await waitFor(a.target, a.optional ? 2500 : 8000, signal)
        if (!el || signal.aborted) break
        reveal(el)
        await sleep(300)
        await pointer.moveTo(el)
        if (signal.aborted) return
        await pointer.press()
        realClick(el)
        await sleep(450)
        break
      }
      case 'type': {
        const el = await waitFor(a.target, a.optional ? 2500 : 8000, signal)
        if (!el || signal.aborted) break
        reveal(el)
        await sleep(250)
        await pointer.moveTo(el)
        await pointer.press()
        realClick(el)
        await typeInto(el, a.text, signal)
        if (a.enter) {
          await sleep(250)
          const field = (el.matches('input, textarea') ? el : el.querySelector('input, textarea')) as HTMLElement | null
          pressKey(field ?? el, 'Enter')
        }
        await sleep(400)
        break
      }
    }
  }
}
