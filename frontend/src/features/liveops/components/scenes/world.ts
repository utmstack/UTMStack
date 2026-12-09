import type { Pt } from '../geometry'

const LAND: [number, number][][] = [
  [[-168, 66], [-140, 70], [-95, 72], [-75, 62], [-60, 50], [-80, 30], [-97, 25], [-105, 20], [-118, 32], [-125, 48], [-150, 60]],
  [[-80, 10], [-60, 8], [-35, -8], [-40, -22], [-55, -35], [-70, -52], [-75, -40], [-81, -5]],
  [[-10, 36], [0, 44], [-5, 48], [8, 55], [20, 60], [30, 70], [45, 68], [40, 45], [28, 40], [12, 38]],
  [[-17, 21], [-5, 36], [11, 37], [32, 31], [43, 12], [51, 11], [40, -15], [30, -34], [18, -34], [12, -5], [-10, 5]],
  [[40, 45], [55, 70], [100, 77], [140, 72], [170, 66], [140, 50], [122, 30], [108, 18], [100, 2], [80, 8], [72, 22], [58, 25], [48, 30]],
  [[114, -22], [130, -12], [145, -15], [153, -28], [146, -39], [130, -32], [115, -34]],
]

function inside(lon: number, lat: number, poly: [number, number][]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}

export const proj = (lon: number, lat: number): Pt => ({ x: 60 + ((lon + 180) / 360) * 880, y: 134 + ((90 - lat) / 180) * 244 })

let dots: Pt[] | null = null
export function landDots() {
  if (dots) return dots
  dots = []
  for (let lat = 76; lat >= -56; lat -= 4) {
    for (let lon = -170; lon <= 178; lon += 4) {
      if (LAND.some((p) => inside(lon, lat, p))) dots.push(proj(lon, lat))
    }
  }
  return dots
}
