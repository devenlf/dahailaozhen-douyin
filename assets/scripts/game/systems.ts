import {
  BOOM_CFG, CAMERA_CFG, CHEST_BONUS_TIERS, HAY_CFG, lootConfigFor, NEEDLE_CFG,
  PLAYER_CFG, SKILL_TREE, STAND_CFG, TOOL_SWITCH_SEC, TOOLS,
  type Aabb6, type LevelConfig, type LootConfig, type Point3, type SkillNode,
} from './config'
import { GrassGrid } from './grid'
import { deriveSeed, RNG, rollSeed } from './rng'
import { TAPTAP_RULES } from '../platform'

// ==================== Economy ====================
export interface EconomySnapshot {
  balance: number
  earned: number
  purchases: number
  equipped: string
  levels: Record<string, number>
}

export class Economy {
  balance = 0
  earned = 0
  purchases = 0
  equipped = 'T00'
  readonly levels: Record<string, number> = { T00: 1, H00: 1 }
  readonly disabled = new Set<string>()
  readonly sceneFilter: string | null

  constructor(sceneFilter: string | null = null) {
    this.sceneFilter = sceneFilter
  }

  nodeOf(id: string): SkillNode | undefined {
    return SKILL_TREE.nodes.find(n => n.id === id)
  }

  level(id: string): number {
    return this.levels[id] || 0
  }

  owned(id: string): boolean {
    return this.level(id) > 0
  }

  maxLevel(id: string): number {
    const n = this.nodeOf(id)
    if (!n) return 1
    return n.levels || 1
  }

  isNodeVisible(n: SkillNode): boolean {
    if (n.scene && n.scene !== this.sceneFilter) return false
    return true
  }

  prereqMet(id: string): boolean {
    const n = this.nodeOf(id)
    if (!n) return false
    if (!this.isNodeVisible(n) || this.disabled.has(id)) return false
    if (!n.prereq) return true
    return this.level(n.prereq) > 0
  }

  nextCost(id: string): number | null {
    const n = this.nodeOf(id)
    if (!n) return null
    const lv = this.level(id)
    const max = n.levels || 1
    if (lv >= max) return null
    if (n.free) return 0
    if (Array.isArray(n.cost)) return n.cost[lv] ?? null
    return typeof n.cost === 'number' ? n.cost : 0
  }

  canBuy(id: string): boolean {
    if (!this.prereqMet(id)) return false
    const cost = this.nextCost(id)
    return cost !== null && this.balance >= cost
  }

  isChainLatest(id: string): boolean {
    const n = this.nodeOf(id)
    if (!n || !n.chain || !this.owned(id)) return false
    if (n.chain === 'fire' || n.chain === 'wind') return this.equipped === id
    let latest = ''
    for (const item of SKILL_TREE.nodes) {
      if (item.chain === n.chain && this.owned(item.id)) latest = item.id
    }
    return latest === id
  }

  credit(amount: number) {
    if (amount <= 0) return
    const v = Math.floor(amount)
    this.balance += v
    this.earned += v
  }

  grant(id: string, toMax = false) {
    const max = this.maxLevel(id)
    this.levels[id] = toMax ? max : Math.max(1, this.level(id))
  }

  unlockAll() {
    for (const n of SKILL_TREE.nodes) {
      if (!this.isNodeVisible(n) || this.disabled.has(n.id)) continue
      this.levels[n.id] = n.levels || 1
    }
  }

  purchase(id: string): { ok: boolean; cost: number; level: number; gap: number } {
    const cost = this.nextCost(id)
    if (cost === null || !this.prereqMet(id)) return { ok: false, cost: 0, level: this.level(id), gap: 0 }
    if (this.balance < cost) return { ok: false, cost, level: this.level(id), gap: cost - this.balance }
    this.balance -= cost
    const nextLv = this.level(id) + 1
    this.levels[id] = nextLv
    this.purchases += 1
    const n = this.nodeOf(id)
    if (n && n.kind === 'tool') this.equipped = id
    return { ok: true, cost, level: nextLv, gap: 0 }
  }

  equip(id: string): boolean {
    if (id !== 'T00' && !this.owned(id)) return false
    const isTool = TOOLS.some(t => t.id === id)
    if (!isTool) return false
    this.equipped = id
    return true
  }

  snapshot(): EconomySnapshot {
    const copy: Record<string, number> = {}
    for (const k of Object.keys(this.levels)) {
      if (this.levels[k] > 0) copy[k] = this.levels[k]
    }
    return {
      balance: this.balance,
      earned: this.earned,
      purchases: this.purchases,
      equipped: this.equipped,
      levels: copy,
    }
  }

  restore(snap?: EconomySnapshot | null) {
    if (!snap) return
    this.balance = Math.max(0, Math.floor(snap.balance || 0))
    this.earned = Math.max(0, Math.floor(snap.earned || 0))
    this.purchases = Math.max(0, Math.floor(snap.purchases || 0))
    for (const k of Object.keys(this.levels)) delete this.levels[k]
    this.levels.T00 = 1
    this.levels.H00 = 1
    if (snap.levels) {
      for (const k of Object.keys(snap.levels)) {
        if (snap.levels[k] > 0) this.levels[k] = snap.levels[k]
      }
    }
    this.equipped = TOOLS.some(t => t.id === snap.equipped) && this.owned(snap.equipped) ? snap.equipped : 'T00'
  }
}

