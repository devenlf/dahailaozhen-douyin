// ==================== 1.1 Storm Relics Season Systems ====================
// Ported from TapTap Maker 1.0.59:
//   - StormSystem (scripts/game/storm.lua): Hurricane Vacuum pull, Ember Combo, Fire Tornadoes
//   - TreasureHunt (scripts/game/treasure.lua): 8 Curios + 6 Decoys + Sonar Filter (M04)
//   - DailyChallenge (scripts/game/daily.lua): UTC+8 deterministic daily seed + 6 mutators

import { TAPTAP_RULES } from '../platform'
import { HAY_CFG, SKILL_TREE } from './config'
import type { BubblePickup } from './crates_animals'
import type { GrassGrid, RayHit } from './grid'
import { RELIC_BY_ID, RELIC_LIST } from './relics'
import { deriveSeed, RNG, rollSeed } from './rng'
import type { GameSession } from './session'
import type { CoinGroup, Needle } from './systems'

// ==================== StormSystem (T06 Hurricane Vacuum + W01 Fire Tornado) ====================

export interface TornadoEntity {
  id: number
  x: number
  y: number
  z: number
  vx: number
  vz: number
  age: number
  duration: number
  radiusM: number
  rateU: number
  carry: number
  steerT: number
  fiery: boolean
  reason: 'combo' | 'charge'
}

export interface StormSnapshot {
  charge: number
  emberTimer: number
  emberX: number
  emberY: number
  emberZ: number
  comboCd: number
  nextId: number
  spawnedCount: number
  list: TornadoEntity[]
}

// A-53 TapTap 龙卷转向（LUA/game/storm.lua:124-141）：固定 8 个方向、2.6 米处探测，
// 取 j=1/3/6 三层草密度之和最大的方向，与当前速度按 0.55 : 0.45 混合。
const TAPTAP_TORNADO_DIRS: readonly [number, number][] = [
  [1, 0], [0.707, 0.707], [0, 1], [-0.707, 0.707], [-1, 0], [-0.707, -0.707], [0, -1], [0.707, -0.707],
]

function steerTowardHayTapTap(g: GrassGrid, t: TornadoEntity, speed: number) {
  let bestD = 0
  let bx: number | null = null, bz = 0
  for (const [ddx, ddz] of TAPTAP_TORNADO_DIRS) {
    const sx = t.x + ddx * 2.6
    const sz = t.z + ddz * 2.6
    const [i, , k] = g.cellOf(sx, 0.5, sz)
    if (i >= 0 && i < g.nx && k >= 0 && k < g.nz) {
      const sum = g.get(i, 1, k) + g.get(i, 3, k) + g.get(i, 6, k)
      if (sum > bestD) { bestD = sum; bx = ddx; bz = ddz }
    }
  }
  if (bx !== null && bestD > 0) {
    const nx = (t.vx / speed) * 0.55 + bx * 0.45
    const nz = (t.vz / speed) * 0.55 + bz * 0.45
    const nl = Math.hypot(nx, nz)
    if (nl > 1e-4) { t.vx = (nx / nl) * speed; t.vz = (nz / nl) * speed }
  }
}

export class StormSystem {
  readonly seed: number
  charge = 0
  emberTimer = 0
  emberX = 0
  emberY = 0
  emberZ = 0
  comboCd = 0
  nextId = 0
  spawnedCount = 0
  list: TornadoEntity[] = []
  private events: any[] = []

  constructor(
    private readonly grid: GrassGrid,
    seed: number,
    private readonly walls?: { x0: number; x1: number; z0: number; z1: number },
  ) {
    this.seed = deriveSeed(seed || 1, 'storm')
  }

  popEvents() {
    const out = this.events
    this.events = []
    return out
  }

  recordFireHit(x: number, y: number, z: number) {
    this.emberTimer = SKILL_TREE.wind.comboWindowSec
    this.emberX = x
    this.emberY = y
    this.emberZ = z
  }

  spawnTornado(x: number, y: number, z: number, dx: number, dz: number, w1Lv: number, reason: 'combo' | 'charge'): TornadoEntity {
    const tk = SKILL_TREE.wind.tornado
    while (this.list.length >= tk.maxActive) {
      const gone = this.list.shift()!
      this.events.push({ type: 'TornadoEnded', id: gone.id, x: gone.x, y: gone.y, z: gone.z })
    }
    this.nextId += 1
    this.spawnedCount += 1
    const hl = Math.hypot(dx, dz)
    let fx: number, fz: number
    if (hl > 1e-4) {
      fx = dx / hl
      fz = dz / hl
    } else {
      const ang = rollSeed(this.seed, 'tornado_dir', this.nextId) * Math.PI * 2
      fx = Math.cos(ang)
      fz = Math.sin(ang)
    }
    const lv = Math.max(0, w1Lv || 0)
    const rateU = tk.rateU * (lv > 0 ? 1 + tk.ratePerLv * (lv - 1) : 0.75)
    const dur = tk.duration + (lv > 1 ? (lv - 1) * 0.8 : 0)
    const radiusM = tk.radiusM * (1 + 0.06 * lv)
    const sy = this.grid.supportY(x, y + 0.5, z)
    const t: TornadoEntity = {
      id: this.nextId,
      x, y: sy, z,
      vx: fx * tk.speed,
      vz: fz * tk.speed,
      age: 0,
      duration: dur,
      radiusM,
      rateU,
      carry: 0,
      steerT: 0,
      fiery: true,
      reason,
    }
    this.list.push(t)
    this.events.push({ type: 'TornadoSpawned', id: t.id, x: t.x, y: t.y, z: t.z, radius: t.radiusM, reason })
    return t
  }

