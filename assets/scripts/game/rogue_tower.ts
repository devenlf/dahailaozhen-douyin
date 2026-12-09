// ==================== 无尽海草塔：无限关卡生成、动态词缀与持续爬塔状态 ====================
// 支持：草量/硬草递增、废铁/幻影假针、滚草浪（草移动）、野草回潮（草再生）、
//      游走金针 & 受惊瞬移金针（针移动）、Boss 护针硬草核、激光 1-3s 延迟热熔烧断、
//      电磁定身力场、焦土封禁区与完整快照存档。

import { HAY_CFG, type LevelConfig } from './config'
import type { DurableAdState } from '../Ads'
import { deriveSeed, RNG } from './rng'
import {
  isOrangeWeaponPick, normalizeRogueDraft, RogueBuild, ROGUE_REROLL_LIMIT, ROGUE_REVIVE_LIMIT, ROGUE_START_COINS,
  type RogueBuildSnapshot, type RogueComputedStats,
  type RogueDraftOption, type RogueDraftState,
} from './rogue_cards'
import type { GameSession } from './session'
import type { DetectorSignal } from './storm_season'

export type RogueAffixId =
  | 'decoys'
  | 'hard_hay'
  | 'rolling_hay'
  | 'regrow'
  | 'moving_needle'
  | 'fake_needles'
  | 'blink_needle'
  | 'boss_shell'
  | 'dual_needle'

export const ROGUE_AFFIX_META: Record<RogueAffixId, { icon: string; name: string; desc: string }> = {
  decoys: { icon: '🔩', name: '废铁干扰', desc: '埋藏生锈废铁干扰普通金属探测' },
  hard_hay: { icon: '🧱', name: '压缩硬草', desc: '中心草体压实更厚，需更高火力或破甲穿刺' },
  rolling_hay: { icon: '🌾', name: '滚草浪', desc: '移动草团定时滚过已清通道，会重新铺草挡路' },
  regrow: { icon: '🌱', name: '野草回潮', desc: '清理过的草坑边缘缓慢再生（焦土封禁可克制）' },
  moving_needle: { icon: '✨', name: '游走金针', desc: '金针在草堆内缓缓移动并留下金色微光轨迹' },
  fake_needles: { icon: '🪞', name: '幻影假针', desc: '草堆中混入铜色假针，声呐 Lv3+ 可自动过滤' },
  blink_needle: { icon: '💨', name: '受惊瞬移', desc: '金针暴露 5 秒未拾取将惊慌跳走（最多 2 次，磁力锚定可克制）' },
  boss_shell: { icon: '🛡️', name: '护针硬壳', desc: 'Boss 关金针被高密度草核包裹，需先破壳再拾取' },
  dual_needle: { icon: '🔱', name: '双金针连找', desc: '本层需连续找回 2 根金针方可过关！' },
}

export interface RogueFloorSpec {
  floor: number
  isBoss: boolean
  title: string
  affixes: RogueAffixId[]
  level: LevelConfig
  hardMul: number
  decoyCount: number
  fakeNeedleCount: number
  rollingInterval: number
  regrowInterval: number
  needleSpeed: number
  maxBlinks: number
  bossShellMax: number
  needlesRequired: number
}

