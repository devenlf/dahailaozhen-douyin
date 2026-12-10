import {
  BOOM_CFG, CHEST_BONUS_TIERS, ENDLESS_CFG, HAY_CFG, SKILL_TREE,
  type LevelConfig, type RaisedHayRegion, type VenueConfig,
} from './config'
import { GrassGrid, type RayHit } from './grid'
import { deriveSeed, RNG, rollSeed } from './rng'
import type { Economy, Loot, Needle } from './systems'
import { TAPTAP_RULES } from '../platform'

// ==================== Crates & Bubbles ====================
export interface CrateItem {
  id: string
  x: number
  y: number
  z: number
  coins: number
  buff?: string
  fixed?: boolean
  timer?: boolean
  popped?: boolean
  yaw: number
}

export interface BubblePickup {
  id: string
  buff: string
  x: number
  y: number
  z: number
  age: number
  reveal?: number
}

export interface CrateOpenReward {
  coins: number
  buffs: string[]
  double: boolean
  pickups: BubblePickup[]
}

export interface CratesSnapshot {
  list: CrateItem[]
  opened: string[]
  randomChecks: number
  removedTicks: number
  starAt: number
  starDone: boolean
  buffs: Record<string, number>
  openedCount: number
  pickups: { id: string; buff: string; x: number; y: number; z: number }[]
  hgPool?: number
}

export class Crates {
  readonly cfg = SKILL_TREE.crates
  readonly seed: number
  list: CrateItem[] = []
  readonly opened = new Set<string>()
  randomChecks = 0
  removedTicks = 0
  starAt: number | null = null
  starDone = false
  readonly buffs: Record<string, number> = {}
  readonly buffMax: Record<string, number> = {}
  pickups: BubblePickup[] = []
  openedCount = 0
  randomEveryU = this.cfg.randomEveryU
  endless = false
  disaster = false
  hgCap = 0
  hgPool = 0
  timerReveal = ENDLESS_CFG.timerRevealSec
  loot?: Loot
  private events: any[] = []

  constructor(private readonly grid: GrassGrid, private readonly eco: Economy, seed: number) {
    this.seed = deriveSeed(seed, 'crates')
  }

  popEvents() {
    const out = this.events
    this.events = []
    return out
  }

  configure(level: LevelConfig) {
    if (!level.endless) return
    this.endless = true
    this.randomEveryU = level.randomEveryU || this.cfg.randomEveryU
    this.hgCap = level.randomHourglassCap || 0
    this.timerReveal = ENDLESS_CFG.timerRevealSec
  }

  private columns(minH: number) {
    const cands: [number, number, number][] = []
    for (let k = 0; k < this.grid.nz; k++) {
      for (let i = 0; i < this.grid.nx; i++) {
        const h = this.grid.colH[i + this.grid.nx * k]
        if (h * this.grid.cs >= minH && this.grid.get(i, 0, k) > 0) {
          cands.push([i, k, h])
        }
      }
    }
    return cands
  }