  onWindHit(hit: RayHit | null, dx: number, dz: number, removed: number, w1Lv: number) {
    if (removed <= 0 || !hit) return
    const W = SKILL_TREE.wind
    // 1) Ember Combo: vacuuming recently scorched hay immediately ignites a Fire Tornado
    if (this.emberTimer > 0 && this.comboCd <= 0) {
      const ex = hit.x - this.emberX
      const ez = hit.z - this.emberZ
      if (ex * ex + ez * ez <= 12.25) {
        this.emberTimer = 0
        this.comboCd = W.comboCooldownSec
        this.spawnTornado(hit.x, hit.y, hit.z, dx, dz, Math.max(1, w1Lv), 'combo')
        return
      }
    }
    // 2) Storm Charge: W01 unlocked -> vacuuming charges and auto-launches a Fire Tornado
    if (w1Lv > 0) {
      this.charge += removed
      if (this.charge >= W.chargeTicks) {
        this.charge -= W.chargeTicks
        if (this.charge > W.chargeTicks) this.charge = 0
        this.spawnTornado(hit.x, hit.y, hit.z, dx, dz, w1Lv, 'charge')
      }
    }
  }

  pullPickupsAndCoins(
    dt: number,
    px: number, py: number, pz: number,
    pickups: BubblePickup[],
    coins: CoinGroup[],
    pullR?: number,
  ) {
    const W = SKILL_TREE.wind
    const pR = W.pickupPullR
    const pSpd = W.pickupPullSpeed
    for (const pk of pickups) {
      const dx = px - pk.x
      const dz = pz - pk.z
      const d2 = dx * dx + dz * dz
      if (d2 > 0.09 && d2 <= pR * pR) {
        const d = Math.sqrt(d2)
        const step = Math.min(d - 0.25, pSpd * dt)
        if (step > 0) {
          pk.x += (dx / d) * step
          pk.z += (dz / d) * step
          pk.y += (py + 0.85 - pk.y) * Math.min(1, dt * 3.5)
        }
      }
    }
    if (TAPTAP_RULES) {
      // A-52 TapTap（LUA/game/storm.lua:109-120）：半径 pullR × 1.35，速度 9.5，金币停在离玩家 0.5 米处。
      if (!pullR || pullR <= 0) return
      const r2 = (pullR * 1.35) ** 2
      for (const c of coins) {
        const dx = px - c.x
        const dz = pz - c.z
        const d2 = dx * dx + dz * dz
        if (d2 > 1.0 && d2 <= r2) {
          const d = Math.sqrt(d2)
          const step = Math.min(d - 0.5, 9.5 * dt)
          c.x += (dx / d) * step
          c.z += (dz / d) * step
        }
      }
      return
    }
    const cR = pullR || 9.0
    const cSpd = pSpd * 1.35
    for (const c of coins) {
      const dx = px - c.x
      const dz = pz - c.z
      const d2 = dx * dx + dz * dz
      if (d2 > 0.04 && d2 <= cR * cR) {
        const d = Math.sqrt(d2)
        const step = Math.min(d, cSpd * dt)
        c.x += (dx / d) * step
        c.z += (dz / d) * step
      }
    }
  }

