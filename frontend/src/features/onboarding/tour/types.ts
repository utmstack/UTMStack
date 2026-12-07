import type { TargetSpec } from './dom'

/** Something the tour does on the real console before it explains a step. */
export type Action =
  /** Click an element (skipped when `skipIf` is already on screen, so going Back does not toggle things twice). */
  | { do: 'click'; target: TargetSpec; skipIf?: TargetSpec; optional?: boolean; onlyIfVisible?: boolean }
  /** Type into an input or textarea; `enter` presses Enter afterwards. */
  | { do: 'type'; target: TargetSpec; text: string; enter?: boolean; optional?: boolean }
  | { do: 'key'; key: string; target?: TargetSpec }
  | { do: 'wait'; ms: number }
  | { do: 'waitFor'; target: TargetSpec; timeout?: number; optional?: boolean }
  | { do: 'navigate'; to: string }
  /** Hover so the visitor sees what the pointer is about to use. */
  | { do: 'point'; target: TargetSpec; optional?: boolean }

export interface Step {
  id: string
  /** The feature area, shown above the title. */
  chapter: string
  /** Page the step happens on (the tour navigates there first). */
  route?: string
  /** What to do on the page before explaining (open a drawer, type a search...). */
  before?: Action[]
  /** The element to highlight. Without one, the card shows in the middle. */
  target?: TargetSpec
  placement?: 'auto' | 'right' | 'left' | 'top' | 'bottom' | 'center'
  title: string
  body: string
  /** Autoplay reading time in ms (default from the text length). */
  hold?: number
  /** Extra space around the highlight. */
  padding?: number
  /** Buttons to outside pages (the last stop offers the free trial and a call). */
  links?: { label: string; href: string; primary?: boolean }[]
}