// ==================== Tools ====================
export interface EffectiveToolDef {
  id: string
  name: string
  rateUPerSec: number
  radiusM: number
  rangeM: number
  cadence: number | null
  fire: boolean
  wind?: boolean
  magnetR?: number
  dual: boolean
  flameLevel: number
  windLevel?: number
  icon: string
  mechaSkin?: boolean
  rogueHoldId?: string
  rogueKind?: 'animal' | 'plasma' | 'thunder' | 'fire' | 'wind' | 'laser'
}

export class Tools {
  current = 'T00'
  cooldown = 0
  carry = 0
  switchTimer = 0
  multiplier = 1
  firing = false
  swing = false

  constructor(private readonly eco: Economy) {}

  sync() {
    if (this.current !== this.eco.equipped) {
      this.current = this.eco.equipped
      this.switchTimer = TOOL_SWITCH_SEC
      this.cooldown = 0
      this.carry = 0
    }
  }

  def(overrideDual = false): EffectiveToolDef {
    this.sync()
    const base = TOOLS.find(t => t.id === this.eco.equipped) || TOOLS[0]
    let rate = base.rateUPerSec
    let radius = base.radiusM
    let range = base.rangeM
    let cadence = base.cadence
    let dual = false
    let flameLevel = 0
    let windLevel = 0
    let magnetR = base.magnetR

    if (base.id === 'T00') {
      if (this.eco.level('H01') > 0) {
        rate *= SKILL_TREE.hand.H01.rateMul
        radius *= SKILL_TREE.hand.H01.radiusMul
      }
      if (this.eco.level('H02') > 0) {
        rate *= SKILL_TREE.hand.H02.rateMul
        if (cadence !== null) cadence *= SKILL_TREE.hand.H02.cadenceMul
      }
    } else if (base.fire) {
      flameLevel = this.eco.level('F02')
      rate *= 1 + SKILL_TREE.flame.ratePerLv * flameLevel
      radius *= 1 + SKILL_TREE.flame.radiusPerLv * flameLevel
      range += SKILL_TREE.flame.rangePerLv * flameLevel
      if (cadence === null && (this.eco.level('F01') > 0 || overrideDual)) {
        dual = true
      }
    } else if (base.wind) {
      windLevel = this.eco.level('W02')
      const W = SKILL_TREE.wind
      rate *= 1 + W.ratePerLv * windLevel
      radius *= 1 + W.radiusPerLv * windLevel
      range += W.rangePerLv * windLevel
      magnetR = (base.magnetR || 9.0) + W.magnetPerLv * windLevel
      if (cadence === null && (this.eco.level('F01') > 0 || overrideDual)) {
        dual = true
      }
    }

    return {
      id: base.id,
      name: base.name,
      rateUPerSec: rate,
      radiusM: radius,
      rangeM: range,
      cadence,
      fire: base.fire,
      wind: base.wind,
      magnetR,
      dual,
      flameLevel,
      windLevel,
      icon: base.icon,
    }
  }

  update(dt: number, fireHeld: boolean, firePressed: boolean, hasTarget: boolean): number {
    if (TAPTAP_RULES) return this.updateTapTap(dt, fireHeld, firePressed, hasTarget)
    this.sync()
    this.swing = false
    this.firing = false
    if (this.switchTimer > 0) this.switchTimer = Math.max(0, this.switchTimer - dt)
    if (this.cooldown > 0) this.cooldown = Math.max(0, this.cooldown - dt)
    if (this.switchTimer > 0) return 0

    const d = this.def()
    if (d.cadence !== null) {
      if ((firePressed || fireHeld) && this.cooldown <= 0) {
        this.cooldown = d.cadence
        this.swing = true
        this.firing = d.fire
        if (!hasTarget) return 0
        return Math.max(1, Math.round(d.rateUPerSec * d.cadence * this.multiplier * HAY_CFG.densityMax))
      }
      return 0
    }

    if (fireHeld) {
      this.firing = true
      if (!hasTarget) return 0
      const total = this.carry + d.rateUPerSec * this.multiplier * dt * HAY_CFG.densityMax
      const ticks = Math.floor(total)
      this.carry = total - ticks
      return ticks
    } else {
      this.carry = 0
      return 0
    }
  }

  /**
   * A-27：抖音版照 TapTap game/tools.lua:82-109。切换过渡那一步不出力；冷却累加保留余量（不截断到 0），
   * 节奏工具的出力与连续工具一样按 floor + 小数进位累计。
   */
  private updateTapTap(dt: number, fireHeld: boolean, firePressed: boolean, hasTarget: boolean): number {
    this.sync()
    const d = this.def()
    this.swing = false
    this.firing = false
    if (this.switchTimer > 0) {
      this.switchTimer -= dt
      return 0
    }
    if (this.cooldown > 0) this.cooldown -= dt
    let budgetU = 0
    if (d.cadence !== null) {
      if ((fireHeld || firePressed) && this.cooldown <= 0) {
        this.cooldown += d.cadence
        if (this.cooldown < 0) this.cooldown = d.cadence
        this.swing = true
        this.firing = d.fire // 只给表现层（火柴点火的特效），出力不读它
        if (hasTarget) budgetU = d.rateUPerSec * d.cadence
      }
    } else if (fireHeld) {
      this.firing = true
      if (hasTarget) budgetU = d.rateUPerSec * dt
    }
    if (!hasTarget) {
      this.carry = 0
      return 0
    }
    if (budgetU <= 0) return 0
    const f = budgetU * HAY_CFG.densityMax * this.multiplier + this.carry
    const ticks = Math.floor(f)
    this.carry = f - ticks
    return ticks
  }
}