  update(dt: number, clearFn: (x: number, y: number, z: number, r: number, ticks: number, src: string) => number) {
    if (this.emberTimer > 0) this.emberTimer = Math.max(0, this.emberTimer - dt)
    if (this.comboCd > 0) this.comboCd = Math.max(0, this.comboCd - dt)
    if (TAPTAP_RULES) {
      this.updateTornadoesTapTap(dt, clearFn)
      return
    }
    const g = this.grid
    const dmax = HAY_CFG.densityMax
    const w = this.walls
    const spd = SKILL_TREE.wind.tornado.speed

    for (let i = this.list.length - 1; i >= 0; i--) {
      const t = this.list[i]
      t.age += dt
      if (t.age >= t.duration) {
        this.list.splice(i, 1)
        this.events.push({ type: 'TornadoEnded', id: t.id, x: t.x, y: t.y, z: t.z })
        continue
      }
      t.steerT -= dt
      if (t.steerT <= 0) {
        t.steerT = 0.55
        // Steer gently toward the thickest nearby hay column
        let bestH = 0, bx = 0, bz = 0
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + (t.id * 0.7)
          const sx = t.x + Math.cos(ang) * 3.2
          const sz = t.z + Math.sin(ang) * 3.2
          const [ci, , ck] = g.cellOf(sx, 0, sz)
          if (ci >= 0 && ci < g.nx && ck >= 0 && ck < g.nz) {
            const h = g.colH[ci + g.nx * ck] || 0
            if (h > bestH) { bestH = h; bx = sx - t.x; bz = sz - t.z }
          }
        }
        if (bestH > 0) {
          const bl = Math.hypot(bx, bz)
          if (bl > 0.1) {
            t.vx = t.vx * 0.55 + (bx / bl) * spd * 0.45
            t.vz = t.vz * 0.55 + (bz / bl) * spd * 0.45
            const vl = Math.hypot(t.vx, t.vz)
            if (vl > 0.1) { t.vx = (t.vx / vl) * spd; t.vz = (t.vz / vl) * spd }
          }
        }
      }

      let nx = t.x + t.vx * dt
      let nz = t.z + t.vz * dt
      if (w) {
        if (nx < w.x0 + 0.8) { nx = w.x0 + 0.8; t.vx = Math.abs(t.vx) }
        else if (nx > w.x1 - 0.8) { nx = w.x1 - 0.8; t.vx = -Math.abs(t.vx) }
        if (nz < w.z0 + 0.8) { nz = w.z0 + 0.8; t.vz = Math.abs(t.vz) }
        else if (nz > w.z1 - 0.8) { nz = w.z1 - 0.8; t.vz = -Math.abs(t.vz) }
      }
      t.x = nx
      t.z = nz
      t.y = g.supportY(nx, t.y + 0.9, nz)

      const total = t.carry + t.rateU * dt * dmax
      const ticks = Math.floor(total)
      t.carry = total - ticks
      if (ticks > 0) {
        const half = Math.max(1, Math.floor(ticks * 0.55))
        const rem1 = clearFn(t.x, t.y + 0.65, t.z, t.radiusM, half, 'fire')
        const rem2 = clearFn(t.x, t.y + 1.85, t.z, t.radiusM * 0.88, Math.max(1, ticks - half), 'fire')
        const rem = rem1 + rem2
        if (rem > 0) {
          this.events.push({
            type: 'HayRemoved',
            sourceId: 'W01',
            removedDensity: rem,
            fx: 'fire',
            x: t.x, y: t.y + 0.8, z: t.z,
            nx: 0, ny: 1, nz: 0,
            r: t.radiusM,
          })
        }
      }
    }
  }

  /** A-53 烈焰龙卷按 TapTap 推进（LUA/game/storm.lua:143-187）。 */
  private updateTornadoesTapTap(dt: number, clearFn: (x: number, y: number, z: number, r: number, ticks: number, src: string) => number) {
    const g = this.grid
    const dmax = HAY_CFG.densityMax
    const w = this.walls
    const spd = SKILL_TREE.wind.tornado.speed
    let i = 0
    while (i < this.list.length) {
      const t = this.list[i]
      t.age += dt
      // storm.lua:152-156：每 0.45 秒转向一次（出生后先直行 0.45 秒）
      t.steerT = (t.steerT || 0) + dt
      if (t.steerT >= 0.45) {
        t.steerT = 0
        steerTowardHayTapTap(g, t, spd)
      }
      t.x += t.vx * dt
      t.z += t.vz * dt
      if (w) {
        // storm.lua:159-165：离墙 1.0 米反弹
        const pad = 1.0
        if (t.x < w.x0 + pad) { t.x = w.x0 + pad; t.vx = Math.abs(t.vx) }
        else if (t.x > w.x1 - pad) { t.x = w.x1 - pad; t.vx = -Math.abs(t.vx) }
        if (t.z < w.z0 + pad) { t.z = w.z0 + pad; t.vz = Math.abs(t.vz) }
        else if (t.z > w.z1 - pad) { t.z = w.z1 - pad; t.vz = -Math.abs(t.vz) }
      }
      t.y = g.supportY(t.x, t.y + 1.2, t.z)
      const f = t.rateU * dt * dmax + t.carry
      const ticks = Math.floor(f)
      t.carry = f - ticks
      if (ticks > 0) {
        // storm.lua:171-174：两层 65% / 35%，来源标记 'tornado'（不按火焰算：不留围攻焦痕、不算灾草的火攻）
        const low = Math.max(1, Math.floor(ticks * 0.65))
        const high = Math.max(1, ticks - low)
        const r1 = clearFn(t.x, t.y + 0.75, t.z, t.radiusM, low, 'tornado')
        const r2 = clearFn(t.x, t.y + 2.10, t.z, t.radiusM * 0.85, high, 'tornado')
        if (r1 + r2 > 0) {
          this.events.push({
            type: 'HayRemoved',
            sourceId: 'W01',
            removedDensity: r1 + r2,
            fx: 'tornado',
            x: t.x, y: t.y + 1.0, z: t.z,
            nx: 0, ny: 1, nz: 0,
            r: t.radiusM,
            cx: t.x, cy: t.y + 0.9, cz: t.z,
          })
        }
      }
      // storm.lua:180-185：到时的这一帧照常清草后再消失
      if (t.age >= t.duration) {
        this.list.splice(i, 1)
        this.events.push({ type: 'TornadoEnded', id: t.id, x: t.x, y: t.y, z: t.z })
      } else {
        i++
      }
    }
  }

  snapshot(): StormSnapshot {
    return {
      charge: this.charge,
      emberTimer: this.emberTimer,
      emberX: this.emberX,
      emberY: this.emberY,
      emberZ: this.emberZ,
      comboCd: this.comboCd,
      nextId: this.nextId,
      spawnedCount: this.spawnedCount,
      list: this.list.map(t => ({ ...t })),
    }
  }

  restore(snap?: StormSnapshot | null) {
    if (!snap || typeof snap !== 'object') return
    this.charge = Math.max(0, Number(snap.charge) || 0)
    this.emberTimer = Math.max(0, Number(snap.emberTimer) || 0)
    this.emberX = Number(snap.emberX) || 0
    this.emberY = Number(snap.emberY) || 0
    this.emberZ = Number(snap.emberZ) || 0
    this.comboCd = Math.max(0, Number(snap.comboCd) || 0)
    this.nextId = Math.max(0, Math.floor(Number(snap.nextId) || 0))
    this.spawnedCount = Math.max(0, Math.floor(Number(snap.spawnedCount) || 0))
    this.list = Array.isArray(snap.list) ? snap.list.map(t => ({ ...t })) : []
  }
}

