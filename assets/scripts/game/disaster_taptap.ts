// 抖音版（TAPTAP_RULES）分钟救灾：照 TapTap 的 game/disaster.lua、game/disasterhay.lua、game/disasteraid.lua、
// data/disaster.lua 1:1 移植。233 版仍用 modes.ts 里的 DisasterController（开关关闭时行为不变）。
// 差异清单条目：A-04 看视频支援、A-42 超时倒灾草、A-43 七种灾草 / 按 E 处理点 / 设备中和、A-44 设备缠草堆、
// A-45 场地准备与放针、A-46 商店白名单、A-47 交互细节。
// Lua 的 id 从 1 开始；这里格子 id、组号、游标都从 0 开始（cellGroup 存 组号+1，0 表示不是灾草）。
import { TAPTAP_RULES } from '../platform'
import { DISASTER_DATA, NEEDLE_CFG, SKILL_TREE } from './config'
import type { GrassGrid, GridProvenance, RayHit } from './grid'
import { DisasterController, type DisasterTarget } from './modes'
import { deriveSeed, RNG } from './rng'
import type { GameSession } from './session'
import type { PlayerInput } from './systems'

/** 抖音版（TAPTAP_RULES）用 TapTap 规则的控制器；233 版保持原来的 DisasterController。 */
export function createDisasterController(s: GameSession, restore: boolean): DisasterController | TapTapDisasterController {
  return TAPTAP_RULES ? new TapTapDisasterController(s, restore) : new DisasterController(s, restore)
}

type Rect = [number, number, number, number]

/** LUA data/disaster.lua:2 */
export const TT_DISASTER = { version: 3, maxAddedU: 247000 }

/** LUA data/disaster.lua:8-10 —— 救灾局商店白名单（T06/W01/W02/M04/X01/X02 等不在内）。 */
export const DISASTER_ALLOWED: ReadonlySet<string> = new Set([
  'T00', 'H00', 'H01', 'H02', 'T01', 'T02', 'T03', 'T04', 'T05',
  'C01', 'C02', 'C03', 'C04', 'A01', 'A02', 'A03', 'A04', 'A05', 'A06',
  'A07', 'A08', 'A09', 'J01', 'J02', 'F01', 'F02', 'M01', 'M02', 'M03',
])

/** LUA game/disasteraid.lua:2-7 —— 看视频支援：总 3 次，每次后冷却 600 tick，每项最多 2 次。 */
export const DISASTER_AID = {
  limit: 3,
  cooldown: 600,
  duration: 600,
  offers: [
    { id: 'supply', name: '物资补给', detail: '+120金币 · 大炮补1发（最多3发）', limit: 2 },
    { id: 'rush', name: '抢修强化', detail: '30秒移速+25% · 清草效率+50%', limit: 2 },
    { id: 'haul', name: '灾草清运', detail: '清走当前灾草40% · 优先清理身边', limit: 2 },
  ],
}

const KINDS = DISASTER_DATA.kinds
const DRIED_TINT: readonly [number, number, number] = [0.9, 0.7, 0.35] // LUA disasterhay.lua:331
const DEVICE_SPOTS = Object.keys(DISASTER_DATA.devices).map(id => DISASTER_DATA.devices[id])

export interface DisasterHayGroup {
  /** 灾草种类 1..7（= 产生它的轮次）。 */
  kind: number
  branch: number
  rect: Rect
  /** 「按 E 处理」点（在外圈走道上）。 */
  x: number; y: number; z: number
  live: number
  initial: number
  state: number
  heat: number
  burning: number
  reserve: number
  age: number
  rewarded: boolean
  surfaceRevision: number
  /** 不存档，读档时按格子重建。 */
  ids: number[]
}

export interface DisasterPourEvent {
  id: string
  round: number
  group: number
  cells: number[]
  cursor: number
  elapsed: number
  duration: number
  budget: number
  attempted: number
  actual: number
  done: boolean
  rect: Rect
  cellCapacity: number
}

export interface TapTapDisasterTarget extends DisasterTarget {
  hazard?: boolean
  group?: number
}

type TaskStatus = 'pending' | 'active' | 'success' | 'failed' | 'cancelled'
interface DisasterTask {
  status: TaskStatus
  parts: Record<string, boolean>
  clumps: Record<string, boolean>
  reward: number
  at?: number
}

// ---------------------------------------------------------------- 存档打包（varint + base64）
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function b64enc(bytes: number[]): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >>> 18) & 63] + B64[(n >>> 12) & 63]
    out += i + 1 < bytes.length ? B64[(n >>> 6) & 63] : '='
    out += i + 2 < bytes.length ? B64[n & 63] : '='
  }
  return out
}
function b64dec(s: string): number[] {
  const clean = String(s || '').replace(/[^A-Za-z0-9+/]/g, '')
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 4) {
    const c = [0, 1, 2, 3].map(k => (i + k < clean.length ? B64.indexOf(clean[i + k]) : -1))
    const n = (c[0] << 18) | (c[1] << 12) | (Math.max(0, c[2]) << 6) | Math.max(0, c[3])
    out.push((n >>> 16) & 255)
    if (c[2] >= 0) out.push((n >>> 8) & 255)
    if (c[3] >= 0) out.push(n & 255)
  }
  return out
}
function putVar(buf: number[], v: number) {
  v = Math.max(0, Math.floor(v))
  while (v >= 128) { buf.push((v % 128) | 128); v = Math.floor(v / 128) }
  buf.push(v)
}
function getVar(buf: number[], at: { p: number }): number {
  let v = 0, mul = 1
  for (;;) {
    const b = buf[at.p++] ?? 0
    v += (b & 127) * mul
    if (b < 128) return v
    mul *= 128
  }
}

// ================================================================ 灾草来源记账（LUA game/disasterhay.lua）
/** 灾草与原始草分开记账：清草先消耗灾草，灾草不给金币，清理进度只按原始草算。 */
export class DisasterHay implements GridProvenance {
  readonly g: GrassGrid
  /** 每格灾草的可见密度。 */
  readonly added: Uint8Array
  /** 每格灾草属于哪一组（组号 + 1，0 = 没有灾草）。 */
  readonly cellGroup: Uint8Array
  /** 每格灾草的真实质量（刻度），与可见密度分开。 */
  readonly cellMass = new Map<number, number>()
  live = 0
  generated = 0
  original = 0
  clumps: Record<string, { ids: number[]; initial: number }> = {}
  path: number[] = []
  groups: DisasterHayGroup[] = []
  revision = 0
  /** attack() 的半径输出（避免每次清草分配数组）。 */
  attackR = 0

  constructor(private readonly s: GameSession, private readonly d: TapTapDisasterController) {
    this.g = s.grid
    this.added = new Uint8Array(this.g.count)
    this.cellGroup = new Uint8Array(this.g.count)
    this.g.provenance = this
  }

  private ci = 0; private cj = 0; private ck = 0
  private coords(id: number) {
    const g = this.g
    this.ci = id % g.nx
    const t = Math.floor(id / g.nx)
    this.cj = t % g.ny
    this.ck = Math.floor(t / g.ny)
  }

  private centerOf(id: number): [number, number, number] {
    this.coords(id)
    return this.g.center(this.ci, this.cj, this.ck)
  }