  placeFixed(level: LevelConfig, needle: Needle) {
    const rewards = level.fixed || this.cfg.fixed[level.id] || []
    if (!rewards.length) return
    const minH = level.endless ? Math.min(1.2, (level.hmax || 3) * 0.45) : 1.2
    const cands = this.columns(minH)
    if (!cands.length) return
    const rng = new RNG(deriveSeed(this.seed, 'fixed'))
    const placed: CrateItem[] = []
    let tries = 0
    while (placed.length < rewards.length && tries < 3000) {
      tries++
      const c = cands[rng.int(0, cands.length - 1)]
      const [x, , z] = this.grid.center(c[0], 0, c[1])
      const top = c[2] * this.grid.cs
      const y = rng.range(0.3, Math.max(0.35, top - 0.6))
      if ((needle.x - x) ** 2 + (needle.z - z) ** 2 < 4) continue
      if (placed.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 9)) continue
      const n = placed.length + 1
      placed.push({ id: 'F' + n, x, y, z, coins: rewards[n - 1], fixed: true, yaw: rng.range(0, 90) })
    }
    this.list.push(...placed)
  }

  placeTimers(level: LevelConfig, needle: Needle, venue: VenueConfig) {
    const total = level.timers || 0
    if (total <= 0) return
    const rng = new RNG(deriveSeed(this.seed, 'timers'))
    const lofts = venue.lofts || []
    const nLoft = Math.min(level.loftTimers || 0, lofts.length > 0 ? total : 0)
    const placed: { id: string; x: number; y: number; z: number }[] = []
    const span = level.area ? level.area.x1 - level.area.x0 : 32
    const dn = Math.min(4, 0.3 * span)
    const dt = Math.min(3, dn)
    const farEnough = (x: number, z: number) => {
      if ((needle.x - x) ** 2 + (needle.z - z) ** 2 < dn * dn) return false
      if (placed.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < dt * dt)) return false
      if (this.list.some(c => (c.x - x) ** 2 + (c.z - z) ** 2 < 2.25)) return false
      return true
    }
    const half = this.cfg.size * 0.5
    for (let n = 0; n < nLoft; n++) {
      const lf = lofts[n % lofts.length]
      for (let t = 0; t < 40; t++) {
        const x = rng.range(lf.x0, lf.x1)
        if (farEnough(x, lf.z)) {
          placed.push({ id: 'T' + (placed.length + 1), x, y: lf.y + half + 0.02, z: lf.z })
          break
        }
      }
    }
    const minH = level.endless ? Math.min(1.2, (level.hmax || 3) * 0.45) : 1.2
    const cands = this.columns(minH)
    let tries = 0
    while (placed.length < total && tries < 3000 && cands.length > 0) {
      tries++
      const c = cands[rng.int(0, cands.length - 1)]
      const [x, , z] = this.grid.center(c[0], 0, c[1])
      if (farEnough(x, z)) {
        const top = c[2] * this.grid.cs
        const surface = ((placed.length - nLoft) % 2 === 1)
        const y = surface ? top + half : rng.range(Math.min(0.3, top * 0.3), Math.max(0.35, top * 0.6))
        placed.push({ id: 'T' + (placed.length + 1), x, y, z })
      }
    }
    for (const p of placed) {
      this.list.push({
        id: p.id, x: p.x, y: p.y, z: p.z,
        coins: rng.int(3, 8), buff: 'B07', fixed: true, timer: true, yaw: rng.range(0, 90),
      })
    }
  }

  /** crates.lua:179-190 hayTopOver：箱子脚印（中心 + 四角）上方最低的草面，从平台面往上数连续的实心草。 */
  private hayTopOver(x: number, z: number, floorY: number): number {
    const g = this.grid, e = this.cfg.size * 0.5 - 0.02
    let low = Infinity
    for (const [ox, oz] of [[0, 0], [-e, -e], [e, -e], [-e, e], [e, e]]) {
      const [i, j0, k] = g.cellOf(x + ox, floorY + 0.01, z + oz)
      let j = j0, top = floorY
      while (j < g.ny && g.get(i, j, k) > g.solidMin) { j++; top = g.y0 + j * g.cs }
      low = Math.min(low, top)
    }
    return low
  }

  /**
   * crates.lua:192-205 buryAt：先用随机出的 z；箱顶上的草不足 0.25 m 就往平台草带中线挪。
   * 箱底不低于平台面，高度用箱子 ID 派生的种子。返回 [z, y]。
   */
  private buryAt(id: string, x: number, z: number, r: RaisedHayRegion): [number, number] {
    const BURY_COVER = 0.25
    const half = this.cfg.size * 0.5
    const lo = r.y + half, mid = (r.z0 + r.z1) / 2
    let bz = z, bhi = -Infinity
    for (let step = 0; step <= 10; step++) {
      const zz = z + (mid - z) * step / 10
      const hi = this.hayTopOver(x, zz, r.y) - BURY_COVER - half
      if (hi > bhi + 1e-9) { bz = zz; bhi = hi }
      if (hi >= lo) break
    }
    const y = bhi > lo ? new RNG(deriveSeed(this.seed, id + ':y')).range(lo, bhi) : lo
    return [bz, y]
  }

  placeRaised(level: LevelConfig) {
    if (!level.raisedHay) return
    const half = this.cfg.size * 0.5
    if (TAPTAP_RULES) {
      // A-25：抖音版照 crates.lua:193-218（raisedSpots / placeRaised）：靠一侧随机 z、埋进平台草里，
      // 保证箱顶上方至少 0.25 m 草（不够就往草带中线挪），埋藏高度随机。
      for (const r of level.raisedHay) {
        const rng = new RNG(deriveSeed(this.seed, r.id))
        for (let n = 1; n <= r.crates; n++) {
          const id = `L:${r.id}:${n}`
          const width = (r.x1 - r.x0 - 1.6) / r.crates
          const x = r.x0 + 0.8 + (n - 1 + rng.range(0.2, 0.8)) * width
          const z = r.z0 < 0 ? r.z1 - rng.range(0.35, 0.65) : r.z0 + rng.range(0.35, 0.65)
          const coins = rng.int(this.cfg.randomCoins[0], this.cfg.randomCoins[1])
          const yaw = rng.range(0, 90)
          if (this.opened.has(id) || this.list.some(c => c.id === id)) continue
          const [bz, y] = this.buryAt(id, x, z, r)
          this.list.push({ id, x, y, z: bz, coins, yaw })
        }
      }
      return
    }
    for (const r of level.raisedHay) {
      if (r.crates <= 0) continue
      const rng = new RNG(deriveSeed(this.seed, r.id))
      const width = (r.x1 - r.x0 - 1.6) / r.crates
      for (let n = 1; n <= r.crates; n++) {
        const id = `L:${r.id}:${n}`
        if (this.opened.has(id) || this.list.some(c => c.id === id)) continue
        const x = r.x0 + 0.8 + (n - 1 + rng.range(0.2, 0.8)) * width
        const z = (r.z0 + r.z1) * 0.5
        const coins = rng.int(this.cfg.randomCoins[0], this.cfg.randomCoins[1])
        const yaw = rng.range(0, 90)
        this.list.push({ id, x, y: r.y + half + 0.12, z, coins, yaw })
      }
    }
  }

  supportY(x: number, y: number, z: number): number {
    const half = this.cfg.size * 0.5
    let top = this.grid.supportY(x, y, z)
    for (const dx of [-half, half]) {
      for (const dz of [-half, half]) {
        top = Math.max(top, this.grid.supportY(x + dx, y, z + dz))
      }
    }
    return top
  }

  spawnAt(id: string, x: number, y: number, z: number, coins: number, buff?: string): CrateItem | null {
    if (this.opened.has(id) || this.list.some(c => c.id === id)) return null
    const cr: CrateItem = {
      id, x,
      y: this.supportY(x, y + 0.2, z) + this.cfg.size * 0.5,
      z, coins, buff, popped: true,
      yaw: (this.list.length * 37) % 90,
    }
    this.list.push(cr)
    this.events.push({ type: 'CrateSpawned', crate: cr })
    return cr
  }

  onRemoved(ticks: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number) {
    if (this.disaster) return
    this.removedTicks += ticks
    const dmax = HAY_CFG.densityMax
    const pt = () => (this.loot ? this.loot.spawnPoint(cx, cy, cz, dx, dy, dz) : ([cx, cy, cz] as [number, number, number]))

    const per = Math.max(1, Math.round(this.randomEveryU * dmax))
    const checks = Math.floor(this.removedTicks / per)
    while (this.randomChecks < checks) {
      this.randomChecks++
      const n = this.randomChecks
      if (rollSeed(this.seed, 'rand', n) < this.cfg.randomChance) {
        const [lo, hi] = this.cfg.randomCoins
        const coins = lo + Math.floor(rollSeed(this.seed, 'coins', n) * (hi - lo + 1))
        const [px, py, pz] = pt()
        this.spawnAt('R' + n, px, py, pz, coins)
      }
    }

    if (!this.starDone) {
      if (this.starAt === null && this.eco.owned('T03')) this.starAt = this.removedTicks
      if (this.starAt !== null && this.removedTicks - this.starAt >= this.cfg.guaranteeStarAfterU * dmax) {
        this.starDone = true
        const [px, py, pz] = pt()
        this.spawnAt('STAR', px, py, pz, 10, 'B01')
      }
    }
  }

  update(dt: number) {
    const half = this.cfg.size * 0.5
    for (const c of this.list) {
      const sy = this.supportY(c.x, c.y - half + 0.01, c.z) + half
      if (sy < c.y - 0.001) c.y = Math.max(sy, c.y - 5 * dt)
    }
    const lift = this.cfg.bubbleLift
    for (const p of this.pickups) {
      p.age += dt
      const sy = this.grid.supportY(p.x, p.y - lift + 0.01, p.z) + lift
      if (sy < p.y - 0.001) p.y = Math.max(sy, p.y - 4 * dt)
    }
    for (const id of Object.keys(this.buffs)) {
      const t = this.buffs[id] - dt
      if (t <= 0) {
        delete this.buffs[id]
        delete this.buffMax[id]
        this.events.push({ type: 'BuffEnded', id })
      } else {
        this.buffs[id] = t
      }
    }
  }

  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): { crate: CrateItem; t: number } | null {
    const half = this.cfg.size * 0.5
    let best: CrateItem | null = null
    let bt = maxT
    const orig = [ox, oy, oz], dir = [dx, dy, dz]
    for (const c of this.list) {
      let tmin = 0, tmax = bt
      const lo = [c.x - half, c.y - half, c.z - half]
      const hi = [c.x + half, c.y + half, c.z + half]
      let hit = true
      for (let a = 0; a < 3; a++) {
        if (Math.abs(dir[a]) < 1e-9) {
          if (orig[a] < lo[a] || orig[a] > hi[a]) { hit = false; break }
        } else {
          let t1 = (lo[a] - orig[a]) / dir[a], t2 = (hi[a] - orig[a]) / dir[a]
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
          if (t1 > tmin) tmin = t1
          if (t2 < tmax) tmax = t2
          if (tmin > tmax) { hit = false; break }
        }
      }
      if (hit && tmin < bt) { best = c; bt = tmin }
    }
    return best ? { crate: best, t: bt } : null
  }

  eligibleBuffs(allowHourglass = true): string[] {
    if (this.disaster) return []
    const out: string[] = []
    for (const id of SKILL_TREE.buffOrder) {
      const b = SKILL_TREE.buffs[id]
      if (b.endless) {
        if (allowHourglass && this.endless && this.hgPool < this.hgCap) {
          for (let k = 0; k < ENDLESS_CFG.hourglassWeight; k++) out.push(id)
        }
      } else if (!b.need || this.eco.owned(b.need)) {
        out.push(id)
      }
    }
    return out
  }

  buffDuration(id: string): number {
    const b = SKILL_TREE.buffs[id]
    if (!b || !b.sec) return 0
    const lv = this.eco.level('X01')
    const sec = b.warrantySecPerLv ? b.sec + b.warrantySecPerLv * lv : b.sec * (1 + SKILL_TREE.warrantyPerLv * lv)
    return b.maxSec ? Math.min(sec, b.maxSec) : sec
  }

  addBuff(id: string, duration?: number) {
    const sec = duration ?? this.buffDuration(id)
    if (sec <= 0) return
    const cap = SKILL_TREE.buffs[id]?.maxSec
    const total = (this.buffs[id] || 0) + sec
    const left = cap ? Math.min(total, cap) : total
    this.buffs[id] = left
    this.buffMax[id] = Math.max(this.buffMax[id] || 0, left)
    this.events.push({ type: 'BuffStarted', id, sec, left })
  }

  hasBuff(id: string): boolean {
    return (this.buffs[id] || 0) > 0
  }

  captureBuffRollback(): () => void {
    const buffs = { ...this.buffs }, buffMax = { ...this.buffMax }
    const eventCount = this.events.length
    return () => {
      for (const key of Object.keys(this.buffs)) delete this.buffs[key]
      for (const key of Object.keys(this.buffMax)) delete this.buffMax[key]
      Object.assign(this.buffs, buffs)
      Object.assign(this.buffMax, buffMax)
      this.events.length = eventCount
    }
  }

  open(crate: CrateItem, rx = 1, rz = 0): CrateOpenReward | null {
    const idx = this.list.indexOf(crate)
    if (idx < 0 || this.opened.has(crate.id)) return null
    this.list.splice(idx, 1)
    this.opened.add(crate.id)
    this.openedCount += 1

    const double = this.eco.level('X02') > 0
    const reward: CrateOpenReward = {
      coins: crate.coins * (double ? 2 : 1),
      buffs: [],
      double,
      pickups: [],
    }
    const pick = (pool: string[], salt: number, exclude?: string) => {
      const c = pool.filter(x => x !== exclude)
      if (!c.length) return null
      return c[Math.floor(rollSeed(this.seed, 'buff', crate.id, salt) * c.length) % c.length]
    }
    const pool = this.eligibleBuffs(true)
    const first = crate.buff || pick(pool, 1)
    if (first) reward.buffs.push(first)
    if (first === 'B07' && !crate.timer) this.hgPool += 1

    if (double) {
      const allowHg = !crate.timer && first !== 'B07' && this.hgPool < this.hgCap
      const second = pick(this.eligibleBuffs(allowHg), 2, first || undefined)
      if (second) {
        reward.buffs.push(second)
        if (second === 'B07') this.hgPool += 1
      }
    }

    const n = reward.buffs.length
    const bottom = crate.y - this.cfg.size * 0.5
    reward.buffs.forEach((id, k) => {
      const off = n > 1 ? (k - 0.5) * 2 * this.cfg.pairGap : 0
      const p: BubblePickup = {
        id: `${crate.id}.${k + 1}`,
        buff: id,
        x: crate.x + rx * off,
        y: bottom + this.cfg.bubbleLift,
        z: crate.z + rz * off,
        age: 0,
        reveal: crate.timer && k === 0 ? this.timerReveal : undefined,
      }
      this.pickups.push(p)
      reward.pickups.push(p)
    })

    this.events.push({ type: 'CrateOpened', crate, reward })
    return reward
  }

  revealOf(p: BubblePickup): number {
    return p.reveal ?? this.cfg.revealSec
  }

  pickupReady(p: BubblePickup): boolean {
    return p.age >= this.revealOf(p)
  }

  rayHitPickup(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): { pickup: BubblePickup; t: number } | null {
    const R = this.cfg.bubbleR
    let best: BubblePickup | null = null
    let bt = maxT
    for (const p of this.pickups) {
      if (!this.pickupReady(p)) continue
      const lx = p.x - ox, ly = p.y - oy, lz = p.z - oz
      const tc = lx * dx + ly * dy + lz * dz
      const d2 = lx * lx + ly * ly + lz * lz - tc * tc
      if (d2 <= R * R) {
        const t = Math.max(0, tc - Math.sqrt(R * R - d2))
        if (t < bt) { best = p; bt = t }
      }
    }
    return best ? { pickup: best, t: bt } : null
  }

  touchPickup(px: number, py: number, pz: number): BubblePickup | null {
    const r2 = this.cfg.touchR * this.cfg.touchR
    for (const p of this.pickups) {
      if (this.pickupReady(p) && (p.x - px) ** 2 + (p.z - pz) ** 2 <= r2 && p.y >= py - 0.3 && p.y <= py + 2.0) {
        return p
      }
    }
    return null
  }

  take(p: BubblePickup): string | null {
    const idx = this.pickups.indexOf(p)
    if (idx < 0 || !this.pickupReady(p)) return null
    this.pickups.splice(idx, 1)
    const def = SKILL_TREE.buffs[p.buff]
    if (def && !def.instant) this.addBuff(p.buff)
    this.events.push({ type: 'BuffPicked', id: p.buff, pickup: p, instant: Boolean(def?.instant) })
    return p.buff
  }

  snapshot(): CratesSnapshot {
    const buffs: Record<string, number> = {}
    for (const k of Object.keys(this.buffs)) buffs[k] = this.buffs[k]
    return {
      list: this.list.map(c => ({ ...c })),
      opened: Array.from(this.opened),
      randomChecks: this.randomChecks,
      removedTicks: this.removedTicks,
      starAt: this.starAt ?? -1,
      starDone: this.starDone,
      buffs,
      openedCount: this.openedCount,
      pickups: this.pickups.map(p => ({ id: p.id, buff: p.buff, x: p.x, y: p.y, z: p.z })),
      ...(this.endless ? { hgPool: this.hgPool } : {}),
    }
  }

  restore(snap?: CratesSnapshot | null) {
    if (!snap) return
    this.list = (snap.list || []).map(c => ({ ...c }))
    this.opened.clear()
    for (const id of snap.opened || []) this.opened.add(id)
    this.randomChecks = snap.randomChecks || 0
    this.removedTicks = snap.removedTicks || 0
    this.starAt = snap.starAt !== undefined && snap.starAt >= 0 ? snap.starAt : null
    this.starDone = Boolean(snap.starDone)
    for (const k of Object.keys(this.buffs)) delete this.buffs[k]
    for (const k of Object.keys(this.buffMax)) delete this.buffMax[k]
    if (snap.buffs) {
      for (const k of Object.keys(snap.buffs)) {
        if (SKILL_TREE.buffs[k] && snap.buffs[k] > 0) {
          this.buffs[k] = snap.buffs[k]
          this.buffMax[k] = Math.max(snap.buffs[k], this.buffDuration(k))
        }
      }
    }
    this.openedCount = snap.openedCount || 0
    this.hgPool = snap.hgPool || 0
    this.pickups = (snap.pickups || []).map(p => ({
      ...p,
      age: this.cfg.revealSec,
    }))
  }
}