// ==================== TreasureHunt (奇物寻宝仓: 8 Curios + 6 Decoys + Sonar Filter M04) ====================

export interface TreasureCurio {
  id: string
  relicId: string
  x: number
  y: number
  z: number
  cell: [number, number, number]
  state: 'buried' | 'exposed' | 'collected'
}

export interface TreasureDecoy {
  id: string
  name: string
  x: number
  y: number
  z: number
  cell: [number, number, number]
  state: 'buried' | 'exposed' | 'cleared'
}

export interface TreasureSnapshot {
  curios: TreasureCurio[]
  decoys: TreasureDecoy[]
  foundCount: number
  decoyCleared: number
}

export type DetectorSignalKind = 'needle' | 'curio' | 'decoy' | 'mixed'

export interface DetectorSignal {
  band: number
  dist: number
  kind: DetectorSignalKind
  label?: string
  filtered?: boolean
  /** 抖音版（TAPTAP_RULES）M04 声呐：整行文字（方位 + 米数）、准星锁定环直径（px）。 */
  text?: string
  ring?: number
  sonar?: boolean
}

const COMPASS_DIRS = ['前方', '右前方', '右侧', '右后方', '身后', '左后方', '左侧', '左前方']
/** treasure.lua:224-229 compassDir：目标相对玩家朝向的 8 个方位。 */
export function compassDir(px: number, pz: number, pyaw: number, tx: number, tz: number): string {
  const rel = ((((Math.atan2(tx - px, tz - pz) * 180) / Math.PI - pyaw + 540) % 360) + 360) % 360 - 180
  return COMPASS_DIRS[Math.floor((((rel + 360) % 360) + 22.5) / 45) % 8]
}

const DECOY_NAMES = ['生锈铁桶', '弯折旧犁头', '破铜马掌', '废旧弹簧圈', '生锈铁皮罐', '断齿旧铁耙']

/** A-51 TapTap 的射线-球判定（LUA/game/treasure.lua:119-126）：返回球心在射线上的投影距离。 */
function raySphereTapTap(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  cx: number, cy: number, cz: number,
  r: number, maxDist: number,
): number | null {
  const lx = cx - ox, ly = cy - oy, lz = cz - oz
  const proj = lx * dx + ly * dy + lz * dz
  if (proj < 0 || proj > maxDist) return null
  const d2 = lx * lx + ly * ly + lz * lz - proj * proj
  if (d2 > r * r) return null
  return proj
}

export class TreasureHunt {
  static readonly CURIO_COUNT = 8
  static readonly DECOY_COUNT = 6
  static readonly REVEAL_THRESHOLD = 4
  static readonly PICK_RANGE = 3.0
  static readonly TOUCH_RANGE = 1.05
  static readonly DECOY_BLAST_R = 1.45
  static readonly DECOY_BLAST_U = 95
  static readonly DECOY_COINS = 12

  readonly seed: number
  curios: TreasureCurio[] = []
  decoys: TreasureDecoy[] = []
  foundCount = 0
  decoyCleared = 0
  aim: { kind: 'curio'; item: TreasureCurio; t: number } | { kind: 'decoy'; item: TreasureDecoy; t: number } | null = null

  constructor(private readonly session: GameSession) {
    this.seed = deriveSeed(session.seed || 1, 'treasure_hunt')
  }

  private candidateColumns(minH: number): [number, number, number][] {
    const g = this.session.grid
    const out: [number, number, number][] = []
    for (let k = 2; k <= g.nz - 3; k++) {
      for (let i = 2; i <= g.nx - 3; i++) {
        const h = g.colH[i + g.nx * k] || 0
        if (h * g.cs >= minH && g.get(i, 1, k) > 0) out.push([i, k, h])
      }
    }
    return out
  }

  private farFromAll(
    x: number, z: number,
    needle: Needle | null,
    listA: { x: number; z: number }[],
    listB: { x: number; z: number }[] | null,
    minDist: number,
  ): boolean {
    const d2 = minDist * minDist
    if (needle && (needle.x - x) ** 2 + (needle.z - z) ** 2 < d2) return false
    for (const a of listA) if ((a.x - x) ** 2 + (a.z - z) ** 2 < d2) return false
    if (listB) for (const b of listB) if ((b.x - x) ** 2 + (b.z - z) ** 2 < d2) return false
    return true
  }

