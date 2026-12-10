// 稻草怪 · TapTap 规则（抖音版，TAPTAP_RULES 打开时由 GameSession 使用；233 继续用 modes.ts 的 MonsterController）。
// 照 TapTap 的 game/strawmonster.lua、strawfall.lua、strawroute.lua、strawmass.lua 移植（下文 LUA = TapTap/maker工程/scripts）：
// - 身体 / 地面各 160 万刻度独立整数记账，与 0..16 画面密度分离；打身体伤害 ×5，身体来源的草只给 1/5 金币（A-36）。
// - 身体比例按真实质量，≤30% 停手；草身失去支撑时按每步工作量上限分批坍落（A-36）。
// - 回填把身体上的草搬到地面（总量守恒），目标优先最近 15 秒挖过的点，带安全规则与回入口通路（A-37）。
// - 移针、打断（只有火系 / 动物）、专用放针、读档 1 秒预警（A-38～A-41）。
import { MONSTER_DATA, NEEDLE_CFG, PLAYER_CFG, STEP_SEC } from './config'
import type { AnimalEntity } from './crates_animals'
import type { GrassGrid, GridMass } from './grid'
import { MonsterController, type GuideCardView } from './modes'
import { deriveSeed, RNG } from './rng'
import type { GameSession } from './session'
import type { Needle } from './systems'
import { TAPTAP_RULES } from '../platform'

const CFG = MONSTER_DATA
/** LUA/data/straw_monster.lua:21 */
const RULE_VERSION = 2
const MASS_VERSION = 2
const LAYOUT_VERSION = 3
/** LUA/game/strawmass.lua:4 质量流按 256 格分块（游程不跨块）。 */
const MASS_BLOCK = 256
/** 草已清空等兜底针位（LUA/game/strawmonster.lua:263）。 */
const FALLBACK_NEEDLE = { x: -15.5, y: 0.375, z: -1.5 }

interface XZ { x: number; z: number }
interface XYZ { x: number; y: number; z: number }
interface Shape { x: number; y: number; z: number; rx: number; ry: number; rz: number }

// Lua rng:int(a, b) 即使 a == b 也会推进一次状态；TS RNG.int 在 hi <= lo 时不推进，这里按 Lua 写法保证序列一致。
const lint = (r: RNG, a: number, b: number) => a + (r.nextU32() % (b - a + 1))
const d2xz = (ax: number, az: number, b: XZ) => (ax - b.x) ** 2 + (az - b.z) ** 2

// ==================== 布局模板（LUA/game/strawmonster.lua:16-75） ====================
interface RawCell { idx: number; i: number; j: number; k: number; cap: number; body: boolean; capacity: number }

/** 只含不变几何的模板；局内质量用各自副本。格序号 = 按网格下标升序（Lua 的 all）。 */
interface Layout {
  key: string
  n: number
  home: Int32Array
  ci: Int16Array
  cj: Int16Array
  ck: Int16Array
  x: Float64Array
  z: Float64Array
  cap: Uint8Array
  capacity: Int32Array
  body: Uint8Array
  /** 身体格（高→低、下标升序）：回填从顶层搬走、坍落按此顺序检测。 */
  bodyList: Int32Array
  /** 地面格（高→低、下标升序）；回填从后往前（低→高）填。 */
  groundList: Int32Array
  /** 地面格按俯视列分组（CSR），只用于按半径求空位。 */
  colStart: Int32Array
  colCells: Int32Array
}

let layoutCache: Layout | null = null

function shapeCells(g: GrassGrid, shapes: readonly Shape[]): RawCell[] {
  const out: RawCell[] = []
  const seen = new Map<number, RawCell>()
  for (const s of shapes) {
    const [i0, j0, k0] = g.cellOf(s.x - s.rx, s.y - s.ry, s.z - s.rz)
    const [i1, j1, k1] = g.cellOf(s.x + s.rx, s.y + s.ry, s.z + s.rz)
    for (let k = Math.max(0, k0); k <= Math.min(g.nz - 1, k1); k++) {
      for (let j = Math.max(0, j0); j <= Math.min(g.ny - 1, j1); j++) {
        for (let i = Math.max(0, i0); i <= Math.min(g.nx - 1, i1); i++) {
          const x = g.x0 + (i + 0.5) * g.cs, y = g.y0 + (j + 0.5) * g.cs, z = g.z0 + (k + 0.5) * g.cs
          const q = ((x - s.x) / s.rx) ** 2 + ((y - s.y) / s.ry) ** 2 + ((z - s.z) / s.rz) ** 2
          const d = Math.min(g.dmax, Math.max(0, Math.floor((1 - q) * 8 * g.dmax)))
          if (d <= 0) continue
          const idx = g.idx(i, j, k)
          const old = seen.get(idx)
          if (old) old.cap = Math.max(old.cap, d)
          else {
            const c: RawCell = { idx, i, j, k, cap: d, body: false, capacity: 0 }
            seen.set(idx, c)
            out.push(c)
          }
        }
      }
    }
  }
  // 稳定顺序：补给从顶层搬走；修补也从高处开始（strawmonster.lua:36）。
  out.sort((a, b) => b.j - a.j || a.idx - b.idx)
  return out
}

/** LUA/game/strawmonster.lua:47-56 按密度权重把总刻度分给每格，累计取整不丢余数。 */
function allocate(list: RawCell[], total: number) {
  let weight = 0
  for (const c of list) weight += c.cap
  let cumulative = 0, assigned = 0
  for (const c of list) {
    cumulative += c.cap
    const next = Math.floor((cumulative * total) / weight)
    c.capacity = next - assigned
    assigned = next
  }
}

function layoutFor(g: GrassGrid): Layout {
  const key = [g.nx, g.ny, g.nz, g.x0, g.y0, g.z0, g.cs, g.dmax, CFG.bodyTicks, CFG.groundTicks].join(':')
  if (layoutCache && layoutCache.key === key) return layoutCache
  const body = shapeCells(g, CFG.body)
  const ids = new Map<number, RawCell>()
  for (const c of body) { c.body = true; ids.set(c.idx, c) }
  const ground: RawCell[] = []
  for (const c of shapeCells(g, CFG.supplies)) {
    const own = ids.get(c.idx)
    if (own) own.cap = Math.max(own.cap, c.cap)
    else { ground.push(c); ids.set(c.idx, c) }
  }
  allocate(body, CFG.bodyTicks)
  allocate(ground, CFG.groundTicks)
  // 不能写 [...ids.values()]：Cocos 宽松编译把展开当数组拼接，Map 迭代器会变成单个元素。
  const all = Array.from(ids.values()).sort((a, b) => a.idx - b.idx)
  const n = all.length
  const L: Layout = {
    key, n,
    home: new Int32Array(n), ci: new Int16Array(n), cj: new Int16Array(n), ck: new Int16Array(n),
    x: new Float64Array(n), z: new Float64Array(n),
    cap: new Uint8Array(n), capacity: new Int32Array(n), body: new Uint8Array(n),
    bodyList: new Int32Array(body.length), groundList: new Int32Array(ground.length),
    colStart: new Int32Array(g.nx * g.nz + 1), colCells: new Int32Array(ground.length),
  }
  const num = new Map<number, number>()
  all.forEach((c, at) => {
    num.set(c.idx, at)
    L.home[at] = c.idx; L.ci[at] = c.i; L.cj[at] = c.j; L.ck[at] = c.k
    L.x[at] = g.x0 + (c.i + 0.5) * g.cs; L.z[at] = g.z0 + (c.k + 0.5) * g.cs
    L.cap[at] = c.cap; L.capacity[at] = c.capacity; L.body[at] = c.body ? 1 : 0
  })
  body.forEach((c, at) => { L.bodyList[at] = num.get(c.idx)! })
  ground.forEach((c, at) => { L.groundList[at] = num.get(c.idx)! })
  for (const c of ground) L.colStart[c.i + g.nx * c.k + 1]++
  for (let col = 0; col < g.nx * g.nz; col++) L.colStart[col + 1] += L.colStart[col]
  const fill = L.colStart.slice(0, g.nx * g.nz)
  for (const c of ground) L.colCells[fill[c.i + g.nx * c.k]++] = num.get(c.idx)!
  layoutCache = L
  return L
}

// ==================== 回入口通路（LUA/game/strawroute.lua） ====================
// 保留可走回入口的走廊。A* 按入口方向搜索；难例分批，未证实连通时禁止回填。
const ROUTE_LIMIT = 1024
interface RouteItem { id: number; g: number; h: number; f: number }
interface RouteJob { heap: RouteItem[]; cost: Map<number, number>; prev: Map<number, number>; closed: Set<number> }