// ==================== Animal Cannon ====================
export interface AnimalEntity {
  id: number
  kind: 'A01' | 'A02' | 'A03' | 'BOMB'
  name: string
  x: number; y: number; z: number
  px: number; py: number; pz: number
  vx: number; vy: number; vz: number
  tx: number; ty: number; tz: number
  dx: number; dz: number; yaw: number
  phase: 'fly' | 'eat' | 'run' | 'warn' | 'boom'
  t: number
  flight: number
  scale: number
  red: boolean
  homing: boolean
  stampede: boolean
  eatSec: number
  rateU: number
  eatR: number
  speed: number
  blastU: number
  blastR: number
  warnSec: number
  carry: number
  wander: number
  hop: number
}

export interface CannonLoadout {
  owned: ('A01' | 'A02' | 'A03')[]
  best: 'A01' | 'A02' | 'A03' | undefined
  extra: number
  stampede: number
  red: boolean
  gene: boolean
  homing: boolean
  backoff: number
  free: boolean
}

const ANIMAL_GRAVITY = 14.0

export class Animals {
  readonly seed: number
  shots = 0
  nextId = 0
  list: AnimalEntity[] = []
  wall = { x0: -21.6, x1: 21.6, z0: -14.6, z1: 14.6 }
  private events: any[] = []