// ==================== Loot ====================
export interface CoinGroup {
  id: string
  value: number
  kind: 'copper' | 'silver' | 'gold'
  x: number
  y: number
  z: number
  bornAt: number
  /** 抖音版（TAPTAP_RULES）：连续离玩家超过 autoCollectFarM 的累计秒数（loot.lua:133）；旧存档缺省按 0。 */
  farTime?: number
}

export interface LootSnapshot {
  removedTicks: number
  baseCount: number
  extraCount: number
  newbieDone: string[]
  nextSeq: number
  coins: CoinGroup[]
}

export class Loot {
  readonly cfg: LootConfig
  readonly seed: number
  removedTicks = 0
  baseCount = 0
  extraCount = 0
  readonly newbieDone = new Set<string>()
  nextSeq = 0
  coins: CoinGroup[] = []
  coinMul = 1
  private events: any[] = []

  constructor(level: LevelConfig, private readonly grid: GrassGrid, private readonly eco: Economy, seed: number) {
    this.cfg = lootConfigFor(level)
    this.seed = deriveSeed(seed, 'loot')
  }

  popEvents() {
    const out = this.events
    this.events = []
    return out
  }

  spawnPoint(cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): Point3 {
    const x = cx - dx * 0.22
    const z = cz - dz * 0.22
    const top = this.grid.supportY(x, Math.max(cy + 0.45, 0.3), z)
    return [x, Math.max(0, top), z]
  }

  spawn(id: string, rawAmount: number, x: number, y: number, z: number, now: number, allowMidas = false) {
    let value = Math.max(1, Math.round(rawAmount))
    let midas = false
    const mLv = this.eco.level('M01')
    if (allowMidas && mLv > 0 && rollSeed(this.seed, 'midas', id) < mLv * SKILL_TREE.midas.chancePerLv) {
      value *= SKILL_TREE.midas.mult
      midas = true
    }
    const kind: CoinGroup['kind'] = midas || value >= 15 ? 'gold' : value >= 5 ? 'silver' : 'copper'
    const sy = this.grid.supportY(x, Math.max(y + 0.35, 0.25), z)
    while (this.coins.length >= this.cfg.maxGroups) {
      this.collect(0, 'overflow')
    }
    const coin: CoinGroup = { id, value, kind, x, y: sy, z, bornAt: now }
    this.coins.push(coin)
    this.events.push({ type: 'CoinSpawned', coin })
  }

  onRemoved(ticks: number, spot: { x: number; y: number; z: number }, dx: number, dy: number, dz: number, now: number) {
    if (ticks <= 0) return
    this.removedTicks += ticks
    const dmax = HAY_CFG.densityMax
    const [sx, sy, sz] = this.spawnPoint(spot.x, spot.y, spot.z, dx, dy, dz)

    for (const nb of this.cfg.newbie) {
      if (!this.newbieDone.has(nb.id) && this.removedTicks >= nb.atU * dmax) {
        this.newbieDone.add(nb.id)
        // A-20：抖音版照 loot.lua:87-90，新手金币按原数发放，不乘倍率、不吃点石成金
        if (TAPTAP_RULES) this.spawn('NB_' + nb.id, nb.amount, sx, sy, sz, now, false)
        else this.spawn('NB_' + nb.id, nb.amount * this.coinMul, sx, sy, sz, now, true)
      }
    }

    const baseInterval = Math.max(1, Math.round(this.cfg.baseIntervalU * dmax))
    const targetBase = Math.floor(this.removedTicks / baseInterval)
    while (this.baseCount < targetBase) {
      this.baseCount++
      const baseAmt = this.baseCount <= this.cfg.earlyBaseGroups ? this.cfg.earlyBaseAmount : this.cfg.baseAmount
      const jitter = (this.baseCount % 5 - 2) * 0.14
      this.spawn(`B${++this.nextSeq}`, baseAmt * this.coinMul, sx + jitter, sy, sz - jitter, now, true)
    }

    if (this.cfg.extraEnabled && this.cfg.extraIntervalU > 0) {
      const extraInterval = Math.max(1, Math.round(this.cfg.extraIntervalU * dmax))
      const targetExtra = Math.floor(this.removedTicks / extraInterval)
      while (this.extraCount < targetExtra) {
        this.extraCount++
        if (rollSeed(this.seed, 'extra', this.extraCount) < this.cfg.extraChance) {
          // A-20：抖音版照 loot.lua:113，额外团只乘倍率，不吃点石成金
          this.spawn(`E${++this.nextSeq}`, this.cfg.extraAmount * this.coinMul, sx, sy, sz, now, !TAPTAP_RULES)
        }
      }
    }
  }

