import {
  ESCAPE_DATA, HAY_CFG, MONSTER_DATA,
  type Aabb6, type GridLayout, type LevelConfig, type Point3,
} from './config'
import { deriveSeed, rollSeed } from './rng'

export interface RayHit {
  i: number; j: number; k: number
  idx: number
  x: number; y: number; z: number
  nx: number; ny: number; nz: number
  t: number
  dx?: number; dy?: number; dz?: number
  escapeGroup?: string
  runnerId?: number
  taskGroup?: number
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function b64Encode(bytes: number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    const n = (b0 << 16) | (b1 << 8) | b2
    out += B64[(n >>> 18) & 63]
    out += B64[(n >>> 12) & 63]
    out += i + 1 < bytes.length ? B64[(n >>> 6) & 63] : '='
    out += i + 2 < bytes.length ? B64[n & 63] : '='
  }
  return out
}

function b64Decode(str: string): Uint8Array {
  const clean = str.replace(/[^A-Za-z0-9+/]/g, '')
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64.indexOf(clean[i])
    const c1 = i + 1 < clean.length ? B64.indexOf(clean[i + 1]) : 0
    const c2 = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1
    const c3 = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1
    const n = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0)
    out.push((n >>> 16) & 0xff)
    if (c2 >= 0) out.push((n >>> 8) & 0xff)
    if (c3 >= 0) out.push(n & 0xff)
  }
  return Uint8Array.from(out)
}

export class GrassGrid {
  readonly nx: number
  readonly ny: number
  readonly nz: number
  readonly x0: number
  readonly y0: number
  readonly z0: number
  readonly cs = HAY_CFG.cellSize
  readonly chunk = HAY_CFG.chunkCells
  readonly dmax = HAY_CFG.densityMax
  readonly solidMin = HAY_CFG.solidMin
  readonly chunksX: number
  readonly chunksY: number
  readonly chunksZ: number
  readonly count: number
  readonly D: Uint8Array
  readonly colH: Int16Array
  readonly dirty = new Set<number>()
  supportBoxes: Aabb6[] = []
  remaining = 0
  initialTicks = 0

  constructor(layout: GridLayout = HAY_CFG.grid) {
    this.nx = layout.nx
    this.ny = layout.ny
    this.nz = layout.nz
    this.x0 = layout.x0
    this.y0 = layout.y0
    this.z0 = layout.z0
    this.chunksX = Math.ceil(this.nx / this.chunk)
    this.chunksY = Math.ceil(this.ny / this.chunk)
    this.chunksZ = Math.ceil(this.nz / this.chunk)
    this.count = this.nx * this.ny * this.nz
    this.D = new Uint8Array(this.count)
    this.colH = new Int16Array(this.nx * this.nz)
  }

  idx(i: number, j: number, k: number): number {
    return i + this.nx * (j + this.ny * k)
  }

  inBounds(i: number, j: number, k: number): boolean {
    return i >= 0 && i < this.nx && j >= 0 && j < this.ny && k >= 0 && k < this.nz
  }

  get(i: number, j: number, k: number): number {
    return this.inBounds(i, j, k) ? this.D[this.idx(i, j, k)] : 0
  }

  cellOf(x: number, y: number, z: number): [number, number, number] {
    return [
      Math.floor((x - this.x0) / this.cs),
      Math.floor((y - this.y0) / this.cs),
      Math.floor((z - this.z0) / this.cs),
    ]
  }

  center(i: number, j: number, k: number): Point3 {
    return [
      this.x0 + (i + 0.5) * this.cs,
      this.y0 + (j + 0.5) * this.cs,
      this.z0 + (k + 0.5) * this.cs,
    ]
  }

  chunkAxes(id: number): Point3 {
    return [
      id % this.chunksX,
      Math.floor(id / this.chunksX) % this.chunksY,
      Math.floor(id / (this.chunksX * this.chunksY)),
    ]
  }

  chunkId(cx: number, cy: number, cz: number): number {
    return cx + this.chunksX * (cy + this.chunksY * cz)
  }