export function rogueFloorSpec(
  floor: number,
  runSeed: number,
  bonusTimeSec = 0,
  extraCrates = 0,
): RogueFloorSpec {
  const f = Math.max(1, Math.floor(floor))
  const isBoss = f % 5 === 0
  const rng = new RNG(deriveSeed(runSeed || 1, `rogue_floor_${f}`))

  // Progressive venue & hay footprint (capped at grand from Floor 10+ for mobile FPS!)
  let venue: 'barn' | 'grand' = 'barn'
  let area = { x0: -4.2, x1: 4.2, z0: -2.8, z1: 2.8 }
  let hmax = 1.8
  let ramp = 1.5
  let cornerRadius = 1.2
  let needleZone = { x0: -2.6, x1: 2.6, z0: -1.6, z1: 1.6, minColumnH: 0.9, y0: 0.25, y1: 0.55 }
  let spawn = { x: -16.5, y: 0, z: 0, yaw: 90 }
  let targetU = 2200
  let displayTotal = 10000000
  let baseTime = 90
  let timers = 1

  if (f === 1) {
    targetU = 2200; displayTotal = 10000000; baseTime = 90; timers = 1
  } else if (f === 2) {
    targetU = 5500; displayTotal = 30000000; baseTime = 100; timers = 2
    area = { x0: -5.6, x1: 5.6, z0: -3.8, z1: 3.8 }; hmax = 2.6; ramp = 2.1; cornerRadius = 1.8
    needleZone = { x0: -3.4, x1: 3.4, z0: -2.1, z1: 2.1, minColumnH: 1.3, y0: 0.25, y1: 0.7 }
  } else if (f === 3) {
    targetU = 13000; displayTotal = 80000000; baseTime = 115; timers = 2
    area = { x0: -7.8, x1: 7.8, z0: -5.2, z1: 5.2 }; hmax = 3.6; ramp = 3.0; cornerRadius = 2.5
    needleZone = { x0: -4.8, x1: 4.8, z0: -3.0, z1: 3.0, minColumnH: 1.8, y0: 0.25, y1: 0.9 }
  } else if (f === 4) {
    targetU = 28000; displayTotal = 200000000; baseTime = 130; timers = 2
    area = { x0: -10.5, x1: 10.5, z0: -7.2, z1: 7.2 }; hmax = 4.6; ramp = 3.9; cornerRadius = 3.2
    needleZone = { x0: -6.5, x1: 6.5, z0: -4.2, z1: 4.2, minColumnH: 2.2, y0: 0.25, y1: 1.0 }
  } else if (f === 5) {
    targetU = 45000; displayTotal = 350000000; baseTime = 150; timers = 3
    area = { x0: -12.5, x1: 12.5, z0: -8.6, z1: 8.6 }; hmax = 5.4; ramp = 4.6; cornerRadius = 3.8
    needleZone = { x0: -7.8, x1: 7.8, z0: -5.0, z1: 5.0, minColumnH: 2.6, y0: 0.25, y1: 1.0 }
  } else if (f === 6) {
    targetU = 65000; displayTotal = 500000000; baseTime = 145; timers = 3
    area = { x0: -14.2, x1: 14.2, z0: -9.8, z1: 9.8 }; hmax = 6.2; ramp = 5.3; cornerRadius = 4.3
    needleZone = { x0: -9.0, x1: 9.0, z0: -5.6, z1: 5.6, minColumnH: 2.8, y0: 0.25, y1: 1.0 }
  } else if (f === 7) {
    venue = 'grand'
    targetU = 95000; displayTotal = 800000000; baseTime = 160; timers = 3
    area = { x0: -12.5, x1: 18.5, z0: -9.6, z1: 9.6 }; hmax = 6.4; ramp = 5.5; cornerRadius = 4.5
    needleZone = { x0: -6.5, x1: 12.5, z0: -5.4, z1: 5.4, minColumnH: 3.0, y0: 0.25, y1: 1.0 }
    spawn = { x: -31.0, y: 0, z: 0, yaw: 90 }
  } else if (f === 8) {
    venue = 'grand'
    targetU = 135000; displayTotal = 1200000000; baseTime = 165; timers = 3
    area = { x0: -14.4, x1: 21.4, z0: -11.0, z1: 11.0 }; hmax = 7.0; ramp = 6.0; cornerRadius = 4.9
    needleZone = { x0: -7.5, x1: 14.5, z0: -6.2, z1: 6.2, minColumnH: 3.4, y0: 0.25, y1: 1.0 }
    spawn = { x: -32.0, y: 0, z: 0, yaw: 90 }
  } else if (f === 9) {
    venue = 'grand'
    targetU = 190000; displayTotal = 1800000000; baseTime = 175; timers = 4
    area = { x0: -16.5, x1: 24.5, z0: -12.5, z1: 12.5 }; hmax = 7.6; ramp = 6.5; cornerRadius = 5.3
    needleZone = { x0: -8.8, x1: 16.2, z0: -7.0, z1: 7.0, minColumnH: 3.7, y0: 0.25, y1: 1.0 }
    spawn = { x: -32.5, y: 0, z: 0, yaw: 90 }
  } else {
    // Floor 10+: Grand arena capped in footprint; density scales +10%/floor past Floor 15!
    venue = 'grand'
    const over10 = f - 10
    targetU = Math.min(520000, 250000 + over10 * 50000)
    displayTotal = Math.round((2500000000 + over10 * 700000000) * (f > 15 ? Math.pow(1.1, f - 15) : 1))
    baseTime = f <= 15 ? 200 + (f === 15 ? 20 : 0) : Math.max(120, 200 - Math.floor((f - 15) / 3) * 5)
    timers = 4 + (f >= 15 ? 1 : 0)
    area = { x0: -19.5, x1: 27.5, z0: -14.6, z1: 14.6 }; hmax = 8.4; ramp = 7.2; cornerRadius = 5.8
    needleZone = { x0: -10.5, x1: 18.0, z0: -8.0, z1: 8.0, minColumnH: 4.0, y0: 0.25, y1: 1.0 }
    spawn = { x: -33.0, y: 0, z: 0, yaw: 90 }
  }

  // Affix schedule matching v4 pacing table
  const affixes: RogueAffixId[] = []
  if (f === 2) affixes.push('decoys')
  else if (f === 3) affixes.push('hard_hay')
  else if (f === 4) affixes.push('rolling_hay')
  else if (f === 5) affixes.push('boss_shell', 'decoys')
  else if (f === 6) affixes.push('regrow')
  else if (f === 7) affixes.push('moving_needle')
  else if (f === 8) affixes.push('rolling_hay', 'fake_needles')
  else if (f === 9) affixes.push('moving_needle', 'regrow')
  else if (f === 10) affixes.push('blink_needle', 'rolling_hay', 'boss_shell')
  else if (f === 15) affixes.push('dual_needle', 'moving_needle', 'boss_shell')
  else if (f > 10) {
    const pool: RogueAffixId[] = ['hard_hay', 'rolling_hay', 'regrow', 'moving_needle', 'fake_needles', 'blink_needle', 'decoys']
    const count = f >= 16 ? 3 : 2
    if (isBoss) {
      affixes.push('boss_shell')
      if (f >= 15) affixes.push('dual_needle')
    }
    while (affixes.length < count + (isBoss ? 1 : 0) && pool.length > 0) {
      const idx = rng.int(0, pool.length - 1)
      const a = pool.splice(idx, 1)[0]
      if (affixes.indexOf(a) < 0) affixes.push(a)
    }
  }

  const has = (a: RogueAffixId) => affixes.indexOf(a) >= 0
  const over15Mul = f > 15 ? Math.pow(1.10, f - 15) : 1.0
  const hardMul = (has('hard_hay') ? 1.45 + Math.min(0.6, f * 0.03) : 1.0) * over15Mul
  const decoyCount = has('decoys') ? Math.min(8, 3 + Math.floor(f / 2)) : 0
  const fakeNeedleCount = has('fake_needles') ? Math.min(3, 1 + Math.floor(f / 5)) : 0
  const rollingInterval = has('rolling_hay') ? Math.max(4.5, 9.5 - f * 0.25) : 0
  const regrowInterval = has('regrow') ? Math.max(5.5, 10.5 - f * 0.2) : 0
  const needleSpeed = has('moving_needle') ? Math.min(1.85, 0.8 + Math.max(0, f - 7) * 0.07) : 0
  const maxBlinks = has('blink_needle') ? 2 : 0
  const bossShellMax = has('boss_shell') ? Math.round((120 + f * 35) * over15Mul) : 0
  const needlesRequired = has('dual_needle') ? 2 : 1

  const fixedCrates = [20, 30, 40]
  const totalExtra = Math.max(0, extraCrates) + Math.min(3, Math.floor(f / 4))
  for (let i = 0; i < totalExtra; i++) fixedCrates.push(25 + i * 10)

  const level: LevelConfig = {
    id: `rogue_f${f}`,
    venue,
    rogue: true,
    rogueFloor: f,
    rogueHardMul: hardMul,
    targetU,
    displayTotal,
    timeSec: Math.round(baseTime + bonusTimeSec),
    timers: timers + (extraCrates >= 3 ? 1 : 0),
    hourglassSec: 20,
    randomHourglassCap: 2,
    area,
    hmax,
    ramp,
    cornerRadius,
    needleZone,
    spawn,
    fixed: fixedCrates,
    tip: isBoss
      ? `第 ${f} 层 Boss 关！破除障碍找回金针，过关享 2 连抽奖励！`
      : affixes.length
      ? `第 ${f} 层词缀：${affixes.map(a => ROGUE_AFFIX_META[a].name).join(' · ')}`
      : `第 ${f} 层：用你的肉鸽流派迅速清草找针！`,
  }

  return {
    floor: f,
    isBoss,
    title: isBoss ? `第 ${f} 层 · Boss 关` : `第 ${f} 层`,
    affixes,
    level,
    hardMul,
    decoyCount,
    fakeNeedleCount,
    rollingInterval,
    regrowInterval,
    needleSpeed,
    maxBlinks,
    bossShellMax,
    needlesRequired,
  }
}

// ==================== Dynamic Floor Runtime Entities ====================

export interface LaserBurnMark {
  id: number
  x: number
  y: number
  z: number
  radius: number
  powerU: number
  delay: number
  timer: number
  evo: boolean
  wideWave: boolean
}

export interface RollingHayBall {
  id: number
  x: number
  y: number
  z: number
  vx: number
  vz: number
  r: number
  hp: number
  maxHp: number
  age: number
  depositT: number
}

export interface ScorchZone {
  x: number
  z: number
  r: number
  left: number
}

export interface PlasmaStasisField {
  id: number
  x: number
  y: number
  z: number
  r: number
  left: number
  tickT: number
}

export interface RogueFakeNeedle {
  id: string
  x: number
  y: number
  z: number
  cell: [number, number, number]
  state: 'buried' | 'exposed' | 'broken'
}

export interface RogueDecoy {
  id: string
  x: number
  y: number
  z: number
  cell: [number, number, number]
  state: 'buried' | 'exposed' | 'cleared'
}

export interface DelayedBlast {
  x: number
  y: number
  z: number
  r: number
  powerU: number
  timer: number
  kind: 'fusion' | 'chain'
}

