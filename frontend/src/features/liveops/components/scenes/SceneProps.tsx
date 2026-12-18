import type { Party, Scene } from '../../model'
export interface SceneProps {
  scene: Scene
  t: number
  tr: (key: string, options?: Record<string, unknown>) => string
  expandedMap?: boolean
  selectedId?: string
  onSelect: (p: Party) => void
}
