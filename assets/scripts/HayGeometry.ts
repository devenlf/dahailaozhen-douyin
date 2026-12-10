import type { primitives } from 'cc'
import { HAY_CFG } from './game/config'
import type { GrassGrid } from './game/grid'
import { TAPTAP_RULES } from './platform'

/** 抖音版分钟救灾：灾草按种类着色（LUA game/disasterhay.lua:326-335 的 tint），由 grid.provenance 提供。 */
interface HayTinter {
  hasTint(): boolean
  cellTint(id: number): readonly [number, number, number] | null
}
function tinterOf(grid: GrassGrid): HayTinter | null {
  const p = grid.provenance as unknown as Partial<HayTinter> | null
  return p && typeof p.cellTint === 'function' && typeof p.hasTint === 'function' && p.hasTint() ? (p as HayTinter) : null
}

const chunk = HAY_CFG.chunkCells
const cell = HAY_CFG.cellSize
const full = HAY_CFG.densityMax
const solid = HAY_CFG.solidMin

const side = chunk + 4
const plane = side * side
const cubes = chunk + 1
const cubePlane = cubes * cubes
const cubeCount = cubePlane * cubes
const corners = [0, 1, side, side + 1, plane, plane + 1, plane + side, plane + side + 1]
const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
const cavityOffsets: number[] = []
for (let z = -1; z <= 2; z++) for (let y = -1; y <= 2; y++) for (let x = -1; x <= 2; x++) {
  cavityOffsets.push(x + y * side + z * plane)
}

const density = new Uint8Array(side * plane)
const surface = new Float32Array(cubeCount * 7)
const projectionIndex = new Int32Array(cubeCount * 3)
const values = new Uint8Array(8)
const posOut = new Float32Array(cubeCount * 9)
const nrmOut = new Float32Array(cubeCount * 9)
const colOut = new Float32Array(cubeCount * 12)
const uvOut = new Float32Array(cubeCount * 6)
const idxOut = new Uint16Array(chunk * chunk * chunk * 18)
const c1 = 1, c2 = side, c3 = side + 1, c4 = plane, c5 = plane + 1, c6 = plane + side, c7 = plane + side + 1
const cubeTint = new Float32Array(cubeCount * 3)
const cubeTinted = new Uint8Array(cubeCount)