  collect(index: number, reason: string) {
    if (index < 0 || index >= this.coins.length) return
    const [c] = this.coins.splice(index, 1)
    this.eco.credit(c.value)
    this.events.push({ type: 'CoinsGranted', id: c.id, amount: c.value, kind: c.kind, reason, x: c.x, y: c.y, z: c.z })
  }

  update(dt: number, px: number, py: number, pz: number, magnetRadius: number, now: number) {
    if (TAPTAP_RULES) {
      // A-21：抖音版照 loot.lua:119-137。球心在脚 + 0.6 m，3D 距离 ≤ 吸附半径就吸；
      // 离玩家超过 autoCollectFarM 连续累计 autoCollectSec 秒才自动到账；落下速度 6 m/s。
      for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i]
        const sy = this.grid.supportY(c.x, c.y + 0.01, c.z) + 0.02
        if (sy < c.y - 0.001) c.y = Math.max(sy, c.y - 6 * dt)
        const d = Math.hypot(c.x - px, c.y - (py + 0.6), c.z - pz)
        if (d <= magnetRadius) {
          this.collect(i, 'pickup')
        } else {
          c.farTime = d > this.cfg.autoCollectFarM ? (c.farTime || 0) + dt : 0
          if (c.farTime >= this.cfg.autoCollectSec) this.collect(i, 'auto')
        }
      }
      return
    }
    const r2 = magnetRadius * magnetRadius
    const far2 = this.cfg.autoCollectFarM * this.cfg.autoCollectFarM
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i]
      const sy = this.grid.supportY(c.x, c.y + 0.12, c.z)
      if (sy < c.y - 0.001) c.y = Math.max(sy, c.y - 4.5 * dt)
      const dx = c.x - px, dz = c.z - pz
      const d2 = dx * dx + dz * dz
      if (d2 <= r2 && Math.abs(c.y - py) <= 2.4) {
        this.collect(i, 'pickup')
      } else if (now - c.bornAt >= this.cfg.autoCollectSec && d2 >= far2) {
        this.collect(i, 'auto')
      }
    }
  }

  snapshot(): LootSnapshot {
    return {
      removedTicks: this.removedTicks,
      baseCount: this.baseCount,
      extraCount: this.extraCount,
      newbieDone: Array.from(this.newbieDone),
      nextSeq: this.nextSeq,
      coins: this.coins.map(c => ({ ...c })),
    }
  }

  restore(snap?: LootSnapshot | null) {
    if (!snap) return
    this.removedTicks = snap.removedTicks || 0
    this.baseCount = snap.baseCount || 0
    this.extraCount = snap.extraCount || 0
    this.newbieDone.clear()
    for (const id of snap.newbieDone || []) this.newbieDone.add(id)
    this.nextSeq = snap.nextSeq || 0
    this.coins = Array.isArray(snap.coins) ? snap.coins.map(c => ({ ...c })) : []
  }
}

// ==================== Needle ====================
export type NeedleState = 'buried' | 'exposed' | 'picked' | 'placed'

export interface NeedleSnapshot {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  state: NeedleState
  initialSum: number
}

export class Needle {
  x = 0
  y = 0.35
  z = 0
  yaw = 0
  pitch = 0
  state: NeedleState = 'buried'
  initialSum = 16

  constructor(private readonly grid: GrassGrid) {}

  coverMinY(): number {
    // A-22：抖音版照 needle.lua:58，针所在单元及其上方的草
    if (TAPTAP_RULES) return this.y - this.grid.cs * 0.5
    return Math.max(0.20, this.y - this.grid.cs * 0.45)
  }

  place(level: LevelConfig, seed: number) {
    const nz = level.needleZone || { x0: -8, x1: 8, z0: -5, z1: 5, minColumnH: 1.5, y0: 0.25, y1: 0.8 }
    if (TAPTAP_RULES && this.placeTapTap(nz, seed)) return
    const rng = new RNG(deriveSeed(seed, 'needle'))
    const cands: [number, number][] = []
    for (let k = 0; k < this.grid.nz; k++) {
      const z = this.grid.z0 + (k + 0.5) * this.grid.cs
      if (z < nz.z0 || z > nz.z1) continue
      for (let i = 0; i < this.grid.nx; i++) {
        const x = this.grid.x0 + (i + 0.5) * this.grid.cs
        if (x < nz.x0 || x > nz.x1) continue
        const h = this.grid.colH[i + this.grid.nx * k] * this.grid.cs
        if (h >= nz.minColumnH) cands.push([i, k])
      }
    }
    if (cands.length > 0) {
      const [ci, ck] = cands[rng.int(0, cands.length - 1)]
      const [cx, , cz] = this.grid.center(ci, 0, ck)
      this.x = cx
      this.z = cz
      this.y = rng.range(nz.y0, nz.y1)
    } else {
      this.x = (nz.x0 + nz.x1) * 0.5
      this.z = (nz.z0 + nz.z1) * 0.5
      this.y = nz.y0
    }
    this.yaw = rng.range(0, 180)
    this.pitch = rng.range(-10, 10)
    this.initialSum = Math.max(1, this.grid.sumInSphere(this.x, this.y, this.z, NEEDLE_CFG.revealRadius, this.coverMinY()))
    this.state = 'buried'
  }

