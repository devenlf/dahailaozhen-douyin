import type { primitives } from 'cc'
import type { Point3 as Point } from './game/config'

function mix(h: number): number {
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return (h ^ (h >>> 16)) | 1
}

// A folded strip has a bright broad face and dark narrow edge. It reads at grazing
// angles and costs four triangles per straw with no alpha texture or overdraw.
const MAX_STEMS_CAP = 3000
const strips = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4]
const palette = [
  [0.92, 0.87, 0.71], [0.88, 0.82, 0.64], [0.83, 0.76, 0.57],
  [0.77, 0.68, 0.49], [0.73, 0.64, 0.43], [0.62, 0.53, 0.36],
]
const posScratch = new Float32Array(MAX_STEMS_CAP * 6 * 3)
const colScratch = new Float32Array(MAX_STEMS_CAP * 6 * 4)
const idxScratch = new Uint16Array(MAX_STEMS_CAP * 12)
let triScratchCap = 4096
let countsScratch = new Uint16Array(triScratchCap)
let seedsScratch = new Int32Array(triScratchCap)

export function strandGeometry(
  surface: primitives.IDynamicGeometry,
  keepClear?: Point,
  maxStems = 2400,
  stemsPerSquareMetre = 96,
) {
  const p = surface.positions, normal = surface.normals, baseColor = surface.colors
  const triangles = surface.indices16
  let pLen = 0, cLen = 0, iLen = 0
  let state = 1
  function random() {
    state = Math.imul(state, 1664525) + 1013904223 | 0
    return (state >>> 0) / 4294967296
  }
  // Highly perforated chunks can have far more exposed area than the uncut mound.
  // Count first so a bounded, evenly distributed subset covers the whole chunk in that case.
  const triCount = (triangles.length / 3) | 0
  if (triCount > triScratchCap) {
    triScratchCap = Math.max(triCount, triScratchCap * 2)
    countsScratch = new Uint16Array(triScratchCap)
    seedsScratch = new Int32Array(triScratchCap)
  }
  const counts = countsScratch
  const seeds = seedsScratch
  let candidates = 0
  for (let tri = 0, t = 0; tri < triCount; tri++, t += 3) {
    const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx
    const area = Math.sqrt(cx * cx + cy * cy + cz * cz) / 2
    // Hash position, not triangle index: clearing the next cell cannot reshuffle untouched straw.
    state = mix(Math.imul(Math.round((p[a] + p[b] + p[c]) * 1000), 73856093)
      ^ Math.imul(Math.round((p[a + 1] + p[b + 1] + p[c + 1]) * 1000), 19349663)
      ^ Math.imul(Math.round((p[a + 2] + p[b + 2] + p[c + 2]) * 1000), 83492791))
    const count = Math.floor(area * stemsPerSquareMetre + random())
    counts[tri] = count
    seeds[tri] = state
    candidates += count
  }
  const limit = Math.min(candidates, Math.min(maxStems, MAX_STEMS_CAP))
  let visited = 0, assigned = 0
  for (let tri = 0; tri < triCount; tri++) {
    if (!counts[tri]) continue
    visited += counts[tri]
    const next = Math.floor(visited * limit / candidates)
    const count = next - assigned
    assigned = next
    if (!count) continue
    const t = tri * 3
    const a = triangles[t] * 3, b = triangles[t + 1] * 3, c = triangles[t + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    state = seeds[tri]
    for (let n = 0; n < count; n++) {
      let s = random(), v = random()
      if (s + v > 1) { s = 1 - s; v = 1 - v }
      const w = 1 - s - v
      const x = p[a] + s * ux + v * vx
      const y = p[a + 1] + s * uy + v * vy
      const z = p[a + 2] + s * uz + v * vz
      let nx = w * normal[a] + s * normal[b] + v * normal[c]
      let ny = w * normal[a + 1] + s * normal[b + 1] + v * normal[c + 1]
      let nz = w * normal[a + 2] + s * normal[b + 2] + v * normal[c + 2]
      const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
      nx /= nl; ny /= nl; nz /= nl
      const yaw = random() * Math.PI * 2, lift = 0.002 + random() * 0.038
      const length = 0.17 + random() * 0.056, width = 0.009 + random() * 0.004
      const pitch = (random() - 0.42) * 0.17
      const band = Math.min(5, Math.floor((1 - lift / 0.04) * 3.2 + random() * 2))
      if (keepClear && (x - keepClear[0]) ** 2 + (y - keepClear[1]) ** 2 + (z + keepClear[2]) ** 2 < 0.37 ** 2) continue
      const shade = w * baseColor[triangles[t] * 4] + s * baseColor[triangles[t + 1] * 4] + v * baseColor[triangles[t + 2] * 4]
      const [red, green, blue] = palette[band]
      // Build an orthonormal frame on the actual slope, including crater walls.
      const h = Math.sqrt(nx * nx + nz * nz)
      const tx = h > 0.0001 ? nz / h : 1, tz = h > 0.0001 ? -nx / h : 0
      const bx = ny * tz, by = nz * tx - nx * tz, bz = -ny * tx
      const co = Math.cos(yaw), si = Math.sin(yaw)
      const dx = (tx * co + bx * si + nx * pitch) * length
      const dy = (by * si + ny * pitch) * length
      const dz = (tz * co + bz * si + nz * pitch) * length
      const wx = (-tx * si + bx * co) * width, wy = by * co * width, wz = (-tz * si + bz * co) * width
      const offset = pLen / 3
      for (let row = 0; row < 3; row++) {
        const side = row === 0 ? -1 : row === 1 ? 0.55 : 1
        const top = lift + (row === 1 ? 0.005 : 0)
        const light = (row === 0 ? 0.91 : row === 1 ? 1.06 : 0.74) * shade
        for (let end = -1; end <= 1; end += 2) {
          posScratch[pLen++] = x + nx * top + side * wx + end * dx
          posScratch[pLen++] = y + ny * top + side * wy + end * dy
          posScratch[pLen++] = z + nz * top + side * wz + end * dz
          colScratch[cLen++] = red * light
          colScratch[cLen++] = green * light
          colScratch[cLen++] = blue * light
          colScratch[cLen++] = 1
        }
      }
      for (let k = 0; k < 12; k++) idxScratch[iLen++] = offset + strips[k]
    }
  }
  if (!iLen) return
  const { minPos: l, maxPos: h } = surface
  return {
    positions: posScratch.slice(0, pLen),
    colors: colScratch.slice(0, cLen),
    indices16: idxScratch.slice(0, iLen),
    minPos: { x: l.x - 0.28, y: l.y - 0.28, z: l.z - 0.28 },
    maxPos: { x: h.x + 0.28, y: h.y + 0.28, z: h.z + 0.28 },
  }
}