const routeLess = (a: RouteItem, b: RouteItem) => a.f < b.f || (a.f === b.f && (a.h < b.h || (a.h === b.h && a.id < b.id)))
function heapPush(heap: RouteItem[], item: RouteItem) {
  let i = heap.length
  heap.push(item)
  while (i > 0) {
    const p = (i - 1) >> 1
    if (!routeLess(item, heap[p])) break
    heap[i] = heap[p]; i = p
  }
  heap[i] = item
}
function heapPop(heap: RouteItem[]): RouteItem {
  const first = heap[0], last = heap.pop()!
  if (heap.length > 0) {
    let i = 0
    const n = heap.length
    while (i * 2 + 1 < n) {
      let c = i * 2 + 1
      if (c + 1 < n && routeLess(heap[c + 1], heap[c])) c++
      if (!routeLess(heap[c], last)) break
      heap[i] = heap[c]; i = c
    }
    heap[i] = last
  }
  return first
}

export class StrawRoute {
  readonly tops = new Map<number, number>()
  readonly stands = new Map<number, number | false>()
  revision = 0
  searches = 0
  expanded = 0
  job: RouteJob | null = null
  route: Uint8Array | null = null
  start = -1
  routeRevision = -1

  constructor(private readonly m: TapTapMonsterController) {}

  /** strawroute.lua:20 草格变化 → 周围 5x5 站立中心失效。 */
  changed(i: number, k: number) {
    if (this.tops.size === 0 && !this.job && !this.route) return
    const nx = this.m.g.nx
    const id = i + nx * k
    this.tops.delete(id)
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) this.stands.delete(i + dx + nx * (k + dz))
    this.revision++
    // 路径已含站立足迹的两格外扩；远处回填/清草不会破坏这条已验证通路。
    if (this.route && !this.route[id]) this.routeRevision = this.revision
  }

  top(i: number, k: number): number {
    const g = this.m.g
    const id = i + g.nx * k
    const cached = this.tops.get(id)
    if (cached !== undefined) return cached
    let h = 0
    const ceiling = 18 // layoutVersion 3（strawroute.lua:36）
    for (let j = Math.min(g.ny - 1, ceiling); j >= 0; j--) {
      if (g.get(i, j, k) > g.solidMin) { h = (j + 1) * g.cs; break }
    }
    this.tops.set(id, h)
    return h
  }

  stand(id: number): number | false {
    const g = this.m.g
    if (id < 0 || id >= g.nx * g.nz) return false
    const cached = this.stands.get(id)
    if (cached !== undefined) return cached
    const i = id % g.nx, k = Math.floor(id / g.nx)
    if (!this.m.reachable[id] || i < 2 || i >= g.nx - 2 || k < 2 || k >= g.nz - 2) {
      this.stands.set(id, false)
      return false
    }
    let h = 0
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) h = Math.max(h, this.top(i + dx, k + dz))
    const x = g.x0 + (i + 0.5) * g.cs, z = g.z0 + (k + 0.5) * g.cs
    if (g.aabbSolid(x - 0.3, h + 0.002, z - 0.3, x + 0.3, h + 1.75, z + 0.3)) {
      this.stands.set(id, false)
      return false
    }
    this.stands.set(id, h)
    return h
  }

  /** strawroute.lua:81 从玩家所在列找回入口的路；每次最多展开 1024 个节点，没找到就下次继续。 */
  ensure(px: number, pz: number): Uint8Array | null {
    const g = this.m.g
    const [pi, , pk] = g.cellOf(px, 0, pz)
    const first = pi + g.nx * pk // 与 Lua 1+i+nx*k 相同的列编号（越界不夹取）
    if (this.start === first && this.routeRevision === this.revision && !this.job) return this.route
    const [ei, , ek] = g.cellOf(this.m.cfgEntrance.x, 0, this.m.cfgEntrance.z)
    const goal = ei + g.nx * ek
    const heuristic = (id: number) => Math.abs((id % g.nx) - ei) + Math.abs(Math.floor(id / g.nx) - ek)
    if (this.start !== first || this.routeRevision !== this.revision) {
      this.start = first; this.routeRevision = this.revision; this.route = null
      this.job = null
      if (this.stand(first) === false) return null
      const h = heuristic(first)
      this.job = { heap: [{ id: first, g: 0, h, f: h }], cost: new Map([[first, 0]]), prev: new Map([[first, first]]), closed: new Set() }
      this.searches++
    }
    const job = this.job
    if (!job) return null
    let expanded = 0
    while (job.heap.length > 0 && expanded < ROUTE_LIMIT) {
      const item = heapPop(job.heap)
      let id = item.id
      if (job.closed.has(id)) continue
      job.closed.add(id); expanded++; this.expanded++
      if (id === goal) {
        const route = new Uint8Array(g.nx * g.nz)
        for (;;) {
          const ci = id % g.nx, ck = Math.floor(id / g.nx)
          for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
            const r = ci + dx + g.nx * (ck + dz)
            if (r >= 0 && r < route.length) route[r] = 1
          }
          if (id === first) break
          id = job.prev.get(id)!
        }
        this.route = route
        this.job = null
        return route
      }
      const ci = id % g.nx
      const h = this.stand(id) as number
      for (const nextId of [ci > 0 ? id - 1 : -1, ci < g.nx - 1 ? id + 1 : -1, id - g.nx, id + g.nx]) {
        if (job.closed.has(nextId)) continue
        const nh = this.stand(nextId)
        const cost = item.g + 1
        const known = job.cost.get(nextId)
        if (nh !== false && nh - h <= 0.3 && h - nh <= 0.75 && (known === undefined || cost < known)) {
          job.cost.set(nextId, cost)
          job.prev.set(nextId, id)
          const estimate = heuristic(nextId)
          heapPush(job.heap, { id: nextId, g: cost, h: estimate, f: cost + estimate })
        }
      }
    }
    if (job.heap.length === 0) this.job = null
    return null
  }
}

// ==================== 草身坍落（LUA/game/strawfall.lua） ====================
// 仅草格失去/获得实心状态时检查身体的六邻接支撑；脱离地面/静态承托的草身分批向下移格，
// 同一 XZ 柱内不互穿、不穿人；落地后仍是原身体草、原奖励权重。每逻辑步有硬工作量上限。
interface FallJob {
  phase: 'seed' | 'flood' | 'loose' | 'pack'
  at: number
  item: number
  seen: Uint8Array
  queue: number[]
  head: number
  buckets: Map<number, number[]>
  additions: number
  list: number[]
}

export class StrawFall {
  static readonly CHECK_BUDGET = 1024
  static readonly MOVE_BUDGET = 384
  static readonly DROP_CELLS = 4
  readonly columns: Uint8Array
  readonly floors: Int16Array
  revision = 0
  checked = 0
  additions = 0
  work = 0
  moves = 0
  totalWork = 0
  totalMoves = 0
  dropRevision = 0
  moving = false
  job: FallJob | null = null
  falling: { list: number[]; at: number; moved: boolean; blocked: boolean } | null = null

  constructor(private readonly m: TapTapMonsterController) {
    const g = m.g, L = m.L
    this.columns = new Uint8Array(g.nx * g.nz)
    this.floors = new Int16Array(g.nx * g.nz).fill(-1)
    for (let n = 0; n < L.bodyList.length; n++) {
      const c = L.bodyList[n]
      const col = L.ci[c] + g.nx * L.ck[c]
      this.columns[col] = 1
      if (this.floors[col] < 0) {
        const cx = L.x[c], cz = L.z[c], cy = m.cellY(c)
        let y = 0
        for (const b of g.supportBoxes) {
          if (cx >= b[0] && cx <= b[3] && cz >= b[2] && cz <= b[5] && b[4] <= cy) y = Math.max(y, b[4])
        }
        this.floors[col] = Math.ceil(y / g.cs)
      }
    }
  }

  changed(c: number, before: number, after: number) {
    if (this.moving) return
    const m = this.m, g = m.g
    if (m.L.body[c] && after === 0) this.dropRevision++
    if ((before > g.solidMin) === (after > g.solidMin)) return
    if (!this.columns[m.L.ci[c] + g.nx * m.L.ck[c]]) return
    this.revision++
    if (after > before) this.additions++
  }

  private beginCheck() {
    this.checked = this.revision
    this.job = {
      phase: 'seed', at: 0, item: 0, seen: new Uint8Array(this.m.L.n), queue: [], head: 0,
      buckets: new Map(), additions: this.additions, list: [],
    }
  }