  groupOf(id: number): DisasterHayGroup | undefined {
    if (id < 0 || id >= this.g.count) return undefined
    const gi = this.cellGroup[id]
    return gi > 0 ? this.groups[gi - 1] : undefined
  }

  /** LUA disasterhay.lua:18-22 */
  set(id: number, value: number) {
    const g = this.g
    const old = g.D[id]
    if (old === value) return
    g.D[id] = value
    g.remaining += value - old
    this.coords(id)
    g.markDirtyCell(this.ci, this.cj, this.ck)
  }

  /** LUA disasterhay.lua:23-36 —— 先扣灾草，返回计奖励（原始草）的刻度。 */
  remove(id: number, take: number): number {
    const old = this.added[id]
    const n = Math.min(old, take)
    if (n > 0) {
      const mass = this.cellMass.get(id) ?? old
      const removed = n === old ? mass : Math.floor((mass * n) / old)
      const group = this.groupOf(id)
      if (group) group.live -= removed
      this.live -= removed
      this.added[id] = old - n
      this.cellMass.set(id, mass - removed)
      if (old === n) {
        this.added[id] = 0
        this.cellMass.delete(id)
        this.cellGroup[id] = 0
      }
      this.revision++
    }
    this.original -= take - n
    return take - n
  }

  /** LUA disasterhay.lua:37-44 */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): number[] {
    const g = this.g
    const ids: number[] = []
    const [a, b, c] = g.cellOf(x0, y0, z0)
    const [d, e, f] = g.cellOf(x1 - 0.001, y1 - 0.001, z1 - 0.001)
    for (let k = Math.max(0, c); k <= Math.min(g.nz - 1, f); k++) {
      for (let j = Math.max(0, b); j <= Math.min(g.ny - 1, e); j++) {
        for (let i = Math.max(0, a); i <= Math.min(g.nx - 1, d); i++) ids.push(g.idx(i, j, k))
      }
    }
    return ids
  }

  private boxCache: { src: unknown; boxes: number[][] } | null = null
  /** 只保留可能盖到内场（外圈走道以内）的碰撞盒；外面的点在 protectedAt 第一行就返回了，结果不变，只是更快。 */
  private innerBoxes(): number[][] {
    const src = this.s.grid.supportBoxes
    if (!this.boxCache || this.boxCache.src !== src) {
      const boxes = src.filter(b => b[0] - 0.13 < 14.125 && b[3] + 0.13 > -14.125 && b[2] - 0.13 < 8.125 && b[5] + 0.13 > -8.125)
      this.boxCache = { src, boxes }
    }
    return this.boxCache.boxes
  }

  /** LUA disasterhay.lua:49-71 —— 外圈走道、展示台、设备操作圈、检修通道、（动态）玩家 / 缠草 / 针 / 取针通道。 */
  protectedAt(x: number, y: number, z: number, dynamic: boolean): boolean {
    const s = this.s
    if (Math.abs(x) >= 14.125 || Math.abs(z) >= 8.125 || (x - s.stand.x) ** 2 + (z - s.stand.z) ** 2 < 2.25 * 2.25) return true
    for (const c of DISASTER_DATA.clumps) {
      if (14 - Math.abs(c.x) < 8 - Math.abs(c.z)) {
        if (Math.abs(z - c.z) < 0.9 && ((c.x > 0 && x >= c.x + 1.4) || (c.x < 0 && x <= c.x - 1.4))) return true
      } else if (Math.abs(x - c.x) < 0.9 && ((c.z > 0 && z >= c.z + 0.9) || (c.z < 0 && z <= c.z - 0.9))) return true
    }
    for (const d of DEVICE_SPOTS) if ((x - d.x) ** 2 + (z - d.z) ** 2 < 1.25 * 1.25) return true
    for (const b of this.innerBoxes()) {
      if (x >= b[0] - 0.13 && x <= b[3] + 0.13 && y >= b[1] - 0.13 && y <= b[4] + 0.13 && z >= b[2] - 0.13 && z <= b[5] + 0.13) return true
    }
    if (dynamic) {
      const p = s.player
      if ((x - p.x) ** 2 + (z - p.z) ** 2 < 1.6 * 1.6 && y > p.y - 0.25 && y < p.y + 2.8) return true
      for (const c of DISASTER_DATA.clumps) if (Math.abs(x - c.x) < 1.7 && Math.abs(z - c.z) < 1.2) return true
      const n = s.needle
      if ((x - n.x) ** 2 + (z - n.z) ** 2 < 1.1 * 1.1) return true
      // 取针通道在针露出后也不倒灾草。
      if (this.path.length > 0 && x >= this.path[0] && x <= this.path[1] && Math.abs(z - n.z) < 1) return true
    }
    return false
  }

  /** LUA disasterhay.lua:72-114 —— 清出保护区、堆设备缠草、按种子放针并挖 1.75 m 通道、总量补齐到 20000 U。 */
  prepare() {
    const g = this.g, s = this.s
    for (let id = 0; id < g.count; id++) {
      if (g.D[id] > 0) {
        const [x, y, z] = this.centerOf(id)
        if (this.protectedAt(x, y, z, false)) this.set(id, 0)
      }
    }
    for (const c of DISASTER_DATA.clumps) {
      const ids = this.box(c.x - 1.5, c.x + 1.5, 0, 1.5, c.z - 1, c.z + 1)
      let left = c.U * g.dmax
      for (const id of ids) { const n = Math.min(g.dmax, left); this.set(id, n); left -= n }
      this.clumps[c.id] = { ids, initial: c.U * g.dmax }
    }
    const n = s.needle
    const rng = new RNG(deriveSeed(s.seed, 'rescue-needle'))
    let sign = rng.int(0, 1) === 0 ? -1 : 1
    let x = sign * (10.625 + rng.int(0, 4) * 0.25)
    let z = (rng.int(0, 1) === 0 ? -1 : 1) * (2.625 + rng.int(0, 8) * 0.25)
    // 检修通道可能穿过随机针带：挑一个真正被埋住的格子。
    for (let attempt = 0; attempt <= 179; attempt++) {
      if (!this.protectedAt(x, 0.375, z, false) && g.sumInSphere(x, 0.375, z, NEEDLE_CFG.revealRadius, n.coverMinY()) > 0) break
      const i = (attempt + rng.s) % 180
      x = (i < 90 ? -1 : 1) * (10.625 + (i % 5) * 0.25)
      z = (i % 18 < 9 ? -1 : 1) * (2.625 + (i % 9) * 0.25)
    }
    sign = x < 0 ? -1 : 1
    n.x = x; n.y = 0.375; n.z = z; n.state = 'buried'
    this.path = [Math.min(sign * 15, x - sign * 0.75), Math.max(sign * 15, x - sign * 0.75)]
    // 1.75 m 宽、最高 1.25 m 的取针通道（≤650 U），不依赖工具升级。
    for (const id of this.box(this.path[0], this.path[1], 1.25, 5, z - 0.875, z + 0.875)) this.set(id, 0)
    // 按水平层补齐总量，避免新加的任务障碍让中间变成细高塔。
    let need = s.level.targetU * g.dmax - g.remaining
    const fill = this.box(-8, 8, 0, 3.75, -5, 5)
    const layer = (id: number) => Math.floor(id / g.nx) % g.ny
    fill.sort((a, b) => layer(a) - layer(b) || a - b)
    for (const id of fill) {
      const take = need >= 0 ? Math.min(g.dmax - g.D[id], need) : -Math.min(g.D[id], -need)
      if (take !== 0) { this.set(id, g.D[id] + take); need -= take }
    }
    g.initialTicks = g.remaining
    this.original = g.remaining
    n.initialSum = Math.max(1, g.sumInSphere(n.x, n.y, n.z, NEEDLE_CFG.revealRadius, n.coverMinY()))
    g.markAllDirty()
  }

  /** LUA disasterhay.lua:115-117 */
  restoreClumps() {
    for (const c of DISASTER_DATA.clumps) {
      this.clumps[c.id] = { ids: this.box(c.x - 1.5, c.x + 1.5, 0, 1.5, c.z - 1, c.z + 1), initial: c.U * this.g.dmax }
    }
  }

  /** LUA disasterhay.lua:118-122 —— 设备缠草堆已清比例（灾草不算）。 */
  clumpFraction(id: string): number {
    const c = this.clumps[id]
    if (!c) return 1
    let left = 0
    for (const i of c.ids) left += this.g.D[i] - this.added[i]
    return 1 - left / Math.max(1, c.initial)
  }

  /** LUA disasterhay.lua:123-128 —— ≥95% 后把剩下的缠草直接扫掉（不给金币）。 */
  finishClump(id: string) {
    for (const i of this.clumps[id].ids) {
      const v = this.g.D[i] - this.added[i]
      if (v > 0) { this.original -= v; this.set(i, this.g.D[i] - v) }
    }
  }

  /**
   * LUA disasterhay.lua:131-154 —— 缠草堆瞄准辅助：准星穿过本轮未完成的缠草盒（且盒子在草面之前、没有静态遮挡）时，
   * 改瞄盒内离准星最近的剩余草格。不辅助普通草、灾草和针。
   */
  taskAim(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, hit: RayHit | null): RayHit | null {
    const d = this.d
    if (d.done) return hit
    const task = d.tasks[d.round - 1]
    const g = this.g
    for (const c of DISASTER_DATA.clumps) {
      if (c.round !== d.round || task.clumps[c.id]) continue
      let lo = 0, hi = range
      const slabs: [number, number, number, number][] = [[ox, dx, c.x - 1.5, c.x + 1.5], [oy, dy, 0, 1.5], [oz, dz, c.z - 1, c.z + 1]]
      for (const a of slabs) {
        if (Math.abs(a[1]) < 1e-8) { if (a[0] < a[2] || a[0] > a[3]) hi = -1 }
        else {
          const l = (a[2] - a[0]) / a[1], h = (a[3] - a[0]) / a[1]
          lo = Math.max(lo, Math.min(l, h)); hi = Math.min(hi, Math.max(l, h))
        }
      }
      if (lo <= hi && (!hit || hit.t >= lo - 0.02) && d.staticClear(ox, oy, oz, ox + dx * lo, oy + dy * lo, oz + dz * lo)) {
        let best: RayHit | null = null, score = Infinity
        for (const id of this.clumps[c.id].ids) {
          if (g.D[id] <= this.added[id]) continue
          this.coords(id)
          const i = this.ci, j = this.cj, k = this.ck
          const [x, y, z] = g.center(i, j, k)
          const dist = (x - ox) ** 2 + (y - oy) ** 2 + (z - oz) ** 2
          const off = (x - ox - dx * lo) ** 2 + (y - oy - dy * lo) ** 2 + (z - oz - dz * lo) ** 2
          if (dist <= range * range && off < score) {
            score = off
            best = { i, j, k, idx: id, x, y, z, t: Math.sqrt(dist), nx: -dx, ny: -dy, nz: -dz }
          }
        }
        if (best) return best
      }
    }
    return hit
  }

  /** LUA disasterhay.lua:157-175 —— 倒灾草的候选格：区域各列顶上逐层往上，每列 6 层（飞絮 8 层、湿泥 3 层）。 */
  candidates(rect: Rect, kind: number): number[] {
    const g = this.g
    const ids: number[] = []
    const cols: { i: number; k: number; top: number }[] = []
    const [a, , b] = g.cellOf(rect[0], 0, rect[2])
    const [c, , d] = g.cellOf(rect[1] - 0.001, 0, rect[3] - 0.001)
    for (let k = Math.max(0, b); k <= Math.min(g.nz - 1, d); k++) {
      for (let i = Math.max(0, a); i <= Math.min(g.nx - 1, c); i++) {
        let top = 0
        for (let j = 0; j < g.ny; j++) if (g.D[g.idx(i, j, k)] > 0) top = j + 1
        cols.push({ i, k, top })
      }
    }
    const height = kind === 5 ? 3 : kind === 3 ? 8 : 6
    for (let layer = 0; layer < height; layer++) {
      for (const col of cols) {
        const j = col.top + layer
        if (j >= g.ny - 2) continue
        const [x, y, z] = g.center(col.i, j, col.k)
        const shaped = kind === 2 || kind === 7 || layer < height - 2 || (col.i + col.k) % 3 !== 0
        if (shaped && !this.protectedAt(x, y, z, true)) ids.push(g.idx(col.i, j, col.k))
      }
    }
    return ids
  }

  /** LUA disasterhay.lua:176-184 —— 处理点放在离区域最近的外圈走道上。返回组号（从 0 开始）。 */
  newGroup(round: number, branch: number, rect: Rect, budget: number): number {
    const cx = (rect[0] + rect[1]) / 2, cz = (rect[2] + rect[3]) / 2
    let x = cx, z = cz
    if (14 - Math.abs(cx) < 8 - Math.abs(cz)) x = cx < 0 ? -14.8 : 14.8
    else z = cz < 0 ? -8.8 : 8.8
    this.groups.push({
      kind: round, branch, rect: [...rect] as Rect, x, z, y: 1.1, live: 0, initial: budget,
      state: 0, heat: 0, burning: 0, reserve: 0, age: 0, rewarded: false, surfaceRevision: 0, ids: [],
    })
    return this.groups.length - 1
  }

  /** LUA disasterhay.lua:185-206 —— 按预算把灾草倒进候选格（每格最多 cellCapacity 质量）。 */
  pour(event: { cells: number[]; cursor: number; group: number; cellCapacity: number }, budget: number): number {
    const g = this.g
    let actual = 0
    const group = this.groups[event.group]
    const cap = event.cellCapacity
    while (budget > 0 && event.cursor < event.cells.length) {
      const id = event.cells[event.cursor]
      const [x, y, z] = this.centerOf(id)
      const own = this.cellGroup[id] === event.group + 1
      if (this.protectedAt(x, y, z, true) || (g.D[id] > 0 && !own)) { event.cursor++; continue }
      const old = this.cellMass.get(id) ?? 0
      const v = Math.min(budget, cap - old)
      if (v > 0) {
        if (!own) group.ids.push(id)
        this.cellGroup[id] = event.group + 1
        this.cellMass.set(id, old + v)
        this.added[id] = Math.max(1, Math.ceil(((old + v) * g.dmax) / cap))
        this.live += v; group.live += v; this.generated += v
        this.set(id, this.added[id])
        budget -= v; actual += v
      }
      if (old + v >= cap) event.cursor++
    }
    this.revision++
    return actual
  }

  /** LUA disasterhay.lua:207-217 */
  reduce(group: DisasterHayGroup | undefined, fraction: number): number {
    let removed = 0
    for (const id of group ? group.ids : []) {
      const d = this.added[id]
      if (d > 0) {
        const take = Math.min(d, Math.max(1, Math.ceil(d * fraction)))
        const before = this.live
        this.remove(id, take)
        this.set(id, this.g.D[id] - take)
        removed += before - this.live
      }
    }
    return removed
  }

  /** LUA disasterhay.lua:219-239 —— 灾草清运：按质量清走 fraction，从玩家身边开始，不碰普通草和缠草。 */
  haul(fraction: number): number {
    const budget = Math.floor(this.live * fraction)
    let left = budget
    const p = this.s.player
    const cells: { id: number; d: number }[] = []
    this.cellMass.forEach((mass, id) => {
      if (mass <= 0) return
      const [x, y, z] = this.centerOf(id)
      cells.push({ id, d: (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 })
    })
    cells.sort((a, b) => a.d - b.d || a.id - b.id)
    for (const c of cells) {
      if (left <= 0) break
      const id = c.id
      const mass = this.cellMass.get(id)!
      const density = this.added[id]
      const take = Math.min(left, mass)
      const group = this.groupOf(id)!
      if (take === mass) {
        this.remove(id, density)
        this.set(id, this.g.D[id] - density)
      } else {
        const remain = Math.max(1, Math.ceil((density * (mass - take)) / mass))
        this.cellMass.set(id, mass - take)
        this.added[id] = remain
        this.live -= take; group.live -= take
        this.set(id, this.g.D[id] - (density - remain))
        this.revision++
      }
      group.surfaceRevision++
      left -= take
    }
    return budget - left
  }

  markGroup(group: DisasterHayGroup) {
    for (const id of group.ids) {
      this.coords(id)
      this.g.markDirtyCell(this.ci, this.cj, this.ck)
    }
  }

  /** LUA disasterhay.lua:245-259 —— 按 E 处理：削减 30%/50%/75%，铁丝缠草要处理两次；首次处理 +8 金币。 */
  operate(index: number): boolean {
    const g = this.groups[index]
    if (!g || (g.live === 0 && g.reserve === 0)) return false
    const limit = g.kind === 7 ? 2 : 1
    if (g.state >= limit) return false
    g.state++
    if (g.state >= limit) {
      g.reserve = 0
      if (g.kind === 2 || g.kind === 7) this.reduce(g, 0.5)
      else if (g.kind === 3) this.reduce(g, 0.75)
      else if (g.kind === 1) this.reduce(g, 0.3)
      if (!g.rewarded) {
        g.rewarded = true
        this.s.eco.credit(8)
        this.s.wantSave = true
      }
    }
    this.markGroup(g)
    this.revision++
    return true
  }

  /** LUA disasterhay.lua:260-264 —— 修好对应设备后自动中和该类灾草。 */
  neutralize(round: number, branch?: number) {
    this.groups.forEach((g, i) => {
      if (g.kind === round && (branch === undefined || g.branch === branch)) {
        for (let n = 0; n < 2; n++) this.operate(i)
      }
    })
  }

  /** LUA disasterhay.lua:265-273 */
  controls(): TapTapDisasterTarget[] {
    const out: TapTapDisasterTarget[] = []
    this.groups.forEach((g, i) => {
      if ((g.live > 0 || g.reserve > 0) && g.state < (g.kind === 7 ? 2 : 1)) {
        const def = KINDS[g.kind - 1]
        out.push({
          id: 'hazard' + (i + 1), group: i, x: g.x, y: g.y, z: g.z, hold: def.hold,
          name: def.action + (g.kind === 7 ? ` ${g.state}/2` : ''), hazard: true,
          round: g.kind, kind: 'hazard',
        })
      }
    })
    return out
  }

  /** LUA disasterhay.lua:274-278 */
  at(x: number, y: number, z: number): DisasterHayGroup | undefined {
    const [i, j, k] = this.g.cellOf(x, y, z)
    if (!this.g.inBounds(i, j, k)) return undefined
    return this.groupOf(this.g.idx(i, j, k))
  }

  /**
   * LUA disasterhay.lua:279-301 —— 七种灾草的清理倍率，返回新的刻度预算（半径写进 attackR）。
   * 只对灾草生效；灾草的清草量每轮 ×(1 + 0.22 × (轮次 − 1))，不改变原始草的收入。
   */
  attack(x: number, y: number, z: number, r: number, ticks: number, src: string, fallback?: number): number {
    this.attackR = r
    const g = (fallback !== undefined ? this.groupOf(fallback) : undefined) || this.at(x, y, z)
    if (!g) return ticks
    const d = this.d
    const fire = src === 'fire'
    const blast = src === 'blast' || src === 'animal' || src === 'stampede'
    let mul = 1
    if (g.kind === 1 && fire) { g.burning = 100; mul = 2 }
    else if (g.kind === 2) {
      if (blast) g.state = 1
      mul = g.state > 0 ? 3 : fire ? 0.2 : 0.65
    } else if (g.kind === 3) {
      mul = fire ? 2 : 0.5
      if (fire) this.attackR = r * 1.5
    } else if (g.kind === 4 && g.state === 0) mul = d.ticks % 40 < 12 ? 0 : 0.8
    else if (g.kind === 5 && g.state === 0 && fire) {
      g.heat += ticks
      if (g.heat >= 90 * this.g.dmax) { g.state = 1; this.markGroup(g); this.revision++ }
      mul = 0
    } else if (g.kind === 5 && !fire) mul = 2.5
    else if (g.kind === 7) {
      if (blast) g.state = 2
      mul = g.state >= 2 ? 3 : fire ? 0.12 : 0.5
    }
    return Math.floor(ticks * mul * (1 + 0.22 * (d.round - 1)))
  }

  /** LUA disasterhay.lua:302-318 —— 干草燃烧蔓延；再生青草 12 秒后把预留的 20% 回长。 */
  update() {
    this.groups.forEach((g, index) => {
      g.age++
      if (g.burning > 0) {
        g.burning--
        if (g.burning % 10 === 0) this.reduce(g, 0.08)
      }
      if (g.kind === 6 && g.reserve > 0 && g.age >= 240) {
        const budget = g.reserve
        g.reserve = 0
        const cells = this.candidates(g.rect, 6)
        this.pour({ cells, cursor: 0, group: index, cellCapacity: Math.max(1, Math.ceil(budget / Math.max(1, cells.length))) }, budget)
        g.surfaceRevision++
      }
    })
  }

  /** LUA disasterhay.lua:326-335 —— 灾草着色（渲染用）；不是灾草返回 null。 */
  cellTint(id: number): readonly [number, number, number] | null {
    const g = this.groupOf(id)
    if (!g) return null
    if (g.kind === 5 && g.state > 0) return DRIED_TINT
    return KINDS[g.kind - 1].color
  }

  hasTint(): boolean {
    return this.live > 0
  }

  /** LUA disasterhay.lua:336-343 */
  snapshot() {
    const buf: number[] = []
    let prev = 0
    for (let id = 0; id < this.g.count && this.cellMass.size > 0; id++) {
      if (this.added[id] <= 0) continue
      putVar(buf, id - prev); prev = id
      buf.push(this.added[id])
      putVar(buf, this.cellMass.get(id) ?? 0)
      buf.push(this.cellGroup[id])
    }
    const groups = this.groups.map(g => {
      const { ids: _ids, ...rest } = g
      return { ...rest, rect: [...g.rect] }
    })
    return {
      packed: b64enc(buf), groups, live: this.live, generated: this.generated,
      original: this.original, path: [...this.path],
    }
  }

  /** LUA disasterhay.lua:344-364 */
  restore(t: any) {
    this.added.fill(0)
    this.cellGroup.fill(0)
    this.cellMass.clear()
    this.groups = Array.isArray(t?.groups)
      ? t.groups.map((g: any) => ({
          kind: Number(g.kind) || 1, branch: Number(g.branch) || 1,
          rect: (Array.isArray(g.rect) ? g.rect.slice(0, 4) : [0, 0, 0, 0]) as Rect,
          x: Number(g.x) || 0, y: Number(g.y) || 1.1, z: Number(g.z) || 0,
          live: Number(g.live) || 0, initial: Number(g.initial) || 0,
          state: Number(g.state) || 0, heat: Number(g.heat) || 0, burning: Number(g.burning) || 0,
          reserve: Number(g.reserve) || 0, age: Number(g.age) || 0, rewarded: Boolean(g.rewarded),
          surfaceRevision: Number(g.surfaceRevision) || 0, ids: [],
        }))
      : []
    if (typeof t?.packed === 'string') {
      const raw = b64dec(t.packed)
      const at = { p: 0 }
      let id = 0
      while (at.p < raw.length) {
        id += getVar(raw, at)
        const d = raw[at.p++] ?? 0
        const m = getVar(raw, at)
        const gi = raw[at.p++] ?? 0
        if (id >= this.g.count || d <= 0) continue
        this.added[id] = d
        this.cellMass.set(id, m)
        this.cellGroup[id] = gi
        const g = this.groups[gi - 1]
        if (g) g.ids.push(id)
        else this.cellGroup[id] = 0
      }
    }
    this.live = Number(t?.live) || 0
    this.generated = Number(t?.generated) || 0
    this.original = typeof t?.original === 'number' ? t.original : this.g.remaining
    this.path = Array.isArray(t?.path) ? t.path.slice(0, 2) : []
    this.restoreClumps()
  }
}