export interface RogueFloorRuntimeSnapshot {
  needlesReturned: number
  bossShellHp: number
  blinkCount: number
  blinkExposeT: number
  needleDirX: number
  needleDirZ: number
  needleSteerT: number
  trailT: number
  rollingT: number
  regrowT: number
  nextId: number
  lastRefundPct: number
  weaponCd: number
  swingCount: number
  shotCount: number
  magnetPulseT: number
  beastCharge: number
  chainCharge: number
  fakeNeedles: RogueFakeNeedle[]
  decoys: RogueDecoy[]
  laserMarks: LaserBurnMark[]
  rollingHay: RollingHayBall[]
  scorchZones: ScorchZone[]
  plasmaFields: PlasmaStasisField[]
  delayedBlasts: DelayedBlast[]
}

export class RogueFloorRuntime {
  needlesReturned = 0
  bossShellHp = 0
  blinkCount = 0
  blinkExposeT = 0
  needleDirX = 1
  needleDirZ = 0
  needleSteerT = 0
  trailT = 0
  rollingT = 4.0
  regrowT = 6.0
  nextId = 1
  lastRefundPct = 0

  // Weapon & Skill runtime accumulators
  weaponCd = 0
  swingCount = 0
  shotCount = 0
  magnetPulseT = 2.0
  beastCharge = 0
  chainCharge = 0
  activeBeam: {
    ox: number; oy: number; oz: number
    tx: number; ty: number; tz: number
    evo: boolean; ttl: number
    dualTarget?: { x: number; y: number; z: number }
    sideTargets?: { x: number; y: number; z: number }[]
  } | null = null

  fakeNeedles: RogueFakeNeedle[] = []
  decoys: RogueDecoy[] = []
  laserMarks: LaserBurnMark[] = []
  rollingHay: RollingHayBall[] = []
  scorchZones: ScorchZone[] = []
  plasmaFields: PlasmaStasisField[] = []
  delayedBlasts: DelayedBlast[] = []

  private readonly rng: RNG
  private readonly regrowCursor = { idx: 0 }

  constructor(
    readonly spec: RogueFloorSpec,
    readonly build: RogueBuild,
    seed: number,
  ) {
    this.rng = new RNG(deriveSeed(seed || 1, `rogue_rt_${spec.floor}`))
    this.bossShellHp = spec.bossShellMax
    const ang = this.rng.float() * Math.PI * 2
    this.needleDirX = Math.cos(ang)
    this.needleDirZ = Math.sin(ang)
  }

  hasAffix(a: RogueAffixId): boolean {
    return this.spec.affixes.indexOf(a) >= 0
  }

  placeHazards(session: GameSession) {
    const g = session.grid
    const cands: [number, number, number][] = []
    for (let k = 2; k <= g.nz - 3; k++) {
      for (let i = 2; i <= g.nx - 3; i++) {
        const h = g.colH[i + g.nx * k] || 0
        if (h * g.cs >= 1.1 && g.get(i, 1, k) > 0) cands.push([i, k, h])
      }
    }
    const far = (x: number, z: number, minD: number) => {
      const d2 = minD * minD
      if ((session.needle.x - x) ** 2 + (session.needle.z - z) ** 2 < d2) return false
      for (const f of this.fakeNeedles) if ((f.x - x) ** 2 + (f.z - z) ** 2 < d2) return false
      for (const d of this.decoys) if ((d.x - x) ** 2 + (d.z - z) ** 2 < d2) return false
      return true
    }

    this.fakeNeedles = []
    let tries = 0
    while (this.fakeNeedles.length < this.spec.fakeNeedleCount && tries < 2000 && cands.length > 0) {
      tries++
      const c = cands[this.rng.int(0, cands.length - 1)]
      const [x, , z] = g.center(c[0], 0, c[2])
      const y = this.rng.range(0.3, Math.max(0.36, Math.min(1.6, c[2] * g.cs * 0.45)))
      if (far(x, z, 3.0)) {
        const [ci, cj, ck] = g.cellOf(x, y, z)
        this.fakeNeedles.push({ id: `FN${this.fakeNeedles.length + 1}`, x, y, z, cell: [ci, cj, ck], state: 'buried' })
      }
    }

    this.decoys = []
    tries = 0
    while (this.decoys.length < this.spec.decoyCount && tries < 2000 && cands.length > 0) {
      tries++
      const c = cands[this.rng.int(0, cands.length - 1)]
      const [x, , z] = g.center(c[0], 0, c[2])
      const y = this.rng.range(0.3, Math.max(0.36, Math.min(1.5, c[2] * g.cs * 0.42)))
      if (far(x, z, 2.4)) {
        const [ci, cj, ck] = g.cellOf(x, y, z)
        this.decoys.push({ id: `RD${this.decoys.length + 1}`, x, y, z, cell: [ci, cj, ck], state: 'buried' })
      }
    }
  }

  addLaserMark(
    x: number, y: number, z: number,
    radius: number, powerU: number, delaySec: number, focusMul: number,
    evo: boolean, wideWave: boolean, maxMarks: number, dt: number,
  ) {
    // If hitting near an existing thermal mark, accelerate its burn countdown!
    for (const m of this.laserMarks) {
      const dx = m.x - x, dy = m.y - y, dz = m.z - z
      if (dx * dx + dy * dy + dz * dz <= 0.36) {
        m.timer = Math.max(0.05, m.timer - dt * Math.max(0, focusMul - 1))
        m.radius = Math.max(m.radius, radius)
        return
      }
    }
    if (this.laserMarks.length >= maxMarks) return
    this.laserMarks.push({
      id: this.nextId++,
      x, y, z,
      radius,
      powerU,
      delay: delaySec,
      timer: delaySec,
      evo,
      wideWave,
    })
  }

  addScorchZone(x: number, z: number, r: number, dur: number) {
    if (dur <= 0) return
    for (const s of this.scorchZones) {
      if ((s.x - x) ** 2 + (s.z - z) ** 2 <= (s.r * 0.7) ** 2) {
        s.left = Math.max(s.left, dur)
        s.r = Math.max(s.r, r)
        return
      }
    }
    if (this.scorchZones.length >= 28) this.scorchZones.shift()
    this.scorchZones.push({ x, z, r, left: dur })
  }

  addPlasmaField(x: number, y: number, z: number, r: number, dur = 3.0) {
    if (this.plasmaFields.length >= 4) this.plasmaFields.shift()
    this.plasmaFields.push({ id: this.nextId++, x, y, z, r, left: dur, tickT: 0 })
  }

  addDelayedBlast(x: number, y: number, z: number, r: number, powerU: number, delay: number, kind: 'fusion' | 'chain') {
    if (this.delayedBlasts.length >= 18) return
    this.delayedBlasts.push({ x, y, z, r, powerU, timer: delay, kind })
  }

  damageBossShell(amount: number, emit: (e: any) => void): boolean {
    if (this.bossShellHp <= 0) return true
    this.bossShellHp = Math.max(0, this.bossShellHp - amount)
    if (this.bossShellHp <= 0) {
      emit({ type: 'BossShellBroken' })
      return true
    }
    return false
  }