  constructor(private readonly grid: GrassGrid, seed: number) {
    this.seed = deriveSeed(seed, 'animals')
  }

  popEvents() {
    const out = this.events
    this.events = []
    return out
  }

  static loadout(eco: Economy, free = false): CannonLoadout {
    const owned: ('A01' | 'A02' | 'A03')[] = []
    for (const id of ['A01', 'A02', 'A03'] as const) {
      if (eco.level(id) > 0) owned.push(id)
    }
    return {
      owned,
      best: owned[owned.length - 1],
      extra: eco.level('A05'),
      stampede: eco.level('A06') * SKILL_TREE.cannon.stampede.chancePerLv,
      red: eco.level('A07') > 0,
      gene: eco.level('A08') > 0,
      homing: eco.level('A09') > 0,
      backoff: eco.level('A04'),
      free,
    }
  }

  private spawn(
    kind: AnimalEntity['kind'],
    lo: CannonLoadout,
    rng: RNG,
    x: number, y: number, z: number,
    tx: number, ty: number, tz: number,
    flight: number,
    opts: { red?: boolean; warn?: number; stampede?: boolean; length?: number } = {},
  ): AnimalEntity {
    const def = SKILL_TREE.animals[kind]
    const C = SKILL_TREE.cannon
    this.nextId += 1
    const hx = tx - x, hz = tz - z
    const hl = Math.hypot(hx, hz) || 1
    const dx = hx / hl, dz = hz / hl
    const red = opts.red !== undefined ? opts.red : Boolean(lo.red && rng.float() < C.red.chance)
    let scale = 1
    let eatSec = def.eatSec, rateU = def.rateU, eatR = def.eatR, speed = def.speed
    let blastU = def.blastU, blastR = def.blastR
    // A-54：抖音版照 TapTap 实际代码（animals.lua:79-100）：大炸弹也吃 A08 基因工程和 A04「退后！」加成，
    // 只把体型和啃草参数重置回去（注释说不吃，但代码吃）。
    const bombExempt = def.bomb && !TAPTAP_RULES
    if (lo.gene && !bombExempt) {
      scale *= C.gene.scale
      eatR *= C.gene.radiusMul
      eatSec *= C.gene.timeMul
      blastR *= C.gene.blastRMul
    }
    if (red && !bombExempt) {
      scale *= C.red.scale
      rateU *= C.red.rateMul
      blastU *= C.red.blastMul
    }
    let warnSec = lo.backoff > 0 ? C.backoff.warn : 0.25
    if (lo.backoff > 0 && !bombExempt) {
      blastU *= 1 + C.backoff.blastPerLv * lo.backoff
      blastR *= 1 + C.backoff.radiusPerLv * lo.backoff
    }
    if (def.bomb) {
      scale = 1
      warnSec = opts.warn ?? 0.6
      if (TAPTAP_RULES) { eatR = 0.1; rateU = 0; speed = 0 }
    }
    let phase: AnimalEntity['phase'] = 'fly'
    let vx = (tx - x) / flight
    let vz = (tz - z) / flight
    let vy = (ty - y) / flight + 0.5 * ANIMAL_GRAVITY * flight
    if (opts.stampede) {
      const S = C.stampede
      phase = 'run'
      eatSec = (opts.length ?? S.length) / S.speed
      speed = S.speed; rateU = S.rateU; eatR = S.radius
      blastU *= S.blastMul
      vx = vy = vz = 0
    }

    const a: AnimalEntity = {
      id: this.nextId, kind,
      name: red ? def.redName : def.name,
      x, y, z, px: x, py: y, pz: z,
      vx, vy, vz, tx, ty, tz,
      dx, dz, yaw: (Math.atan2(dx, dz) * 180) / Math.PI,
      phase, t: 0, flight, scale, red,
      homing: lo.homing, stampede: Boolean(opts.stampede),
      eatSec, rateU, eatR, speed, blastU, blastR, warnSec,
      carry: 0, wander: 0, hop: 0,
    }
    this.list.push(a)
    return a
  }