  /**
   * A-22：抖音版照 needle.lua:24-55 埋针。候选是草柱内中心高度在 [y0, y1] 的格子（不是连续高度），
   * x、z 抖动 ±0.05，yaw 0–360°，pitch ±12°。没有候选时返回 false，退回原做法。
   */
  private placeTapTap(nz: NonNullable<LevelConfig['needleZone']>, seed: number): boolean {
    const g = this.grid
    const cands: [number, number, number][] = []
    for (let k = 0; k < g.nz; k++) {
      for (let i = 0; i < g.nx; i++) {
        const h = g.colH[i + g.nx * k]
        if (!h || h * g.cs < nz.minColumnH) continue
        const [x, , z] = g.center(i, 0, k)
        if (x < nz.x0 || x > nz.x1 || z < nz.z0 || z > nz.z1) continue
        for (let j = 0; j < h; j++) {
          const y = g.center(i, j, k)[1]
          if (y >= nz.y0 && y <= nz.y1) cands.push([i, j, k])
        }
      }
    }
    if (cands.length === 0) return false
    const r = new RNG(deriveSeed(seed, 'needle'))
    const c = cands[r.nextU32() % cands.length] // = Lua r:int(1, #cands)（n = 1 时也消耗一次随机数）
    const [x, y, z] = g.center(c[0], c[1], c[2])
    this.x = x + r.range(-0.05, 0.05)
    this.y = y
    this.z = z + r.range(-0.05, 0.05)
    this.yaw = r.range(0, 360)
    this.pitch = r.range(-12, 12)
    this.initialSum = g.sumInSphere(this.x, this.y, this.z, NEEDLE_CFG.revealRadius, this.coverMinY())
    this.state = 'buried'
    return true
  }

  update(): 'exposed' | null {
    if (this.state !== 'buried') return null
    const cur = this.grid.sumInSphere(this.x, this.y, this.z, NEEDLE_CFG.revealRadius, this.coverMinY())
    // A-22：抖音版照 needle.lua:65-72，剩余为 0 或少于初始的 10% 才露出
    const exposed = TAPTAP_RULES
      ? cur === 0 || cur < NEEDLE_CFG.revealThreshold * this.initialSum
      : cur <= this.initialSum * NEEDLE_CFG.revealThreshold || cur <= HAY_CFG.solidMin
    if (exposed) {
      this.state = 'exposed'
      return 'exposed'
    }
    return null
  }

  /** needle.lua:76-100：准星射线与针线段的最近距离；返回 [距离, 沿射线距离, 最近点 x, y, z]。 */
  rayDistance(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): [number, number, number, number, number] {
    const yr = (this.yaw * Math.PI) / 180, pr = (this.pitch * Math.PI) / 180
    const ax = Math.sin(yr) * Math.cos(pr), ay = Math.sin(pr), az = Math.cos(yr) * Math.cos(pr)
    const hl = NEEDLE_CFG.lengthM / 2
    const px = this.x - ax * hl, py = this.y - ay * hl, pz = this.z - az * hl
    const ux = ax * 2 * hl, uy = ay * 2 * hl, uz = az * 2 * hl
    const wx = ox - px, wy = oy - py, wz = oz - pz
    const a = dx * dx + dy * dy + dz * dz
    const b = dx * ux + dy * uy + dz * uz
    const c = ux * ux + uy * uy + uz * uz
    const d = dx * wx + dy * wy + dz * wz
    const e = ux * wx + uy * wy + uz * wz
    const den = a * c - b * b
    let t: number, s: number
    if (den < 1e-12) {
      t = 0
      s = Math.max(0, Math.min(1, e / c))
    } else {
      s = Math.max(0, Math.min(1, (a * e - b * d) / den))
      t = (b * s - d) / a
    }
    t = Math.max(0, t)
    const qx = px + ux * s, qy = py + uy * s, qz = pz + uz * s
    return [Math.hypot(ox + dx * t - qx, oy + dy * t - qy, oz + dz * t - qz), t, qx, qy, qz]
  }

  canPick(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, pickRadius = 0.18): boolean {
    if (this.state !== 'exposed') return false
    if (TAPTAP_RULES) {
      // A-22：抖音版照 needle.lua:102-113，必须对准针、2.5 m 内、视线不被草挡
      const [dist, , qx, qy, qz] = this.rayDistance(ox, oy, oz, dx, dy, dz)
      if (dist > Math.max(pickRadius || 0, NEEDLE_CFG.pickRadiusMin)) return false
      const ex = qx - ox, ey = qy - oy, ez = qz - oz
      const range = Math.hypot(ex, ey, ez)
      if (range > NEEDLE_CFG.pickupRange) return false
      // hay/grid.lua:517-523 segmentClear：射线停在终点前 0.02 m，密度 > isoLevel（= solidMin）才算挡
      if (range < 1e-6) return true
      return this.grid.raycast(ox, oy, oz, ex / range, ey / range, ez / range, range - 0.02) === null
    }
    const vx = this.x - ox, vy = this.y - oy, vz = this.z - oz
    const dist = Math.hypot(vx, vy, vz)
    if (dist > NEEDLE_CFG.pickupRange) return false
    if (dist <= 1.25) return true
    const t = vx * dx + vy * dy + vz * dz
    if (t < 0 || t > NEEDLE_CFG.pickupRange) return false
    const d2 = vx * vx + vy * vy + vz * vz - t * t
    const r = Math.max(NEEDLE_CFG.pickRadiusMin, pickRadius, 0.22)
    return d2 <= r * r
  }