  damageRollingHayNear(
    x: number, z: number, r: number, dmg: number,
    session: GameSession, stats: RogueComputedStats, emit: (e: any) => void,
  ): number {
    let killed = 0
    for (let i = this.rollingHay.length - 1; i >= 0; i--) {
      const b = this.rollingHay[i]
      const rr = r + b.r
      if ((b.x - x) ** 2 + (b.z - z) ** 2 <= rr * rr) {
        b.hp -= dmg
        if (b.hp <= 0) {
          this.rollingHay.splice(i, 1)
          killed++
          const coins = Math.round(12 * stats.coinMul)
          session.eco.credit(coins)
          if (stats.timeLv >= 3) session.addTime(2, 'hourglass')
          if (stats.chainBoomLv > 0) {
            const cR = 1.4 + stats.chainBoomLv * 0.22
            this.addDelayedBlast(b.x, b.y + 0.3, b.z, cR, 85 + stats.chainBoomLv * 20, 0.08, 'chain')
          }
          emit({ type: 'RollingHayDestroyed', x: b.x, y: b.y + 0.3, z: b.z, coins })
        }
      }
    }
    return killed
  }

  private isNeedleAnchored(session: GameSession, stats: RogueComputedStats): boolean {
    const n = session.needle
    const p = session.player
    if (stats.anchorRange > 0) {
      const d = Math.hypot(n.x - p.x, n.z - p.z)
      if (d <= stats.anchorRange) return true
    }
    for (const pf of this.plasmaFields) {
      if (Math.hypot(n.x - pf.x, n.z - pf.z) <= pf.r + 0.8) return true
    }
    return false
  }

  private needleSlowFactor(session: GameSession, stats: RogueComputedStats): number {
    let mul = stats.globalHazardSlowMul
    if (stats.detectorLv >= 6) mul *= 0.50
    else if (stats.detectorLv >= 5) mul *= 0.65
    if (stats.anchorRange > 0) {
      const d = Math.hypot(session.needle.x - session.player.x, session.needle.z - session.player.z)
      if (d <= stats.anchorRange) mul *= stats.anchorSlowMul
    }
    for (const pf of this.plasmaFields) {
      if (Math.hypot(session.needle.x - pf.x, session.needle.z - pf.z) <= pf.r + 0.8) mul *= 0.12
    }
    // Vacuum Lv6 pulls & slows moving needle while firing
    if (stats.weaponDef.id === 'RW_VACUUM' && stats.weaponLv >= 6 && session.tools.firing) {
      const d = Math.hypot(session.needle.x - session.player.x, session.needle.z - session.player.z)
      if (d <= stats.weaponDef.baseRange * stats.rangeMul) mul *= 0.35
    }
    return Math.max(0.08, mul)
  }