  private trim(cap: number, minEat: number) {
    let over = this.list.length - cap
    for (const a of this.list) {
      if (over <= 0) return
      if (a.phase === 'warn') over--
      else if ((a.phase === 'eat' || a.phase === 'run') && a.t >= minEat) {
        a.phase = 'warn'
        a.t = a.warnSec
        over--
      }
    }
  }

  fire(
    lo: CannonLoadout,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    aim: RayHit | null,
    groundY: number,
    spawnOrigin?: { x: number; y: number; z: number; flightMul?: number },
  ): number {
    if (!lo.best) return 0
    const C = SKILL_TREE.cannon
    this.shots += 1
    const rng = new RNG(deriveSeed(this.seed, 'shot', this.shots))
    const reach = lo.homing ? C.homingRange : C.range
    let tx: number, ty: number, tz: number
    if (aim && aim.t <= reach) {
      tx = aim.x; ty = aim.y; tz = aim.z
    } else {
      tx = ox + dx * reach; ty = oy + dy * reach; tz = oz + dz * reach
      ty = this.grid.supportY(tx, Math.max(ty, 0.1), tz)
    }
    const sx = spawnOrigin ? spawnOrigin.x : ox + dx * 0.5
    const sy = spawnOrigin ? spawnOrigin.y : oy - 0.25
    const sz = spawnOrigin ? spawnOrigin.z : oz + dz * 0.5
    const flightMul = spawnOrigin?.flightMul ?? 1.0
    const n = 1 + lo.extra
    const spawned: AnimalEntity[] = []
    const yaw0 = (Math.atan2(dx, dz) * 180) / Math.PI
    const hd = Math.hypot(dx, dz)
    const dist = Math.hypot(tx - ox, tz - oz)

    for (let i = 1; i <= n; i++) {
      const kind = i === 1 ? lo.best : lo.owned[rng.int(0, lo.owned.length - 1)]
      let ax = tx, ay = ty, az = tz
      if (i === 1 && lo.free) {
        const ang = rng.range(0, Math.PI * 2)
        const d = rng.range(C.freeScatter[0], C.freeScatter[1])
        ax = tx + Math.sin(ang) * d; az = tz + Math.cos(ang) * d
        ay = this.grid.supportY(ax, Math.max(ty + 1.0, 0.1), az)
      } else if (i > 1) {
        const side = i % 2 === 0 ? 1 : -1
        const ang = ((yaw0 + side * C.spread * Math.floor(i / 2) + (lo.homing ? 0 : rng.range(-3, 3))) * Math.PI) / 180
        const d = dist * (lo.homing ? 1 : rng.range(0.85, 1.1))
        ax = ox + Math.sin(ang) * d; az = oz + Math.cos(ang) * d
        ay = this.grid.supportY(ax, Math.max(ty + 1.5, 0.1), az)
      }
      spawned.push(this.spawn(kind, lo, rng, sx, sy, sz, ax, ay, az, C.flight * flightMul * (0.9 + 0.08 * i)))
    }

    const stampede = rng.float() < lo.stampede
    if (stampede && hd > 1e-3) {
      const S = C.stampede
      const fx = dx / hd, fz = dz / hd
      const rx = fz, rz = -fx
      for (let i = 1; i <= S.count; i++) {
        const kind = lo.owned[rng.int(0, lo.owned.length - 1)]
        const off = (i - (S.count + 1) * 0.5) * 0.55
        const ahead = 2.0 + (i % 2) * 0.5
        const bx = ox + fx * ahead + rx * off, bz = oz + fz * ahead + rz * off
        const a = this.spawn(kind, lo, rng, bx, groundY + 0.05, bz, bx + fx, groundY, bz + fz, 1, { stampede: true })
        a.dx = fx; a.dz = fz
        spawned.push(a)
      }
    }

    this.trim(C.maxActive, C.minEatSec)
    this.trim(C.hardMax, 0)
    this.events.push({ type: 'CannonFired', count: spawned.length, stampede, best: lo.best })
    const redOne = spawned.find(a => a.red)
    if (redOne) {
      this.events.push({ type: 'Shout', text: redOne.name + '！', x: redOne.tx, y: redOne.ty + 1.0, z: redOne.tz, color: 'red' })
    }
    if (stampede) this.events.push({ type: 'Shout', text: '兽群奔袭！', big: true })
    return spawned.length
  }