// ================================================================ 分钟救灾（LUA game/disaster.lua）
export class TapTapDisasterController {
  readonly hay: DisasterHay
  ticks = 0
  prep = DISASTER_DATA.prepTicks
  round = 1
  tasks: DisasterTask[] = []
  events: DisasterPourEvent[] = []
  failures = 0
  streak = 0
  blackout = 0
  power = 0
  speed = 0
  fuse = false
  done = false
  practice = false
  sealed = false
  focus: TapTapDisasterTarget | null = null
  hold = 0
  holdId = ''
  /** 看视频支援（LUA game/disasteraid.lua:8 的 count / used / nextTick / rush）。 */
  aidCount = 0
  aidUsed: Record<string, number> = { supply: 0, rush: 0, haul: 0 }
  aidNextTick = 0
  aidRush = 0
  aidBusy = false
  message = '前6轮盲找；第7轮解锁探测。针归位＋封仓才通关'
  messageUntil = 120
  safe: { x: number; y: number; z: number; yaw: number }
  result: {
    win: boolean; stars: number; ticks: number; failures: number; sealed: boolean; recovered: boolean
    practice: boolean; assisted: boolean; aidCount: number; version: number
  } | null = null

  constructor(private readonly s: GameSession, restore = false) {
    // LUA disaster.lua:10-25
    this.hay = new DisasterHay(s, this)
    for (let i = 0; i < 8; i++) this.tasks.push({ status: 'pending', parts: {}, clumps: {}, reward: 0 })
    this.tasks[0].status = 'active'
    const p = s.player
    this.safe = { x: p.x, y: p.y, z: p.z, yaw: p.yaw }
    this.syncSkills()
    s.crates.disaster = true
    if (!restore) {
      for (const id of ['T01', 'T02', 'T03', 'C01', 'A01']) s.eco.grant(id)
      s.eco.equip('T03')
      s.tools.sync()
      s.eco.credit(20)
      this.hay.prepare()
    }
  }