  pick(): boolean {
    if (this.state !== 'exposed') return false
    this.state = 'picked'
    return true
  }

  carried(): boolean {
    return this.state === 'picked'
  }

  placeOnStand(): boolean {
    if (this.state !== 'picked') return false
    this.state = 'placed'
    return true
  }

  snapshot(): NeedleSnapshot {
    return {
      x: this.x, y: this.y, z: this.z,
      yaw: this.yaw, pitch: this.pitch,
      state: this.state, initialSum: this.initialSum,
    }
  }

  restore(snap?: NeedleSnapshot | null) {
    if (!snap) return
    this.x = snap.x; this.y = snap.y; this.z = snap.z
    this.yaw = snap.yaw || 0; this.pitch = snap.pitch || 0
    this.state = snap.state || 'buried'
    this.initialSum = Math.max(1, snap.initialSum || 16)
  }
}

// ==================== Player ====================
export interface PlayerPerks {
  charge: boolean
  chargeSpeed: number
  stamina: number
  regen: number
  regenDelay: number
  restartFrac: number
  bulldoze: boolean
  airJumps: number
  airApex: number
  jetpack: boolean
  jetFuel: number
  jetAccel: number
  jetMaxUp: number
  jetRefill: number
  jetHoldDelay: number
  ceilingY: number
}

export interface PlayerInput {
  moveX: number
  moveZ: number
  sprint?: boolean
  jump?: boolean
  jumpHeld?: boolean
  fireHeld?: boolean
  firePressed?: boolean
  interactPressed?: boolean
  interactHeld?: boolean
  cannonPressed?: boolean
  plasmaPressed?: boolean
  pickRadius?: number
}

export interface PlayerSnapshot {
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  yaw: number; pitch: number
  stamina: number; jetFuel: number
}

export class Player {
  x = -20.5
  y = 0
  z = 0
  prevX = -20.5
  prevY = 0
  prevZ = 0
  vx = 0
  vy = 0
  vz = 0
  yaw = 90
  pitch = 0
  onGround = true
  charging = false
  exhausted = false
  stamina = 0
  staminaMax = 0
  regenWait = 0
  airJumpsLeft = 0
  jetFuel = 0
  jetFuelMax = 0
  jetHoldTime = 0
  jetting = false
  jumpedThisStep = false
  airJumpedThisStep = false
  bulldozeCarry = 0
  speedMul = 1
  stuckTimer = 0
  safePoint = { x: -20.5, y: 0, z: 0, yaw: 90 }
  bounds = { x: 22, z: 15, y: 12 }

  perks: PlayerPerks = {
    charge: false, chargeSpeed: 7, stamina: 0, regen: 0.8, regenDelay: 0.6, restartFrac: 0.3,
    bulldoze: false, airJumps: 0, airApex: 1.0,
    jetpack: false, jetFuel: 2.5, jetAccel: 34, jetMaxUp: 4.0, jetRefill: 1.2, jetHoldDelay: 0.15, ceilingY: 7.8,
  }

  constructor(public readonly grid: GrassGrid, public boxes: Aabb6[]) {}

  setSafePoint(x: number, y: number, z: number, yaw: number) {
    this.safePoint = { x, y, z, yaw }
  }

  teleport(x: number, y: number, z: number, yaw = this.yaw) {
    this.x = this.prevX = x
    this.y = this.prevY = y
    this.z = this.prevZ = z
    this.vx = this.vy = this.vz = 0
    this.yaw = yaw
    this.onGround = true
  }

  returnToEntrance() {
    this.teleport(this.safePoint.x, this.safePoint.y, this.safePoint.z, this.safePoint.yaw)
  }

  setPerks(p: PlayerPerks) {
    const prevMax = this.staminaMax
    const prevJet = this.jetFuelMax
    this.perks = p
    this.staminaMax = p.stamina
    if (this.staminaMax > prevMax) this.stamina += this.staminaMax - prevMax
    this.stamina = Math.min(this.staminaMax, this.stamina)
    this.jetFuelMax = p.jetpack ? p.jetFuel : 0
    if (this.jetFuelMax > prevJet) this.jetFuel += this.jetFuelMax - prevJet
    this.jetFuel = Math.min(this.jetFuelMax, this.jetFuel)
  }

  eye(): Point3 {
    return [this.x, this.y + PLAYER_CFG.eye, this.z]
  }

  forward(): Point3 {
    const ry = (this.yaw * Math.PI) / 180
    const rp = (this.pitch * Math.PI) / 180
    const cp = Math.cos(rp)
    return [Math.sin(ry) * cp, -Math.sin(rp), Math.cos(ry) * cp]
  }