  update(dt: number, session: GameSession, stats: RogueComputedStats, emit: (e: any) => void) {
    if (this.weaponCd > 0) this.weaponCd = Math.max(0, this.weaponCd - dt)
    if (this.activeBeam) {
      this.activeBeam.ttl -= dt
      if (this.activeBeam.ttl <= 0) this.activeBeam = null
    }

    const g = session.grid
    const dmax = HAY_CFG.densityMax

    // 1. Update Scorch Zones (block regrowth & damage rolling hay)
    for (let i = this.scorchZones.length - 1; i >= 0; i--) {
      const sz = this.scorchZones[i]
      sz.left -= dt
      if (sz.left <= 0) {
        this.scorchZones.splice(i, 1)
        continue
      }
      if (this.rollingHay.length > 0) {
        this.damageRollingHayNear(sz.x, sz.z, sz.r, 28 * dt, session, stats, emit)
      }
    }

    // 2. Update Laser Delayed Thermal Burn Marks (1-3s delay -> explosive melt!)
    for (let i = this.laserMarks.length - 1; i >= 0; i--) {
      const m = this.laserMarks[i]
      m.timer -= dt
      if (m.timer <= 0) {
        this.laserMarks.splice(i, 1)
        const ticks = Math.max(12, Math.round(m.powerU * dmax))
        const res = session.clear(m.x, m.y, m.z, m.radius, ticks, undefined, 'fire', 0, 1, 0)
        if (m.wideWave) {
          session.clear(m.x, m.y + 0.35, m.z, m.radius * 1.35, Math.round(ticks * 0.45), undefined, 'fire', 0, 1, 0)
        }
        if (m.evo) {
          session.clear(m.x, m.y, m.z, m.radius * 1.65, Math.round(ticks * 0.65), undefined, 'blast', 0, 1, 0)
        }
        if (stats.scorchSec > 0) this.addScorchZone(m.x, m.z, m.radius * 1.1, stats.scorchSec)
        this.damageRollingHayNear(m.x, m.z, m.radius * 1.3, 60, session, stats, emit)
        if (this.bossShellHp > 0 && Math.hypot(m.x - session.needle.x, m.z - session.needle.z) <= m.radius + 1.1) {
          this.damageBossShell(38 * stats.hardHayMul, emit)
        }
        emit({ type: 'LaserBurnDetonate', x: m.x, y: m.y, z: m.z, r: m.radius, evo: m.evo, removed: res.removed })
      }
    }

    // 3. Update Delayed Fusion / Chain Blasts
    for (let i = this.delayedBlasts.length - 1; i >= 0; i--) {
      const db = this.delayedBlasts[i]
      db.timer -= dt
      if (db.timer <= 0) {
        this.delayedBlasts.splice(i, 1)
        session.clear(db.x, db.y, db.z, db.r, Math.round(db.powerU * dmax), undefined, 'blast', 0, 1, 0)
        this.damageRollingHayNear(db.x, db.z, db.r * 1.2, 55, session, stats, emit)
        emit({ type: 'RogueBlast', kind: db.kind, x: db.x, y: db.y, z: db.z, r: db.r })
      }
    }

    // 4. Update Plasma Stasis Fields (EVO RW_PLASMA)
    for (let i = this.plasmaFields.length - 1; i >= 0; i--) {
      const pf = this.plasmaFields[i]
      pf.left -= dt
      pf.tickT -= dt
      if (pf.left <= 0) {
        this.plasmaFields.splice(i, 1)
        continue
      }
      if (pf.tickT <= 0) {
        pf.tickT = 0.35
        session.clear(pf.x, pf.y, pf.z, pf.r, Math.round(28 * stats.rateMul * dmax), undefined, 'fire', 0, 1, 0)
        this.damageRollingHayNear(pf.x, pf.z, pf.r, 35, session, stats, emit)
      }
    }

    // 5. Rolling Hay Balls (草会移动)
    if (this.spec.rollingInterval > 0) {
      this.rollingT -= dt
      if (this.rollingT <= 0) {
        this.rollingT = this.spec.rollingInterval
        if (this.rollingHay.length < 4) {
          const ar = this.spec.level.area
          const side = this.rng.int(0, 3)
          let rx = 0, rz = 0, tx = session.player.x, tz = session.player.z
          if (side === 0) { rx = ar.x0; rz = this.rng.range(ar.z0, ar.z1) }
          else if (side === 1) { rx = ar.x1; rz = this.rng.range(ar.z0, ar.z1) }
          else if (side === 2) { rx = this.rng.range(ar.x0, ar.x1); rz = ar.z0 }
          else { rx = this.rng.range(ar.x0, ar.x1); rz = ar.z1 }
          const hl = Math.hypot(tx - rx, tz - rz) || 1
          const spd = (2.1 + Math.min(1.4, this.spec.floor * 0.08)) * stats.globalHazardSlowMul
          const hp = Math.round(40 + this.spec.floor * 10)
          this.rollingHay.push({
            id: this.nextId++,
            x: rx, y: 0.55, z: rz,
            vx: ((tx - rx) / hl) * spd,
            vz: ((tz - rz) / hl) * spd,
            r: 0.72,
            hp, maxHp: hp,
            age: 0,
            depositT: 0.45,
          })
        }
      }
      const ar = this.spec.level.area
      for (let i = this.rollingHay.length - 1; i >= 0; i--) {
        const b = this.rollingHay[i]
        b.age += dt
        b.x += b.vx * dt
        b.z += b.vz * dt
        b.y = g.supportY(b.x, b.y + 0.6, b.z) + 0.45
        b.depositT -= dt
        if (b.depositT <= 0) {
          b.depositT = 0.55
          // Deposit a light layer of hay behind the rolling ball (strictly capped!)
          const blocked = this.scorchZones.some(s => (s.x - b.x) ** 2 + (s.z - b.z) ** 2 <= s.r * s.r)
          if (!blocked) {
            const [ci, , ck] = g.cellOf(b.x, 0, b.z)
            if (ci >= 1 && ci < g.nx - 1 && ck >= 1 && ck < g.nz - 1) {
              const cur = g.get(ci, 0, ck)
              const cap = Math.floor(dmax * 0.65)
              if (cur < cap) {
                const next = Math.min(cap, cur + 5)
                g.D[g.idx(ci, 0, ck)] = next
                g.remaining += next - cur
                if (g.colH[ci + g.nx * ck] < 1) g.colH[ci + g.nx * ck] = 1
                g.markDirtyCell(ci, 0, ck)
              }
            }
          }
        }
        // Player Aura or Sprint Lv3 Bulldozer destroys nearby rolling hay
        const dPlayer = Math.hypot(b.x - session.player.x, b.z - session.player.z)
        if (stats.auraRadius > 0 && dPlayer <= stats.auraRadius + b.r) {
          b.hp -= (35 + stats.auraLv * 14) * dt
        }
        if (stats.sprintLv >= 3 && session.player.charging && dPlayer <= 1.65) {
          b.hp -= 120 * dt
        }
        if (b.hp <= 0) {
          this.rollingHay.splice(i, 1)
          const coins = Math.round(12 * stats.coinMul)
          session.eco.credit(coins)
          if (stats.timeLv >= 3) session.addTime(2, 'hourglass')
          emit({ type: 'RollingHayDestroyed', x: b.x, y: b.y, z: b.z, coins })
          continue
        }
        if (b.age > 16 || b.x < ar.x0 - 3 || b.x > ar.x1 + 3 || b.z < ar.z0 - 3 || b.z > ar.z1 + 3) {
          this.rollingHay.splice(i, 1)
        }
      }
    }

    // 6. Hay Regrowth (草会再生 - strictly capped at 45% original height, blocked by scorchZones)
    if (this.spec.regrowInterval > 0) {
      this.regrowT -= dt
      if (this.regrowT <= 0) {
        this.regrowT = this.spec.regrowInterval
        const n = session.needle
        let regrown = 0
        for (let step = 0; step < 32 && regrown < 10; step++) {
          const idx = (this.regrowCursor.idx++) % (g.nx * g.nz)
          const ci = idx % g.nx
          const ck = Math.floor(idx / g.nx)
          if (ci < 2 || ci >= g.nx - 2 || ck < 2 || ck >= g.nz - 2) continue
          const [wx, , wz] = g.center(ci, 0, ck)
          if (Math.hypot(wx - n.x, wz - n.z) < 1.8) continue
          if (this.scorchZones.some(s => (s.x - wx) ** 2 + (s.z - wz) ** 2 <= s.r * s.r)) continue
          const h = g.colH[idx] || 0
          if (h === 0) {
            // Only regrow along active borders where at least one neighbor still has hay
            const hasNeighbor =
              (g.colH[(ci + 1) + g.nx * ck] || 0) > 1 ||
              (g.colH[(ci - 1) + g.nx * ck] || 0) > 1 ||
              (g.colH[ci + g.nx * (ck + 1)] || 0) > 1 ||
              (g.colH[ci + g.nx * (ck - 1)] || 0) > 1
            if (hasNeighbor) {
              const add = Math.floor(dmax * 0.45)
              const cur = g.D[g.idx(ci, 0, ck)]
              if (cur < add) {
                g.D[g.idx(ci, 0, ck)] = add
                g.remaining += add - cur
                if (g.colH[idx] < 1) g.colH[idx] = 1
                g.markDirtyCell(ci, 0, ck)
                regrown++
              }
            }
          }
        }
      }
    }

    // 7. Moving Needle & Blinking Needle (针会移动 / 受惊瞬移)
    const n = session.needle
    if (n.state === 'buried' || n.state === 'exposed') {
      if (this.spec.needleSpeed > 0) {
        const spd = this.spec.needleSpeed * this.needleSlowFactor(session, stats)
        this.needleSteerT -= dt
        if (this.needleSteerT <= 0) {
          this.needleSteerT = 1.6
          // Gently steer away from player while staying inside needleZone!
          const awayX = n.x - session.player.x
          const awayZ = n.z - session.player.z
          const al = Math.hypot(awayX, awayZ) || 1
          const jitter = (this.rng.float() - 0.5) * 1.4
          const ang = Math.atan2(awayZ / al, awayX / al) + jitter
          this.needleDirX = Math.cos(ang)
          this.needleDirZ = Math.sin(ang)
        }
        const nz = this.spec.level.needleZone
        let nx = n.x + this.needleDirX * spd * dt
        let nzPos = n.z + this.needleDirZ * spd * dt
        if (nx < nz.x0) { nx = nz.x0; this.needleDirX = Math.abs(this.needleDirX) }
        else if (nx > nz.x1) { nx = nz.x1; this.needleDirX = -Math.abs(this.needleDirX) }
        if (nzPos < nz.z0) { nzPos = nz.z0; this.needleDirZ = Math.abs(this.needleDirZ) }
        else if (nzPos > nz.z1) { nzPos = nz.z1; this.needleDirZ = -Math.abs(this.needleDirZ) }
        // Vacuum Lv6 pulls needle toward player when firing!
        if (stats.weaponDef.id === 'RW_VACUUM' && stats.weaponLv >= 6 && session.tools.firing) {
          const pdx = session.player.x - nx, pdz = session.player.z - nzPos
          const pd = Math.hypot(pdx, pdz)
          if (pd > 1.2 && pd <= stats.weaponDef.baseRange * stats.rangeMul) {
            const pull = 1.6 * dt
            nx += (pdx / pd) * pull
            nzPos += (pdz / pd) * pull
          }
        }
        n.x = nx
        n.z = nzPos
        this.trailT -= dt
        if (this.trailT <= 0) {
          this.trailT = 0.45
          emit({ type: 'NeedleTrail', x: n.x, y: n.y + 0.15, z: n.z })
        }
      }

      if (this.spec.maxBlinks > 0 && n.state === 'exposed' && this.blinkCount < this.spec.maxBlinks) {
        if (!this.isNeedleAnchored(session, stats)) {
          this.blinkExposeT += dt
          if (this.blinkExposeT >= 5.0) {
            this.blinkExposeT = 0
            this.blinkCount++
            const nz = this.spec.level.needleZone
            let bestX = n.x, bestZ = n.z
            for (let t = 0; t < 24; t++) {
              const tx = this.rng.range(nz.x0, nz.x1)
              const tz = this.rng.range(nz.z0, nz.z1)
              if (Math.hypot(tx - n.x, tz - n.z) >= 4.5) {
                const [ci, , ck] = g.cellOf(tx, 0, tz)
                if ((g.colH[ci + g.nx * ck] || 0) >= 1) { bestX = tx; bestZ = tz; break }
              }
            }
            const oldX = n.x, oldY = n.y, oldZ = n.z
            n.x = bestX; n.z = bestZ
            n.state = 'buried'
            emit({
              type: 'NeedleBlinked',
              fromX: oldX, fromY: oldY, fromZ: oldZ,
              x: n.x, y: n.y, z: n.z,
              leftBlinks: this.spec.maxBlinks - this.blinkCount,
            })
          }
        }
      }
    }

    // 8. Fake Needles & Decoys Exposure / Shatter on Touch
    const p = session.player
    for (const fn of this.fakeNeedles) {
      if (fn.state === 'buried') {
        const [ci, cj, ck] = fn.cell
        if (g.get(ci, cj, ck) + g.get(ci, Math.min(g.ny - 1, cj + 1), ck) <= 4) {
          fn.state = 'exposed'
        }
      }
      if (fn.state === 'exposed' && Math.hypot(p.x - fn.x, p.z - fn.z) <= 1.7) {
        fn.state = 'broken'
        const coins = Math.round(10 * stats.coinMul)
        session.eco.credit(coins)
        emit({ type: 'FakeNeedleBroken', x: fn.x, y: fn.y, z: fn.z, coins })
      }
    }
    for (const dec of this.decoys) {
      if (dec.state === 'buried') {
        const [ci, cj, ck] = dec.cell
        if (g.get(ci, cj, ck) + g.get(ci, Math.min(g.ny - 1, cj + 1), ck) <= 4) {
          dec.state = 'exposed'
        }
      }
      if (dec.state === 'exposed' && Math.hypot(p.x - dec.x, p.z - dec.z) <= 1.6) {
        dec.state = 'cleared'
        const coins = Math.round(8 * stats.coinMul)
        session.eco.credit(coins)
        if (stats.timeLv >= 3) session.addTime(2, 'hourglass')
        if (stats.chainBoomLv > 0) {
          this.addDelayedBlast(dec.x, dec.y + 0.2, dec.z, 1.4 + stats.chainBoomLv * 0.2, 75, 0.05, 'chain')
        }
        emit({ type: 'DecoyBlasted', name: '生锈废铁', coins, r: 1.2, x: dec.x, y: dec.y, z: dec.z })
      }
    }

    // 9. RS_MAGNET Periodic Electromagnetic Pulse (slows needle & clears hay)
    if (stats.magnetLv > 0) {
      this.magnetPulseT -= dt
      if (this.magnetPulseT <= 0) {
        this.magnetPulseT = Math.max(2.0, 4.8 - stats.magnetLv * 0.45)
        const px = p.x + Math.sin((p.yaw * Math.PI) / 180) * 3.0
        const pz = p.z + Math.cos((p.yaw * Math.PI) / 180) * 3.0
        const py = g.supportY(px, p.y + 1.0, pz)
        const r = (1.5 + stats.magnetLv * 0.25) * (stats.magnetLv >= 6 ? 1.4 : 1.0)
        session.clear(px, py + 0.5, pz, r, Math.round((35 + stats.magnetLv * 14) * dmax), undefined, 'fire', 0, 1, 0)
        this.damageRollingHayNear(px, pz, r * 1.3, 45, session, stats, emit)
        if (stats.magnetLv >= 6) this.blinkExposeT = Math.max(0, this.blinkExposeT - 2.5)
        emit({ type: 'MagnetPulse', x: px, y: py + 0.3, z: pz, r })
      }
    }

    // 10. RB_TIME 10%-clear Time Refund
    if (stats.timeRefundPer10Pct > 0 && session.timeLeft() !== null && g.initialTicks > 0) {
      const pct = Math.floor(((session.stats.removedTicks || 0) / g.initialTicks) * 10)
      if (pct > this.lastRefundPct) {
        const steps = pct - this.lastRefundPct
        this.lastRefundPct = pct
        const add = Math.round(steps * stats.timeRefundPer10Pct)
        if (add > 0) {
          session.addTime(add, 'hourglass')
        }
      }
    }
  }