  /** 剩余冷却（tick），给 233 共用的界面读。 */
  get aidCooldown(): number {
    return Math.max(0, this.aidNextTick - this.ticks)
  }

  /** LUA disaster.lua:26-29 —— 商店只开放白名单；M03 第 7 轮开放并赠送。 */
  private syncSkills() {
    const eco = this.s.eco
    for (const n of SKILL_TREE.nodes) {
      if (DISASTER_ALLOWED.has(n.id) && (n.id !== 'M03' || this.round >= 7)) eco.disabled.delete(n.id)
      else eco.disabled.add(n.id)
    }
    if (this.round >= 7) eco.grant('M03')
  }

  private emit(text: string) {
    this.message = text
    this.messageUntil = this.ticks + 100
    this.s.events.push({ type: 'DisasterNotice', text })
    this.s.wantSave = true
  }

  current(): DisasterTask {
    return this.tasks[this.round - 1]
  }

  secondsLeftInRound(): number {
    return Math.max(0, (this.round * DISASTER_DATA.roundTicks - this.ticks) / DISASTER_DATA.hz)
  }

  totalSecondsLeft(): number {
    return Math.max(0, (DISASTER_DATA.totalTicks - this.ticks) / DISASTER_DATA.hz)
  }

  /** LUA disaster.lua:36-53 —— 本轮设备、之前失败轮次的补修设备、灾草处理点。 */
  targets(): TapTapDisasterTarget[] {
    if (this.done) return []
    const out: TapTapDisasterTarget[] = []
    const add = (r: number, late: boolean) => {
      if (r === 8 && this.sealed) return
      if (late && r >= 7) return
      const t = this.tasks[r - 1]
      if (t.status !== 'active' && t.status !== 'failed') return
      for (const id of DISASTER_DATA.rounds[r - 1].targets) {
        if (t.parts[id]) continue
        const d = DISASTER_DATA.devices[id]
        out.push({ id, name: d.name, x: d.x, y: 1.1, z: d.z, round: d.round, hold: d.hold, kind: d.kind, late })
      }
    }
    add(this.round, false)
    for (let r = 1; r < this.round; r++) add(r, true)
    for (const v of this.hay.controls()) out.push(v)
    return out
  }

