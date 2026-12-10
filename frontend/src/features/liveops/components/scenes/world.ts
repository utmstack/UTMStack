import type { Pt } from '../geometry'

// Equirectangular bounds shared by pins and Natural Earth's public-domain 1:110m land
// (natural-earth-vector v5.1.2, ne_110m_land, simplified to 0.32 degrees).
export const mapBounds = { x: 65, y: 127, width: 495, height: 247.5 }
export const proj = (lon: number, lat: number): Pt => ({
  x: mapBounds.x + ((lon + 180) / 360) * mapBounds.width,
  y: mapBounds.y + ((90 - lat) / 180) * mapBounds.height,
})

// Chronological observations on opposite sides of the date line meet at the map edge.
export function observationPath(a: Pt, b: Pt) {
  const dx = b.x - a.x
  if (Math.abs(dx) <= mapBounds.width / 2) return `M${a.x} ${a.y}L${b.x} ${b.y}`
  const edge = dx > 0 ? mapBounds.x : mapBounds.x + mapBounds.width
  const opposite = dx > 0 ? edge + mapBounds.width : edge - mapBounds.width
  const y = a.y + ((b.y - a.y) * (edge - a.x)) / (dx - Math.sign(dx) * mapBounds.width)
  if (!Number.isFinite(y)) return ''
  return `M${a.x} ${a.y}L${edge} ${y}M${opposite} ${y}L${b.x} ${b.y}`
}