  private checkOne() {
    const m = this.m, g = m.g, L = m.L
    let job = this.job
    if (!job) return
    // 增草可能重新接上支撑；丢弃旧证明。持续攻击只会移除支撑，不使检测饥饿。
    if (job.additions !== this.additions) { this.beginCheck(); job = this.job! }
    if (job.phase === 'seed') {
      if (job.at >= L.bodyList.length) { job.phase = 'flood'; job.head = 0; return }
      const c = L.bodyList[job.at++]
      if (m.amount[c] > 0) {
        const j = m.jOf[c]
        const below = j > 0 ? m.ids[m.idxOf[c] - g.nx] : -1
        if (j <= this.floors[L.ci[c] + g.nx * L.ck[c]] || (below >= 0 && !L.body[below] && m.amount[below] > 0)) {
          job.seen[c] = 1
          job.queue.push(c)
        }
      }
    } else if (job.phase === 'flood') {
      if (job.head >= job.queue.length) { job.phase = 'loose'; job.at = 0; return }
      const c = job.queue[job.head++]
      if (m.amount[c] > 0) {
        const idx = m.idxOf[c]
        const visit = (id: number) => {
          const nb = m.ids[id]
          if (nb >= 0 && L.body[nb] && m.amount[nb] > 0 && !job!.seen[nb]) {
            job!.seen[nb] = 1
            job!.queue.push(nb)
          }
        }
        const i = L.ci[c], j = m.jOf[c], k = L.ck[c]
        if (i > 0) visit(idx - 1)
        if (i < g.nx - 1) visit(idx + 1)
        if (j > 0) visit(idx - g.nx)
        if (j < g.ny - 1) visit(idx + g.nx)
        if (k > 0) visit(idx - g.nx * g.ny)
        if (k < g.nz - 1) visit(idx + g.nx * g.ny)
      }
    } else if (job.phase === 'loose') {
      if (job.at >= L.bodyList.length) { job.phase = 'pack'; job.at = 0; job.item = 0; job.list = []; return }
      const c = L.bodyList[job.at++]
      if (m.amount[c] > 0 && !job.seen[c]) {
        const j = m.jOf[c]
        let bucket = job.buckets.get(j)
        if (!bucket) { bucket = []; job.buckets.set(j, bucket) }
        bucket.push(c)
      }
    } else {
      const bucket = job.buckets.get(job.at)
      const c = bucket ? bucket[job.item] : undefined
      if (c !== undefined) { job.list.push(c); job.item++ } else { job.at++; job.item = 0 }
      if (job.at >= g.ny) {
        if (job.list.length > 0) this.falling = { list: job.list, at: 0, moved: false, blocked: false }
        this.job = null
      }
    }
  }

  private moveOne(c: number, player: XYZ): [boolean, boolean] {
    const m = this.m, g = m.g, L = m.L
    if (m.amount[c] <= 0) return [false, false]
    const ci = L.ci[c], ck = L.ck[c]
    let j = m.jOf[c]
    const stop = Math.max(this.floors[ci + g.nx * ck], j - StrawFall.DROP_CELLS)
    let blocked = false
    const radius = PLAYER_CFG.radius, height = PLAYER_CFG.height
    const py = player.y || 0
    const overlaps = Math.abs(L.x[c] - player.x) < radius + g.cs * 0.5 + 0.03 &&
      Math.abs(L.z[c] - player.z) < radius + g.cs * 0.5 + 0.03
    while (j > stop) {
      const nextJ = j - 1
      if (g.get(ci, nextJ, ck) > g.solidMin) break
      if (overlaps && nextJ * g.cs < py + height + 0.04 && (nextJ + 1) * g.cs > py - 0.04) { blocked = true; break }
      j = nextJ
    }
    if (j === m.jOf[c]) return [false, blocked]
    const old = m.idxOf[c], oldJ = m.jOf[c]
    this.moving = true
    g.D[old] = 0
    g.markDirtyCell(ci, oldJ, ck)
    m.navigation.changed(ci, ck)
    const home = m.homeCell(old)
    m.ids[old] = home >= 0 && home !== c && m.idxOf[home] === old ? home : -1
    m.jOf[c] = j
    m.idxOf[c] = g.idx(ci, j, ck)
    m.ids[m.idxOf[c]] = c
    m.writeCell(c)
    this.moving = false
    this.dropRevision++
    m.revision++
    return [true, blocked]
  }

  update(player: XYZ) {
    this.work = 0; this.moves = 0
    if (this.falling) {
      const f = this.falling
      for (let n = 0; n < StrawFall.MOVE_BUDGET; n++) {
        if (f.at >= f.list.length) {
          if (f.moved || f.blocked) { f.at = 0; f.moved = false; f.blocked = false } else this.falling = null
          break // 每轮最多下降 1m，不能在同一步反复处理小碎块。
        }
        const c = f.list[f.at++]
        const [moved, blocked] = this.moveOne(c, player)
        f.moved = f.moved || moved
        f.blocked = f.blocked || blocked
        this.work++
        if (moved) this.moves++
      }
    } else {
      if (!this.job && this.checked !== this.revision) this.beginCheck()
      while (this.job && this.work < StrawFall.CHECK_BUDGET) { this.checkOne(); this.work++ }
    }
    this.totalWork += this.work
    this.totalMoves += this.moves
  }

  /** strawfall.lua:151 只存落下的活身体格：<原格下标 u32><当前层 u8>。 */
  snapshot(): string {
    const m = this.m, L = m.L
    const out: number[] = []
    for (let n = 0; n < L.bodyList.length; n++) {
      const c = L.bodyList[n]
      if (m.amount[c] > 0 && m.idxOf[c] !== L.home[c]) {
        const h = L.home[c]
        out.push(h & 255, (h >>> 8) & 255, (h >>> 16) & 255, (h >>> 24) & 255, m.jOf[c])
      }
    }
    return b64enc(Uint8Array.from(out))
  }

  /** strawfall.lua:162-195 读回落点；非法数据返回 false（调用方全部按原位处理）。 */
  restore(encoded: unknown): boolean {
    const m = this.m, g = m.g, L = m.L
    if (typeof encoded === 'string' && encoded !== '') {
      const raw = b64dec(encoded)
      if (raw.length % 5 !== 0) return false
      const dests = new Set<number>()
      const moved: [number, number][] = []
      for (let at = 0; at < raw.length; at += 5) {
        const id = (raw[at] | (raw[at + 1] << 8) | (raw[at + 2] << 16) | (raw[at + 3] << 24)) >>> 0
        const j = raw[at + 4]
        const c = m.homeCell(id)
        if (c < 0 || !L.body[c] || m.amount[c] <= 0 || j >= L.cj[c]) return false
        const dest = g.idx(L.ci[c], j, L.ck[c])
        if (dests.has(dest)) return false
        dests.add(dest)
        moved.push([c, j])
      }
      for (const [c, j] of moved) { m.jOf[c] = j; m.idxOf[c] = g.idx(L.ci[c], j, L.ck[c]) }
    }
    // 空原始格仍可回填；活身体优先占用其真实落点，不能被空地面格覆盖。
    m.ids.fill(-1)
    for (let c = 0; c < L.n; c++) if (m.amount[c] === 0 && m.idxOf[c] === L.home[c]) m.ids[m.idxOf[c]] = c
    for (let c = 0; c < L.n; c++) {
      if (m.amount[c] <= 0) continue
      const id = m.idxOf[c]
      if (m.ids[id] >= 0 && m.amount[m.ids[id]] > 0) return false
      m.ids[id] = c
    }
    this.revision = 1; this.checked = 0
    this.dropRevision = 1
    return true
  }
}

// ==================== base64（快照用，不依赖平台 API） ====================
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function b64enc(bytes: Uint8Array): string {
  let out = ''
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = i + 1 < bytes.length ? bytes[i + 1] : 0, b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    const v = (b0 << 16) | (b1 << 8) | b2
    out += B64[(v >>> 18) & 63] + B64[(v >>> 12) & 63] +
      (i + 1 < bytes.length ? B64[(v >>> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[v & 63] : '=')
    if (out.length >= 8192) { parts.push(out); out = '' }
  }
  parts.push(out)
  return parts.join('')
}
function b64dec(str: string): Uint8Array {
  const clean = str.replace(/[^A-Za-z0-9+/]/g, '')
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let n = 0
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64.indexOf(clean[i]), c1 = B64.indexOf(clean[i + 1] ?? 'A')
    const c2 = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1
    const c3 = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1
    const v = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0)
    out[n++] = (v >>> 16) & 255
    if (c2 >= 0) out[n++] = (v >>> 8) & 255
    if (c3 >= 0) out[n++] = v & 255
  }
  return out.subarray(0, n)
}