export function grassGeometry(grid: GrassGrid, id: number): primitives.IDynamicGeometry | undefined {
  const i0 = (id % grid.chunksX) * chunk
  const j0 = (Math.floor(id / grid.chunksX) % grid.chunksY) * chunk
  const k0 = Math.floor(id / (grid.chunksX * grid.chunksY)) * chunk
  const { x0, y0, z0 } = grid
  const tinter = TAPTAP_RULES ? tinterOf(grid) : null
  let hasHay = false, hasAir = false
  for (let z = 0; z < side; z++) for (let y = 0; y < side; y++) {
    const j = Math.max(0, j0 + y - 2)
    const row = z * plane + y * side
    for (let x = 0; x < side; x++) {
      const d = grid.get(i0 + x - 2, j, k0 + z - 2)
      density[row + x] = d
      if (d > solid) hasHay = true
      else hasAir = true
    }
  }
  if (!hasHay || !hasAir) return
  for (let z = 0; z < cubes; z++) for (let y = 0; y < cubes; y++) for (let x = 0; x < cubes; x++) {
    const base = (z + 1) * plane + (y + 1) * side + x + 1
    const inside = density[base] > solid
    if (
      (density[base + c1] > solid) === inside &&
      (density[base + c2] > solid) === inside &&
      (density[base + c3] > solid) === inside &&
      (density[base + c4] > solid) === inside &&
      (density[base + c5] > solid) === inside &&
      (density[base + c6] > solid) === inside &&
      (density[base + c7] > solid) === inside
    ) continue
    for (let n = 0; n < 8; n++) values[n] = density[base + corners[n]]
    let vx = 0, vy = 0, vz = 0, crossings = 0
    for (let e = 0; e < 12; e++) {
      const pair = edges[e]
      const a = pair[0], b = pair[1]
      if ((values[a] > solid) === (values[b] > solid)) continue
      const t = (solid - values[a]) / (values[b] - values[a])
      vx += (a & 1) + ((a ^ b) === 1 ? t : 0)
      vy += ((a >> 1) & 1) + ((a ^ b) === 2 ? t : 0)
      vz += (a >> 2) + ((a ^ b) === 4 ? t : 0)
      crossings++
    }
    let gx = 0, gy = 0, gz = 0
    for (let n = 0; n < 8; n++) {
      const k = base + corners[n]
      gx += density[k - 1] - density[k + 1]
      gy += density[k - side] - density[k + side]
      gz += density[k - plane] - density[k + plane]
    }
    const length = Math.sqrt(gx * gx + gy * gy + gz * gz)
    if (length) { gx /= length; gy /= length; gz /= length }
    else gy = 1
    let fill = 0
    for (let n = 0; n < cavityOffsets.length; n++) fill += density[base + cavityOffsets[n]]
    const cavity = Math.max(-0.15, Math.min(1, fill / (32 * full) - 1))
    const p = (x + y * cubes + z * cubePlane) * 7
    surface[p] = x0 + (i0 + x - 0.5 + vx / crossings) * cell
    surface[p + 1] = y0 + (j0 + y - 0.5 + vy / crossings) * cell
    surface[p + 2] = -(z0 + (k0 + z - 0.5 + vz / crossings) * cell)
    surface[p + 3] = gx
    surface[p + 4] = gy
    surface[p + 5] = -gz
    const diffuse = 0.86 + 0.14 * (gx * -0.48 + gy * 0.84 + gz * -0.25)
    surface[p + 6] = (1 - 0.14 * (1 - gy)) * (1 - 0.42 * cavity) * diffuse
    if (tinter) {
      // 这个顶点周围 8 个格子里只要有灾草，就按该灾草种类着色。
      const cube = x + y * cubes + z * cubePlane
      cubeTinted[cube] = 0
      for (let n = 0; n < 8; n++) {
        if (values[n] <= solid) continue
        const ci = i0 + x - 1 + (n & 1), cj = j0 + y - 1 + ((n >> 1) & 1), ck = k0 + z - 1 + (n >> 2)
        if (!grid.inBounds(ci, cj, ck)) continue
        const t = tinter.cellTint(grid.idx(ci, cj, ck))
        if (t) { cubeTinted[cube] = 1; cubeTint[cube * 3] = t[0]; cubeTint[cube * 3 + 1] = t[1]; cubeTint[cube * 3 + 2] = t[2]; break }
      }
    }
  }

  projectionIndex.fill(-1)
  let pLen = 0, cLen = 0, uLen = 0, iLen = 0
  const minPos = { x: Infinity, y: Infinity, z: Infinity }
  const maxPos = { x: -Infinity, y: -Infinity, z: -Infinity }
  function vertex(cube: number, axis: number) {
    const key = cube * 3 + axis
    const existing = projectionIndex[key]
    if (existing >= 0) return existing
    const index = pLen / 3
    projectionIndex[key] = index
    const p = cube * 7
    const x = surface[p], y = surface[p + 1], z = surface[p + 2], shade = surface[p + 6]
    posOut[pLen] = x; posOut[pLen + 1] = y; posOut[pLen + 2] = z
    nrmOut[pLen] = surface[p + 3]; nrmOut[pLen + 1] = surface[p + 4]; nrmOut[pLen + 2] = surface[p + 5]
    pLen += 3
    colOut[cLen] = shade
    colOut[cLen + 1] = shade ** 1.25 * 0.99
    colOut[cLen + 2] = shade ** 1.5 * 0.97
    colOut[cLen + 3] = 1
    if (tinter && cubeTinted[cube]) {
      colOut[cLen] = shade * cubeTint[cube * 3]
      colOut[cLen + 1] = shade * cubeTint[cube * 3 + 1]
      colOut[cLen + 2] = shade * cubeTint[cube * 3 + 2]
    }
    cLen += 4
    if (axis === 1) { uvOut[uLen] = x / 1.5; uvOut[uLen + 1] = -z / 1.5 }
    else if (axis === 0) { uvOut[uLen] = -z / 1.5 + 0.37; uvOut[uLen + 1] = y / 1.5 + 0.11 }
    else { uvOut[uLen] = x / 1.5 + 0.71; uvOut[uLen + 1] = y / 1.5 + 0.53 }
    uLen += 2
    if (x < minPos.x) minPos.x = x; if (x > maxPos.x) maxPos.x = x
    if (y < minPos.y) minPos.y = y; if (y > maxPos.y) maxPos.y = y
    if (z < minPos.z) minPos.z = z; if (z > maxPos.z) maxPos.z = z
    return index
  }
  function triangle(a: number, b: number, c: number) {
    const p = a * 7, q = b * 7, r = c * 7
    const ux = surface[q] - surface[p], uy = surface[q + 1] - surface[p + 1], uz = surface[q + 2] - surface[p + 2]
    const vx = surface[r] - surface[p], vy = surface[r + 1] - surface[p + 1], vz = surface[r + 2] - surface[p + 2]
    const ax = Math.abs(uy * vz - uz * vy), ay = Math.abs(uz * vx - ux * vz), az = Math.abs(ux * vy - uy * vx)
    const axis = ay >= ax && ay >= az ? 1 : ax >= az ? 0 : 2
    idxOut[iLen] = vertex(a, axis)
    idxOut[iLen + 1] = vertex(b, axis)
    idxOut[iLen + 2] = vertex(c, axis)
    iLen += 3
  }
  function quad(a: number, b: number, c: number, d: number, inside: boolean) {
    if (inside) { triangle(a, c, b); triangle(a, d, c) }
    else { triangle(d, b, c); triangle(d, a, b) }
  }
  for (let z = 1; z <= chunk; z++) for (let y = 1; y <= chunk; y++) for (let x = 1; x <= chunk; x++) {
    const base = (z + 1) * plane + (y + 1) * side + x + 1
    const p = z * cubePlane + y * cubes + x
    const inside = density[base] > solid
    if ((density[base + 1] > solid) !== inside) quad(p - cubePlane - cubes, p - cubePlane, p, p - cubes, inside)
    if ((density[base + side] > solid) !== inside) quad(p - cubePlane - 1, p - 1, p, p - cubePlane, inside)
    if ((density[base + plane] > solid) !== inside) quad(p - cubes - 1, p - cubes, p, p - 1, inside)
  }
  if (!iLen) return
  return {
    positions: posOut.slice(0, pLen),
    normals: nrmOut.slice(0, pLen),
    colors: colOut.slice(0, cLen),
    uvs: uvOut.slice(0, uLen),
    indices16: idxOut.slice(0, iLen),
    minPos,
    maxPos,
  }
}