  place(needle: Needle) {
    const g = this.session.grid
    const rng = new RNG(deriveSeed(this.seed, 'layout'))
    const cands = this.candidateColumns(1.8)
    const pool = RELIC_LIST.map(r => r.id)
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rng.int(0, i)
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp
    }
    this.curios = []
    let tries = 0
    while (this.curios.length < TreasureHunt.CURIO_COUNT && tries < 5000 && cands.length > 0) {
      tries++
      const c = cands[rng.int(0, cands.length - 1)]
      // A-48：c = [i, k, 草柱高度]；TapTap 用格子 k 做 z（LUA/game/treasure.lua:77）。
      const [x, , z] = g.center(c[0], 0, TAPTAP_RULES ? c[1] : c[2])
      const top = c[2] * g.cs
      const y = rng.range(0.30, Math.max(0.38, Math.min(2.6, top * 0.48)))
      if (this.farFromAll(x, z, needle, this.curios, null, 3.6)) {
        const idx = this.curios.length + 1
        const rid = pool[(idx - 1) % pool.length]
        const [ci, cj, ck] = g.cellOf(x, y, z)
        this.curios.push({
          id: `C${idx}`,
          relicId: rid,
          x, y, z,
          cell: [ci, cj, ck],
          state: 'buried',
        })
      }
    }
    this.decoys = []
    tries = 0
    while (this.decoys.length < TreasureHunt.DECOY_COUNT && tries < 4000 && cands.length > 0) {
      tries++
      const c = cands[rng.int(0, cands.length - 1)]
      // A-48：同上（LUA/game/treasure.lua:97）。
      const [x, , z] = g.center(c[0], 0, TAPTAP_RULES ? c[1] : c[2])
      const top = c[2] * g.cs
      const y = rng.range(0.30, Math.max(0.38, Math.min(2.2, top * 0.45)))
      if (this.farFromAll(x, z, needle, this.curios, this.decoys, 3.2)) {
        const idx = this.decoys.length + 1
        const [ci, cj, ck] = g.cellOf(x, y, z)
        this.decoys.push({
          id: `D${idx}`,
          name: DECOY_NAMES[(idx - 1) % DECOY_NAMES.length],
          x, y, z,
          cell: [ci, cj, ck],
          state: 'buried',
        })
      }
    }
  }

  private isExposed(cell: [number, number, number]): boolean {
    const g = this.session.grid
    const [ci, cj, ck] = cell
    const sum = g.get(ci, cj, ck) + g.get(ci, Math.min(g.ny - 1, cj + 1), ck)
    return sum <= TreasureHunt.REVEAL_THRESHOLD
  }

  private rayHitSphere(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    cx: number, cy: number, cz: number,
    r: number, maxRange: number,
  ): number | null {
    const mx = ox - cx, my = oy - cy, mz = oz - cz
    const b = mx * dx + my * dy + mz * dz
    const c = mx * mx + my * my + mz * mz - r * r
    if (c > 0 && b > 0) return null
    const disc = b * b - c
    if (disc < 0) return null
    const t = Math.max(0, -b - Math.sqrt(disc))
    return t <= maxRange ? t : null
  }

  collectCurio(curio: TreasureCurio, emit: (e: any) => void): boolean {
    if (curio.state === 'collected') return false
    curio.state = 'collected'
    this.foundCount += 1
    const def = RELIC_BY_ID[curio.relicId]
    const coins = Math.max(10, Math.round((def?.coins || 80) * this.session.boomCoinMul()))
    // A-50：TapTap 在奇物处掉一团地面金币，要吸附 / 拾取才到手（LUA/game/treasure.lua:153-154）。
    if (TAPTAP_RULES) this.session.loot.spawn('TR_' + curio.id, coins, curio.x, curio.y + 0.05, curio.z, this.session.playTime)
    else this.session.eco.credit(coins)
    this.session.wantSave = true
    emit({
      type: 'RelicFound',
      curioId: curio.id,
      relicId: curio.relicId,
      name: def?.name || curio.relicId,
      icon: def?.icon || '🏺',
      story: def?.story || '',
      coins,
      foundCount: this.foundCount,
      total: this.curios.length,
      x: curio.x, y: curio.y, z: curio.z,
    })
    return true
  }

  clearDecoy(decoy: TreasureDecoy, emit: (e: any) => void): boolean {
    if (decoy.state === 'cleared') return false
    decoy.state = 'cleared'
    this.decoyCleared += 1
    const blastTicks = TreasureHunt.DECOY_BLAST_U * HAY_CFG.densityMax
    if (TAPTAP_RULES) {
      // A-51：TapTap 爆炸中心抬高 0.4 米，法线朝下（金币冒到上方表面）（LUA/game/treasure.lua:171）。
      this.session.clear(decoy.x, decoy.y + 0.4, decoy.z, TreasureHunt.DECOY_BLAST_R, blastTicks, undefined, 'blast', 0, -1, 0)
    } else {
      this.session.clear(decoy.x, decoy.y, decoy.z, TreasureHunt.DECOY_BLAST_R, blastTicks, undefined, 'blast', 0, 1, 0)
    }
    const coins = Math.round(TreasureHunt.DECOY_COINS * this.session.boomCoinMul())
    // A-50：TapTap 掉地面金币（LUA/game/treasure.lua:172-173）。
    if (TAPTAP_RULES) this.session.loot.spawn('TD_' + decoy.id, coins, decoy.x, decoy.y + 0.05, decoy.z, this.session.playTime)
    else this.session.eco.credit(coins)
    this.session.wantSave = true
    emit({
      type: 'DecoyBlasted',
      decoyId: decoy.id,
      name: decoy.name,
      coins,
      r: TreasureHunt.DECOY_BLAST_R,
      x: decoy.x, y: decoy.y, z: decoy.z,
    })
    return true
  }

  step(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    hayDist: number | undefined,
    interactPressed: boolean,
    firePressed: boolean,
    emit: (e: any) => void,
  ): boolean {
    if (TAPTAP_RULES) return this.stepTapTap(ox, oy, oz, dx, dy, dz, hayDist, interactPressed, firePressed, emit)
    const p = this.session.player
    const touchR2 = TreasureHunt.TOUCH_RANGE * TreasureHunt.TOUCH_RANGE
    let bestT = Math.min(TreasureHunt.PICK_RANGE, hayDist !== undefined ? hayDist + 0.35 : TreasureHunt.PICK_RANGE)
    this.aim = null

    for (const c of this.curios) {
      if (c.state === 'buried' && this.isExposed(c.cell)) {
        c.state = 'exposed'
        this.session.wantSave = true
        emit({ type: 'CurioExposed', id: c.id, relicId: c.relicId, x: c.x, y: c.y, z: c.z })
      }
      if (c.state === 'exposed') {
        const d2 = (p.x - c.x) ** 2 + (p.z - c.z) ** 2
        if (d2 <= touchR2 && Math.abs(p.y + 0.8 - c.y) <= 1.8) {
          this.collectCurio(c, emit)
          return true
        }
        const t = this.rayHitSphere(ox, oy, oz, dx, dy, dz, c.x, c.y + 0.2, c.z, 0.45, bestT)
        if (t !== null && t < bestT) {
          bestT = t
          this.aim = { kind: 'curio', item: c, t }
        }
      }
    }

    for (const d of this.decoys) {
      if (d.state === 'buried' && this.isExposed(d.cell)) {
        d.state = 'exposed'
        this.session.wantSave = true
        emit({ type: 'DecoyExposed', id: d.id, name: d.name, x: d.x, y: d.y, z: d.z })
      }
      if (d.state === 'exposed') {
        const t = this.rayHitSphere(ox, oy, oz, dx, dy, dz, d.x, d.y + 0.2, d.z, 0.45, bestT)
        if (t !== null && t < bestT) {
          bestT = t
          this.aim = { kind: 'decoy', item: d, t }
        }
      }
    }

    if (this.aim && (interactPressed || firePressed)) {
      if (this.aim.kind === 'curio') {
        const ok = this.collectCurio(this.aim.item, emit)
        this.aim = null
        return ok
      } else {
        const ok = this.clearDecoy(this.aim.item, emit)
        this.aim = null
        return ok
      }
    }
    return false
  }

  /** A-51 TapTap 寻宝仓每步逻辑（LUA/game/treasure.lua:182-222）。 */
  private stepTapTap(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    hayDist: number | undefined,
    interactPressed: boolean,
    firePressed: boolean,
    emit: (e: any) => void,
  ): boolean {
    const g = this.session.grid
    const p = this.session.player
    // treasure.lua:185-205：露出时落到下方支撑面，之后每步继续跟随支撑面下落
    for (const c of this.curios) {
      if (c.state === 'buried' && this.isExposed(c.cell)) {
        c.state = 'exposed'
        c.y = g.supportY(c.x, c.y + 0.35, c.z)
        this.session.wantSave = true
        emit({ type: 'CurioExposed', id: c.id, relicId: c.relicId, x: c.x, y: c.y, z: c.z })
      } else if (c.state === 'exposed') {
        c.y = g.supportY(c.x, c.y + 0.25, c.z)
      }
    }
    for (const d of this.decoys) {
      if (d.state === 'buried' && this.isExposed(d.cell)) {
        d.state = 'exposed'
        d.y = g.supportY(d.x, d.y + 0.35, d.z)
        this.session.wantSave = true
        emit({ type: 'DecoyExposed', id: d.id, name: d.name, x: d.x, y: d.y, z: d.z })
      } else if (d.state === 'exposed') {
        d.y = g.supportY(d.x, d.y + 0.25, d.z)
      }
    }
    // treasure.lua:128-145：瞄准判定。奇物球心 y+0.2、半径 0.48；废铁球心 y+0.18、半径 0.45
    const limit = Math.min(TreasureHunt.PICK_RANGE, hayDist !== undefined ? hayDist + 0.35 : TreasureHunt.PICK_RANGE)
    let best: TreasureHunt['aim'] = null
    for (const c of this.curios) {
      if (c.state !== 'exposed') continue
      const t = raySphereTapTap(ox, oy, oz, dx, dy, dz, c.x, c.y + 0.2, c.z, 0.48, limit)
      if (t !== null && (!best || t < best.t)) best = { kind: 'curio', item: c, t }
    }
    for (const d of this.decoys) {
      if (d.state !== 'exposed') continue
      const t = raySphereTapTap(ox, oy, oz, dx, dy, dz, d.x, d.y + 0.18, d.z, 0.45, limit)
      if (t !== null && (!best || t < best.t)) best = { kind: 'decoy', item: d, t }
    }
    this.aim = best
    if (this.aim && (interactPressed || firePressed)) {
      if (this.aim.kind === 'curio') this.collectCurio(this.aim.item, emit)
      else this.clearDecoy(this.aim.item, emit)
      this.aim = null
      return true
    }
    // treasure.lua:213-220：走到已露出的奇物匣上自动拾取（高度差 ≤ 1.5 米，按脚底算）
    const r2 = TreasureHunt.TOUCH_RANGE * TreasureHunt.TOUCH_RANGE
    for (const c of this.curios) {
      if (c.state === 'exposed' && (c.x - p.x) ** 2 + (c.z - p.z) ** 2 <= r2 && Math.abs(c.y - p.y) <= 1.5) {
        this.collectCurio(c, emit)
        return true
      }
    }
    return false
  }

  detectorSignal(px: number, py: number, pz: number, hasSonarFilter: boolean, yaw = 0): DetectorSignal | null {
    const n = this.session.needle
    const needleActive = n.state === 'buried' || n.state === 'exposed'
    const nd = needleActive ? Math.hypot(n.x - px, n.y - (py + 1.0), n.z - pz) : Infinity

    let bestCurioD = Infinity
    let bestCurio: TreasureCurio | null = null
    for (const c of this.curios) {
      if (c.state === 'collected') continue
      const d = Math.hypot(c.x - px, c.y - (py + 1.0), c.z - pz)
      if (d < bestCurioD) { bestCurioD = d; bestCurio = c }
    }

    let bestDecoyD = Infinity
    for (const dec of this.decoys) {
      if (dec.state === 'cleared') continue
      const d = Math.hypot(dec.x - px, dec.y - (py + 1.0), dec.z - pz)
      if (d < bestDecoyD) bestDecoyD = d
    }

    const bands = SKILL_TREE.detector.bands
    const toBand = (dist: number) => (dist <= bands[0] ? 4 : dist <= bands[1] ? 3 : dist <= bands[2] ? 2 : 1)

    if (hasSonarFilter && TAPTAP_RULES) {
      // A-49：抖音版照 treasure.lua:253-269。金针还在时固定报金针（方位 + 米数），并附带最近奇物的方位和距离；
      // 金针没了才报奇物。5 米内准星出锁定环。
      if (Number.isFinite(nd)) {
        const extra = bestCurio
          ? ` ｜ ✨奇物 ${compassDir(px, pz, yaw, bestCurio.x, bestCurio.z)} ${Math.floor(bestCurioD + 0.5)}m`
          : ''
        return {
          band: toBand(nd), dist: nd, kind: 'needle', label: '金针信号', filtered: true, sonar: true,
          ring: nd <= 5 ? 32 : undefined,
          text: `声呐锁定 · 金针 ${compassDir(px, pz, yaw, n.x, n.z)} ${Math.floor(nd + 0.5)}m${extra}`,
        }
      }
      if (bestCurio) {
        return {
          band: toBand(bestCurioD), dist: bestCurioD, kind: 'curio', label: '奇物信号', filtered: true, sonar: true,
          ring: bestCurioD <= 5 ? 30 : undefined,
          text: `声呐寻宝 · 传家奇物 ${compassDir(px, pz, yaw, bestCurio.x, bestCurio.z)} ${Math.floor(bestCurioD + 0.5)}m`,
        }
      }
      return null
    }
    if (hasSonarFilter) {
      // M04 Sonar Filter: ignores rusty decoys completely; distinguishes golden needle vs curio
      if (!Number.isFinite(nd) && !Number.isFinite(bestCurioD)) return null
      if (nd <= bestCurioD) {
        return { band: toBand(nd), dist: nd, kind: 'needle', label: '金针信号', filtered: true }
      }
      return { band: toBand(bestCurioD), dist: bestCurioD, kind: 'curio', label: '奇物信号', filtered: true }
    }

    // Without M04: decoys, curios and the needle all trigger the same mixed metallic ping
    const minD = Math.min(nd, bestCurioD, bestDecoyD)
    if (!Number.isFinite(minD)) return null
    const kind: DetectorSignalKind = minD === bestDecoyD && minD < nd && minD < bestCurioD ? 'mixed' : 'mixed'
    return { band: toBand(minD), dist: minD, kind, label: '金属信号（含废铁干扰）', filtered: false }
  }

  progressText(): string {
    return `${this.foundCount}/${this.curios.length}`
  }

  snapshot(): TreasureSnapshot {
    return {
      curios: this.curios.map(c => ({ ...c, cell: [...c.cell] as [number, number, number] })),
      decoys: this.decoys.map(d => ({ ...d, cell: [...d.cell] as [number, number, number] })),
      foundCount: this.foundCount,
      decoyCleared: this.decoyCleared,
    }
  }

  restore(snap?: TreasureSnapshot | null) {
    if (!snap || typeof snap !== 'object') return
    this.curios = Array.isArray(snap.curios)
      ? snap.curios.map(c => ({ ...c, cell: [...c.cell] as [number, number, number] }))
      : []
    this.decoys = Array.isArray(snap.decoys)
      ? snap.decoys.map(d => ({ ...d, cell: [...d.cell] as [number, number, number] }))
      : []
    this.foundCount = Math.max(0, Math.floor(Number(snap.foundCount) || 0))
    this.decoyCleared = Math.max(0, Math.floor(Number(snap.decoyCleared) || 0))
  }
}