  detectorSignal(px: number, py: number, pz: number, yawDeg: number, needle: { x: number; y: number; z: number; state: string }, stats: RogueComputedStats): (DetectorSignal & { arrow?: string }) | null {
    if (stats.detectorLv <= 0) return null
    const needleActive = needle.state === 'buried' || needle.state === 'exposed'
    const nd = needleActive ? Math.hypot(needle.x - px, needle.y - (py + 1.0), needle.z - pz) : Infinity
    const filtered = stats.detectorLv >= 3

    let targetX = needle.x, targetZ = needle.z, bestD = nd, kind: DetectorSignal['kind'] = 'needle'
    if (!filtered) {
      for (const f of this.fakeNeedles) {
        if (f.state === 'broken') continue
        const d = Math.hypot(f.x - px, f.y - (py + 1.0), f.z - pz)
        if (d < bestD) { bestD = d; targetX = f.x; targetZ = f.z; kind = 'mixed' }
      }
      for (const dec of this.decoys) {
        if (dec.state === 'cleared') continue
        const d = Math.hypot(dec.x - px, dec.y - (py + 1.0), dec.z - pz)
        if (d < bestD) { bestD = d; targetX = dec.x; targetZ = dec.z; kind = 'mixed' }
      }
    }
    if (!Number.isFinite(bestD)) return null
    const scale = stats.detectorLv >= 2 ? 1.25 : 1.0
    const band = bestD <= 3.0 * scale ? 4 : bestD <= 6.5 * scale ? 3 : bestD <= 12.0 * scale ? 2 : 1

    let arrow: string | undefined
    if (stats.detectorLv >= 4 && needleActive) {
      const fx = Math.sin((yawDeg * Math.PI) / 180)
      const fz = Math.cos((yawDeg * Math.PI) / 180)
      const rx = fz, rz = -fx
      const dx = targetX - px, dz = targetZ - pz
      const fwd = dx * fx + dz * fz
      const right = dx * rx + dz * rz
      const ang = Math.atan2(right, fwd) // 0 = front, +PI/2 = right, +-PI = back
      const deg = (ang * 180) / Math.PI
      if (deg >= -22.5 && deg < 22.5) arrow = '↑ 前方'
      else if (deg >= 22.5 && deg < 67.5) arrow = '↗ 右前'
      else if (deg >= 67.5 && deg < 112.5) arrow = '→ 右侧'
      else if (deg >= 112.5 && deg < 157.5) arrow = '↘ 右后'
      else if (deg >= -67.5 && deg < -22.5) arrow = '↖ 左前'
      else if (deg >= -112.5 && deg < -67.5) arrow = '← 左侧'
      else if (deg >= -157.5 && deg < -112.5) arrow = '↙ 左后'
      else arrow = '↓ 身后'
    }

    const label = filtered
      ? (arrow ? `金针 ${arrow}` : '声呐锁定金针')
      : '金属信号'
    return { band, dist: bestD, kind, label, filtered, arrow }
  }