  throwBomb(lo: CannonLoadout, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, aim: RayHit | null) {
    const B = SKILL_TREE.bomb
    const rng = new RNG(deriveSeed(this.seed, 'bomb', this.nextId))
    let tx: number, ty: number, tz: number
    if (aim && aim.t <= B.range) {
      tx = aim.x; ty = aim.y; tz = aim.z
    } else {
      tx = ox + dx * B.range; ty = oy + dy * B.range; tz = oz + dz * B.range
      ty = this.grid.supportY(tx, Math.max(ty, 0.1), tz)
    }
    const a = this.spawn('BOMB', lo, rng, ox + dx * 0.4, oy - 0.2, oz + dz * 0.4, tx, ty, tz, B.flight, { red: false, warn: B.warn })
    this.events.push({ type: 'CannonFired', count: 1, stampede: false, best: 'BOMB', item: true })
    return a
  }

  parade(lo: CannonLoadout, x: number, groundY: number, z: number, fx: number, fz: number) {
    const P = SKILL_TREE.duckParade
    const hl = Math.hypot(fx, fz) || 1
    fx /= hl; fz /= hl
    const rx = fz, rz = -fx
    const rng = new RNG(deriveSeed(this.seed, 'parade', this.nextId))
    for (let i = 1; i <= P.count; i++) {
      const off = (i - (P.count + 1) * 0.5) * P.gap
      const ahead = P.ahead + (i % 2) * 0.4
      const bx = x + fx * ahead + rx * off, bz = z + fz * ahead + rz * off
      const a = this.spawn('A02', lo, rng, bx, groundY + 0.05, bz, bx + fx, groundY, bz + fz, 1, { stampede: true, red: true, length: P.length })
      a.dx = fx; a.dz = fz
    }
    this.events.push({ type: 'CannonFired', count: P.count, stampede: true, best: 'A02', item: true })
    this.events.push({ type: 'Shout', text: '鸭群出动！', big: true, color: 'red' })
  }