  /** LUA disaster.lua:54-60 */
  ready(id: string): boolean {
    const v = DISASTER_DATA.devices[id]
    if (!v) return true
    const t = this.tasks[v.round - 1]
    for (const key of v.needs || []) if (!t.parts[key]) return false
    for (const key of v.clumps || []) if (!t.clumps[key]) return false
    return true
  }

  /** LUA disaster.lua:61-67 */
  requirement(id: string): string {
    const v = DISASTER_DATA.devices[id]
    if (!v) return ''
    const t = this.tasks[v.round - 1]
    for (const key of v.clumps || []) if (!t.clumps[key]) return '先清白色标记缠草'
    for (const key of v.needs || []) if (!t.parts[key]) return '先完成：' + DISASTER_DATA.devices[key].name
    return ''
  }

  /** LUA disaster.lua:69-79 */
  nextObjective(): TapTapDisasterTarget | null {
    if (this.done || this.current().status === 'success' || (this.round === 8 && this.sealed)) return null
    const t = this.current()
    for (const id of DISASTER_DATA.rounds[this.round - 1].targets) {
      if (t.parts[id]) continue
      const v = DISASTER_DATA.devices[id]
      for (const key of v.clumps || []) {
        if (t.clumps[key]) continue
        const c = DISASTER_DATA.clumps.find(x => x.id === key)
        if (c) return { id: key, name: c.name, x: c.x, y: 0.8, z: c.z, round: this.round, hold: 0, kind: 'clump', clump: true }
      }
      return { id, name: v.name, x: v.x, y: 1.1, z: v.z, round: v.round, hold: v.hold, kind: v.kind }
    }
    return null
  }