// ==================== 稻草怪控制器（LUA/game/strawmonster.lua） ====================
export class TapTapMonsterController extends MonsterController implements GridMass {
  readonly g: GrassGrid
  readonly L: Layout
  /** 每格当前网格下标 / 当前层（只有身体草坍落时会变）。 */
  readonly idxOf: Int32Array
  readonly jOf: Int16Array
  readonly amount: Int32Array
  /** 该格里「来自身体」的质量（身体格恒等于 amount；地面格是回填进来的部分）。 */
  readonly origin: Int32Array
  readonly capacity: Int32Array
  readonly refillBlocked: Uint8Array
  /** 网格下标 → 格序号（-1 = 不是稻草怪的格）。 */
  readonly ids: Int32Array
  readonly reachable: Uint8Array
  readonly cfgEntrance = CFG.entrance
  needleCells: number[] = []
  bodyInitial = CFG.bodyTicks
  supplyInitial = CFG.groundTicks
  bodyTicks = 0
  groundTicks = 0
  candidate: { x: number; y: number; z: number; idx: number } | null = null
  moveHistory: XYZ[] = []
  recent: { x: number; z: number; t: number }[] = []
  fedTicks = 0
  actionId = 0
  committed = 0
  issued = 0
  rewardCarry = 0
  /** A-41：读档时怪物正在动作，先停 1 秒预警（strawmonster.lua:559）。 */
  resumeWarning = 0
  revision = 0
  legacy = false
  /** 移针后 2 秒的地面轨迹提示（StrawMonsterView 用）。 */
  trail: { from: XYZ; to: XYZ; left: number } | null = null
  route: Uint8Array | null = null
  navigation: StrawRoute
  fall: StrawFall
  private readonly ss: GameSession
  private readonly trng: RNG
  private readonly staticBoxes: number[][]
  private needleState: string
  private needsInit = false
  private checkPlayerOnResume = false

  constructor(s: GameSession, fresh: boolean) {
    super(s)
    this.ss = s
    this.g = s.grid
    this.L = layoutFor(this.g)
    const n = this.L.n
    this.idxOf = this.L.home.slice()
    this.jOf = this.L.cj.slice()
    this.amount = new Int32Array(n)
    this.origin = new Int32Array(n)
    this.capacity = this.L.capacity.slice()
    this.refillBlocked = new Uint8Array(n)
    this.ids = new Int32Array(this.g.count).fill(-1)
    for (let c = 0; c < n; c++) this.ids[this.L.home[c]] = c
    this.reachable = new Uint8Array(this.g.nx * this.g.nz)
    this.staticBoxes = this.g.supportBoxes.filter(b => b[1] < 1.8 && b[4] > 0.05)
    this.trng = new RNG(deriveSeed(s.seed, 'monster-v2'))
    this.phase = 'grace'
    this.timer = 0
    this.idleDuration = CFG.graceSec
    this.clock = 0
    this.moveCount = 0
    this.lastMove = -CFG.moveCooldown
    if (fresh) this.generate()
    for (let c = 0; c < n; c++) {
      this.amount[c] = fresh ? this.capacity[c] : 0
      this.origin[c] = this.L.body[c] ? this.amount[c] : 0
    }
    this.g.mass = this
    this.measure()
    this.buildReachable()
    this.navigation = new StrawRoute(this)
    this.fall = new StrawFall(this)
    this.needleState = s.needle.state
    if (fresh) this.placeNeedle(s.needle, s.seed)
    else this.needsInit = true
  }

  // ---------- 质量与画面 ----------
  cellY(c: number): number { return this.g.y0 + (this.jOf[c] + 0.5) * this.g.cs }