  markDirtyCell(i: number, j: number, k: number) {
    this.markDirtyBox(i, j, k, i, j, k)
  }

  markDirtyBox(i0: number, j0: number, k0: number, i1: number, j1: number, k1: number) {
    const pad = 2
    const cx0 = Math.max(0, Math.floor((i0 - pad) / this.chunk))
    const cy0 = Math.max(0, Math.floor((j0 - pad) / this.chunk))
    const cz0 = Math.max(0, Math.floor((k0 - pad) / this.chunk))
    const cx1 = Math.min(this.chunksX - 1, Math.floor((i1 + pad) / this.chunk))
    const cy1 = Math.min(this.chunksY - 1, Math.floor((j1 + pad) / this.chunk))
    const cz1 = Math.min(this.chunksZ - 1, Math.floor((k1 + pad) / this.chunk))
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          this.dirty.add(this.chunkId(cx, cy, cz))
        }
      }
    }
  }

  markAllDirty() {
    const total = this.chunksX * this.chunksY * this.chunksZ
    for (let id = 0; id < total; id++) this.dirty.add(id)
  }

  clearedRatio(): number {
    if (this.initialTicks <= 0) return 0
    return Math.max(0, Math.min(1, 1 - this.remaining / this.initialTicks))
  }

  generate(level: LevelConfig, seed: number) {
    this.D.fill(0)
    this.colH.fill(0)
    this.dirty.clear()
    if (level.escape) {
      this.generateEscape()
      return
    }
    if (level.monster) {
      this.generateMonster()
      return
    }
    if (level.siege) {
      const shape: LevelConfig = {
        ...level,
        siege: undefined,
        targetU: level.targetU * 2,
        hmax: Math.max(7.5, level.hmax ?? 7.5),
      }
      this.generate(shape, seed)
      let carry = 0, total = 0
      this.colH.fill(0)
      for (let idx = 0; idx < this.D.length; idx++) {
        const n = this.D[idx] + carry
        const half = Math.floor(n / 2)
        this.D[idx] = half
        carry = n % 2
        total += half
        if (half > 0) {
          const i = idx % this.nx
          const j = Math.floor(idx / this.nx) % this.ny
          const k = Math.floor(idx / (this.nx * this.ny))
          this.colH[i + this.nx * k] = j + 1
        }
      }
      this.initialTicks = total
      this.remaining = total
      this.markAllDirty()
      return
    }

    const smooth = (t: number) => t * t * (3 - 2 * t)
    const valueNoise = (nSeed: number, x: number, z: number, scale: number) => {
      const fx = x / scale, fz = z / scale
      const xi = Math.floor(fx), zi = Math.floor(fz)
      const tx = smooth(fx - xi), tz = smooth(fz - zi)
      const r00 = rollSeed(nSeed, xi, zi)
      const r10 = rollSeed(nSeed, xi + 1, zi)
      const r01 = rollSeed(nSeed, xi, zi + 1)
      const r11 = rollSeed(nSeed, xi + 1, zi + 1)
      const a = r00 + (r10 - r00) * tx
      const b = r01 + (r11 - r01) * tx
      return a + (b - a) * tz
    }

    const a = level.area ?? { x0: -16, x1: 16, z0: -11.5, z1: 11.5 }
    const cx = (a.x0 + a.x1) * 0.5, cz = (a.z0 + a.z1) * 0.5
    const ax = (a.x1 - a.x0) * 0.5, az = (a.z1 - a.z0) * 0.5
    const p = level.shapeExp ?? 3
    const q = level.plateau ?? 2.2
    const soft = level.edgeSoft ?? 0.7
    const ramp = level.ramp
    const round = level.cornerRadius ?? 2.0
    const hmax = level.hmax ?? 7.5
    const nseed = deriveSeed(seed, 'hayshape')

    interface ColSpec { i: number; k: number; h: number; bottom?: number; cap?: number }
    const cols: ColSpec[] = []

    for (let k = 0; k < this.nz; k++) {
      for (let i = 0; i < this.nx; i++) {
        const [x, , z] = this.center(i, 0, k)
        let base = 0
        if (ramp !== undefined) {
          const qx = Math.max(0, Math.abs(x - cx) - (ax - round))
          const qz = Math.max(0, Math.abs(z - cz) - (az - round))
          const inside = Math.min(0, Math.max(Math.abs(x - cx) - (ax - round), Math.abs(z - cz) - (az - round)))
          const sd = Math.hypot(qx, qz) + inside - round
          const d = -sd
          if (d > 0) {
            const t = Math.min(1, d / ramp)
            base = t * t * (3 - 2 * t)
          }
        } else {
          const u = Math.abs(x - cx) / ax, v = Math.abs(z - cz) / az
          if (u < 1 && v < 1) {
            const r = Math.pow(Math.pow(u, p) + Math.pow(v, p), 1 / p)
            if (r < 1) base = Math.pow(1 - Math.pow(r, q), soft)
          }
        }
        if (base > 0) {
          const n = (valueNoise(nseed, x, z, 3.5) - 0.5) * 0.24 + (valueNoise(nseed + 7, x, z, 1.2) - 0.5) * 0.10
          const h = hmax * base * (0.9 + n)
          if (h > 0) cols.push({ i, k, h })
        }
      }
    }

    if (level.raisedHay) {
      for (const r of level.raisedHay) {
        const [i0, , k0] = this.cellOf(r.x0, r.y, r.z0)
        const [i1, , k1] = this.cellOf(r.x1, r.y, r.z1)
        const bottom = Math.ceil((r.y - this.y0) / this.cs - 1e-9)
        const cap = Math.min(this.ny - bottom, Math.ceil(r.height / this.cs))
        for (let k = Math.max(0, k0); k <= Math.min(this.nz - 1, k1); k++) {
          for (let i = Math.max(0, i0); i <= Math.min(this.nx - 1, i1); i++) {
            const [x, , z] = this.center(i, 0, k)
            if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) {
              const edge = Math.min(1, (x - r.x0) / 1.2, (r.x1 - x) / 1.2)
              const across = Math.abs((2 * (z - r.z0)) / (r.z1 - r.z0) - 1)
              const shape = r.crates > 0 ? (0.3 + 0.7 * (1 - across * across)) * (0.35 + 0.65 * edge) : 1
              const noise = 0.72 + 0.28 * valueNoise(nseed + 31, x, z, 2.1)
              cols.push({ i, k, h: r.height * shape * noise, bottom, cap })
            }
          }
        }
      }
    }

    const dm = this.dmax
    const targetTicks = Math.round(level.targetU * dm)
    const maxCells = Math.min(this.ny, Math.floor(hmax / this.cs + 1e-9))

    const rawTicks = (s: number, c: ColSpec): [number, number] => {
      const cap = c.cap ?? maxCells
      const v = Math.min(cap, (s * c.h) / this.cs)
      let full = Math.floor(v)
      let top = full < cap ? Math.floor((v - full) * dm + 0.5) : 0
      if (top >= dm) { full += 1; top = 0 }
      return [full * dm + top, v]
    }

    let originalScale = 0
    if (level.raisedHay) {
      let lo = 0, hi = 4
      for (let it = 0; it < 60; it++) {
        const mid = (lo + hi) * 0.5
        let tot = 0
        for (const c of cols) if (c.bottom === undefined) tot += rawTicks(mid, c)[0]
        if (tot < targetTicks) lo = mid
        else hi = mid
      }
      originalScale = lo
    }

    const colTicks = (s: number, c: ColSpec): [number, number] => {
      if (!level.raisedHay) return rawTicks(s, c)
      if (c.bottom !== undefined) return rawTicks(1, c)
      const original = Math.min(maxCells, (originalScale * c.h) / this.cs)
      const low = Math.min(original, 2.5 / this.cs)
      const cells = low + s * (original - low)
      return rawTicks((cells * this.cs) / c.h, c)
    }

    let lo = 0.0, hi = 4.0
    for (let it = 0; it < 60; it++) {
      const mid = (lo + hi) * 0.5
      let tot = 0
      for (const c of cols) tot += colTicks(mid, c)[0]
      if (tot < targetTicks) lo = mid
      else hi = mid
    }
    const s = lo
    const ticks = new Int32Array(cols.length)
    const resid = new Float64Array(cols.length)
    let sum = 0
    for (let n = 0; n < cols.length; n++) {
      const [t, v] = colTicks(s, cols[n])
      ticks[n] = t
      resid[n] = v * dm - t
      sum += t
    }
    const order = Array.from({ length: cols.length }, (_, idx) => idx)
    order.sort((x, y) => (resid[x] !== resid[y] ? resid[y] - resid[x] : x - y))

    let need = targetTicks - sum
    let ptr = 0
    let guard = 0
    const maxGuard = 100 * order.length + 1000000
    while (need !== 0 && order.length > 0 && guard < maxGuard) {
      const n = order[ptr]
      const capTicks = (cols[n].cap ?? maxCells) * dm
      if (need > 0 && ticks[n] < capTicks) { ticks[n] += 1; need -= 1 }
      else if (need < 0 && ticks[n] > 0) { ticks[n] -= 1; need += 1 }
      ptr = (ptr + 1) % order.length
      guard += 1
    }

    for (let n = 0; n < cols.length; n++) {
      const c = cols[n]
      const t = ticks[n]
      const bottom = c.bottom ?? 0
      const full = Math.floor(t / dm)
      const top = t % dm
      if (bottom === 0) {
        this.colH[c.i + this.nx * c.k] = full + (top > 0 ? 1 : 0)
      } else {
        this.colH[c.i + this.nx * c.k] = Math.max(this.colH[c.i + this.nx * c.k], bottom + full + (top > 0 ? 1 : 0))
      }
      for (let j = bottom; j < bottom + full && j < this.ny; j++) {
        this.D[this.idx(c.i, j, c.k)] = dm
      }
      if (top > 0 && bottom + full < this.ny) {
        this.D[this.idx(c.i, bottom + full, c.k)] = top
      }
    }

    this.initialTicks = targetTicks - need
    this.remaining = this.initialTicks
    this.markAllDirty()
  }

  private generateEscape() {
    let sum = 0
    for (const r of ESCAPE_DATA.regions) {
      let left = r.count
      for (let j = 0; j < r.h && left > 0; j++) {
        for (let k = r.k0; k <= r.k1 && left > 0; k++) {
          for (let i = r.i0; i <= r.i1 && left > 0; i++) {
            if (!this.inBounds(i, j, k)) continue
            const id = this.idx(i, j, k)
            if (this.D[id] === 0) {
              this.D[id] = this.dmax
              sum += this.dmax
              if (j + 1 > this.colH[i + this.nx * k]) this.colH[i + this.nx * k] = j + 1
            }
            left--
          }
        }
      }
    }
    this.initialTicks = sum
    this.remaining = sum
    this.markAllDirty()
  }

  private generateMonster() {
    const shapes = [...MONSTER_DATA.body, ...MONSTER_DATA.supplies]
    let sum = 0
    for (const s of shapes) {
      const [i0, j0, k0] = this.cellOf(s.x - s.rx, s.y - s.ry, s.z - s.rz)
      const [i1, j1, k1] = this.cellOf(s.x + s.rx, s.y + s.ry, s.z + s.rz)
      for (let k = Math.max(0, k0); k <= Math.min(this.nz - 1, k1); k++) {
        for (let j = Math.max(0, j0); j <= Math.min(this.ny - 1, j1); j++) {
          for (let i = Math.max(0, i0); i <= Math.min(this.nx - 1, i1); i++) {
            const [x, y, z] = this.center(i, j, k)
            const q = ((x - s.x) / s.rx) ** 2 + ((y - s.y) / s.ry) ** 2 + ((z - s.z) / s.rz) ** 2
            const d = Math.min(this.dmax, Math.max(0, Math.floor((1 - q) * 8 * this.dmax)))
            if (d > this.solidMin) {
              const id = this.idx(i, j, k)
              if (d > this.D[id]) {
                sum += d - this.D[id]
                this.D[id] = d
                if (j + 1 > this.colH[i + this.nx * k]) this.colH[i + this.nx * k] = j + 1
              }
            }
          }
        }
      }
    }
    this.initialTicks = sum
    this.remaining = sum
    this.markAllDirty()
  }

  removeSphere(cx: number, cy: number, cz: number, radius: number, budgetTicks: number, fallbackIdx?: number): { removed: number; reach: number } {
    if (budgetTicks <= 0) return { removed: 0, reach: 0 }
    const rPad = radius + this.cs * 0.9
    const [i0, j0, k0] = this.cellOf(cx - rPad, cy - rPad, cz - rPad)
    const [i1, j1, k1] = this.cellOf(cx + rPad, cy + rPad, cz + rPad)
    const cands: { id: number; i: number; j: number; k: number; d2: number }[] = []
    const r2 = (radius + this.cs * 0.45) ** 2
    for (let k = Math.max(0, k0); k <= Math.min(this.nz - 1, k1); k++) {
      const z = this.z0 + (k + 0.5) * this.cs
      const dz2 = (z - cz) ** 2
      if (dz2 > r2) continue
      for (let j = Math.max(0, j0); j <= Math.min(this.ny - 1, j1); j++) {
        const y = this.y0 + (j + 0.5) * this.cs
        const dyz2 = dz2 + (y - cy) ** 2
        if (dyz2 > r2) continue
        for (let i = Math.max(0, i0); i <= Math.min(this.nx - 1, i1); i++) {
          const id = this.idx(i, j, k)
          if (this.D[id] === 0) continue
          const x = this.x0 + (i + 0.5) * this.cs
          const d2 = dyz2 + (x - cx) ** 2
          if (d2 <= r2) cands.push({ id, i, j, k, d2 })
        }
      }
    }
    if (cands.length === 0 && fallbackIdx !== undefined && fallbackIdx >= 0 && fallbackIdx < this.count && this.D[fallbackIdx] > 0) {
      const i = fallbackIdx % this.nx
      const j = Math.floor(fallbackIdx / this.nx) % this.ny
      const k = Math.floor(fallbackIdx / (this.nx * this.ny))
      cands.push({ id: fallbackIdx, i, j, k, d2: 0 })
    }
    if (cands.length === 0) return { removed: 0, reach: 0 }
    cands.sort((a, b) => a.d2 - b.d2 || a.id - b.id)

    let left = Math.floor(budgetTicks)
    let removed = 0
    let maxD2 = 0
    let minI = this.nx, minJ = this.ny, minK = this.nz
    let maxI = -1, maxJ = -1, maxK = -1
    for (let idx = 0; idx < cands.length && left > 0; idx++) {
      const c = cands[idx]
      const cur = this.D[c.id]
      if (cur === 0) continue
      let take = Math.min(cur, left)
      const next = cur - take
      // Clear passable residue (<= solidMin) directly so no invisible crumbs linger
      const nextFinal = next <= this.solidMin ? 0 : next
      take = cur - nextFinal
      this.D[c.id] = nextFinal
      removed += take
      left = Math.max(0, left - take)
      if (c.d2 > maxD2) maxD2 = c.d2
      if (c.i < minI) minI = c.i; if (c.i > maxI) maxI = c.i
      if (c.j < minJ) minJ = c.j; if (c.j > maxJ) maxJ = c.j
      if (c.k < minK) minK = c.k; if (c.k > maxK) maxK = c.k
    }
    if (removed > 0) {
      this.remaining = Math.max(0, this.remaining - removed)
      this.markDirtyBox(minI, minJ, minK, maxI, maxJ, maxK)
    }
    return { removed, reach: Math.sqrt(maxD2) }
  }

  clearResidue(): number {
    let cleared = 0
    for (let i = 0; i < this.count; i++) {
      const d = this.D[i]
      if (d > 0) {
        this.D[i] = 0
        cleared += d
      }
    }
    if (cleared > 0) {
      this.remaining = 0
      this.markAllDirty()
    }
    return cleared
  }

  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxRange: number): RayHit | null {
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-6 || maxRange <= 0) return null
    dx /= len; dy /= len; dz /= len

    const gx1 = this.x0 + this.nx * this.cs
    const gy1 = this.y0 + this.ny * this.cs
    const gz1 = this.z0 + this.nz * this.cs
    let tmin = 0, tmax = maxRange
    const bounds: [number, number, number, number][] = [
      [ox, dx, this.x0, gx1],
      [oy, dy, this.y0, gy1],
      [oz, dz, this.z0, gz1],
    ]
    for (const [o, d, lo, hi] of bounds) {
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) return null
      } else {
        let t1 = (lo - o) / d, t2 = (hi - o) / d
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tmin) tmin = t1
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) return null
      }
    }

    const startT = Math.max(0, tmin + 1e-4)
    const sx = ox + dx * startT, sy = oy + dy * startT, sz = oz + dz * startT
    let [i, j, k] = this.cellOf(sx, sy, sz)
    i = Math.max(0, Math.min(this.nx - 1, i))
    j = Math.max(0, Math.min(this.ny - 1, j))
    k = Math.max(0, Math.min(this.nz - 1, k))

    const stepI = dx >= 0 ? 1 : -1
    const stepJ = dy >= 0 ? 1 : -1
    const stepK = dz >= 0 ? 1 : -1
    const nextX = this.x0 + (i + (dx >= 0 ? 1 : 0)) * this.cs
    const nextY = this.y0 + (j + (dy >= 0 ? 1 : 0)) * this.cs
    const nextZ = this.z0 + (k + (dz >= 0 ? 1 : 0)) * this.cs
    let tMaxX = Math.abs(dx) > 1e-9 ? startT + (nextX - sx) / dx : Infinity
    let tMaxY = Math.abs(dy) > 1e-9 ? startT + (nextY - sy) / dy : Infinity
    let tMaxZ = Math.abs(dz) > 1e-9 ? startT + (nextZ - sz) / dz : Infinity
    const tDeltaX = Math.abs(dx) > 1e-9 ? this.cs / Math.abs(dx) : Infinity
    const tDeltaY = Math.abs(dy) > 1e-9 ? this.cs / Math.abs(dy) : Infinity
    const tDeltaZ = Math.abs(dz) > 1e-9 ? this.cs / Math.abs(dz) : Infinity

    let t = startT
    let nx = -dx, ny = -dy, nz = -dz
    for (let iter = 0; iter < 512 && t <= tmax; iter++) {
      if (!this.inBounds(i, j, k)) break
      const idx = this.idx(i, j, k)
      if (this.D[idx] > this.solidMin) {
        return {
          i, j, k, idx,
          x: ox + dx * t, y: oy + dy * t, z: oz + dz * t,
          nx, ny, nz, t,
        }
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        t = tMaxX; tMaxX += tDeltaX; i += stepI; nx = -stepI; ny = 0; nz = 0
      } else if (tMaxY < tMaxZ) {
        t = tMaxY; tMaxY += tDeltaY; j += stepJ; nx = 0; ny = -stepJ; nz = 0
      } else {
        t = tMaxZ; tMaxZ += tDeltaZ; k += stepK; nx = 0; ny = 0; nz = -stepK
      }
    }
    return null
  }

  segmentClear(ox: number, oy: number, oz: number, tx: number, ty: number, tz: number): boolean {
    const dx = tx - ox, dy = ty - oy, dz = tz - oz
    const len = Math.hypot(dx, dy, dz)
    if (len < 0.02) return true
    return this.raycast(ox, oy, oz, dx / len, dy / len, dz / len, Math.max(0, len - 0.04)) === null
  }

  aabbSolid(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const [i0, j0, k0] = this.cellOf(x0, y0, z0)
    const [i1, j1, k1] = this.cellOf(x1 - 1e-6, y1 - 1e-6, z1 - 1e-6)
    for (let k = Math.max(0, k0); k <= Math.min(this.nz - 1, k1); k++) {
      for (let j = Math.max(0, j0); j <= Math.min(this.ny - 1, j1); j++) {
        for (let i = Math.max(0, i0); i <= Math.min(this.nx - 1, i1); i++) {
          if (this.D[this.idx(i, j, k)] > this.solidMin) return true
        }
      }
    }
    return false
  }

  sumInSphere(cx: number, cy: number, cz: number, radius: number, minY = -Infinity): number {
    const [i0, j0, k0] = this.cellOf(cx - radius, Math.max(cy - radius, minY), cz - radius)
    const [i1, j1, k1] = this.cellOf(cx + radius, cy + radius, cz + radius)
    const r2 = radius * radius
    let sum = 0
    for (let k = Math.max(0, k0); k <= Math.min(this.nz - 1, k1); k++) {
      const z = this.z0 + (k + 0.5) * this.cs
      for (let j = Math.max(0, j0); j <= Math.min(this.ny - 1, j1); j++) {
        const y = this.y0 + (j + 0.5) * this.cs
        if (y < minY) continue
        for (let i = Math.max(0, i0); i <= Math.min(this.nx - 1, i1); i++) {
          const x = this.x0 + (i + 0.5) * this.cs
          if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 <= r2) {
            sum += this.D[this.idx(i, j, k)]
          }
        }
      }
    }
    return sum
  }

  supportY(x: number, fromY: number, z: number): number {
    let top = 0
    for (let b = 0; b < this.supportBoxes.length; b++) {
      const box = this.supportBoxes[b]
      if (x >= box[0] && x <= box[3] && z >= box[2] && z <= box[5] && box[4] <= fromY + 0.25 && box[4] > top) {
        top = box[4]
      }
    }
    const [i, jMax, k] = this.cellOf(x, fromY, z)
    if (i >= 0 && i < this.nx && k >= 0 && k < this.nz) {
      for (let j = Math.min(this.ny - 1, jMax); j >= 0; j--) {
        if (this.D[this.idx(i, j, k)] > this.solidMin) {
          const hy = this.y0 + (j + 1) * this.cs
          if (hy > top) top = hy
          break
        }
      }
    }
    return top
  }

  encode(): string {
    // Compact byte RLE: [value, countLo, countHi] for runs > 1, or [value | 0x80] for single cell
    const bytes: number[] = []
    let i = 0
    while (i < this.count) {
      const v = this.D[i] & 0x7f
      let run = 1
      while (i + run < this.count && this.D[i + run] === v && run < 65535) run++
      if (run === 1) {
        bytes.push(v | 0x80)
      } else {
        bytes.push(v, run & 0xff, (run >>> 8) & 0xff)
      }
      i += run
    }
    return b64Encode(bytes)
  }

  restore(encoded: string, initialTicks: number) {
    const raw = b64Decode(encoded)
    this.D.fill(0)
    this.colH.fill(0)
    let dst = 0
    let p = 0
    let sum = 0
    while (p < raw.length && dst < this.count) {
      const b = raw[p++]
      if (b & 0x80) {
        const v = b & 0x7f
        this.D[dst++] = v
        sum += v
      } else {
        const v = b & 0x7f
        const run = (raw[p] ?? 0) | ((raw[p + 1] ?? 0) << 8)
        p += 2
        const end = Math.min(this.count, dst + run)
        if (v > 0) {
          this.D.fill(v, dst, end)
          sum += v * (end - dst)
        }
        dst = end
      }
    }
    for (let k = 0; k < this.nz; k++) {
      for (let i = 0; i < this.nx; i++) {
        let top = 0
        for (let j = this.ny - 1; j >= 0; j--) {
          if (this.D[this.idx(i, j, k)] > this.solidMin) { top = j + 1; break }
        }
        this.colH[i + this.nx * k] = top
      }
    }
    this.remaining = sum
    this.initialTicks = initialTicks > 0 ? initialTicks : sum
    this.markAllDirty()
  }
}