  /** LUA disaster.lua:80-93 —— 线段与静态碰撞盒（墙、梁、展示台）求交。 */
  staticClear(ox: number, oy: number, oz: number, x: number, y: number, z: number): boolean {
    const len = Math.hypot(x - ox, y - oy, z - oz)
    if (len < 0.001) return true
    const dx = (x - ox) / len, dy = (y - oy) / len, dz = (z - oz) / len
    for (const b of this.s.grid.supportBoxes) {
      let lo = 0, hi = len
      const axes: [number, number, number, number][] = [[ox, dx, b[0], b[3]], [oy, dy, b[1], b[4]], [oz, dz, b[2], b[5]]]
      for (const v of axes) {
        if (Math.abs(v[1]) < 1e-8) { if (v[0] < v[2] || v[0] > v[3]) hi = -1 }
        else {
          const a = (v[2] - v[0]) / v[1], c = (v[3] - v[0]) / v[1]
          lo = Math.max(lo, Math.min(a, c)); hi = Math.min(hi, Math.max(a, c))
        }
      }
      if (lo <= hi) return false
    }
    return true
  }

  /** LUA disaster.lua:94-104 —— 交互距离 2.5 米、朝向点积 > 0.65，视线不被草和静态物挡住。 */
  findFocus(): TapTapDisasterTarget | null {
    const p = this.s.player
    const [x, y, z] = p.eye()
    const [dx, dy, dz] = p.forward()
    let best: TapTapDisasterTarget | null = null, score = -1
    for (const v of this.targets()) {
      const vx = v.x - x, vy = v.y - y, vz = v.z - z
      const dist = Math.hypot(vx, vy, vz)
      const dot = (vx * dx + vy * dy + vz * dz) / Math.max(0.001, dist)
      if (dist <= 2.5 && dot > 0.65 && dot > score && this.s.grid.segmentClear(x, y, z, v.x, v.y, v.z) &&
          this.staticClear(x, y, z, v.x, v.y, v.z)) {
        best = v; score = dot
      }
    }
    this.focus = best
    return best
  }

  /** LUA disaster.lua:105-112 */
  beforeStep(input: PlayerInput): boolean {
    if (this.done) return true
    if (this.prep > 0) { this.prep -= 1; return false }
    this.ticks += 1
    this.findFocus()
    if (this.focus && input.interactHeld) { input.fireHeld = false; input.firePressed = false }
    this.s.player.speedMul = this.aidRush > 0 ? 1.25 : this.speed > 0 ? 1.2 : 1
    return true
  }

  /** LUA disaster.lua:113-118 —— 缠草堆清掉 ≥95% 算完成。 */
  private refreshClumps() {
    for (const c of DISASTER_DATA.clumps) {
      if (c.round > this.round) continue
      const t = this.tasks[c.round - 1]
      if (!t.clumps[c.id] && this.hay.clumpFraction(c.id) >= 0.95) {
        t.clumps[c.id] = true
        this.hay.finishClump(c.id)
      }
    }
  }

  /** LUA disaster.lua:119-143 —— 按住 E：设备抢修或灾草处理。 */
  private interact(input: PlayerInput) {
    this.refreshClumps()
    const f = this.findFocus()
    if (!f || !input.interactHeld || !this.ready(f.id)) { this.hold = 0; this.holdId = ''; return }
    if (this.holdId !== f.id) { this.holdId = f.id; this.hold = 0 }
    this.hold += 1
    if (this.hold < Math.floor(f.hold * DISASTER_DATA.hz + 0.5)) return
    this.hold = 0; this.holdId = ''
    if (f.hazard) {
      this.hay.operate(f.group!)
      this.emit('已处理：' + f.name)
      return
    }
    const r = f.round
    const t = this.tasks[r - 1]
    const cfg = DISASTER_DATA.rounds[r - 1]
    t.parts[f.id] = true
    if (f.id === 'fuse') this.fuse = true
    else if (f.id === 'panel') this.fuse = false
    if (f.id === 'gate' || f.id === 'emergencyGate') this.sealed = true
    const complete = cfg.targets.every(id => t.parts[id])
    if (t.status === 'active' && r < 8) {
      const reward = complete ? cfg.coins - t.reward : Math.floor(cfg.coins / cfg.targets.length)
      t.reward += reward
      this.s.eco.credit(reward)
    }
    if (r === 2) this.hay.neutralize(2, f.id === 'brakeL' ? 1 : 2)
    else if (r === 5) this.hay.neutralize(5, f.id === 'drainL' ? 1 : 2)
    else if (complete) {
      this.hay.neutralize(r)
      if (r === 4) this.blackout = 0
    }
    if (complete && t.status === 'active') this.succeed()
    else this.emit((f.late ? '补修完成（不补发奖励）：' : '完成：') + f.name)
  }

  /** LUA disaster.lua:144-153 */
  private succeed(): boolean {
    const t = this.current()
    if (this.done || t.status !== 'active') return false
    if (!DISASTER_DATA.rounds[this.round - 1].targets.every(id => t.parts[id])) return false
    t.status = 'success'
    t.at = this.ticks
    this.streak = 0
    if (this.round === 2 || this.round === 6) this.power = 400
    else if (this.round === 3) this.speed = 300
    this.s.cannon.charges = Math.min(3, this.s.cannon.charges + 1)
    this.emit(`抢修成功 · 本轮共${t.reward}金币 · 大炮补充1发`)
    return true
  }