  snapshot(): RogueFloorRuntimeSnapshot {
    return {
      needlesReturned: this.needlesReturned,
      bossShellHp: this.bossShellHp,
      blinkCount: this.blinkCount,
      blinkExposeT: this.blinkExposeT,
      needleDirX: this.needleDirX,
      needleDirZ: this.needleDirZ,
      needleSteerT: this.needleSteerT,
      trailT: this.trailT,
      rollingT: this.rollingT,
      regrowT: this.regrowT,
      nextId: this.nextId,
      lastRefundPct: this.lastRefundPct,
      weaponCd: this.weaponCd,
      swingCount: this.swingCount,
      shotCount: this.shotCount,
      magnetPulseT: this.magnetPulseT,
      beastCharge: this.beastCharge,
      chainCharge: this.chainCharge,
      fakeNeedles: this.fakeNeedles.map(f => ({ ...f, cell: [...f.cell] as [number, number, number] })),
      decoys: this.decoys.map(d => ({ ...d, cell: [...d.cell] as [number, number, number] })),
      laserMarks: this.laserMarks.map(m => ({ ...m })),
      rollingHay: this.rollingHay.map(b => ({ ...b })),
      scorchZones: this.scorchZones.map(s => ({ ...s })),
      plasmaFields: this.plasmaFields.map(p => ({ ...p })),
      delayedBlasts: this.delayedBlasts.map(d => ({ ...d })),
    }
  }

  restore(snap?: Partial<RogueFloorRuntimeSnapshot> | null) {
    if (!snap || typeof snap !== 'object') return
    this.needlesReturned = Math.max(0, Math.floor(Number(snap.needlesReturned) || 0))
    this.bossShellHp = Math.max(0, Number(snap.bossShellHp) || 0)
    this.blinkCount = Math.max(0, Math.floor(Number(snap.blinkCount) || 0))
    this.blinkExposeT = Math.max(0, Number(snap.blinkExposeT) || 0)
    this.needleDirX = Number(snap.needleDirX) || 1
    this.needleDirZ = Number(snap.needleDirZ) || 0
    this.needleSteerT = Number(snap.needleSteerT) || 0
    this.trailT = Number(snap.trailT) || 0
    this.rollingT = Number(snap.rollingT) || 4
    this.regrowT = Number(snap.regrowT) || 6
    this.nextId = Math.max(1, Math.floor(Number(snap.nextId) || 1))
    this.lastRefundPct = Math.max(0, Math.floor(Number(snap.lastRefundPct) || 0))
    this.weaponCd = Math.max(0, Number(snap.weaponCd) || 0)
    this.swingCount = Math.max(0, Math.floor(Number(snap.swingCount) || 0))
    this.shotCount = Math.max(0, Math.floor(Number(snap.shotCount) || 0))
    this.magnetPulseT = Math.max(0, Number(snap.magnetPulseT) || 2)
    this.beastCharge = Math.max(0, Number(snap.beastCharge) || 0)
    this.chainCharge = Math.max(0, Number(snap.chainCharge) || 0)
    this.fakeNeedles = Array.isArray(snap.fakeNeedles) ? snap.fakeNeedles.map(f => ({ ...f, cell: [...f.cell] as [number, number, number] })) : []
    this.decoys = Array.isArray(snap.decoys) ? snap.decoys.map(d => ({ ...d, cell: [...d.cell] as [number, number, number] })) : []
    this.laserMarks = Array.isArray(snap.laserMarks) ? snap.laserMarks.map(m => ({ ...m })) : []
    this.rollingHay = Array.isArray(snap.rollingHay) ? snap.rollingHay.map(b => ({ ...b })) : []
    this.scorchZones = Array.isArray(snap.scorchZones) ? snap.scorchZones.map(s => ({ ...s })) : []
    this.plasmaFields = Array.isArray(snap.plasmaFields) ? snap.plasmaFields.map(p => ({ ...p })) : []
    this.delayedBlasts = Array.isArray(snap.delayedBlasts) ? snap.delayedBlasts.map(d => ({ ...d })) : []
  }
}

// ==================== Persistent Multi-Floor Tower Run ====================

export interface RogueTowerRunSnapshot {
  seed: number
  floor: number
  clearedFloors: number
  totalMs: number
  coins: number
  reviveUsed: boolean
  /** Time-up extensions used this run (cap: ROGUE_REVIVE_LIMIT). */
  revivesUsed?: number
  doubleUsed: boolean
  draftSeq: number
  build: RogueBuildSnapshot
  pendingDraft: RogueDraftState | null
  adRewards: DurableAdState
  stage: any | null
}

export class RogueTowerRun {
  seed: number
  floor = 1
  clearedFloors = 0
  totalMs = 0
  coins = 0
  /** Old-save compatibility only (≤1.0.11); 1.0.12+ counts `revivesUsed`. Boss 三选二 is gone. */
  reviveUsed = false
  doubleUsed = false
  /** Time-up extensions used this run (ROGUE_REVIVE_LIMIT per run). */
  revivesUsed = 0
  draftSeq = 1
  build: RogueBuild
  pendingDraft: RogueDraftState | null = null
  adRewards: DurableAdState = { grantedAdIds: [] }
  stageSnapshot: any | null = null

  constructor(seed: number) {
    this.seed = seed || 1
    this.build = new RogueBuild()
    this.coins = ROGUE_START_COINS
  }

  startOpeningDraft(): RogueDraftState {
    const s = deriveSeed(this.seed, `draft_${this.draftSeq++}`)
    this.pendingDraft = {
      phase: 'opening_weapon',
      floor: 1,
      drawsLeft: 2,
      picksRemaining: 1,
      isBossReward: false,
      options: this.build.makeWeaponPickOptions(s),
      rerollsUsed: 0,
      doubleUsedThisDraft: false,
    }
    return this.pendingDraft
  }

  /**
   * False when a reroll could only bring back the same cards: a floor-clear pool of ≤3 cards
   * (late game; the infinite-breakthrough filler is fixed) or an old-save 新武器 draw with ≤3 weapons left.
   */
  draftRerollUseful(): boolean {
    const d = this.pendingDraft
    if (!d) return false
    if (d.phase === 'weapon_unlock') return this.build.unownedWeapons().length > 3
    if (d.phase === 'floor_clear') return this.build.growthPool(d.floor).length > 3
    return true
  }

  /** Rerolls still available on the current 3-choice draw. */
  rerollsLeft(): number {
    const d = this.pendingDraft
    return d ? Math.max(0, ROGUE_REROLL_LIMIT - (d.rerollsUsed || 0)) : 0
  }

  /** Time-up extensions left in this run. */
  revivesLeft(): number {
    return Math.max(0, ROGUE_REVIVE_LIMIT - this.revivesUsed)
  }