  private densestDir(a: AnimalEntity): [number, number] {
    let best = -1, bx = a.dx, bz = a.dz
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4
      const cx = Math.sin(ang), cz = Math.cos(ang)
      const s = this.grid.sumInSphere(a.x + cx * 1.2, a.y + 0.2, a.z + cz * 1.2, 0.55)
      if (s > best) { best = s; bx = cx; bz = cz }
    }
    return [bx, bz]
  }

  update(
    dt: number,
    clearFn: (x: number, y: number, z: number, r: number, ticks: number, src: string) => number,
    weakCheck?: (a: AnimalEntity) => boolean,
  ) {
    const dmax = HAY_CFG.densityMax
    for (let i = this.list.length - 1; i >= 0; i--) {
      const a = this.list[i]
      a.px = a.x; a.py = a.y; a.pz = a.z
      a.t += dt
      const def = SKILL_TREE.animals[a.kind]

      if (weakCheck && a.kind !== 'BOMB' && a.phase !== 'boom' && weakCheck(a)) {
        const removed = clearFn(a.x, a.y, a.z, a.blastR, Math.floor(a.blastU * dmax), 'blast')
        this.events.push({ type: 'AnimalBoom', id: a.id, kind: a.kind, x: a.x, y: a.y, z: a.z, r: a.blastR, red: a.red, removed })
        this.list.splice(i, 1)
        continue
      }

      if (a.phase === 'fly') {
        a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt
        a.vy -= ANIMAL_GRAVITY * dt
        if (a.t >= a.flight) {
          a.x = a.tx; a.y = a.ty; a.z = a.tz
          a.phase = 'eat'; a.t = 0
          this.events.push({ type: 'AnimalLanded', id: a.id, kind: a.kind, x: a.x, y: a.y, z: a.z, red: a.red })
          if (def.landU > 0) {
            clearFn(a.x, a.y, a.z, def.landR * Math.sqrt(a.scale), Math.floor(def.landU * dmax), 'animal')
            this.events.push({ type: 'AnimalStomp', id: a.id, x: a.x, y: a.y, z: a.z, r: def.landR })
          }
          this.events.push({ type: 'Shout', text: def.shout, x: a.x, y: a.y + 0.6 * a.scale, z: a.z })
        }
      } else if (a.phase === 'eat' || a.phase === 'run') {
        if (a.phase !== 'run' && !def.gallop && !def.bomb) {
          a.wander -= dt
          if (a.wander <= 0) {
            a.wander = 0.5 + (a.id % 5) * 0.1
            if (a.homing) {
              ;[a.dx, a.dz] = this.densestDir(a)
            } else {
              const ang = Math.atan2(a.dx, a.dz) + (((a.id * 7919 + Math.floor(a.t * 10)) % 100) / 100 - 0.5) * 1.6
              a.dx = Math.sin(ang); a.dz = Math.cos(ang)
            }
          }
        }
        a.x += a.dx * a.speed * dt
        a.z += a.dz * a.speed * dt
        const W = this.wall
        let bounced = false
        if (a.x < W.x0 || a.x > W.x1) { a.dx = -a.dx; a.x = Math.max(W.x0, Math.min(W.x1, a.x)); bounced = true }
        if (a.z < W.z0 || a.z > W.z1) { a.dz = -a.dz; a.z = Math.max(W.z0, Math.min(W.z1, a.z)); bounced = true }
        if (bounced && a.phase === 'run') a.t = a.eatSec
        a.yaw = (Math.atan2(a.dx, a.dz) * 180) / Math.PI

        if (a.phase === 'run') {
          a.y = Math.min(a.y, this.grid.supportY(a.x, a.y + 0.3, a.z))
        } else if (def.swim) {
          const top = this.grid.supportY(a.x, a.y + 0.6, a.z)
          a.y = Math.max(0, top - 0.18 * a.scale)
        } else {
          a.y = this.grid.supportY(a.x, a.y + 0.35, a.z)
          a.hop = (a.hop + dt * (def.gallop ? 7 : 11)) % (Math.PI * 2)
        }

        const f = a.rateU * dt * dmax + a.carry
        const ticks = Math.floor(f)
        a.carry = f - ticks
        if (ticks > 0) {
          const cy = a.y + (a.phase === 'run' ? 0.45 : 0.1 * a.scale)
          clearFn(a.x, cy, a.z, a.eatR, ticks, a.phase === 'run' ? 'stampede' : 'animal')
        }
        if (a.t >= a.eatSec) {
          a.phase = 'warn'; a.t = 0
          if (a.warnSec > 0.3) {
            this.events.push({ type: 'Shout', text: '退后！', x: a.x, y: a.y + 0.8 * a.scale, z: a.z, color: 'red' })
          }
        }
      } else if (a.phase === 'warn') {
        if (a.t >= a.warnSec) {
          const removed = clearFn(a.x, a.y + 0.2, a.z, a.blastR, Math.floor(a.blastU * dmax), 'blast')
          this.events.push({
            type: 'AnimalBoom', id: a.id, kind: a.kind,
            x: a.x, y: a.y + 0.2, z: a.z, r: a.blastR,
            red: a.red, removed, stampede: a.stampede,
          })
          if (!a.stampede) {
            this.events.push({ type: 'Shout', text: def.boom, x: a.x, y: a.y + 0.9, z: a.z, color: a.red ? 'red' : undefined })
          }
          this.list.splice(i, 1)
        }
      }
    }
  }

  snapshot() {
    return {
      shots: this.shots,
      nextId: this.nextId,
      list: this.list.map(a => ({ ...a })),
    }
  }

  restore(snap?: { shots?: number; nextId?: number; list?: AnimalEntity[] } | null) {
    if (!snap) return
    this.shots = snap.shots || 0
    this.nextId = snap.nextId || 0
    this.list = (snap.list || []).map(a => ({ ...a, px: a.x, py: a.y, pz: a.z }))
  }
}