  /** LUA disaster.lua:154-164 —— 一片灾草：配额按 4～9 秒逐步倒完；第 6 轮留 20% 在 12 秒后回长。 */
  addPour(round: number, branch: number, quota: number, rect: Rect, seconds: number) {
    let budget = quota * this.s.grid.dmax
    const group = this.hay.newGroup(round, branch, rect, budget)
    const cells = this.hay.candidates(rect, round)
    const reserve = round === 6 ? Math.floor(budget * 0.2) : 0
    this.hay.groups[group].reserve = reserve
    budget -= reserve
    this.events.push({
      id: `${round}:${branch}`, round, group, cells, cursor: 0, elapsed: 0,
      duration: seconds * DISASTER_DATA.hz, budget, attempted: 0, actual: 0, done: false, rect: [...rect] as Rect,
      cellCapacity: Math.max(1, Math.ceil(budget / Math.max(1, cells.length))),
    })
  }

  /** LUA disaster.lua:165-174 —— 超时：第 2、5 轮已修好的一侧不倒。 */
  private fail() {
    const t = this.current()
    const r = DISASTER_DATA.rounds[this.round - 1] as (typeof DISASTER_DATA.rounds)[number] & { branches?: string[] }
    if (t.status !== 'active' || this.round >= 8) return
    t.status = 'failed'
    this.failures += 1
    this.streak += 1
    r.zones.forEach((rect, i) => {
      if (!r.branches || !t.parts[r.branches[i]]) this.addPour(this.round, i + 1, Math.floor(r.quota / r.zones.length), rect, r.seconds)
    })
    if (this.round === 4) this.blackout = 400
    this.emit('抢修超时：' + r.failure + '。已有草会继续保留')
  }

  /** LUA disaster.lua:175-180 */
  private nextRound() {
    this.round = Math.min(8, this.round + 1)
    this.hold = 0; this.holdId = ''; this.focus = null
    this.current().status = 'active'
    this.syncSkills()
    if (this.round === 7) this.emit('第7轮：已获得金属探测器。关闭总闸＋针归位才通关')
    else if (this.round === 8) this.emit(this.sealed ? '最后60秒：封仓已完成，尽快把针送回入口' : '最后60秒：两侧应急电源→手动封仓，同时取针归位')
  }

  /** LUA disaster.lua:181-184 */
  private checkWin(): boolean {
    if (!this.done && this.sealed && this.s.needle.state === 'placed' && this.ticks <= DISASTER_DATA.totalTicks) {
      this.finish(true)
      this.s.onSuccess()
      return true
    }
    return false
  }

  deposited() {
    if (!this.checkWin()) this.emit('针已回收！继续抢修，第7轮完成封仓才通关')
  }

  /** LUA disaster.lua:188-210 */
  advance(input: PlayerInput) {
    if (this.done) return
    this.blackout = Math.max(0, this.blackout - 1)
    this.power = Math.max(0, this.power - 1)
    this.speed = Math.max(0, this.speed - 1)
    this.aidRush = Math.max(0, this.aidRush - 1)
    this.hay.update()
    for (const e of this.events) {
      if (e.done) continue
      e.elapsed += 1
      const target = Math.floor(e.budget * Math.min(1, e.elapsed / e.duration))
      const amount = target - e.attempted
      e.attempted = target
      e.actual += this.hay.pour(e, amount)
      if (e.elapsed >= e.duration) {
        e.done = true
        e.cells = []
        const g = this.hay.groups[e.group]
        if (g) g.surfaceRevision++
      }
    }
    this.interact(input)
    if (this.checkWin()) return
    const p = this.s.player
    // LUA disaster.lua:205-207 —— 在外圈走道上时更新安全点（「返回安全点」回到这里）。
    if (p.onGround && (Math.abs(p.x) > 14.5 || Math.abs(p.z) > 8.5) && !p.blocked(p.x, p.y, p.z)) {
      this.safe = { x: p.x, y: p.y, z: p.z, yaw: p.yaw }
      p.setSafePoint(p.x, p.y, p.z, p.yaw)
    }
    if (this.ticks >= DISASTER_DATA.totalTicks) {
      this.finish(false)
      this.s.state = 'timeup'
      return
    }
    if (this.ticks % DISASTER_DATA.roundTicks === 0) { this.fail(); this.nextRound() }
  }

  /** LUA disaster.lua:211-223 */
  finish(win: boolean) {
    if (this.done) return
    this.done = true
    this.focus = null
    this.blackout = 0; this.power = 0; this.speed = 0
    this.s.player.speedMul = 1
    this.aidRush = 0; this.aidBusy = false
    for (const e of this.events) { e.done = true; e.cells = [] }
    let stars = win ? 1 : 0
    if (win && this.failures <= 1) stars = 2
    if (win && this.failures === 0 && this.ticks <= 8400) stars = 3
    if (this.current().status === 'active') this.current().status = win ? 'cancelled' : 'failed'
    this.result = {
      win, stars, ticks: this.ticks, failures: this.failures, sealed: this.sealed,
      recovered: this.s.needle.state === 'placed', practice: this.practice,
      assisted: this.aidCount > 0, aidCount: this.aidCount, version: TT_DISASTER.version,
    }
    this.s.wantSave = true
  }

  guideText(): string {
    if (this.s.needle.state === 'placed') return this.sealed ? '针已回收 · 封仓完成' : '针已回收 · 等待第7轮关闭总闸'
    if (this.s.needle.carried()) return '拿着针仍计时，送回入口展示台后继续封仓'
    return this.round < 7 ? '前6轮盲找 · 第7轮自动获得探测器' : '按探测信号找针；针归位＋封仓才通关'
  }

  /** 清草时调用（session.clear）：七种灾草的倍率。 */
  attack(x: number, y: number, z: number, r: number, ticks: number, src: string, fallback?: number): number {
    return this.hay.attack(x, y, z, r, ticks, src, fallback)
  }

  taskAim(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, hit: RayHit | null): RayHit | null {
    return this.hay.taskAim(ox, oy, oz, dx, dy, dz, range, hit)
  }

  /** LUA app/DisasterView.lua:157-172 —— 左上角任务卡文字。 */
  cardView(aim: RayHit | null, mobile: boolean) {
    const task = this.current()
    const cfg = DISASTER_DATA.rounds[this.round - 1]
    const complete = task.status === 'success' || (this.round === 8 && this.sealed)
    const title = this.prep > 0 ? `准备 ${Math.ceil(this.prep / 20)} · 七种灾草挑战` : complete ? '本轮安全 · 清草找针' : cfg.name
    const parts = cfg.targets.filter(id => task.parts[id]).length
    const detail = complete ? '针归位＋封仓才通关 · 第7轮解锁探测' : `${parts}/${cfg.targets.length} · ${cfg.failure}`
    const needle = this.s.needle.state === 'placed' ? '已回收' : '未归位'
    const reward = this.aidRush > 0
      ? `抢修强化 ${Math.ceil(this.aidRush / 20)}秒 · 本轮金币 ${task.reward}/${cfg.coins}`
      : `本轮金币 ${task.reward}/${cfg.coins} · 针${needle} · 封仓${this.sealed ? '完成' : '未完成'}`
    const objective = this.nextObjective()
    let hint = objective
      ? objective.clump ? `对准白框持续清理：${objective.name} ${Math.round(Math.min(99, Math.max(0, this.hay.clumpFraction(objective.id)) / 0.95 * 100))}%` : `下一步：靠近并按住E：${objective.name}`
      : this.guideText()
    let g = aim ? this.hay.at(aim.x, aim.y, aim.z) || this.hay.groupOf(aim.idx) : undefined
    const f = this.focus
    if (f && f.hazard) g = this.hay.groups[f.group!]
    if (g) hint = `${KINDS[g.kind - 1].name}：${KINDS[g.kind - 1].hint}`
    if (mobile) hint = hint.replace('按住E', '按住操作').replace('按E', '按住操作')
    return { title, detail, reward, hint }
  }

