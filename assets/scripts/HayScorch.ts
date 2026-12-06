import type { primitives } from 'cc'
import type { Point3 as Point } from './game/config'

export interface Scorch {
  point: Point
  radius: number
  time: number
  charred: boolean
}

export function surfaceDistance(geometry: primitives.IDynamicGeometry, [x, y, z]: Point) {
  const lo = geometry.minPos, hi = geometry.maxPos
  const dx = Math.max(0, lo.x - x, x - hi.x), dy = Math.max(0, lo.y - y, y - hi.y)
  const dz = Math.max(0, lo.z + z, -z - hi.z)
  return dx * dx + dy * dy + dz * dz
}

export function markHay(
  marks: Scorch[],
  point: Point,
  radius: number,
  time: number,
  invalidate: (mark: Scorch) => void,
  maxMarks = 18,
  minGap = 0.24,
) {
  const rTol = minGap * 0.45
  const near = marks.find(mark => Math.abs(radius - mark.radius) < rTol
    && mark.point.every((v, i) => Math.abs(v - point[i]) < minGap))
  if (near) {
    near.time = time
    return
  }
  while (marks.length >= maxMarks) invalidate(marks.shift()!)
  const mark = { point: [...point] as Point, radius, time, charred: false }
  marks.push(mark)
  invalidate(mark)
}

export function ageMarks(marks: Scorch[], time: number, invalidate: (mark: Scorch) => void) {
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i], age = time - mark.time
    if (age >= 1.2) marks.splice(i, 1)
    else if (age >= 0.55 && !mark.charred) mark.charred = true
    else continue
    invalidate(mark)
  }
}

const locX = new Float32Array(32)
const locY = new Float32Array(32)
const locZ = new Float32Array(32)
const locInvR2 = new Float32Array(32)
const locR = new Float32Array(32)
const locG = new Float32Array(32)
const locB = new Float32Array(32)

// Apply the same spatial field to both the textured base and every individual stem
// vertex. A long straw crossing the rim can have a brown root and a pale tip.
export function scorchedColors(geometry: primitives.IDynamicGeometry, marks: Scorch[], reuse?: Float32Array) {
  const base = geometry.colors
  let localCount = 0
  for (let m = 0; m < marks.length && localCount < 32; m++) {
    const mark = marks[m]
    const r2 = mark.radius * mark.radius
    if (surfaceDistance(geometry, mark.point) >= r2) continue
    locX[localCount] = mark.point[0]
    locY[localCount] = mark.point[1]
    locZ[localCount] = mark.point[2]
    locInvR2[localCount] = 1 / r2
    locR[localCount] = mark.charred ? 0.57 : 0.32
    locG[localCount] = mark.charred ? 0.62 : 0.47
    locB[localCount] = mark.charred ? 0.66 : 0.55
    localCount++
  }
  if (!localCount) return base
  const result = reuse?.length === base.length ? reuse : new Float32Array(base.length)
  result.set(base)
  const p = geometry.positions
  for (let i = 0, j = 0; i < p.length; i += 3, j += 4) {
    let red = 1, green = 1, blue = 1
    const px = p[i], py = p[i + 1], pz = p[i + 2]
    for (let m = 0; m < localCount; m++) {
      const dx = px - locX[m], dy = py - locY[m], dz = pz + locZ[m]
      const t = 1 - (dx * dx + dy * dy + dz * dz) * locInvR2[m]
      if (t <= 0) continue
      const strength = t * t * (3 - 2 * t)
      const nr = 1 - strength * locR[m]
      const ng = 1 - strength * locG[m]
      const nb = 1 - strength * locB[m]
      if (nr < red) red = nr
      if (ng < green) green = ng
      if (nb < blue) blue = nb
    }
    result[j] *= red
    result[j + 1] *= green
    result[j + 2] *= blue
  }
  return result
}