  /** 原始格下标 → 格序号（模板按下标升序，二分查找）。 */
  homeCell(id: number): number {
    const h = this.L.home
    let lo = 0, hi = h.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (h[mid] === id) return mid
      if (h[mid] < id) lo = mid + 1
      else hi = mid - 1
    }
    return -1
  }

  /** strawmonster.lua:90-101 新局：按布局写画面密度，总量 = 身体 + 地面。 */
  private generate() {
    const g = this.g, L = this.L
    g.D.fill(0)
    g.colH.fill(0)
    for (let c = 0; c < L.n; c++) {
      g.D[L.home[c]] = Math.max(g.solidMin + 1, L.cap[c])
      const col = L.ci[c] + g.nx * L.ck[c]
      g.colH[col] = Math.max(g.colH[col], L.cj[c] + 1)
    }
    g.initialTicks = CFG.bodyTicks + CFG.groundTicks
    g.remaining = g.initialTicks
    g.markAllDirty()
  }

  measure() {
    let body = 0, ground = 0
    for (let c = 0; c < this.L.n; c++) {
      if (this.L.body[c]) body += this.amount[c]
      else ground += this.amount[c]
    }
    this.bodyTicks = body
    this.groundTicks = ground
    this.bodyRatio = body / Math.max(1, this.bodyInitial)
  }

  /** strawmonster.lua:141 质量 → 画面密度：任意非零质量都保持可见且可命中，清到零才释放碰撞。 */
  writeCell(c: number) {
    const g = this.g
    const id = this.idxOf[c]
    const a = this.amount[c]
    const d = a === 0 ? 0 : Math.max(g.solidMin + 1, Math.ceil((a / Math.max(1, this.capacity[c])) * this.L.cap[c]))
    const nextD = Math.min(g.dmax, d)
    const before = g.D[id]
    if (this.fall) this.fall.changed(c, before, nextD)
    if (this.navigation && (before > g.solidMin) !== (nextD > g.solidMin)) this.navigation.changed(this.L.ci[c], this.L.ck[c])
    g.D[id] = nextD
    g.markDirtyCell(this.L.ci[c], this.jOf[c], this.L.ck[c])
  }

  amountAt(id: number): number {
    const c = this.ids[id]
    return c >= 0 ? this.amount[c] : 0
  }

  /**
   * strawmonster.lua:287-322 清草结算：预算按 1/5 刻度整数结算，身体格同样预算清 5 倍质量；
   * 身体来源的草按 1/5 计奖励（余数留到下一次）。
   */
  removeCandidates(ids: Int32Array, d2: Float64Array, order: Int32Array, budget: number) {
    if (this.needsInit) this.initFromGrid(null)
    const units = CFG.bodyDamageMul
    let left = Math.floor(budget * units + 1e-6)
    let removed = 0, reward = 0, reach = 0
    let spot = -1
    for (let n = 0; n < order.length; n++) {
      if (left <= 0) break
      const slot = order[n]
      const c = this.ids[ids[slot]]
      if (c < 0 || this.amount[c] <= 0) continue
      const isBody = this.L.body[c] === 1
      const mul = isBody ? CFG.bodyDamageMul : 1
      const amount = this.amount[c]
      const take = Math.min(amount, Math.floor((left * mul) / units))
      const cost = (take * units) / mul
      const origin = take === amount ? this.origin[c] : Math.floor((take * this.origin[c]) / amount)
      this.amount[c] = amount - take
      this.origin[c] -= origin
      reward += (take - origin) * 5 + origin
      left -= cost
      removed += take
      reach = Math.max(reach, d2[slot])
      if (isBody) this.bodyTicks -= take
      else { this.groundTicks -= take; spot = c }
      this.writeCell(c)
    }
    this.g.remaining -= removed
    if (removed > 0) this.revision++
    this.bodyRatio = this.bodyTicks / Math.max(1, this.bodyInitial)
    if (spot >= 0) {
      const sx = this.L.x[spot], sz = this.L.z[spot]
      const last = this.recent[this.recent.length - 1]
      if (last && this.clock - last.t < 0.5 && d2xz(sx, sz, last) < 4) last.t = this.clock
      else {
        this.recent.push({ x: sx, z: sz, t: this.clock })
        if (this.recent.length > 64) this.recent.shift()
      }
    }
    reward += this.rewardCarry
    this.rewardCarry = reward % 5
    return { removed, reach: Math.sqrt(reach), reward: Math.floor(reward / 5) }
  }

  // ---------- 事件与阶段 ----------
  private emit(e: any) {
    this.ss.events.push(e)
    if (e.type === 'NeedleMoved') { this.ss.detTimer = 0; this.ss.wantSave = true; this.ss.canPickNeedle = false }
    if (e.type === 'MonsterStopped') this.ss.wantSave = true
  }

  private idle(delay?: number) {
    if (this.phase === 'refill' && this.committed > 0) this.emit({ type: 'MonsterRefilled', ticks: this.committed })
    this.phase = 'idle'
    this.timer = 0
    this.idleDuration = delay ?? this.trng.range(CFG.idleMin, CFG.idleMax)
    this.target = null
    this.candidate = null
    this.fireCharge = 0
    this.fireMiss = 0
    this.resumeWarning = 0
  }

  stop(reason: 'body' | 'needle' = 'body') {
    if (this.phase === 'defeated') return
    if (this.phase === 'refill' && this.committed > 0) this.emit({ type: 'MonsterRefilled', ticks: this.committed })
    this.phase = 'defeated'
    this.timer = 0
    this.target = null
    this.candidate = null
    this.emit({ type: 'MonsterStopped', reason })
  }

  interrupt(): boolean {
    if (!this.active()) return false
    if (this.phase === 'refill' && this.committed > 0) this.emit({ type: 'MonsterRefilled', ticks: this.committed })
    this.phase = 'stunned'
    this.timer = 0
    this.target = null
    this.candidate = null
    this.fireCharge = 0
    this.fireMiss = 0
    this.resumeWarning = 0
    this.emit({ type: 'MonsterInterrupted' })
    return true
  }

  // ---------- 可达性与地面点（strawmonster.lua:183-227） ----------
  staticFree(x: number, z: number): boolean {
    for (const b of this.staticBoxes) {
      if (x > b[0] - 0.4 && x < b[3] + 0.4 && z > b[2] - 0.4 && z < b[5] + 0.4) return false
    }
    return true
  }

  private buildReachable() {
    const g = this.g, L = this.L
    const cols = g.nx * g.nz
    const free = new Uint8Array(cols)
    for (let k = 0; k < g.nz; k++) for (let i = 0; i < g.nx; i++) {
      if (this.staticFree(g.x0 + (i + 0.5) * g.cs, g.z0 + (k + 0.5) * g.cs)) free[i + g.nx * k] = 1
    }
    const [ei, , ek] = g.cellOf(CFG.entrance.x, 0, CFG.entrance.z)
    const first = ei + g.nx * ek
    this.reachable.fill(0)
    const queue = [first]
    this.reachable[first] = 1
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head], ci = id % g.nx
      for (const nb of [ci > 0 ? id - 1 : -1, ci < g.nx - 1 ? id + 1 : -1, id - g.nx, id + g.nx]) {
        if (nb >= 0 && nb < cols && free[nb] && !this.reachable[nb]) { this.reachable[nb] = 1; queue.push(nb) }
      }
    }
    this.needleCells = []
    for (let n = 0; n < L.groundList.length; n++) {
      const c = L.groundList[n]
      const x = L.x[c], z = L.z[c]
      this.refillBlocked[c] = !this.outsideBody(x, z) || !this.staticFree(x, z) ? 1 : 0
      const j = L.cj[c]
      if ((j === 1 || j === 2) && this.groundPoint(x, this.cellY(c), z)) this.needleCells.push(c)
    }
  }

  /** 全身投影外扩 1 m，含木架（strawmonster.lua:211）。 */
  outsideBody(x: number, z: number): boolean {
    for (const s of CFG.body) {
      if (((x - s.x) / (s.rx + 1)) ** 2 + ((z - s.z) / (s.rz + 1)) ** 2 <= 1) return false
    }
    return !(Math.abs(x - 4) < 1.2 && Math.abs(z) < 5)
  }

  groundPoint(x: number, y: number, z: number): boolean {
    const g = this.g
    const [i, j, k] = g.cellOf(x, y, z)
    if (i < 0 || i >= g.nx || k < 0 || k >= g.nz || j < 0 || y > 0.75) return false
    if (!this.reachable[i + g.nx * k]) return false
    if (!this.outsideBody(x, z)) return false
    for (const c of this.ss.crates.list) if ((x - c.x) ** 2 + (z - c.z) ** 2 < 0.8 * 0.8) return false
    return this.staticFree(x, z)
  }

  // ---------- 放针 / 移针（A-38、A-40：strawmonster.lua:228-285） ----------
  needleCandidate(c: number, n: XYZ, player: XZ | null, moving: boolean): boolean {
    const g = this.g, L = this.L
    const x = L.x[c], y = this.cellY(c), z = L.z[c]
    if (!this.groundPoint(x, y, z) || this.amount[c] <= 0) return false
    const cover = g.sumInSphere(x, y, z, NEEDLE_CFG.revealRadius, y - g.cs * 0.5)
    if (cover <= 0) return false
    if (moving) {
      const d = d2xz(x, z, n)
      if (d < 9 || d > 36 || d2xz(x, z, player!) <= 9 || d2xz(n.x, n.z, player!) <= 9) return false
      for (const p of this.moveHistory) if (d2xz(x, z, p) < 9) return false
      for (let step = 1; step <= 11; step++) {
        const t = step / 12
        if (!this.groundPoint(n.x + (x - n.x) * t, 0.375, n.z + (z - n.z) * t)) return false
      }
    }
    return true
  }

  chooseNeedle(n: XYZ, player: XZ | null, moving: boolean, rng: RNG): number {
    const list = this.needleCells
    const start = lint(rng, 1, Math.max(1, list.length)) - 1
    for (let step = 0; step < list.length; step++) {
      const c = list[(start + step) % list.length]
      if (this.needleCandidate(c, n, player, moving)) return c
    }
    return -1
  }

  private setNeedle(n: Needle, at: XYZ, state?: 'buried' | 'exposed') {
    n.x = at.x; n.y = at.y; n.z = at.z
    n.initialSum = this.g.sumInSphere(n.x, n.y, n.z, NEEDLE_CFG.revealRadius, n.coverMinY())
    n.state = state ?? (n.initialSum > 0 ? 'buried' : 'exposed')
    this.needleState = n.state
  }

  private cellPoint(c: number): XYZ { return { x: this.L.x[c], y: this.cellY(c), z: this.L.z[c] } }

  /** A-40 专用放针：只在地面第 1、2 层，入口可达，避开身体投影（外扩 1 米）、木架与箱子。 */
  placeNeedle(n: Needle, seed: number) {
    const c = this.chooseNeedle(n, null, false, new RNG(deriveSeed(seed, 'ground-needle-v2')))
    // 草已清空的旧档：同一根针落在入口空地，不补草、不重新锁进身体（新局正常不会走到这里）。
    if (c >= 0) this.setNeedle(n, this.cellPoint(c))
    else this.setNeedle(n, FALLBACK_NEEDLE, 'exposed')
  }

  /** strawmonster.lua:266 露针 / 读档时把落在危险位置的针挪到安全地面；返回是否挪动。 */
  repairNeedle(n: Needle, seed: number): boolean {
    if (n.state === 'picked' || n.state === 'placed') return false
    const g = this.g
    const [i, j, k] = g.cellOf(n.x, n.y, n.z)
    const cell = i >= 0 && i < g.nx && j >= 0 && j < g.ny && k >= 0 && k < g.nz ? this.ids[g.idx(i, j, k)] : -1
    if (this.groundPoint(n.x, n.y, n.z) && (n.state === 'exposed' || (cell >= 0 && !this.L.body[cell] && n.initialSum > 0))) return false
    if (n.state === 'exposed') {
      let best = -1, distance = Infinity
      for (const c of this.needleCells) {
        const x = this.L.x[c], z = this.L.z[c]
        const d = d2xz(x, z, n)
        if (d < distance && this.groundPoint(x, this.cellY(c), z) && !g.aabbSolid(x - 0.6, 0, z - 0.6, x + 0.6, 2.4, z + 0.6)) {
          best = c; distance = d
        }
      }
      this.setNeedle(n, best >= 0 ? this.cellPoint(best) : FALLBACK_NEEDLE, 'exposed')
    } else this.placeNeedle(n, seed)
    return true
  }

  // ---------- 回填（A-37：strawmonster.lua:323-388） ----------
  safeFill(c: number, player: XYZ, n: Needle): boolean {
    const L = this.L
    if (L.body[c] || this.refillBlocked[c] || this.amount[c] >= this.capacity[c]) return false
    if (this.ids[this.idxOf[c]] !== c) return false // 不能把落下的身体草覆盖掉。
    if (this.route && this.route[L.ci[c] + this.g.nx * L.ck[c]]) return false
    const x = L.x[c], z = L.z[c]
    if (d2xz(x, z, player) <= 4 || d2xz(x, z, CFG.entrance) < 9 || d2xz(x, z, CFG.stand) < 4) return false
    if (n.state !== 'buried' && d2xz(x, z, n) < 0.75 * 0.75) return false
    // 保留入口主通道及玩家回入口的走廊，回填不封出口、不堆到人脚下。
    if (x < -12 || (x <= player.x && Math.abs(z - player.z) < 0.8)) return false
    for (const box of this.ss.crates.list) if (d2xz(x, z, box) < 1) return false
    return true
  }

  /** 从玩家当前可站立区到入口找一条无需新技能的路，整条路外扩 0.5 m 禁填；证明不了连通就跳过。 */
  private ensureRoute(player: XYZ): boolean {
    this.route = this.navigation.ensure(player.x, player.z)
    return this.route !== null
  }

  fillRoom(target: XZ, player: XYZ, n: Needle): number {
    const g = this.g, L = this.L
    const r = CFG.refillRadius, r2 = r * r
    const [i0, , k0] = g.cellOf(target.x - r, 0, target.z - r)
    const [i1, , k1] = g.cellOf(target.x + r, 0, target.z + r)
    let room = 0
    for (let k = Math.max(0, k0); k <= Math.min(g.nz - 1, k1); k++) {
      for (let i = Math.max(0, i0); i <= Math.min(g.nx - 1, i1); i++) {
        const col = i + g.nx * k
        const from = L.colStart[col], to = L.colStart[col + 1]
        if (from === to) continue
        if (d2xz(L.x[L.colCells[from]], L.z[L.colCells[from]], target) > r2) continue
        for (let p = from; p < to; p++) {
          const c = L.colCells[p]
          if (this.safeFill(c, player, n)) room += this.capacity[c] - this.amount[c]
        }
      }
    }
    return room
  }

  chooseFill(player: XYZ, n: Needle): XYZ | null {
    if (!this.ensureRoute(player)) return null
    for (let i = this.recent.length - 1; i >= 0; i--) {
      const p = this.recent[i]
      if (this.clock - p.t <= 15 && this.fillRoom(p, player, n) > 0) return { x: p.x, y: 0.1, z: p.z }
    }
    // 没有近期挖掘点时扫描有空位的区域，不要求一定够完整一批。
    const ground = this.L.groundList
    const start = lint(this.trng, 1, ground.length) - 1
    for (let k = 0; k < ground.length; k++) {
      const c = ground[(start + k) % ground.length]
      if (this.safeFill(c, player, n)) return { x: this.L.x[c], y: 0.1, z: this.L.z[c] }
    }
    return null
  }

  /** 低到高填，容量取原始地面高度；从身体顶层搬草，目标与身体一次提交，没有奖励回调。 */
  feed(budget: number, player: XYZ, n: Needle): number {
    const floorTicks = Math.floor(this.bodyInitial * CFG.stopRatio)
    if (!this.target || this.bodyTicks <= floorTicks) return 0
    if (!this.ensureRoute(player)) return 0
    const limit = Math.min(budget, this.bodyTicks - floorTicks)
    const L = this.L, body = L.bodyList, ground = L.groundList
    const r2 = CFG.refillRadius * CFG.refillRadius
    let donor = 0, moved = 0
    for (let di = ground.length - 1; di >= 0; di--) {
      if (moved >= limit) break
      const dst = ground[di]
      if (d2xz(L.x[dst], L.z[dst], this.target) <= r2 && this.safeFill(dst, player, n)) {
        let need = Math.min(limit - moved, this.capacity[dst] - this.amount[dst])
        while (need > 0) {
          while (donor < body.length && this.amount[body[donor]] === 0) donor++
          if (donor >= body.length) break
          const src = body[donor]
          const take = Math.min(need, this.amount[src])
          this.amount[src] -= take; this.origin[src] -= take
          this.amount[dst] += take; this.origin[dst] += take
          this.writeCell(src)
          this.writeCell(dst)
          moved += take
          need -= take
        }
      }
    }
    this.bodyTicks -= moved
    this.groundTicks += moved
    this.bodyRatio = this.bodyTicks / Math.max(1, this.bodyInitial)
    this.fedTicks += moved
    this.committed += moved
    return moved
  }

  private beginAction(kind: 'move' | 'refill', target: XYZ & { idx?: number }) {
    this.actionId++
    this.committed = 0
    this.issued = 0
    this.phase = kind === 'move' ? 'move_windup' : 'refill_windup'
    this.timer = 0
    this.target = kind === 'refill' ? target : null
    this.candidate = kind === 'move' ? { x: target.x, y: target.y, z: target.z, idx: target.idx! } : null
    this.fireCharge = 0
    this.fireMiss = 0
    this.emit({ type: 'MonsterWindup', action: kind })
  }

  /** A-38：开局满 60 秒、移针少于 2 次、冷却 60 秒、针离玩家 3 米以上（strawmonster.lua:397）。 */
  mayMove(n: Needle, player: XZ): boolean {
    return n.state === 'buried' && this.clock + 1e-6 >= CFG.moveGraceSec && this.moveCount < CFG.maxMoves &&
      this.clock - this.lastMove + 1e-6 >= CFG.moveCooldown && d2xz(n.x, n.z, player) > 9
  }

  // ---------- 每步更新（strawmonster.lua:401-441） ----------
  update(dt: number) {
    if (this.needsInit) this.initFromGrid(null)
    const p = this.ss.player, n = this.ss.needle
    if (this.checkPlayerOnResume) {
      // session.lua:1336 读档后如果角色卡在草里，先送回入口（玩家在怪物读档之后才恢复，这里补做）。
      this.checkPlayerOnResume = false
      if (p.blocked(p.x, p.y, p.z)) p.returnToEntrance()
    }
    // session.lua:1066-1070 露针时确认针在安全地面，否则挪到最近的安全点。
    if (n.state === 'exposed' && this.needleState === 'buried' && this.repairNeedle(n, this.ss.seed)) this.ss.detTimer = 0
    this.needleState = n.state
    this.fall.update(p) // 停手/拿针后残余身体也继续落地；暂停由 Session 阻断。
    this.clock += dt
    if (this.trail) { this.trail.left -= dt; if (this.trail.left <= 0) this.trail = null }
    const floorTicks = Math.floor(this.bodyInitial * CFG.stopRatio)
    if (n.state === 'picked' || n.state === 'placed') this.stop('needle')
    else if (this.bodyTicks <= floorTicks) this.stop('body')
    if (this.phase === 'defeated') { this.timer += dt; return }
    if (this.phase === 'move_windup' && n.state !== 'buried') { this.idle(); return }
    if (this.resumeWarning > 0) { this.resumeWarning = Math.max(0, this.resumeWarning - dt); return }
    this.timer += dt
    if (this.phase === 'grace' || this.phase === 'idle') {
      if (this.timer + 1e-6 < (this.phase === 'grace' ? CFG.graceSec : this.idleDuration)) return
      const fill = this.chooseFill(p, n)
      let move = -1
      if (this.mayMove(n, p)) move = this.chooseNeedle(n, p, true, this.trng)
      if (move >= 0 && (!fill || this.trng.float() < 0.3)) this.beginAction('move', { ...this.cellPoint(move), idx: this.idxOf[move] })
      else if (fill) this.beginAction('refill', fill)
      else this.idle(CFG.retrySec)
    } else if (this.phase === 'refill_windup' && this.timer + 1e-6 >= CFG.windupSec) {
      // 预备结束时没有空间就取消（strawmonster.lua:421-423）。
      if (this.fillRoom(this.target!, p, n) > 0) { this.phase = 'refill'; this.timer = 0 } else this.idle()
    } else if (this.phase === 'refill') {
      const due = Math.floor(CFG.refillTicks * Math.min(1, this.timer / CFG.channelSec) + 1e-6)
      // 被动态保护区挡掉的批次作废，后续批次不得追补。
      this.feed(Math.max(0, due - this.issued), p, n)
      this.issued = due
      if (this.bodyTicks <= floorTicks) this.stop()
      else if (this.timer + 1e-6 >= CFG.channelSec) this.idle()
    } else if (this.phase === 'move_windup' && this.timer + 1e-6 >= CFG.moveWindupSec) {
      // 预备结束时再校验一次新针位（strawmonster.lua:431-432）。
      const c = this.candidate ? this.ids[this.candidate.idx] : -1
      if (c >= 0 && this.mayMove(n, p) && this.needleCandidate(c, n, p, true)) {
        const old = { x: n.x, y: n.y, z: n.z }
        this.moveHistory.push(old)
        this.setNeedle(n, this.cellPoint(c))
        this.moveCount++
        this.lastMove = this.clock
        this.trail = { from: old, to: { x: n.x, y: n.y, z: n.z }, left: 2 }
        this.emit({ type: 'NeedleMoved', x: n.x, y: n.y, z: n.z })
      }
      this.idle()
    } else if (this.phase === 'stunned' && this.timer + 1e-6 >= CFG.stunSec) this.idle()
  }

  // ---------- 打断判定（A-39：strawmonster.lua:443-511） ----------
  staticRayClear(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number): boolean {
    for (const b of this.g.supportBoxes) {
      let lo = 0, hi = range
      const axes: [number, number, number, number][] = [[ox, dx, b[0], b[3]], [oy, dy, b[1], b[4]], [oz, dz, b[2], b[5]]]
      for (const [o, d, mn, mx] of axes) {
        if (Math.abs(d) < 1e-8) { if (o < mn || o > mx) hi = -1 }
        else {
          const t1 = (mn - o) / d, t2 = (mx - o) / d
          lo = Math.max(lo, Math.min(t1, t2))
          hi = Math.min(hi, Math.max(t1, t2))
        }
      }
      if (lo <= hi) return false
    }
    return true
  }

  /** 先判射线命中的弱点球，再判草（到 near−0.02）与静态物的遮挡；弱点放在伸向前方的手上。 */
  weakRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number): number | null {
    if (!this.active()) return null
    const w = CFG.weakpoint
    const vx = w.x - ox, vy = w.y - oy, vz = w.z - oz
    const t = vx * dx + vy * dy + vz * dz
    const d2 = vx * vx + vy * vy + vz * vz - t * t
    const r = CFG.weakpointRadius
    if (t < 0 || d2 > r * r) return null
    const near = Math.max(0, t - Math.sqrt(Math.max(0, r * r - d2)))
    if (near > range) return null
    if (this.g.raycast(ox, oy, oz, dx, dy, dz, Math.max(0, near - 0.02))) return null
    if (!this.staticRayClear(ox, oy, oz, dx, dy, dz, near)) return null
    return near
  }

  /** 只有火系持续命中亮手 1 秒才打断（session.lua:905 只传 tool.fire）；离开 0.3 秒后开始回落。 */
  fireStep(dt: number, firing: boolean, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number) {
    if (!this.active()) return
    if (firing && this.weakRay(ox, oy, oz, dx, dy, dz, range) !== null) {
      this.fireMiss = 0
      this.fireCharge += dt
      if (this.fireCharge + 1e-6 >= CFG.fireInterruptSec) this.interrupt()
    } else {
      const before = this.fireMiss
      this.fireMiss += dt
      const decay = Math.max(0, this.fireMiss - CFG.fireMissGrace) - Math.max(0, before - CFG.fireMissGrace)
      this.fireCharge = Math.max(0, this.fireCharge - decay)
    }
  }

  /**
   * 动物在弱点 0.65 米内，或本步飞行轨迹穿过弱点，才算击中（strawmonster.lua:493-511）。
   * 命中后把动物放到弱点处，由 Animals 在弱点处引爆。
   */
  animalCheck(a: AnimalEntity): boolean {
    if (!this.active() || a.kind === 'BOMB' || a.phase === 'boom') return false
    const dt = STEP_SEC
    let vx = 0, vy = 0, vz = 0
    if (a.phase === 'fly') { vx = a.vx * dt; vy = a.vy * dt; vz = a.vz * dt }
    const len = Math.sqrt(vx * vx + vy * vy + vz * vz)
    const w = CFG.weakpoint
    const close = (a.x - w.x) ** 2 + (a.y - w.y) ** 2 + (a.z - w.z) ** 2 <= CFG.weakpointRadius ** 2
    const hit = len > 0 && this.weakRay(a.x, a.y, a.z, vx / len, vy / len, vz / len, len) !== null
    if (!close && !hit) return false
    this.interrupt()
    a.x = w.x; a.y = w.y; a.z = w.z
    return true
  }

  // ---------- 引导卡（strawmonster.lua:512-529） ----------
  guide(): GuideCardView {
    const n = this.ss.needle
    const titles: Record<MonsterController['phase'], string> = {
      grace: '针只藏在地面草堆里',
      idle: '留意稻草人的手',
      refill_windup: '要回填 5000 万根草了！',
      refill: '正在回填！击中亮起的手打断',
      move_windup: '它要把针挪走！',
      stunned: '打断成功！趁现在清草',
      defeated: '稻草人已经停止捣乱',
    }
    let body = '喷火命中亮手 1 秒，或用动物击中，打断后停手 8 秒'
    if (n.state === 'picked' || n.state === 'placed') body = '把针送回入口展示台'
    else if (n.state === 'exposed') body = '针已经露出，不会再转移；靠近反光处拿起'
    else if (this.phase === 'defeated') body = '继续寻找地面草堆中的针，再送回入口展示台'
    let timing = '身体 30% 时停手'
    if (this.phase === 'stunned') timing = `眩晕 ${Math.max(0, CFG.stunSec - this.timer).toFixed(1)}秒`
    else if (this.active()) {
      const duration = this.phase === 'refill' ? CFG.channelSec : this.phase === 'move_windup' ? CFG.moveWindupSec : CFG.windupSec
      timing = `动作 ${Math.max(this.resumeWarning, duration - this.timer).toFixed(1)}秒 · 打断 ${Math.floor(this.fireCharge * 100 + 0.5)}%`
    }
    const carried = n.state === 'picked' || n.state === 'placed'
    return {
      id: 'monster_guide',
      index: 1,
      total: 1,
      badge: '特殊关 · 大海捞针',
      title: carried ? '把针送回入口展示台' : n.state === 'exposed' ? '针露出来了！靠近拿起' : titles[this.phase],
      body,
      progress: carried ? undefined : this.bodyRatio,
      progressText: `稻草人身体 ${Math.floor(this.bodyRatio * 100 + 0.5)}% · ${timing}`,
    }
  }

  // ---------- 存档（strawmonster.lua:530-569，strawmass.lua） ----------
  private kindOf(c: number): number {
    const a = this.amount[c], o = this.origin[c]
    if (a === 0 && o === 0) return 0
    if (a === this.capacity[c] && o === (this.L.body[c] ? this.capacity[c] : 0)) return 1
    return 2
  }

  /** 质量流：每 256 格一块，块内游程 <tag u8><count u16>，tag 2 后跟每格 <amount u32><origin u32>（同 strawmass.lua v2）。 */
  encodeMass(): string {
    const n = this.L.n
    let buf = new Uint8Array(4096), len = 0
    const put = (v: number, bytes: number) => {
      if (len + bytes > buf.length) { const nb = new Uint8Array(buf.length * 2); nb.set(buf); buf = nb }
      for (let b = 0; b < bytes; b++) buf[len++] = (v >>> (8 * b)) & 255
    }
    for (let first = 0; first < n; first += MASS_BLOCK) {
      const last = Math.min(first + MASS_BLOCK, n)
      let i = first
      while (i < last) {
        const tag = this.kindOf(i)
        let stop = i + 1
        while (stop < last && this.kindOf(stop) === tag) stop++
        put(tag, 1); put(stop - i, 2)
        if (tag === 2) for (let c = i; c < stop; c++) { put(this.amount[c], 4); put(this.origin[c], 4) }
        i = stop
      }
    }
    return b64enc(buf.subarray(0, len))
  }

  /** 解码并逐格校验；任何不合法返回 false（调用方按旧档处理，不让坏档卡死）。 */
  private decodeMass(encoded: string, legacy: boolean): boolean {
    const raw = b64dec(encoded)
    const n = this.L.n
    const amount = new Int32Array(n), origin = new Int32Array(n)
    let pos = 0, at = 0
    const u32 = (p: number) => (raw[p] | (raw[p + 1] << 8) | (raw[p + 2] << 16) | (raw[p + 3] << 24)) >>> 0
    while (at < n) {
      if (pos + 3 > raw.length) return false
      const tag = raw[pos], count = raw[pos + 1] | (raw[pos + 2] << 8)
      pos += 3
      if (tag > 2 || count <= 0 || at + count > n) return false
      for (let c = at; c < at + count; c++) {
        const cap = legacy ? this.L.cap[c] : this.capacity[c]
        if (tag === 1) { amount[c] = cap; origin[c] = this.L.body[c] ? cap : 0 }
        else if (tag === 2) {
          if (pos + 8 > raw.length) return false
          amount[c] = u32(pos); origin[c] = u32(pos + 4)
          pos += 8
        }
        if (amount[c] > cap || origin[c] > amount[c] || (this.L.body[c] && origin[c] !== amount[c])) return false
      }
      at += count
    }
    if (pos !== raw.length) return false
    this.amount.set(amount)
    this.origin.set(origin)
    return true
  }

  snapshot(): any {
    return {
      ruleVersion: RULE_VERSION, massVersion: MASS_VERSION, mass: this.encodeMass(),
      layoutVersion: LAYOUT_VERSION, fall: this.fall.snapshot(),
      legacy: this.legacy, bodyInitial: this.bodyInitial, supplyInitial: this.supplyInitial,
      phase: this.phase, timer: this.timer, idleDuration: this.idleDuration, clock: this.clock, rng: this.trng.s,
      moveCount: this.moveCount, lastMove: this.lastMove,
      moveHistory: this.moveHistory.map(p => ({ ...p })), recent: this.recent.map(p => ({ ...p })),
      fedTicks: this.fedTicks, actionId: this.actionId, committed: this.committed, issued: this.issued,
      target: this.target ? { ...this.target } : null, candidate: this.candidate ? { ...this.candidate } : null,
      fireCharge: this.fireCharge, fireMiss: this.fireMiss, rewardCarry: this.rewardCarry,
    }
  }

  /**
   * 旧档（233 规则的存档或质量流损坏）：原密度就是质量，保留已清草、金币和进度，绝不补齐到新关卡总量
   * （strawmonster.lua:542-548）。
   */
  private initFromGrid(snap: any) {
    const g = this.g, L = this.L
    this.needsInit = false
    this.legacy = true
    this.bodyInitial = 0
    this.supplyInitial = 0
    for (let c = 0; c < L.n; c++) {
      this.capacity[c] = L.cap[c]
      this.amount[c] = Math.min(L.cap[c], g.D[L.home[c]])
      this.origin[c] = L.body[c] ? this.amount[c] : 0
      if (L.body[c]) this.bodyInitial += L.cap[c]
      else this.supplyInitial += L.cap[c]
    }
    // 233 旧档的阶段名不同版本可能不兼容，只接回时钟与移针次数，避免读档后多移针。
    if (snap && typeof snap === 'object') {
      if (Number.isFinite(snap.clock) && snap.clock >= 0) this.clock = snap.clock
      if (Number.isFinite(snap.moveCount)) this.moveCount = Math.max(0, Math.min(CFG.maxMoves, Math.floor(snap.moveCount)))
      if (Number.isFinite(snap.lastMove)) this.lastMove = Math.min(this.clock, snap.lastMove)
    }
    this.rebuildGrid()
    this.fall.revision = 1 // 读档后检查一次有没有悬空的草身（strawfall.lua:193）
    this.fall.checked = 0
    this.ss.wantSave = true
  }

  /** 按质量重写整张画面密度（strawmonster.lua:562-567）。 */
  private rebuildGrid() {
    const g = this.g, L = this.L
    this.measure()
    g.remaining = this.bodyTicks + this.groundTicks
    if (g.initialTicks <= 0) g.initialTicks = this.bodyInitial + this.supplyInitial
    g.D.fill(0)
    this.fall.moving = true
    for (let c = 0; c < L.n; c++) if (this.amount[c] > 0) this.writeCell(c)
    this.fall.moving = false
    g.colH.fill(0)
    for (let k = 0; k < g.nz; k++) for (let i = 0; i < g.nx; i++) {
      for (let j = g.ny - 1; j >= 0; j--) if (g.D[g.idx(i, j, k)] > g.solidMin) { g.colH[i + g.nx * k] = j + 1; break }
    }
    g.markAllDirty()
  }

  restore(snap?: any) {
    const L = this.L
    this.needsInit = false
    this.navigation = new StrawRoute(this)
    this.idxOf.set(L.home)
    this.jOf.set(L.cj)
    const s = snap && typeof snap === 'object' ? snap : null
    let ok = false
    if (s && s.ruleVersion === RULE_VERSION && typeof s.mass === 'string') {
      const legacy = s.legacy === true
      if (legacy) for (let c = 0; c < L.n; c++) this.capacity[c] = L.cap[c]
      ok = this.decodeMass(s.mass, legacy)
      if (ok) {
        this.legacy = legacy
        const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
        this.bodyInitial = num(s.bodyInitial, CFG.bodyTicks)
        this.supplyInitial = num(s.supplyInitial, CFG.groundTicks)
        const phases = ['grace', 'idle', 'refill_windup', 'refill', 'move_windup', 'stunned', 'defeated']
        this.phase = phases.includes(s.phase) ? s.phase : 'idle'
        this.timer = num(s.timer, 0)
        this.idleDuration = num(s.idleDuration, CFG.idleMin)
        this.clock = num(s.clock, 0)
        this.moveCount = num(s.moveCount, 0)
        this.lastMove = num(s.lastMove, -CFG.moveCooldown)
        this.moveHistory = Array.isArray(s.moveHistory) ? s.moveHistory.map((p: XYZ) => ({ x: +p.x, y: +p.y, z: +p.z })) : []
        this.recent = Array.isArray(s.recent) ? s.recent.slice(-64).map((p: { x: number; z: number; t: number }) => ({ x: +p.x, z: +p.z, t: +p.t })) : []
        this.fedTicks = num(s.fedTicks, 0)
        this.actionId = num(s.actionId, 0)
        this.committed = num(s.committed, 0)
        this.issued = num(s.issued, 0)
        this.target = s.target && typeof s.target === 'object' ? { x: +s.target.x, y: +s.target.y, z: +s.target.z } : null
        this.candidate = s.candidate && typeof s.candidate === 'object'
          ? { x: +s.candidate.x, y: +s.candidate.y, z: +s.candidate.z, idx: +s.candidate.idx } : null
        this.fireCharge = num(s.fireCharge, 0)
        this.fireMiss = num(s.fireMiss, 0)
        this.rewardCarry = num(s.rewardCarry, 0)
        if (typeof s.rng === 'number' && s.rng > 0) this.trng.s = s.rng >>> 0
        if (this.phase === 'refill_windup' || this.phase === 'refill') { if (!this.target) this.phase = 'idle' }
        if (this.phase === 'move_windup' && !this.candidate) this.phase = 'idle'
        // A-41：读档时怪物正在动作，先给 1 秒预警。
        if (this.active()) this.resumeWarning = 1
      }
    }
    this.fall = new StrawFall(this)
    if (ok && !this.fall.restore(s.fall)) {
      // 落点数据不合法：全部按原位（原位互不重叠，质量不变）。
      this.idxOf.set(L.home)
      this.jOf.set(L.cj)
      this.fall.restore('')
    }
    if (ok) {
      this.rebuildGrid()
    } else {
      this.amount.fill(0)
      this.ids.fill(-1)
      for (let c = 0; c < L.n; c++) this.ids[L.home[c]] = c
      this.initFromGrid(s)
    }
    // session.lua:1336-1339 读档后的兜底：角色卡草送回入口、针挪到安全地面、拿着针则停手。
    this.checkPlayerOnResume = true
    const needle = this.ss.needle
    if (this.repairNeedle(needle, this.ss.seed)) {
      this.ss.wantSave = true
      this.ss.events.push({ type: 'MonsterNeedleRepaired' })
    }
    this.needleState = needle.state
    if (needle.state === 'picked' || needle.state === 'placed') this.stop('needle')
  }
}

/** 抖音版（TapTap 规则）稻草怪事件的提示文案（LUA/app/Game.lua:1484-1496、:393）；233 规则下返回 null。 */
export function tapTapMonsterToast(ev: any): string | null {
  if (!TAPTAP_RULES || !ev) return null
  switch (ev.type) {
    case 'NeedleMoved': return '针被挪走了！留意地面的亮光'
    case 'MonsterWindup': return ev.action === 'move' ? '它要转移针！喷火或用动物击中亮手' : '它要回填 5000 万根草！击中亮手打断'
    case 'MonsterInterrupted': return '打断成功！8 秒内不会捣乱'
    case 'MonsterStopped': return ev.reason === 'needle' ? '拿到针了！带回入口展示台' : '稻草人不再捣乱，继续寻找地面的针'
    case 'MonsterRefilled': return `地面回填了 ${((ev.ticks * 625) / 10000).toFixed(1)} 万根，来自稻草人的身体`
    case 'MonsterNeedleRepaired': return '针已移到安全的地面位置'
    default: return null
  }
}