// ==================== Boom & ChestBonus ====================
export interface BoomStepView {
  count: number
  total: number
  complete: boolean
  busy: boolean
  escape?: boolean
  next: { id: string; name: string; desc: string; placement: string } | null
  steps: { index: number; id: string; name: string; desc: string; state: 'done' | 'next' | 'locked' }[]
}

export interface FirepowerView {
  kind: 'firepower'
  complete: boolean
  busy: boolean
  cooldown: number
  duration: number
  offers: { id: string; name: string; desc: string }[]
}

export class BoomState {
  stepCount = 0
  fireCooldown = 0
  busy = false

  complete(): boolean {
    return this.stepCount >= BOOM_CFG.steps.length
  }

  coinMul(): number {
    return this.stepCount >= 2 ? BOOM_CFG.coinMul : 1
  }

  update(dt: number) {
    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt)
  }

  applyStep(eco: Economy): (typeof BOOM_CFG.steps)[number] | null {
    if (this.complete()) return null
    const st = BOOM_CFG.steps[this.stepCount]
    this.stepCount += 1
    if (st.id === 'flame') {
      for (const tid of st.tools) eco.grant(tid)
      eco.equip('T04')
    } else if (st.id === 'all') {
      eco.unlockAll()
      eco.equip('T05')
    }
    return st
  }

  claimFirepower(): boolean {
    if (!this.complete() || this.fireCooldown > 0) return false
    this.fireCooldown = BOOM_CFG.firepower.cooldown
    return true
  }

  view(): BoomStepView {
    const steps = BOOM_CFG.steps.map((s, idx) => ({
      index: idx + 1,
      id: s.id,
      name: s.name,
      desc: s.desc,
      state: (idx < this.stepCount ? 'done' : idx === this.stepCount ? 'next' : 'locked') as 'done' | 'next' | 'locked',
    }))
    const next = this.complete() ? null : BOOM_CFG.steps[this.stepCount]
    return {
      count: this.stepCount,
      total: BOOM_CFG.steps.length,
      complete: this.complete(),
      busy: this.busy,
      next: next ? { id: next.id, name: next.name, desc: next.desc, placement: next.placement } : null,
      steps,
    }
  }

  fireView(): FirepowerView {
    return {
      kind: 'firepower',
      complete: true,
      busy: this.busy,
      cooldown: Math.ceil(this.fireCooldown),
      duration: BOOM_CFG.firepower.duration,
      offers: BOOM_CFG.firepower.buffs.map(id => ({
        id,
        name: SKILL_TREE.buffs[id].name,
        desc: SKILL_TREE.buffs[id].desc,
      })),
    }
  }

  snapshot() {
    return { stepCount: this.stepCount, fireCooldown: this.fireCooldown }
  }

  restore(snap?: { stepCount?: number; fireCooldown?: number } | null) {
    if (!snap) return
    this.stepCount = Math.max(0, Math.min(BOOM_CFG.steps.length, snap.stepCount || 0))
    this.fireCooldown = Math.max(0, snap.fireCooldown || 0)
  }
}

export class ChestBonus {
  count = 0
  totalCoins = 0
  busy = false

  amountFor(clearPercent: number): number {
    let amt = CHEST_BONUS_TIERS[0].amount
    for (const tier of CHEST_BONUS_TIERS) {
      if (clearPercent + 1e-8 >= tier.clearPercent) amt = tier.amount
    }
    return amt
  }

  nextTier(clearPercent: number): { clearPercent: number; amount: number } | null {
    for (const tier of CHEST_BONUS_TIERS) {
      if (clearPercent + 1e-8 < tier.clearPercent) return tier
    }
    return null
  }

  view(clearPercent: number) {
    return {
      status: this.busy ? ('busy' as const) : ('ready' as const),
      amount: this.amountFor(clearPercent),
      count: this.count,
      totalCoins: this.totalCoins,
      tiers: CHEST_BONUS_TIERS,
      next: this.nextTier(clearPercent),
      endless: false,
    }
  }

  claim(clearPercent: number): number {
    const amt = this.amountFor(clearPercent)
    this.count += 1
    this.totalCoins += amt
    return amt
  }

  snapshot() {
    return { count: this.count, totalCoins: this.totalCoins }
  }

  restore(snap?: { count?: number; totalCoins?: number } | null) {
    if (!snap) return
    this.count = snap.count || 0
    this.totalCoins = snap.totalCoins || 0
  }
}
