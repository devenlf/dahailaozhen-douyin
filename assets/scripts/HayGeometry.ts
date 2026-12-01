import type { primitives } from 'cc'
import { HAY_CFG } from './game/config'
import type { GrassGrid } from './game/grid'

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

export function grassGeometry(grid: GrassGrid, id: number): primitives.IDynamicGeometry | undefined {
  const i0 = (id % grid.chunksX) * chunk
  const j0 = (Math.floor(id / grid.chunksX) % grid.chunksY) * chunk
  const k0 = Math.floor(id / (grid.chunksX * grid.chunksY)) * chunk
  const { x0, y0, z0 } = grid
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
    if (corners.every(off => (density[base + off] > solid) === inside)) continue
    for (let n = 0; n < 8; n++) values[n] = density[base + corners[n]]
    let vx = 0, vy = 0, vz = 0, crossings = 0
    for (const [a, b] of edges) {
      if ((values[a] > solid) === (values[b] > solid)) continue
      const t = (solid - values[a]) / (values[b] - values[a])
      vx += (a & 1) + ((a ^ b) === 1 ? t : 0)
      vy += ((a >> 1) & 1) + ((a ^ b) === 2 ? t : 0)
      vz += (a >> 2) + ((a ^ b) === 4 ? t : 0)
      crossings++
    }
    let gx = 0, gy = 0, gz = 0
    for (const off of corners) {
      const k = base + off
      gx += density[k - 1] - density[k + 1]
      gy += density[k - side] - density[k + side]
      gz += density[k - plane] - density[k + plane]
    }
    const length = Math.sqrt(gx * gx + gy * gy + gz * gz)
    if (length) { gx /= length; gy /= length; gz /= length }
    else gy = 1
    let fill = 0
    for (const off of cavityOffsets) fill += density[base + off]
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
  }

  projectionIndex.fill(-1)
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = []
  const minPos = { x: Infinity, y: Infinity, z: Infinity }
  const maxPos = { x: -Infinity, y: -Infinity, z: -Infinity }
  function vertex(cube: number, axis: number) {
    const key = cube * 3 + axis
    if (projectionIndex[key] >= 0) return projectionIndex[key]
    const index = positions.length / 3
    projectionIndex[key] = index
    const p = cube * 7
    const x = surface[p], y = surface[p + 1], z = surface[p + 2], shade = surface[p + 6]
    positions.push(x, y, z)
    normals.push(surface[p + 3], surface[p + 4], surface[p + 5])
    colors.push(shade, shade ** 1.25 * 0.99, shade ** 1.5 * 0.97, 1)
    if (axis === 1) uvs.push(x / 1.5, -z / 1.5)
    else if (axis === 0) uvs.push(-z / 1.5 + 0.37, y / 1.5 + 0.11)
    else uvs.push(x / 1.5 + 0.71, y / 1.5 + 0.53)
    minPos.x = Math.min(minPos.x, x); maxPos.x = Math.max(maxPos.x, x)
    minPos.y = Math.min(minPos.y, y); maxPos.y = Math.max(maxPos.y, y)
    minPos.z = Math.min(minPos.z, z); maxPos.z = Math.max(maxPos.z, z)
    return index
  }
  function triangle(a: number, b: number, c: number) {
    const p = a * 7, q = b * 7, r = c * 7
    const ux = surface[q] - surface[p], uy = surface[q + 1] - surface[p + 1], uz = surface[q + 2] - surface[p + 2]
    const vx = surface[r] - surface[p], vy = surface[r + 1] - surface[p + 1], vz = surface[r + 2] - surface[p + 2]
    const ax = Math.abs(uy * vz - uz * vy), ay = Math.abs(uz * vx - ux * vz), az = Math.abs(ux * vy - uy * vx)
    const axis = ay >= ax && ay >= az ? 1 : ax >= az ? 0 : 2
    indices.push(vertex(a, axis), vertex(b, axis), vertex(c, axis))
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
  if (!indices.length) return
  return {
    positions: Float32Array.from(positions), normals: Float32Array.from(normals), colors: Float32Array.from(colors),
    uvs: Float32Array.from(uvs), indices16: Uint16Array.from(indices), minPos, maxPos,
  }
}