  /** LUA game/disasteraid.lua:9-19 */
  aidView() {
    const cd = Math.max(0, Math.ceil((this.aidNextTick - this.ticks) / 20))
    const left = Math.max(0, DISASTER_AID.limit - this.aidCount)
    const status = this.done ? ('closed' as const)
      : this.aidBusy ? ('busy' as const)
      : left <= 0 ? ('closed' as const)
      : cd > 0 ? ('cooldown' as const)
      : ('ready' as const)
    const offers = DISASTER_AID.offers.map(o => {
      const used = this.aidUsed[o.id] || 0
      const reason = used >= o.limit ? '本项已领完' : o.id === 'haul' && this.hay.live === 0 ? '暂无灾草' : ''
      return {
        id: o.id, name: o.name, desc: o.detail, placement: '分钟救灾·' + o.name,
        remaining: o.limit - used, ready: status === 'ready' && !reason, reason,
      }
    })
    return { disaster: true as const, status, left, count: this.aidCount, limit: DISASTER_AID.limit, cooldownSec: cd, offers }
  }

  /** LUA game/disasteraid.lua:27-44 —— 看完视频后发奖；灾草清运没清到东西时不扣次数。 */
  applyAid(offerId: string): boolean {
    if (this.done) return false
    const v = this.aidView()
    if (v.status !== 'ready') return false
    const offer = v.offers.find(o => o.id === offerId)
    if (!offer || !offer.ready) return false
    let message = ''
    if (offerId === 'supply') {
      this.s.eco.credit(120)
      this.s.cannon.charges = Math.min(3, this.s.cannon.charges + 1)
      message = '救灾补给到账：+120金币，大炮已补充'
    } else if (offerId === 'rush') {
      this.aidRush = DISASTER_AID.duration
      message = '抢修强化已生效：移速+25%、清草+50%，持续30秒'
    } else if (offerId === 'haul') {
      const removed = this.hay.haul(0.4)
      if (removed === 0) return false
      message = `已清运 ${Math.round(removed / this.s.grid.dmax)} 万根灾草`
    } else return false
    this.aidCount += 1
    this.aidUsed = { ...this.aidUsed, [offerId]: (this.aidUsed[offerId] || 0) + 1 }
    this.aidNextTick = this.ticks + DISASTER_AID.cooldown
    this.emit(message)
    this.s.wantSave = true
    return true
  }

  /** 广告奖励回滚（session.captureRewardRollback）：灾草清运会改灾草记账，单独存一份。 */
  captureRollback(): () => void {
    const hay = this.hay.snapshot()
    const events = JSON.parse(JSON.stringify(this.events))
    return () => {
      this.hay.restore(hay)
      this.events = events
    }
  }

  /** LUA disaster.lua:230-241 */
  snapshot() {
    return {
      version: TT_DISASTER.version,
      hay: this.hay.snapshot(),
      events: this.events.map(e => ({ ...e, rect: [...e.rect], cells: e.done ? [] : e.cells.slice() })),
      ticks: this.ticks, prep: this.prep, round: this.round,
      tasks: JSON.parse(JSON.stringify(this.tasks)),
      failures: this.failures, streak: this.streak, blackout: this.blackout,
      power: this.power, speed: this.speed, fuse: this.fuse,
      done: this.done, practice: this.practice, sealed: this.sealed,
      hold: this.hold, holdId: this.holdId, safe: { ...this.safe },
      aid: { count: this.aidCount, used: { ...this.aidUsed }, nextTick: this.aidNextTick, rush: this.aidRush },
      // 233 版 DisasterController 也能读的字段。
      aidCount: this.aidCount, aidCooldown: this.aidCooldown, aidRush: this.aidRush,
      result: this.result,
    }
  }

  /** LUA disaster.lua:242-262 —— 缺字段给默认值；233 版旧存档（没有 hay）按全部原始草处理。 */
  restore(snap?: any) {
    if (!snap) return
    const num = (v: any, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d)
    this.ticks = num(snap.ticks)
    this.prep = num(snap.prep)
    this.round = Math.max(1, Math.min(8, num(snap.round, 1)))
    if (Array.isArray(snap.tasks) && snap.tasks.length === 8) this.tasks = JSON.parse(JSON.stringify(snap.tasks))
    for (const t of this.tasks) { t.parts = t.parts || {}; t.clumps = t.clumps || {}; t.reward = num(t.reward) }
    this.failures = num(snap.failures)
    this.streak = num(snap.streak)
    this.blackout = num(snap.blackout)
    this.power = num(snap.power)
    this.speed = num(snap.speed)
    this.fuse = Boolean(snap.fuse)
    this.done = Boolean(snap.done)
    this.practice = Boolean(snap.practice)
    this.sealed = Boolean(snap.sealed)
    this.hold = num(snap.hold)
    this.holdId = typeof snap.holdId === 'string' ? snap.holdId : ''
    this.result = snap.result || null
    this.focus = null
    this.aidBusy = false
    if (snap.aid && typeof snap.aid === 'object') {
      this.aidCount = num(snap.aid.count)
      const used = snap.aid.used || {}
      this.aidUsed = { supply: num(used.supply), rush: num(used.rush), haul: num(used.haul) }
      this.aidNextTick = num(snap.aid.nextTick)
      this.aidRush = num(snap.aid.rush)
    } else {
      this.aidCount = num(snap.aidCount)
      this.aidUsed = { supply: 0, rush: 0, haul: 0 }
      this.aidNextTick = this.ticks + num(snap.aidCooldown)
      this.aidRush = num(snap.aidRush)
    }
    if (snap.hay) this.hay.restore(snap.hay)
    else this.hay.restore({ original: this.s.grid.remaining })
    this.events = Array.isArray(snap.events)
      ? snap.events.map((e: any) => ({
          id: String(e.id || ''), round: num(e.round, 1), group: num(e.group), cells: Array.isArray(e.cells) ? e.cells.slice() : [],
          cursor: num(e.cursor), elapsed: num(e.elapsed), duration: num(e.duration, 1), budget: num(e.budget),
          attempted: num(e.attempted), actual: num(e.actual), done: Boolean(e.done),
          rect: (Array.isArray(e.rect) ? e.rect.slice(0, 4) : [0, 0, 0, 0]) as Rect, cellCapacity: Math.max(1, num(e.cellCapacity, 1)),
        })).filter((e: DisasterPourEvent) => e.group < this.hay.groups.length)
      : []
    if (snap.safe && typeof snap.safe === 'object') {
      this.safe = { x: num(snap.safe.x), y: num(snap.safe.y), z: num(snap.safe.z), yaw: num(snap.safe.yaw, 90) }
      this.s.player.setSafePoint(this.safe.x, this.safe.y, this.safe.z, this.safe.yaw)
    }
    this.syncSkills()
  }
}