  look(dxDeg: number, dyDeg: number) {
    this.yaw = ((this.yaw + dxDeg) % 360 + 360) % 360
    this.pitch = Math.max(-PLAYER_CFG.pitchLimit, Math.min(PLAYER_CFG.pitchLimit, this.pitch + dyDeg))
  }

  blocked(x: number, y: number, z: number): boolean {
    if (y < -0.01) return true
    const r = PLAYER_CFG.radius
    const h = PLAYER_CFG.height
    const x0 = x - r, x1 = x + r, y0 = y + 0.04, y1 = y + h, z0 = z - r, z1 = z + r
    for (let i = 0; i < this.boxes.length; i++) {
      const b = this.boxes[i]
      if (x1 > b[0] && x0 < b[3] && y1 > b[1] && y0 < b[4] && z1 > b[2] && z0 < b[5]) {
        return true
      }
    }
    return this.grid.aabbSolid(x0, y0, z0, x1, y1, z1)
  }

  private tryMoveHorizontal(dx: number, dz: number): boolean {
    if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return true
    const tryStep = (nx: number, nz: number): boolean => {
      if (!this.blocked(nx, this.y, nz)) {
        this.x = nx; this.z = nz
        return true
      }
      if (this.onGround || this.vy <= 0.2) {
        for (let s = 0.1; s <= PLAYER_CFG.stepUp + 0.001; s += 0.1) {
          if (!this.blocked(nx, this.y + s, nz)) {
            this.x = nx; this.y += s; this.z = nz
            return true
          }
        }
      }
      return false
    }

    if (tryStep(this.x + dx, this.z + dz)) return true
    let moved = false
    if (Math.abs(dx) > 1e-6) {
      if (tryStep(this.x + dx, this.z)) moved = true
      else {
        // Gentle corner slide nudge
        for (const nudge of [-0.08, 0.08]) {
          if (tryStep(this.x + dx, this.z + nudge)) { moved = true; break }
        }
      }
    }
    if (Math.abs(dz) > 1e-6) {
      if (tryStep(this.x, this.z + dz)) moved = true
      else {
        for (const nudge of [-0.08, 0.08]) {
          if (tryStep(this.x + nudge, this.z + dz)) { moved = true; break }
        }
      }
    }
    return moved
  }

  update(dt: number, input: PlayerInput) {
    this.prevX = this.x; this.prevY = this.y; this.prevZ = this.z
    this.jumpedThisStep = false
    this.airJumpedThisStep = false
    this.jetting = false

    const mx = input.moveX || 0
    const mz = input.moveZ || 0
    const mag = Math.hypot(mx, mz)
    const wantMove = mag > 0.04

    // Charge / Sprint stamina
    const wantSprint = Boolean(input.sprint || mag >= 0.92) && wantMove && this.perks.charge
    if (wantSprint && !this.exhausted && this.stamina > 0) {
      this.charging = true
      this.stamina = Math.max(0, this.stamina - dt)
      this.regenWait = this.perks.regenDelay
      if (this.stamina <= 0) {
        this.exhausted = true
        this.charging = false
      }
    } else {
      this.charging = false
      if (this.regenWait > 0) this.regenWait = Math.max(0, this.regenWait - dt)
      else if (this.stamina < this.staminaMax) {
        this.stamina = Math.min(this.staminaMax, this.stamina + this.perks.regen * dt)
        if (this.exhausted && this.stamina >= this.staminaMax * this.perks.restartFrac) {
          this.exhausted = false
        }
      }
    }

    const baseSpeed = (this.charging ? this.perks.chargeSpeed : PLAYER_CFG.walk) * this.speedMul
    if (wantMove) {
      const clampMag = Math.min(1, mag)
      const nx = mx / mag, nz = mz / mag
      const ry = (this.yaw * Math.PI) / 180
      const fx = Math.sin(ry), fz = Math.cos(ry)
      const rx = fz, rz = -fx
      this.vx = (rx * nx + fx * nz) * baseSpeed * clampMag
      this.vz = (rz * nx + fz * nz) * baseSpeed * clampMag
    } else {
      this.vx = 0
      this.vz = 0
    }

    // Horizontal motion in substeps
    const totalDx = this.vx * dt, totalDz = this.vz * dt
    const steps = Math.max(1, Math.ceil(Math.hypot(totalDx, totalDz) / 0.12))
    let movedOk = true
    for (let s = 0; s < steps; s++) {
      if (!this.tryMoveHorizontal(totalDx / steps, totalDz / steps)) movedOk = false
    }

    // Jump & Jetpack
    const jumpVel = Math.sqrt(2 * PLAYER_CFG.gravity * PLAYER_CFG.jumpApex)
    if (input.jump) {
      if (this.onGround) {
        this.vy = jumpVel
        this.onGround = false
        this.jumpedThisStep = true
        this.jetHoldTime = 0
      } else if (this.airJumpsLeft > 0) {
        this.airJumpsLeft -= 1
        this.vy = Math.sqrt(2 * PLAYER_CFG.gravity * this.perks.airApex)
        this.airJumpedThisStep = true
        this.jetHoldTime = 0
      }
    }

    if (!this.onGround && input.jumpHeld && this.perks.jetpack && this.jetFuel > 0) {
      this.jetHoldTime += dt
      if (this.jetHoldTime >= this.perks.jetHoldDelay && this.y < this.perks.ceilingY) {
        this.jetting = true
        this.jetFuel = Math.max(0, this.jetFuel - dt)
        this.vy = Math.min(this.perks.jetMaxUp, this.vy + this.perks.jetAccel * dt)
      }
    } else if (!input.jumpHeld) {
      this.jetHoldTime = this.perks.jetHoldDelay
    }

    if (!this.jetting) {
      this.vy -= PLAYER_CFG.gravity * dt
    }
    if (this.y >= this.perks.ceilingY && this.vy > 0) this.vy = 0

    // Vertical integration
    const dy = this.vy * dt
    if (dy !== 0) {
      const vSteps = Math.max(1, Math.ceil(Math.abs(dy) / 0.12))
      const stepY = dy / vSteps
      for (let s = 0; s < vSteps; s++) {
        const nextY = this.y + stepY
        if (nextY <= 0) {
          this.y = 0
          this.vy = 0
          this.onGround = true
          break
        }
        if (!this.blocked(this.x, nextY, this.z)) {
          this.y = nextY
          this.onGround = false
        } else {
          if (stepY < 0) this.onGround = true
          this.vy = 0
          break
        }
      }
    } else {
      this.onGround = this.y <= 0.001 || this.blocked(this.x, this.y - 0.04, this.z)
    }

    if (this.onGround) {
      this.airJumpsLeft = this.perks.airJumps
      this.jetHoldTime = 0
      if (this.jetFuel < this.jetFuelMax) {
        this.jetFuel = Math.min(this.jetFuelMax, this.jetFuel + this.perks.jetRefill * dt)
      }
    }

    // Out-of-bounds & stuck recovery
    if (Math.abs(this.x) > this.bounds.x || Math.abs(this.z) > this.bounds.z || this.y > this.bounds.y || this.y < -2) {
      this.returnToEntrance()
      return
    }
    if (wantMove && !movedOk && this.blocked(this.x, this.y, this.z)) {
      this.stuckTimer += dt
      if (this.stuckTimer >= PLAYER_CFG.stuckSec) {
        this.stuckTimer = 0
        this.returnToEntrance()
      }
    } else {
      this.stuckTimer = 0
    }
  }