  /** Only the first refresh of a hand is free. */
  rerollDraft(rewardGranted = false): boolean {
    const d = this.pendingDraft
    if (!d || this.rerollsLeft() <= 0 || !this.draftRerollUseful()) return false
    if (d.rerollsUsed > 0 && !rewardGranted) return false
    d.rerollsUsed += 1
    const s = deriveSeed(this.seed, `draft_rr_${this.draftSeq++}`)
    if (d.phase === 'opening_weapon') {
      d.options = this.build.makeWeaponPickOptions(s)
    } else if (d.phase === 'weapon_unlock') {
      d.options = this.build.makeNewWeaponOptions(s)
    } else if (d.phase === 'opening_skill') {
      d.options = this.build.makeOpeningSkillOptions(s)
    } else {
      d.options = this.build.makeGrowthOptions(d.floor, s, d.isBossReward)
      if (d.rerollsUsed === ROGUE_REROLL_LIMIT) this.build.guaranteeOrangeUpgrade(d.options)
    }
    return true
  }

  /** Picks one option; returns 'draft' if another pick/draw remains, or 'ready' to enter the floor. */
  pickDraftOption(index: number, unlockGranted = false): { status: 'draft' | 'ready'; picked?: RogueDraftOption } {
    const d = this.pendingDraft
    if (!d || index < 0 || index >= d.options.length) return { status: 'draft' }
    const picked = d.options[index]
    if (!picked || (isOrangeWeaponPick(picked) && !unlockGranted)) return { status: 'draft' }
    this.build.applyOption(picked)
    d.picksRemaining = Math.max(0, d.picksRemaining - 1)
    d.options.splice(index, 1)

    if (d.picksRemaining > 0 && d.options.length > 0) {
      return { status: 'draft', picked }
    }

    if (d.phase === 'opening_weapon') {
      const s = deriveSeed(this.seed, `draft_${this.draftSeq++}`)
      this.pendingDraft = {
        phase: 'opening_skill',
        floor: 1,
        drawsLeft: 1,
        picksRemaining: 1,
        isBossReward: false,
        options: this.build.makeOpeningSkillOptions(s),
        rerollsUsed: 0,
        doubleUsedThisDraft: false,
      }
      return { status: 'draft', picked }
    }

    if (d.drawsLeft > 1) {
      const nextDraws = d.drawsLeft - 1
      // Old saves only (≤1.0.11): a Boss「新武器三选一」draw is followed by the Boss growth draw.
      const bossGrowth = d.phase === 'weapon_unlock'
      const s = deriveSeed(this.seed, `draft_${this.draftSeq++}`)
      this.pendingDraft = {
        phase: 'floor_clear',
        floor: d.floor,
        drawsLeft: nextDraws,
        picksRemaining: 1,
        isBossReward: bossGrowth,
        options: this.build.makeGrowthOptions(d.floor, s, bossGrowth),
        rerollsUsed: 0,
        doubleUsedThisDraft: false,
      }
      return { status: 'draft', picked }
    }

    this.pendingDraft = null
    return { status: 'ready', picked }
  }

  onFloorClear(playTimeSec: number, carryCoins: number): RogueDraftState {
    const wasBoss = this.floor % 5 === 0
    this.clearedFloors = Math.max(this.clearedFloors, this.floor)
    this.totalMs += Math.round(Math.max(0, playTimeSec) * 1000)
    this.coins = Math.max(0, Math.floor(carryCoins))
    this.floor += 1
    this.stageSnapshot = null

    const s = deriveSeed(this.seed, `draft_${this.draftSeq++}`)
    this.pendingDraft = {
      phase: 'floor_clear',
      floor: this.floor,
      drawsLeft: 1, // one 3-choice per floor; Boss floors guarantee a high-quality card instead
      picksRemaining: 1,
      isBossReward: wasBoss,
      options: this.build.makeGrowthOptions(this.floor, s, wasBoss),
      rerollsUsed: 0,
      doubleUsedThisDraft: false,
    }
    return this.pendingDraft
  }

  currentFloorSpec(): RogueFloorSpec {
    const st = this.build.computeStats()
    return rogueFloorSpec(this.floor, this.seed, st.bonusStartTimeSec, st.extraCrates)
  }

  snapshot(stageSnap: any = null): RogueTowerRunSnapshot {
    return {
      seed: this.seed,
      floor: this.floor,
      clearedFloors: this.clearedFloors,
      totalMs: this.totalMs,
      coins: this.coins,
      reviveUsed: this.reviveUsed,
      revivesUsed: this.revivesUsed,
      doubleUsed: this.doubleUsed,
      draftSeq: this.draftSeq,
      build: this.build.snapshot(),
      pendingDraft: this.pendingDraft ? JSON.parse(JSON.stringify(this.pendingDraft)) : null,
      adRewards: JSON.parse(JSON.stringify(this.adRewards)),
      stage: stageSnap ?? this.stageSnapshot,
    }
  }

  static fromSnapshot(snap: Partial<RogueTowerRunSnapshot> | null | undefined): RogueTowerRun {
    const run = new RogueTowerRun(Number(snap?.seed) || 1)
    if (!snap || typeof snap !== 'object') return run
    run.floor = Math.max(1, Math.floor(Number(snap.floor) || 1))
    run.clearedFloors = Math.max(0, Math.floor(Number(snap.clearedFloors) || 0))
    run.totalMs = Math.max(0, Math.floor(Number(snap.totalMs) || 0))
    run.coins = Math.max(0, Math.floor(Number(snap.coins) || 0))
    run.reviveUsed = Boolean(snap.reviveUsed)
    run.revivesUsed = Math.max(0, Math.min(ROGUE_REVIVE_LIMIT, Math.floor(Number(snap.revivesUsed) || 0)))
    run.doubleUsed = Boolean(snap.doubleUsed)
    run.draftSeq = Math.max(1, Math.floor(Number(snap.draftSeq) || 1))
    run.build = RogueBuild.fromSnapshot(snap.build)
    const d = run.pendingDraft = normalizeRogueDraft(snap.pendingDraft)
    if (d?.phase === 'opening_weapon' && d.options.some(isOrangeWeaponPick)) {
      const kept = new Set(d.options.filter(opt => !isOrangeWeaponPick(opt)).map(opt => opt.id))
      const replacements = run.build.makeWeaponPickOptions(deriveSeed(run.seed, 'legacy_opening'))
        .filter(opt => !kept.has(opt.id))
      d.options = d.options.flatMap(opt => isOrangeWeaponPick(opt) ? replacements.splice(0, 1) : [opt])
    }
    if (d && d.phase === 'floor_clear' && d.rerollsUsed === ROGUE_REROLL_LIMIT && snap.pendingDraft?.rerollsUsed === undefined) {
      run.build.guaranteeOrangeUpgrade(d.options)
    }
    // Old Boss weapon-only draws can contain just the two now-gated weapons.
    if (d?.phase === 'weapon_unlock' && d.options.every(isOrangeWeaponPick)) {
      const fallback = run.build.makeGrowthOptions(d.floor, deriveSeed(run.seed, 'legacy_free_choice'))
        .find(opt => !isOrangeWeaponPick(opt))
      if (fallback) d.options.push(fallback)
    }
    run.adRewards = snap.adRewards && Array.isArray(snap.adRewards.grantedAdIds)
      ? JSON.parse(JSON.stringify(snap.adRewards))
      : { grantedAdIds: [] }
    run.stageSnapshot = snap.stage || null
    return run
  }
}