// ==================== DailyChallenge (每日一针: UTC+8 Seed + 6 Mutators) ====================

export interface DailyMutatorDef {
  id: string
  name: string
  desc: string
  grants: readonly string[]
  equip: string
  magnetBonus?: number
  cannonRateMul?: number
  coinMul?: number
}

export const DAILY_MUTATORS: readonly DailyMutatorDef[] = [
  {
    id: 'storm_trial',
    name: '暴风初体验',
    desc: '开局配发「飓风吸草器」，负压吸金范围额外 +3 米',
    grants: ['T01', 'T02', 'T03', 'T04', 'T06'],
    equip: 'T06',
    magnetBonus: 3.0,
  },
  {
    id: 'animal_party',
    name: '动物嘉年华',
    desc: '开局解锁打火机与破坏鸭，动物大炮充能速度 ×2.5',
    grants: ['T01', 'T02', 'A01', 'A02'],
    equip: 'T02',
    cannonRateMul: 2.5,
  },
  {
    id: 'bulldoze_rush',
    name: '人形推土机',
    desc: '开局自带「冲锋 + 强力冲锋 + 心肺强化」，撞草开路爽感翻倍',
    grants: ['T01', 'C01', 'C02', 'C04'],
    equip: 'T01',
    coinMul: 1.5,
  },
  {
    id: 'sonar_hunter',
    name: '声呐神探',
    desc: '开局自带「金属探测器 + 声呐滤波」与喷气背包，精准直奔金针',
    grants: ['T01', 'T02', 'M01', 'M02', 'M03', 'M04', 'J01', 'J02'],
    equip: 'T02',
  },
  {
    id: 'flame_blitz',
    name: '烈焰狂飙',
    desc: '开局配发喷灯与二段跳，清草金币收益 ×2',
    grants: ['T01', 'T02', 'T03', 'J01'],
    equip: 'T03',
    coinMul: 2.0,
  },
  {
    id: 'crate_jackpot',
    name: '盲盒富翁',
    desc: '开局自带「延长保修 + 好事成双」与火柴，开箱双倍惊喜',
    grants: ['T01', 'X01', 'X02'],
    equip: 'T01',
  },
]