  static cameraBack(
    grid: GrassGrid,
    boxes: Aabb6[],
    ox: number, oy: number, oz: number,
    fx: number, fy: number, fz: number,
    want: number,
    clearance = CAMERA_CFG.clearance,
    maxY = 20,
  ): number {
    if (want <= 0.01) return 0
    const dx = -fx, dy = -fy, dz = -fz
    let best = want
    const hit = grid.raycast(ox, oy, oz, dx, dy, dz, want + clearance)
    if (hit) best = Math.min(best, Math.max(0, hit.t - clearance))
    if (dy > 1e-4 && oy + dy * best > maxY - clearance) {
      best = Math.min(best, Math.max(0, (maxY - clearance - oy) / dy))
    }
    if (dy < -1e-4 && oy + dy * best < clearance) {
      best = Math.min(best, Math.max(0, (clearance - oy) / dy))
    }
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      const lo = [b[0] - clearance, b[1] - clearance, b[2] - clearance]
      const hi = [b[3] + clearance, b[4] + clearance, b[5] + clearance]
      let tmin = 0, tmax = best
      const orig = [ox, oy, oz], dir = [dx, dy, dz]
      let ok = true
      for (let a = 0; a < 3; a++) {
        if (Math.abs(dir[a]) < 1e-8) {
          if (orig[a] < lo[a] || orig[a] > hi[a]) { ok = false; break }
        } else {
          let t1 = (lo[a] - orig[a]) / dir[a], t2 = (hi[a] - orig[a]) / dir[a]
          if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
          if (t1 > tmin) tmin = t1
          if (t2 < tmax) tmax = t2
          if (tmin > tmax) { ok = false; break }
        }
      }
      if (ok && tmin < best) best = Math.max(0, tmin)
    }
    return Math.max(0, best)
  }

  snapshot(): PlayerSnapshot {
    return {
      x: this.x, y: this.y, z: this.z,
      vx: this.vx, vy: this.vy, vz: this.vz,
      yaw: this.yaw, pitch: this.pitch,
      stamina: this.stamina, jetFuel: this.jetFuel,
    }
  }

  restore(snap?: PlayerSnapshot | null) {
    if (!snap) return
    this.x = this.prevX = snap.x
    this.y = this.prevY = snap.y
    this.z = this.prevZ = snap.z
    this.vx = snap.vx || 0; this.vy = snap.vy || 0; this.vz = snap.vz || 0
    this.yaw = snap.yaw ?? 90; this.pitch = snap.pitch || 0
    this.stamina = snap.stamina ?? this.staminaMax
    this.jetFuel = snap.jetFuel ?? this.jetFuelMax
  }
}

export { BOOM_CFG, CHEST_BONUS_TIERS, STAND_CFG }