export const DAILY_MUTATOR_BY_ID: Record<string, DailyMutatorDef> = Object.fromEntries(
  DAILY_MUTATORS.map(m => [m.id, m]),
)

export interface DailyState {
  dateKey: number
  mutatorId: string
}

export interface DailySpec {
  dateKey: number
  dateText: string
  seed: number
  mutatorId: string
  mutator: DailyMutatorDef
}

export function dailyDateKey(nowMs = Date.now()): number {
  const utc8 = new Date(nowMs + 8 * 3600 * 1000)
  return utc8.getUTCFullYear() * 10000 + (utc8.getUTCMonth() + 1) * 100 + utc8.getUTCDate()
}

export function formatDailyDate(dateKey: number): string {
  const y = Math.floor(dateKey / 10000)
  const m = Math.floor((dateKey % 10000) / 100)
  const d = dateKey % 100
  const pad = (v: number) => (v < 10 ? '0' + v : String(v))
  return `${y}-${pad(m)}-${pad(d)}`
}

export function dailySpec(dateKey = dailyDateKey()): DailySpec {
  let seed = deriveSeed(dateKey, 'daily_needle_v1') % 2147483647
  if (seed <= 0) seed = 20261201
  const idx = deriveSeed(dateKey, 'daily_mutator_v1') % DAILY_MUTATORS.length
  const mutator = DAILY_MUTATORS[idx]
  return {
    dateKey,
    dateText: formatDailyDate(dateKey),
    seed,
    mutatorId: mutator.id,
    mutator,
  }
}

export function applyDailyStart(session: GameSession, dateKey?: number): DailySpec {
  const sp = dailySpec(dateKey)
  session.daily = { dateKey: sp.dateKey, mutatorId: sp.mutatorId }
  for (const id of sp.mutator.grants) {
    const targetLv = id === 'C02' || id === 'X01' ? 2 : 1
    const maxLv = session.eco.maxLevel(id)
    session.eco.levels[id] = Math.max(session.eco.level(id), Math.min(targetLv, maxLv))
  }
  if (sp.mutator.equip && session.eco.owned(sp.mutator.equip)) {
    session.eco.equip(sp.mutator.equip)
    session.tools.sync()
  }
  return sp
}
