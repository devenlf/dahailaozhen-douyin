import {
  AUTOSAVE_SEC, BOOM_CFG, HAY_CFG, LEVELS, LOGIC_HZ, MAX_FRAME_DT, PLAYER_CFG,
  SKILL_TREE, STAND_CFG, STEP_SEC, TOOL_SWITCH_SEC, VENUES,
  type Aabb6, type LevelConfig, type Point3, type VenueConfig,
} from './config'
import {
  Animals, BoomState, ChestBonus, Crates,
  type BubblePickup, type CrateItem,
} from './crates_animals'
import { GrassGrid, type RayHit } from './grid'
import {
  DisasterController, EndlessRun, EscapeController, Guide,
  MonsterController, SiegeController, Tutorial,
} from './modes'
import { createDisasterController, TapTapDisasterController } from './disaster_taptap'
import { deriveSeed, rollSeed } from './rng'
import {
  Economy, Loot, Needle, Player, Tools,
  type EconomySnapshot, type EffectiveToolDef, type PlayerInput,
} from './systems'
import {
  applyDailyStart, compassDir, DAILY_MUTATOR_BY_ID, StormSystem, TreasureHunt,
  type DailyState, type DetectorSignal,
} from './storm_season'
import { RogueBuild, type RogueComputedStats, type RogueWeaponId } from './rogue_cards'
import { RogueFloorRuntime, type RogueFloorSpec } from './rogue_tower'
import { AdWeapons, type AdWeaponOffer, type AdWeaponView } from './adweapons'
import type { DurableAdState } from '../Ads'
import { TAPTAP_RULES } from '../platform'
import { TapTapMonsterController } from './taptap_monster'

/** Maker views.needleGoal: where to go next once the needle matters (direction is relative to view). */
export interface NeedleGoal {
  kind: 'needle' | 'stand' | null
  text: string
  dist?: number
  dir?: string
  rel?: number
}

const GOAL_DIRS = ['前方', '右前方', '右侧', '右后方', '身后', '左后方', '左侧', '左前方']

export interface SessionStats {
  removedTicks: number
  /** Ticks removed by fire (flame tools, plasma latch, escape burn); optional for old saves. */
  fireTicks?: number
  /** Ticks eaten/blasted by cannon animals and bubble items (not the paid plasma cannon). */
  animalTicks?: number
  swings: number
  shots: number
  animalsFired: number
  cratesOpened: number
  byAnimals: number
  pickups: number
  postClearTime: number
  postClearCoins: number
  needlePickedAt?: number
  /** 抖音版（TAPTAP_RULES）：第一枚金币到账的游玩时间（session.lua:1041），新手提示 firstCoin 用；旧存档缺省。 */
  firstCoinAt?: number
  success?: {
    playTime: number
    searchTime?: number
    clearedPercent: number
    earned: number
    purchases: number
    bestTool: string
  } | null
}

export class GameSession {
  readonly levelId: string
  readonly level: LevelConfig
  readonly venue: VenueConfig
  readonly seed: number
  readonly runId: string
  readonly stand: typeof STAND_CFG
  readonly grid: GrassGrid
  readonly eco: Economy
  readonly loot: Loot
  readonly needle: Needle
  readonly tools: Tools
  readonly player: Player
  readonly animals: Animals
  readonly crates: Crates
  readonly chestBonus: ChestBonus
  readonly boom: BoomState | null
  readonly storm: StormSystem

  escape: EscapeController | null = null
  siege: SiegeController | null = null
  monster: MonsterController | null = null
  disaster: DisasterController | TapTapDisasterController | null = null
  treasure: TreasureHunt | null = null
  daily: DailyState | null = null
  rogue: RogueFloorRuntime | null = null
  guide: Guide | null = null
  tutorial: Tutorial | null = null
  adSource: EndlessRun | null = null
  // Reward receipt and gameplay changes share the same persisted snapshot.
  adRewards: DurableAdState = {}

  state: 'playing' | 'shop' | 'paused' | 'result' | 'timeup' = 'playing'
  prevState: 'playing' | 'shop' = 'playing'
  playTime = 0
  acc = 0
  private readonly pendingEdges = {
    jump: false,
    firePressed: false,
    interactPressed: false,
    cannonPressed: false,
    plasmaPressed: false,
  }
  private readonly stepInputScratch: PlayerInput = {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    jump: false,
    jumpHeld: false,
    fireHeld: false,
    firePressed: false,
    interactPressed: false,
    interactHeld: false,
    cannonPressed: false,
    plasmaPressed: false,
    pickRadius: 0.14,
  }
  events: any[] = []
  stats: SessionStats = {
    removedTicks: 0, fireTicks: 0, animalTicks: 0, swings: 0, shots: 0, animalsFired: 0,
    cratesOpened: 0, byAnimals: 0, pickups: 0,
    postClearTime: 0, postClearCoins: 0, success: null,
  }
  autosaveTimer = 0
  /** True while the paid plasma cannon detonates, so its blast is not credited to animals. */
  private plasmaBlasting = false
  wantSave = false
  postClear = false
  residueSwept = false
  ranked = false

  aim: RayHit | null = null
  aim2: RayHit | null = null
  sideAims: RayHit[] = []
  aimCrate: CrateItem | null = null
  aimPickup: BubblePickup | null = null
  canPickNeedle = false
  canPlaceNeedle = false

  cannon = { charges: SKILL_TREE.cannon.charges as number, timer: 0 }
  auraTimer = 0
  detector: DetectorSignal | null = null
  detTimer = 0

  mechaActive = false
  mechaTrialSec = 0
  mechaTrialUsed = false
  mechaTempGrant = false
  mechaPrevTool = 'T00'

  stormActive = false
  stormTrialSec = 0
  stormTrialUsed = false
  stormTempGrantT06 = false
  stormTempGrantW01 = false
  stormPrevTool = 'T00'

  /** 抖音版（TAPTAP_RULES）广告武器礼包：1 / 3 分钟解锁、看视频本局永久拥有（game/adweapons.ts）。233 为 null。 */
  readonly adWeapons: AdWeapons | null = TAPTAP_RULES ? new AdWeapons(false) : null

  plasmaCooldown = 0
  private plasmaSeq = 1
  readonly plasmaOrbs: {
    id: number
    phase: 'fly' | 'arming'
    x: number; y: number; z: number
    px: number; py: number; pz: number
    bx: number; by: number; bz: number
    vx: number; vy: number; vz: number
    age: number; maxAge: number
    armTime: number; armDuration: number
    blastR: number
    rogueStats?: RogueComputedStats
  }[] = []

  countdown: {
    left: number
    base: number
    elapsed: number
    added: number
    hourglasses: number
    revived: number
    unlimited?: boolean
  } | null = null

  constructor(opts: {
    levelId: string
    seed?: number
    carry?: EconomySnapshot | null
    restore?: boolean
    ranked?: boolean
    tutorialDone?: string[]
    dateKey?: number
    rogueSpec?: RogueFloorSpec
    rogueBuild?: RogueBuild
  }) {
    if (opts.rogueSpec) {
      this.levelId = opts.rogueSpec.level.id
      this.level = opts.rogueSpec.level
    } else {
      this.levelId = LEVELS[opts.levelId] ? opts.levelId : 'barn_main'
      this.level = LEVELS[this.levelId]
    }
    this.venue = VENUES[this.level.venue] || VENUES.barn
    this.seed = (opts.seed ?? Math.floor(Math.random() * 0xffffffff)) >>> 0
    this.runId = `${this.levelId}-${deriveSeed(this.seed, 'run').toString(16)}`
    this.ranked = Boolean(opts.ranked)
    this.stand = {
      ...STAND_CFG,
      x: this.venue.stand.x,
      z: this.venue.stand.z,
      yaw: this.venue.stand.yaw,
    }

    this.grid = new GrassGrid(this.venue.grid)
    this.eco = new Economy(this.level.siege ? 'siege' : null)
    if (opts.carry) this.eco.restore(opts.carry)
    if (this.level.monster && !opts.restore && this.level.startTools) {
      for (const id of this.level.startTools) this.eco.grant(id)
      this.eco.equip('T04')
    }

    this.loot = new Loot(this.level, this.grid, this.eco, this.seed)
    this.needle = new Needle(this.grid)
    this.tools = new Tools(this.eco)

    const boxes: Aabb6[] = this.venue.boxes.map(b => [...b] as Aabb6)
    if (!this.level.escape) {
      const [sw, sh, sd] = this.stand.size
      boxes.push([
        this.stand.x - sw * 0.5, 0, this.stand.z - sd * 0.5,
        this.stand.x + sw * 0.5, sh, this.stand.z + sd * 0.5,
      ])
    }
    this.grid.supportBoxes = boxes
    this.player = new Player(this.grid, boxes)
    this.player.bounds = this.venue.bounds
    this.animals = new Animals(this.grid, this.seed)
    this.animals.wall = this.venue.walls
    this.crates = new Crates(this.grid, this.eco, this.seed)
    this.crates.loot = this.loot
    this.crates.configure(this.level)
    this.chestBonus = new ChestBonus()
    this.storm = new StormSystem(this.grid, this.seed, this.venue.walls)
    if (this.level.treasure) this.treasure = new TreasureHunt(this)
    if (opts.rogueSpec) {
      this.rogue = new RogueFloorRuntime(opts.rogueSpec, opts.rogueBuild || new RogueBuild(), this.seed)
      if (!opts.restore) this.syncRogueStarterTool()
    }

    if (this.level.boom) {
      this.boom = new BoomState()
      if (!opts.restore) {
        for (const id of BOOM_CFG.startTools) {
          this.eco.grant(id)
          this.eco.equip(id)
        }
      }
    } else {
      this.boom = null
    }

    if (this.level.timeSec || this.level.siege) {
      const base = (this.level.timeSec || 0) * LOGIC_HZ
      this.countdown = {
        left: base, base, elapsed: 0, added: 0,
        hourglasses: 0, revived: 0,
        unlimited: Boolean(this.level.siege),
      }
    }

    const sp = this.level.spawn
    this.player.setSafePoint(sp.x, sp.y, sp.z, sp.yaw)

    if (this.level.escape) this.escape = new EscapeController(this)
    if (!opts.restore) {
      this.grid.generate(this.level, this.seed)
      if (this.escape) {
        this.escape.start()
      } else {
        this.needle.place(this.level, this.seed)
        // 抖音版稻草怪：按 TapTap 布局重写草堆并专用放针（须在箱子避针之前）。
        if (TAPTAP_RULES && this.level.monster) this.monster = new TapTapMonsterController(this, true)
        this.crates.placeFixed(this.level, this.needle)
        this.crates.placeRaised(this.level)
        this.crates.placeTimers(this.level, this.needle, this.venue)
        if (this.treasure) this.treasure.place(this.needle)
        if (this.rogue) this.rogue.placeHazards(this)
        if (this.level.daily) applyDailyStart(this, opts.dateKey)
      }
      this.player.teleport(sp.x, sp.y, sp.z, sp.yaw)
    }

    if (this.level.monster && !this.monster) this.monster = TAPTAP_RULES ? new TapTapMonsterController(this, false) : new MonsterController(this)
    if (this.level.disaster) this.disaster = createDisasterController(this, Boolean(opts.restore))
    if (this.level.siege) this.siege = new SiegeController(this, Boolean(opts.restore))
    if (this.level.tutorial) this.guide = new Guide(this, opts.tutorialDone)
    else this.tutorial = new Tutorial(this, opts.tutorialDone)
    if (this.adWeapons) this.adWeapons.enabled = AdWeapons.enabledFor(this.level) && !this.rogue

    this.applyPerks()
  }

  popEvents() {
    const out = this.events
    this.events = []
    return out
  }

  displayRemaining(): number {
    if (TAPTAP_RULES) {
      // A-55：session.lua:264-267。救灾 = 原始草 + 灾草（按记账质量，不按可见密度）；
      // 稻草怪只算地面草：身体单独记账（monster.groundTicks）。
      const dis = this.disaster as { hay?: { original: number; live: number } } | null
      if (dis?.hay) return (dis.hay.original + dis.hay.live) * HAY_CFG.strawPerTick
      const ground = (this.monster as { groundTicks?: number } | null)?.groundTicks
      return (typeof ground === 'number' ? ground : this.grid.remaining) * HAY_CFG.strawPerTick
    }
    return this.grid.remaining * HAY_CFG.strawPerTick
  }

  clearedPercent(): number {
    return this.grid.clearedRatio() * 100
  }

  boomCoinMul(): number {
    let mul = this.boom ? this.boom.coinMul() : 1
    const mut = this.daily ? DAILY_MUTATOR_BY_ID[this.daily.mutatorId] : undefined
    if (mut?.coinMul) mul = Math.round(mul * mut.coinMul)
    return mul
  }

  totalCoinMul(): number {
    const base = (this.crates.hasBuff('B02') ? SKILL_TREE.coinBuffMul : 1) * this.boomCoinMul()
    if (this.rogue) return base * this.rogue.build.computeStats().coinMul
    return base
  }

  chestBonusOpen(): boolean {
    return (
      this.levelId === 'barn_main' ||
      this.levelId === 'farm_main' ||
      this.levelId === 'treasure_main' ||
      this.levelId === 'daily_challenge' ||
      this.levelId === 'siege_classic' ||
      Boolean(this.boom && this.boom.complete())
    )
  }

  bonusView() {
    if (this.disaster) return this.disaster.aidView()
    if (this.adSource) return this.adSource.bonusView()
    if (!this.chestBonusOpen()) return { status: 'closed' as const, amount: 0, count: 0, totalCoins: 0, tiers: [], next: null, endless: false }
    return this.chestBonus.view(this.clearedPercent())
  }

  boostView() {
    if (this.escape) return this.escape.supplyView()
    if (!this.boom) return null
    return this.boom.complete() ? this.boom.fireView() : this.boom.view()
  }

  /** 海草塔：true while the player still holds a starter fire tool (火柴 / 打火机 / 喷灯). */
  rogueStarter(): boolean {
    return Boolean(this.rogue && this.rogue.build.usesStarterTool())
  }

  /** 海草塔：hold the current starter fire tool (after a supply step or a coin purchase). */
  syncRogueStarterTool() {
    if (!this.rogue) return
    const tool = this.rogue.build.starterTool()
    for (const t of ['T01', 'T02', 'T03']) {
      if (t <= tool && !this.eco.owned(t)) this.eco.grant(t)
    }
    if (this.rogue.build.usesStarterTool()) {
      this.eco.equip(tool)
      this.tools.sync()
    }
    this.wantSave = true
  }

  toolDef(): EffectiveToolDef {
    if (this.rogue && !this.rogue.build.usesStarterTool()) {
      const st = this.rogue.build.computeStats()
      const w = st.weaponDef
      const isContinuous = w.kind === 'fire' || w.kind === 'wind' || w.kind === 'laser'
      return {
        id: w.id,
        name: st.weaponEvo ? w.evoName : `${w.name} Lv${st.weaponLv}`,
        rateUPerSec: Math.round(w.baseRate * st.rateMul),
        radiusM: w.baseRadius * st.radiusMul,
        rangeM: w.baseRange * st.rangeMul,
        cadence: isContinuous ? null : Math.max(0.16, w.baseCadence * st.cadenceMul),
        fire: w.kind === 'fire',
        wind: w.kind === 'wind',
        magnetR: w.kind === 'wind' ? 9.0 + st.magnetRadiusBonus : undefined,
        dual: st.dualMul > 0,
        flameLevel: w.kind === 'fire' ? st.weaponLv : 0,
        windLevel: w.kind === 'wind' ? st.weaponLv : 0,
        icon: w.imgIcon || 'icon_incinerator.png',
        mechaSkin: w.kind === 'plasma',
        rogueHoldId: w.holdId,
        rogueKind: w.kind,
      }
    }
    const frenzy = this.crates.hasBuff('B03')
    const d = this.tools.def(frenzy)
    // T07 超载蓝焰是独立工具（数值在 TOOLS 里，吃 F02），这里只借用 233 的蓝焰皮肤表现。
    if (TAPTAP_RULES && d.id === 'T07') return { ...d, mechaSkin: true }
    if (d.id === 'T05' && this.isMechaActive()) {
      return {
        ...d,
        name: '超载蓝焰 · 焚烧器',
        rateUPerSec: Math.round(d.rateUPerSec * 1.20),
        radiusM: d.radiusM * 1.15,
        rangeM: d.rangeM * 1.10,
        mechaSkin: true,
      }
    }
    return d
  }

  supportsMecha(): boolean {
    // 抖音版另外排除分钟救灾与无尽连闯（LUA/game/adweapons.lua:15）
    if (TAPTAP_RULES && (this.disaster || this.level.endless || this.adSource)) return false
    return !this.level.tutorial && !this.level.escape && !this.rogue
  }

  isMechaActive(): boolean {
    return this.supportsMecha() && (this.mechaActive || this.mechaTrialSec > 0)
  }

  syncPermanentMecha(ownedAndEnabled: boolean, autoEquipOnUnlock = false) {
    if (!this.supportsMecha()) {
      this.mechaActive = false
      return
    }
    this.mechaActive = ownedAndEnabled
    if (ownedAndEnabled) {
      if (this.mechaTempGrant) {
        this.mechaTempGrant = false
        this.mechaTrialSec = 0
      }
      const newlyGranted = !this.eco.owned('T05')
      if (newlyGranted) this.eco.grant('T05')
      if (newlyGranted || autoEquipOnUnlock) {
        this.eco.equip('T05')
        this.tools.sync()
      }
    }
  }

  activateMechaTrial(durationSec = 60): boolean {
    if (!this.supportsMecha() || this.mechaTrialUsed || this.mechaTrialSec > 0) return false
    this.mechaTrialUsed = true
    this.mechaTrialSec = durationSec
    this.mechaPrevTool = this.eco.equipped
    this.mechaTempGrant = !this.eco.owned('T05')
    if (this.mechaTempGrant) this.eco.grant('T05')
    this.eco.equip('T05')
    this.tools.sync()
    return true
  }

  supportsStorm(): boolean {
    if (TAPTAP_RULES && (this.disaster || this.level.endless || this.adSource)) return false
    return !this.level.tutorial && !this.level.escape && !this.rogue
  }

  isStormActive(): boolean {
    return this.supportsStorm() && (this.stormActive || this.stormTrialSec > 0)
  }

  syncPermanentStorm(ownedAndEnabled: boolean, autoEquipOnUnlock = false) {
    if (!this.supportsStorm()) {
      this.stormActive = false
      return
    }
    this.stormActive = ownedAndEnabled
    if (ownedAndEnabled) {
      if (this.stormTempGrantT06 || this.stormTempGrantW01) {
        this.stormTempGrantT06 = false
        this.stormTempGrantW01 = false
        this.stormTrialSec = 0
      }
      const newlyGrantedT06 = !this.eco.owned('T06')
      if (newlyGrantedT06) this.eco.grant('T06')
      if (!this.eco.owned('W01')) this.eco.grant('W01')
      if (autoEquipOnUnlock) {
        this.eco.equip('T06')
        this.tools.sync()
      }
    }
  }

  activateStormTrial(durationSec = 60): boolean {
    if (!this.supportsStorm() || this.stormTrialUsed || this.stormTrialSec > 0) return false
    this.stormTrialUsed = true
    this.stormTrialSec = durationSec
    this.stormPrevTool = this.eco.equipped
    this.stormTempGrantT06 = !this.eco.owned('T06')
    this.stormTempGrantW01 = !this.eco.owned('W01')
    if (this.stormTempGrantT06) this.eco.grant('T06')
    if (this.stormTempGrantW01) this.eco.grant('W01')
    this.eco.equip('T06')
    this.tools.sync()
    return true
  }

  plasmaAvailable(): boolean {
    // 抖音版：手持 T07 超载蓝焰才有等离子炮（LUA/game/adweapons.lua:173-175）
    if (TAPTAP_RULES && this.eco.equipped === 'T07' && this.eco.owned('T07')) return true
    return this.isMechaActive() && this.eco.equipped === 'T05'
  }

  /** 抖音版广告武器礼包视图（LUA/game/session.lua:341-343）；233 恒为关闭。 */
  adWeaponView(): AdWeaponView {
    if (!this.adWeapons) {
      return { enabled: false, status: 'closed', offers: [], readyCount: 0, ownedCount: 0, total: 0, readyOffer: null, nextOffer: null, nextWaitSec: 0 }
    }
    return this.adWeapons.view(this.playTime, this.eco)
  }

  /** 视频看完后发奖：本局永久拥有并装备（LUA/game/session.lua:347-356）。到点前、已拥有、不开放时返回 null。 */
  claimAdWeapon(offerId: string): AdWeaponOffer | null {
    if (!this.adWeapons) return null
    const offer = this.adWeapons.claim(offerId, this.playTime, this.eco)
    if (!offer) return null
    this.tools.current = this.eco.equipped // 同 Lua：直接换到手上，不走 0.2 秒切换
    this.applyPerks()
    this.wantSave = true
    this.events.push({ type: 'AdWeaponClaimed', id: offer.id, toolId: offer.toolId, name: offer.name, shortName: offer.shortName })
    return offer
  }

  firePlasmaCannon(): { ok: boolean; wait?: number } {
    if (!this.plasmaAvailable()) return { ok: false }
    if (this.plasmaCooldown > 0) {
      return { ok: false, wait: Math.max(1, Math.ceil(this.plasmaCooldown)) }
    }
    this.plasmaCooldown = PLASMA_CANNON_CD
    const [ox, oy, oz] = this.player.eye()
    const [dx, dy, dz] = this.player.forward()
    const hl = Math.hypot(dx, dz)
    const rx = hl > 1e-4 ? dz / hl : 1
    const rz = hl > 1e-4 ? -dx / hl : 0

    const maxDist = 30
    let targetHit = this.raycast(ox, oy, oz, dx, dy, dz, maxDist)
    if (this.monster && this.monster.weakRay(ox, oy, oz, dx, dy, dz, maxDist) !== null) {
      const w = { x: -0.4, y: 5.1, z: 0 }
      targetHit = { i: 0, j: 0, k: 0, idx: -1, x: w.x, y: w.y, z: w.z, nx: 0, ny: 1, nz: 0, t: Math.hypot(w.x - ox, w.y - oy, w.z - oz) }
    }
    const tx = targetHit ? targetHit.x : ox + dx * maxDist
    const ty = targetHit ? targetHit.y : oy + dy * maxDist
    const tz = targetHit ? targetHit.z : oz + dz * maxDist

    const sx = ox + dx * 0.42 + rx * 0.14
    const sy = oy + dy * 0.42 - 0.10
    const sz = oz + dz * 0.42 + rz * 0.14
    let vx = tx - sx, vy = ty - sy, vz = tz - sz
    const vLen = Math.hypot(vx, vy, vz) || 1
    const speed = 22.0
    vx = (vx / vLen) * speed
    vy = (vy / vLen) * speed
    vz = (vz / vLen) * speed

    const dualBonus = this.toolDef().dual ? 1.18 : 1.0
    const blastR = 2.35 * dualBonus
    this.stats.shots += 1
    this.events.push({ type: 'PlasmaFired', x: sx, y: sy, z: sz })

    if (targetHit && targetHit.t < 0.85) {
      const orb = this.makeLatchedOrb(
        this.plasmaSeq++,
        targetHit.x, targetHit.y, targetHit.z,
        targetHit.nx, targetHit.ny, targetHit.nz,
        blastR,
        targetHit.idx >= 0 ? targetHit.idx : undefined,
      )
      this.plasmaOrbs.push(orb)
    } else {
      this.plasmaOrbs.push({
        id: this.plasmaSeq++,
        phase: 'fly',
        x: sx, y: sy, z: sz,
        px: sx, py: sy, pz: sz,
        bx: sx, by: sy, bz: sz,
        vx, vy, vz,
        age: 0,
        maxAge: Math.min(1.8, vLen / speed + 0.15),
        armTime: 0,
        armDuration: PLASMA_ARM_SEC,
        blastR,
      })
    }
    return { ok: true }
  }

  private makeLatchedOrb(
    id: number,
    hitX: number, hitY: number, hitZ: number,
    nx: number, ny: number, nz: number,
    blastR: number,
    fallbackIdx?: number,
    armDuration = PLASMA_ARM_SEC,
    rogueStats?: RogueComputedStats,
  ) {
    // Anchor the overload core slightly above/outside the hay surface so straw never buries it
    const lx = hitX + nx * 0.28
    const ly = Math.max(0.36, hitY + Math.max(0.28, ny) * 0.34)
    const lz = hitZ + nz * 0.28
    this.clear(hitX, hitY, hitZ, 0.58, 22, fallbackIdx, 'fire', 0, 1, 0, rogueStats?.hardHayMul)
    this.events.push({
      type: 'PlasmaLatched',
      x: lx, y: ly, z: lz,
      bx: hitX, by: hitY, bz: hitZ,
      r: blastR,
    })
    return {
      id,
      phase: 'arming' as const,
      x: lx, y: ly, z: lz,
      px: lx, py: ly, pz: lz,
      bx: hitX, by: hitY, bz: hitZ,
      vx: 0, vy: 0, vz: 0,
      age: 0, maxAge: armDuration,
      armTime: 0, armDuration,
      blastR, rogueStats,
    }
  }

  private detonatePlasmaOrb(cx: number, cy: number, cz: number, blastR: number, fxX = cx, fxY = cy, fxZ = cz, st?: RogueComputedStats) {
    if (this.escape) {
      const hit = this.grid.raycast(cx, cy + 0.5, cz, 0, -1, 0, 1.5)
      if (hit) this.escape.registerHit(hit)
    }
    if (this.monster) {
      const wd = Math.hypot(cx - (-0.4), cy - 5.1, cz - 0)
      if (wd <= blastR + 1.2) {
        this.monster.fireStep(1.2, true, cx, cy, cz, (-0.4 - cx) / (wd || 1), (5.1 - cy) / (wd || 1), (0 - cz) / (wd || 1), blastR + 2)
      }
    }
    // Tower orbs are the weapon’s primary attack. Classic mecha uses a separate bonus shot.
    const mainPower = st ? 6 : 1
    this.plasmaBlasting = true
    let rOuter: { removed: number }, rInner: { removed: number }, rTop: { removed: number }
    try {
      rOuter = this.clear(cx, cy, cz, blastR, 140 * mainPower, undefined, 'blast', 0, 1, 0, st?.hardHayMul)
      rInner = this.clear(cx, Math.max(0.1, cy - 0.14), cz, blastR * 0.74, 160 * mainPower, undefined, 'blast', 0, 1, 0, st?.hardHayMul)
      rTop = this.clear(cx, cy + 0.22, cz, blastR * 0.84, 110 * mainPower, undefined, 'blast', 0, 1, 0, st?.hardHayMul)
    } finally {
      this.plasmaBlasting = false
    }
    for (const cr of [...this.crates.list]) {
      if (Math.hypot(cr.x - cx, cr.y - cy, cr.z - cz) <= blastR + 0.55) {
        this.openCrate(cr)
      }
    }
    if (this.rogue && st) {
      this.rogue.damageRollingHayNear(cx, cz, blastR * 1.25, 80 * st.rateMul, this, st, e => this.events.push(e))
      if (this.rogue.bossShellHp > 0 && Math.hypot(cx - this.needle.x, cz - this.needle.z) <= blastR + 1.1) {
        this.rogue.damageBossShell(55 * st.hardHayMul, e => this.events.push(e))
      }
      if (st.weaponDef.id === 'RW_PLASMA' && st.weaponLv >= 3) {
        // Lv3+ 감电余震: 2 arc sub-blasts around impact
        for (const ang of [0, Math.PI]) {
          const sx = cx + Math.cos(ang) * blastR * 0.9
          const sz = cz + Math.sin(ang) * blastR * 0.9
          this.clear(sx, cy, sz, blastR * 0.52, 65, undefined, 'blast', 0, 1, 0, st.hardHayMul)
        }
      }
      if (st.weaponDef.id === 'RW_PLASMA' && st.weaponLv >= 6) {
        this.rogue.addDelayedBlast(cx + blastR * 0.7, cy, cz, blastR * 0.65, 95, 0.25, 'chain')
        this.rogue.addDelayedBlast(cx - blastR * 0.7, cy, cz, blastR * 0.65, 95, 0.25, 'chain')
      }
      if (st.weaponDef.id === 'RW_PLASMA' && st.weaponEvo) {
        this.rogue.addPlasmaField(cx, cy, cz, blastR * 1.25, 3.0)
      }
      if (st.scorchSec > 0) this.rogue.addScorchZone(cx, cz, blastR * 1.1, st.scorchSec)
    }
    this.events.push({
      type: 'PlasmaBoom',
      x: fxX,
      y: Math.max(cy + 0.18, fxY),
      z: fxZ,
      bx: cx, by: cy, bz: cz,
      r: blastR,
      removed: rOuter.removed + rInner.removed + rTop.removed,
    })
  }

  private updatePlasmaOrbs(dt: number) {
    for (let i = this.plasmaOrbs.length - 1; i >= 0; i--) {
      const o = this.plasmaOrbs[i]
      o.px = o.x; o.py = o.y; o.pz = o.z
      if (o.phase === 'arming') {
        o.armTime += dt
        if (o.armTime >= o.armDuration) {
          this.plasmaOrbs.splice(i, 1)
          this.detonatePlasmaOrb(o.bx, o.by, o.bz, o.blastR, o.x, o.y, o.z, o.rogueStats)
        }
        continue
      }

      o.age += dt
      const nx = o.x + o.vx * dt
      const ny = o.y + o.vy * dt
      const nz = o.z + o.vz * dt
      const segDx = nx - o.x, segDy = ny - o.y, segDz = nz - o.z
      const segLen = Math.hypot(segDx, segDy, segDz)
      let hitInfo: { x: number; y: number; z: number; nx: number; ny: number; nz: number; idx?: number } | null = null
      if (segLen > 1e-4) {
        const hit = this.raycast(o.x, o.y, o.z, segDx / segLen, segDy / segLen, segDz / segLen, segLen + 0.18)
        if (hit) {
          hitInfo = {
            x: hit.x, y: hit.y, z: hit.z,
            nx: hit.nx, ny: hit.ny, nz: hit.nz,
            idx: hit.idx >= 0 ? hit.idx : undefined,
          }
        }
      }
      if (!hitInfo) {
        for (const cr of this.crates.list) {
          if (Math.hypot(cr.x - nx, cr.y - ny, cr.z - nz) <= 0.58) {
            hitInfo = { x: cr.x, y: cr.y + 0.12, z: cr.z, nx: 0, ny: 1, nz: 0 }
            break
          }
        }
      }
      const b = this.venue.bounds
      if (!hitInfo && (ny <= 0.14 || Math.abs(nx) >= b.x - 0.2 || Math.abs(nz) >= b.z - 0.2 || o.age >= o.maxAge)) {
        hitInfo = { x: nx, y: Math.max(0.16, ny), z: nz, nx: 0, ny: 1, nz: 0 }
      }
      if (hitInfo) {
        const latched = this.makeLatchedOrb(
          o.id,
          hitInfo.x, hitInfo.y, hitInfo.z,
          hitInfo.nx, hitInfo.ny, hitInfo.nz,
          o.blastR,
          hitInfo.idx, o.armDuration, o.rogueStats,
        )
        this.plasmaOrbs[i] = latched
      } else {
        o.x = nx; o.y = ny; o.z = nz
      }
    }
  }

  hourglassSec(): number {
    const base = this.level.hourglassSec || 0
    return Math.round(base * (1 + ENDLESS_HOURGLASS_PER_LV * this.eco.level('X01')))
  }

  addTime(sec: number, why: 'hourglass' | 'revive'): boolean {
    if (!this.countdown || this.siege || sec <= 0) return false
    const steps = Math.round(sec * LOGIC_HZ)
    this.countdown.left += steps
    this.countdown.added += steps
    if (why === 'hourglass') this.countdown.hourglasses += 1
    if (why === 'revive') this.countdown.revived += 1
    if (this.state === 'timeup') this.state = 'playing'
    this.events.push({ type: 'TimeAdded', sec, why, left: this.countdown.left / LOGIC_HZ })
    this.wantSave = true
    return true
  }

  timeLeft(): number | null {
    return this.countdown && !this.countdown.unlimited ? this.countdown.left / LOGIC_HZ : null
  }

  timeUsed(): number | null {
    return this.countdown ? this.countdown.elapsed / LOGIC_HZ : null
  }

  timerRunning(): boolean {
    return this.countdown !== null && (this.needle.state === 'buried' || this.needle.state === 'exposed')
  }

  /**
   * Port of Maker views.needleGoal. Guides the player once the needle is exposed, once the hay is
   * 99% cleared while the needle is still buried under the last crumbs, and back to the stand.
   */
  needleGoal(): NeedleGoal | null {
    if (this.disaster) return null
    const n = this.needle, p = this.player
    if (this.escape) {
      const text = this.canPickNeedle ? '拾取金针，带出草场'
        : n.carried() ? '已找到金针，带它离开草场' : this.escape.objective()
      return { kind: null, text }
    }
    const carrying = n.state === 'picked'
    if (!carrying && n.state !== 'exposed' && !(n.state === 'buried' && this.clearedPercent() >= 99)) return null
    const tx = carrying ? this.stand.x : n.x, tz = carrying ? this.stand.z : n.z
    const dx = tx - p.x, dz = tz - p.z
    const dist = Math.hypot(dx, dz)
    const rel = ((((Math.atan2(dx, dz) * 180) / Math.PI - p.yaw + 540) % 360) + 360) % 360 - 180
    const dir = GOAL_DIRS[Math.floor((((rel + 360) % 360) + 22.5) / 45) % 8]
    const meters = Math.floor(dist + 0.5)
    let text: string
    if (carrying) {
      text = dist < 2.5 ? '展示台就在这里，把针放上去' : `把针送回入口展示台 · ${dir} ${meters} 米`
      if (this.countdown) text += '（已停表）'
    } else if (this.canPickNeedle) {
      text = '对准金针并拾取，再送回入口展示台'
    } else {
      text = `${n.state === 'exposed' ? '寻找已露出的金针' : '草已基本清空，继续找针'} · ${dir} ${meters} 米`
      if (dist < 2.5) text += ' · 低头查看地面'
    }
    return { kind: carrying ? 'stand' : 'needle', text, dist, dir, rel }
  }

  applyPerks() {
    const ch = SKILL_TREE.charge, jp = SKILL_TREE.jump
    if (this.rogue) {
      const st = this.rogue.build.computeStats()
      // Mirror classic eco levels so Loot / Crates / Aura / Detector subsystems stay unified
      this.eco.levels.M01 = Math.min(5, st.midasLv)
      this.eco.levels.M02 = st.auraLv > 0 ? 1 : 0
      this.eco.levels.M03 = st.detectorLv > 0 ? 1 : 0
      this.eco.levels.M04 = st.detectorLv >= 3 ? 1 : 0
      this.eco.levels.X01 = Math.min(5, st.crateLv)
      this.eco.levels.X02 = st.crateLv >= 2 ? 1 : 0
      this.eco.levels.C01 = st.sprintLv > 0 ? 1 : 0
      this.eco.levels.C04 = st.sprintLv >= 3 ? 1 : 0
      this.eco.levels.J01 = st.jetpackLv >= 1 ? 1 : 0
      this.eco.levels.J02 = st.jetpackLv >= 2 ? 1 : 0
      this.player.speedMul = st.moveSpeedMul
      this.player.setPerks({
        charge: st.sprintLv > 0,
        chargeSpeed: ch.speed * st.moveSpeedMul,
        stamina: st.sprintLv > 0 ? ch.stamina + st.staminaBonusSec : 0,
        regen: ch.regen * st.staminaRegenMul,
        regenDelay: ch.regenDelay,
        restartFrac: ch.restartFrac,
        bulldoze: st.sprintLv >= 3,
        airJumps: st.jetpackLv >= 1 ? jp.airJumps : 0,
        airApex: jp.airApex,
        jetpack: st.jetpackLv >= 2,
        jetFuel: st.jetpackFuelSec || jp.jetFuel,
        jetAccel: jp.jetAccel,
        jetMaxUp: jp.jetMaxUp,
        jetRefill: jp.jetRefill * st.staminaRegenMul,
        jetHoldDelay: jp.jetHoldDelay,
        ceilingY: this.venue.ceilingY || jp.ceilingY,
      })
      return
    }
    const c2 = this.eco.level('C02'), c3 = this.eco.level('C03')
    if (this.siege) this.player.speedMul = 1 + 0.08 * this.eco.level('S01')
    this.player.setPerks({
      charge: this.eco.level('C01') > 0,
      chargeSpeed: ch.speed + ch.speedPerLv * c3,
      stamina: this.eco.level('C01') > 0 ? ch.stamina + ch.staminaPerLv * c2 : 0,
      regen: ch.regen * (1 + ch.regenPerLv * c2),
      regenDelay: ch.regenDelay,
      restartFrac: ch.restartFrac,
      bulldoze: this.eco.level('C04') > 0,
      airJumps: this.eco.level('J01') > 0 ? jp.airJumps : 0,
      airApex: jp.airApex,
      jetpack: this.eco.level('J02') > 0,
      jetFuel: jp.jetFuel,
      jetAccel: jp.jetAccel,
      jetMaxUp: jp.jetMaxUp,
      jetRefill: jp.jetRefill,
      jetHoldDelay: jp.jetHoldDelay,
      ceilingY: this.venue.ceilingY || jp.ceilingY,
    })
  }

  purchase(id: string) {
    if (this.escape) return { ok: false, cost: 0, level: 0, gap: 0 }
    const res = this.eco.purchase(id)
    if (res.ok) {
      this.applyPerks()
      this.tools.sync()
      this.wantSave = true
      this.events.push({ type: 'ToolPurchased', toolId: id, cost: res.cost, level: res.level })
    }
    return res
  }

  /** 海草塔：switch the held weapon among owned ones (plays the normal tool-switch delay). */
  switchRogueWeapon(id: string): boolean {
    if (!this.rogue || !this.rogue.build.switchWeapon(id as RogueWeaponId)) return false
    // Keep the remaining fire cooldown: switching back and forth must not bypass the fire rate.
    this.tools.switchTimer = TOOL_SWITCH_SEC
    this.tools.carry = 0
    this.tools.firing = false
    this.rogue.activeBeam = null
    this.wantSave = true
    return true
  }

  equip(id: string): boolean {
    const ok = this.eco.equip(id)
    if (ok) {
      this.tools.sync()
      this.wantSave = true
    }
    return ok
  }

  nearStand(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): boolean {
    const p = this.player, st = this.stand
    if ((p.x - st.x) ** 2 + (p.z - st.z) ** 2 <= st.nearR ** 2) return true
    // A-23：抖音版照 session.lua:463，碰撞盒外扩 0.05、高 +0.1
    const pad = TAPTAP_RULES ? 0.05 : 0.08, padY = TAPTAP_RULES ? 0.1 : 0.12
    const sw = st.size[0] * 0.5 + pad, sh = st.size[1] + padY, sd = st.size[2] * 0.5 + pad
    const lo = [st.x - sw, 0, st.z - sd], hi = [st.x + sw, sh, st.z + sd]
    const orig = [ox, oy, oz], dir = [dx, dy, dz]
    let tmin = 0, tmax = st.placeRange
    for (let a = 0; a < 3; a++) {
      if (Math.abs(dir[a]) < 1e-9) {
        if (orig[a] < lo[a] || orig[a] > hi[a]) return false
      } else {
        let t1 = (lo[a] - orig[a]) / dir[a], t2 = (hi[a] - orig[a]) / dir[a]
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp }
        if (t1 > tmin) tmin = t1
        if (t2 < tmax) tmax = t2
        if (tmin > tmax) return false
      }
    }
    return true
  }

  placeNeedle(): boolean {
    if (this.escape || !this.needle.placeOnStand()) return false
    this.canPlaceNeedle = false
    this.events.push({ type: 'NeedleStateChanged', from: 'picked', to: 'placed', x: this.stand.x, y: this.stand.topY, z: this.stand.z })
    if (this.rogue) {
      this.rogue.needlesReturned += 1
      if (this.rogue.needlesReturned < this.rogue.spec.needlesRequired) {
        // Dual-needle Boss floor: place the 2nd golden needle inside remaining hay!
        this.needle.place(this.level, deriveSeed(this.seed, `rogue_n_${this.rogue.needlesReturned}`))
        this.rogue.blinkCount = 0
        this.rogue.blinkExposeT = 0
        this.events.push({
          type: 'DualNeedleNext',
          done: this.rogue.needlesReturned,
          total: this.rogue.spec.needlesRequired,
        })
        this.wantSave = true
        return true
      }
    }
    if (this.disaster) this.disaster.deposited()
    else this.onSuccess()
    return true
  }

  onSuccess() {
    if (!this.stats.success) {
      this.stats.success = {
        playTime: this.playTime,
        searchTime: this.siege ? (this.timeUsed() ?? this.playTime) : undefined,
        clearedPercent: this.clearedPercent(),
        earned: this.eco.earned,
        purchases: this.eco.purchases,
        bestTool: this.eco.equipped,
      }
    }
    this.state = 'result'
    this.wantSave = true
  }

  continueAfterClear() {
    if (this.escape) return
    if (this.state === 'result' || (this.disaster && this.state === 'timeup')) {
      this.state = 'playing'
      this.postClear = true
    }
  }

  clear(cx: number, cy: number, cz: number, r: number, ticks: number, fallbackIdx: number | undefined, src: string, dx = 0, dy = -1, dz = 0, sourceHardHayMul?: number): { removed: number; reach: number } {
    // 抖音版分钟救灾：七种灾草的清理倍率（LUA game/session.lua:614）。
    if (this.disaster instanceof TapTapDisasterController) { ticks = this.disaster.attack(cx, cy, cz, r, ticks, src, fallbackIdx); r = this.disaster.hay.attackR }
    if (ticks <= 0) return { removed: 0, reach: 0 }
    if (this.rogue && this.rogue.spec.hardMul > 1.0) {
      const hardHayMul = sourceHardHayMul ?? this.rogue.build.computeStats().hardHayMul
      const effHard = Math.max(1.0, this.rogue.spec.hardMul / hardHayMul)
      ticks = Math.max(1, Math.round(ticks / effHard))
    }
    let bodyRemoved = 0, bodyReward = 0
    if (this.siege) {
      const dmg = this.siege.damage(cx, cy, cz, r, ticks, src, fallbackIdx)
      bodyRemoved = dmg.bodyRemoved
      bodyReward = dmg.bodyReward
      ticks = dmg.leftBudget
    }
    const { removed: gRem, reach, reward: gReward } = this.grid.removeSphere(cx, cy, cz, r, ticks, fallbackIdx)
    let removed = gRem + bodyRemoved
    // 没挂来源记账时 gReward === gRem；挂了（TAPTAP_RULES 的特殊关）按各自规则结算金币。
    let reward = gReward + bodyReward
    if (removed > 0) {
      if (!this.residueSwept && !this.monster && !this.disaster && !this.siege && !this.escape &&
          this.grid.initialTicks > 0 && this.grid.remaining <= this.grid.initialTicks * 0.001) {
        this.residueSwept = true
        const res = this.grid.clearResidue()
        removed += res; reward += res
      }
      this.stats.removedTicks += removed
      if (!this.escape) {
        this.loot.onRemoved(reward, { x: cx, y: cy, z: cz }, dx, dy, dz, this.playTime)
        this.crates.onRemoved(reward, cx, cy, cz, dx, dy, dz)
      }
      if (src === 'animal' || src === 'blast' || src === 'stampede') {
        this.stats.byAnimals += removed
        if (!this.plasmaBlasting) this.stats.animalTicks = (this.stats.animalTicks || 0) + removed
      } else if (src === 'fire' || src === 'tornado') {
        // 'tornado' 只在 TAPTAP_RULES 下出现（A-53）：烈焰龙卷仍计入称号「用火烧掉」统计，与原 233 一致。
        this.stats.fireTicks = (this.stats.fireTicks || 0) + removed
      }
    }
    return { removed, reach: reach || r }
  }

  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number): RayHit | null {
    if (this.escape) {
      range = this.escape.limitRay(ox, oy, oz, dx, dy, dz, range)
      if (range <= 0) return null
    }
    const hit = this.grid.raycast(ox, oy, oz, dx, dy, dz, range)
    if (this.escape) return this.escape.markerHit(ox, oy, oz, dx, dy, dz, range, hit)
    if (this.siege) return this.siege.ray(ox, oy, oz, dx, dy, dz, range, hit)
    return hit
  }

  cannonReady(): boolean {
    return this.eco.level('A01') > 0
  }

  fireCannon(): { ok: boolean; reason?: string; count?: number } {
    if (!this.cannonReady()) return { ok: false, reason: 'locked' }
    const free = this.crates.hasBuff('B04')
    if (this.cannon.charges <= 0 && !free) return { ok: false, reason: 'empty' }
    const [ox, oy, oz] = this.player.eye()
    const [dx, dy, dz] = this.player.forward()
    const reach = this.eco.level('A09') > 0 ? SKILL_TREE.cannon.homingRange : SKILL_TREE.cannon.range
    let aim = this.raycast(ox, oy, oz, dx, dy, dz, reach)
    if (this.monster && this.monster.weakRay(ox, oy, oz, dx, dy, dz, reach) !== null) {
      const w = { x: -0.4, y: 5.1, z: 0 }
      aim = { i: 0, j: 0, k: 0, idx: -1, x: w.x, y: w.y, z: w.z, nx: 0, ny: 1, nz: 0, t: Math.hypot(w.x - ox, w.y - oy, w.z - oz) }
    }
    const lo = Animals.loadout(this.eco, free)
    const n = this.animals.fire(lo, ox, oy, oz, dx, dy, dz, aim, this.player.y)
    if (n <= 0) return { ok: false, reason: 'none' }
    if (!free) {
      if (this.cannon.charges >= SKILL_TREE.cannon.charges) this.cannon.timer = 0
      this.cannon.charges -= 1
    }
    this.stats.shots += 1
    this.stats.animalsFired += n
    return { ok: true, count: n }
  }

  openCrate(crate: CrateItem) {
    const [dx, , dz] = this.player.forward()
    const hl = Math.hypot(dx, dz)
    const rx = hl > 1e-4 ? dz / hl : 1
    const rz = hl > 1e-4 ? -dx / hl : 0
    const reward = this.crates.open(crate, rx, rz)
    if (!reward) return null
    this.stats.cratesOpened += 1
    if (reward.coins > 0) {
      reward.coins *= this.boomCoinMul()
      this.loot.spawn('K' + crate.id, reward.coins, crate.x, crate.y - 0.2, crate.z, this.playTime)
    }
    // 海草塔：宝箱可能开出神装（每层最多 1 把，连续落空会提高概率），开出后看视频解锁。
    if (this.rogue && !crate.timer) {
      const floor = this.rogue.spec.floor
      const id = this.rogue.build.rollGodDrop(floor, rollSeed(this.seed, 'god', crate.id), rollSeed(this.seed, 'god_pick', crate.id), Date.now())
      if (id) this.events.push({ type: 'RogueGodDrop', weaponId: id, x: crate.x, y: crate.y, z: crate.z })
    }
    this.wantSave = true
    return reward
  }

  takePickup(pk: BubblePickup): string | null {
    const id = this.crates.take(pk)
    if (!id) return null
    const p = this.player
    if (id === 'B05') {
      const [ox, oy, oz] = p.eye()
      const [dx, dy, dz] = p.forward()
      const aim = this.grid.raycast(ox, oy, oz, dx, dy, dz, SKILL_TREE.bomb.range)
      this.animals.throwBomb(Animals.loadout(this.eco), ox, oy, oz, dx, dy, dz, aim)
    } else if (id === 'B06') {
      const [dx, , dz] = p.forward()
      this.animals.parade(Animals.loadout(this.eco), p.x, p.y, p.z, dx, dz)
    } else if (id === 'B07') {
      this.addTime(this.hourglassSec(), 'hourglass')
    }
    this.stats.pickups += 1
    this.wantSave = true
    return id
  }

  clearPendingInputs() {
    this.pendingEdges.jump = false
    this.pendingEdges.firePressed = false
    this.pendingEdges.interactPressed = false
    this.pendingEdges.cannonPressed = false
    this.pendingEdges.plasmaPressed = false
  }

  frame(dt: number, input: PlayerInput): number {
    dt = Math.min(dt, MAX_FRAME_DT)
    if (this.state !== 'playing') {
      this.clearPendingInputs()
      return 0
    }
    if (input.jump) this.pendingEdges.jump = true
    if (input.firePressed) this.pendingEdges.firePressed = true
    if (input.interactPressed) this.pendingEdges.interactPressed = true
    if (input.cannonPressed) this.pendingEdges.cannonPressed = true
    if (input.plasmaPressed) this.pendingEdges.plasmaPressed = true

    this.acc += dt
    let steps = 0
    while (this.acc >= STEP_SEC) {
      this.acc -= STEP_SEC
      const si = this.stepInputScratch
      si.moveX = input.moveX
      si.moveZ = input.moveZ
      si.sprint = input.sprint
      si.jumpHeld = input.jumpHeld
      si.fireHeld = input.fireHeld
      si.interactHeld = input.interactHeld
      si.pickRadius = input.pickRadius
      if (steps === 0) {
        si.jump = this.pendingEdges.jump
        si.firePressed = this.pendingEdges.firePressed
        si.interactPressed = this.pendingEdges.interactPressed
        si.cannonPressed = this.pendingEdges.cannonPressed
        si.plasmaPressed = this.pendingEdges.plasmaPressed
      } else {
        si.jump = false
        si.firePressed = false
        si.interactPressed = false
        si.cannonPressed = false
        si.plasmaPressed = false
      }
      this.clearPendingInputs()
      this.fixedStep(STEP_SEC, si)
      input.jump = false
      input.firePressed = false
      input.interactPressed = false
      input.cannonPressed = false
      input.plasmaPressed = false
      steps += 1
      if (this.state !== 'playing') {
        this.clearPendingInputs()
        break
      }
    }
    return steps
  }

  private subRay(ox: number, oy: number, oz: number, tx: number, ty: number, tz: number, range: number): RayHit | null {
    const dx = tx - ox, dy = ty - oy, dz = tz - oz
    const l = Math.hypot(dx, dy, dz)
    if (l < 1e-4) return null
    const ndx = dx / l, ndy = dy / l, ndz = dz / l
    const h = this.raycast(ox, oy, oz, ndx, ndy, ndz, range)
    if (h) { h.dx = ndx; h.dy = ndy; h.dz = ndz }
    return h
  }

  private stepRogueWeapon(
    dt: number,
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    hit: RayHit | null,
    fireHeld: boolean,
    firePressed: boolean,
    tool: EffectiveToolDef,
  ) {
    this.tools.switchTimer = Math.max(0, this.tools.switchTimer - dt)
    if (this.tools.switchTimer > 0) return

    const rt = this.rogue!
    const st = rt.build.computeStats()
    const w = st.weaponDef
    this.tools.firing = false
    const wantFire = fireHeld || firePressed
    const dmax = HAY_CFG.densityMax
    const hl = Math.hypot(dx, dz)
    const rx = hl > 1e-4 ? dz / hl : 1
    const rz = hl > 1e-4 ? -dx / hl : 0

    // Helper for passive procs shared across all 6 Rogue weapons
    const triggerRogueProcs = (hx: number, hy: number, hz: number, removed: number) => {
      if (removed <= 0) return
      if (st.scorchSec > 0) rt.addScorchZone(hx, hz, tool.radiusM * 1.1, st.scorchSec)
      if (st.stormLv > 0) {
        const effW1 = st.weaponDef.id === 'RW_VACUUM' ? Math.max(1, st.stormLv + 1) : st.stormLv
        this.storm.onWindHit({ i: 0, j: 0, k: 0, idx: 0, x: hx, y: hy, z: hz, nx: 0, ny: 1, nz: 0, t: 1 }, dx, dz, removed, effW1)
      }
      if (st.beastLv > 0) {
        rt.beastCharge += removed
        const thresh = Math.max(4500, Math.round(14000 / (1 + st.beastLv * 0.18)))
        if (rt.beastCharge >= thresh) {
          rt.beastCharge -= thresh
          const owned: ('A01' | 'A02' | 'A03')[] = st.beastLv >= 3 ? ['A01', 'A02'] : ['A01']
          const extra = st.beastLv >= 6 ? 2 : st.beastLv >= 5 ? 1 : 0
          const lo = { owned, best: owned[owned.length - 1], extra, stampede: 0, red: st.beastLv >= 6, gene: false, homing: true, backoff: Math.min(2, Math.floor(st.beastLv / 2)), free: true }
          this.animals.fire(lo, ox, oy, oz, dx, dy, dz, hit, this.player.y)
        }
      }
      if (st.chainBoomLv > 0) {
        rt.chainCharge += removed
        const thresh = Math.max(5500, Math.round(16000 * (1 - st.chainBoomLv * 0.08)))
        if (rt.chainCharge >= thresh) {
          rt.chainCharge -= thresh
          rt.addDelayedBlast(hx, hy + 0.2, hz, 1.3 + st.chainBoomLv * 0.22, 75 + st.chainBoomLv * 18, 0.08, 'chain')
        }
      }
      if (st.fusionLv > 0 && w.kind !== 'laser' && Math.random() < 0.14 + st.fusionLv * 0.05) {
        rt.addDelayedBlast(hx, hy, hz, 1.0 + st.fusionLv * 0.18, 45 + st.fusionLv * 14, 1.5, 'fusion')
      }
      if (st.voltLv > 0 && w.kind !== 'thunder' && Math.random() < 0.12 + st.voltLv * 0.07) {
        const hops = Math.min(6, 1 + st.voltLv)
        for (let k = 0; k < hops; k++) {
          const ang = (k / hops) * Math.PI * 2 + this.playTime
          const jx = hx + Math.cos(ang) * 1.8
          const jz = hz + Math.sin(ang) * 1.8
          this.clear(jx, hy, jz, 0.75, Math.round(22 * dmax), undefined, 'aura', 0, 1, 0)
          rt.damageRollingHayNear(jx, jz, 1.4, 38, this, st, e => this.events.push(e))
        }
        this.events.push({ type: 'ThunderArc', x: hx, y: hy + 0.2, z: hz, r: 2.0 })
      }
    }

    if (w.kind === 'animal') {
      if (wantFire && rt.weaponCd <= 0) {
        rt.weaponCd = Math.max(0.28, w.baseCadence * st.cadenceMul)
        rt.shotCount += 1
        const owned: ('A01' | 'A02' | 'A03')[] = ['A01']
        if (st.weaponLv >= 2) owned.push('A02')
        if (st.weaponLv >= 4) owned.push('A03')
        const baseExtra = st.weaponLv >= 6 ? 2 : st.weaponLv >= 3 ? 1 : 0
        const bonusExtra = (st.beastLv >= 6 ? 1 : 0) + (st.dualMul > 0 ? 1 : 0) + (st.splitCount > 0 && Math.random() < st.splitChance ? 1 : 0)
        const triggerStampede = st.weaponEvo && rt.shotCount % 3 === 0
        const lo = {
          owned,
          best: owned[owned.length - 1],
          extra: baseExtra + bonusExtra,
          stampede: triggerStampede ? 1.0 : 0,
          red: st.weaponLv >= 6 || st.weaponEvo,
          gene: st.weaponLv >= 5,
          homing: true,
          backoff: st.weaponLv >= 5 ? 2 : st.weaponLv >= 3 ? 1 : 0,
          free: true,
        }
        const n = this.animals.fire(lo, ox, oy, oz, dx, dy, dz, hit, this.player.y, {
          x: ox + rx * 0.20 + dx * 0.52,
          y: oy - 0.14 + dy * 0.30,
          z: oz + rz * 0.20 + dz * 0.52,
          flightMul: 1.55,
        })
        if (n > 0) {
          this.stats.shots += 1
          this.stats.animalsFired += n
          this.events.push({ type: 'Swing', tool: w.id })
          if (hit) {
            rt.damageRollingHayNear(hit.x, hit.z, 2.0, 45 * st.hardHayMul, this, st, e => this.events.push(e))
            if (rt.bossShellHp > 0 && Math.hypot(hit.x - this.needle.x, hit.z - this.needle.z) <= 2.4) {
              rt.damageBossShell(30 * st.hardHayMul, e => this.events.push(e))
            }
          }
        }
      }
      return
    }

    if (w.kind === 'plasma') {
      if (wantFire && rt.weaponCd <= 0) {
        rt.weaponCd = Math.max(0.35, w.baseCadence * st.cadenceMul)
        const maxDist = tool.rangeM
        const targetHit = this.raycast(ox, oy, oz, dx, dy, dz, maxDist)
        const tx = targetHit ? targetHit.x : ox + dx * maxDist
        const ty = targetHit ? targetHit.y : oy + dy * maxDist
        const tz = targetHit ? targetHit.z : oz + dz * maxDist
        const sx = ox + dx * 0.42 + rx * 0.14
        const sy = oy + dy * 0.42 - 0.10
        const sz = oz + dz * 0.42 + rz * 0.14
        let vx = tx - sx, vy = ty - sy, vz = tz - sz
        const vLen = Math.hypot(vx, vy, vz) || 1
        const speed = 24.0
        vx = (vx / vLen) * speed; vy = (vy / vLen) * speed; vz = (vz / vLen) * speed
        const armDur = st.weaponLv >= 2 ? 0.35 : 0.50
        const blastR = tool.radiusM * (st.dualMul > 0 ? 1.15 : 1.0)
        this.stats.shots += 1
        this.events.push({ type: 'PlasmaFired', x: sx, y: sy, z: sz })
        this.plasmaOrbs.push({
          id: this.plasmaSeq++,
          phase: 'fly',
          x: sx, y: sy, z: sz,
          px: sx, py: sy, pz: sz,
          bx: sx, by: sy, bz: sz,
          vx, vy, vz,
          age: 0,
          maxAge: Math.min(1.6, vLen / speed + 0.12),
          armTime: 0,
          armDuration: armDur,
          blastR, rogueStats: st,
        })
      }
      return
    }

    if (w.kind === 'thunder') {
      if (wantFire && rt.weaponCd <= 0) {
        rt.weaponCd = Math.max(0.16, w.baseCadence * st.cadenceMul)
        rt.swingCount += 1
        this.stats.swings += 1
        this.events.push({ type: 'Swing', tool: w.id })
        const reach = tool.rangeM
        const cx = hit ? hit.x : ox + dx * Math.min(reach, 4.2)
        const cy = hit ? hit.y : Math.max(0.35, oy + dy * Math.min(reach, 4.2))
        const cz = hit ? hit.z : oz + dz * Math.min(reach, 4.2)
        const swingTicks = Math.round(tool.rateUPerSec * rt.weaponCd * dmax * (1 + st.dualMul * 0.65))
        let totalRem = this.clear(cx, cy, cz, tool.radiusM, swingTicks, hit?.idx, 'aura', dx, dy, dz).removed
        // Side fan arcs
        for (const side of [-1, 1]) {
          const sx = cx + rx * side * tool.radiusM * 0.72
          const sz = cz + rz * side * tool.radiusM * 0.72
          totalRem += this.clear(sx, cy, sz, tool.radiusM * 0.75, Math.round(swingTicks * 0.5), undefined, 'aura', dx, dy, dz).removed
        }
        // Chain lightning hops
        const hops = (st.weaponLv >= 5 ? 4 : st.weaponLv >= 2 ? 2 : 1) * (st.voltLv >= 6 ? 2 : 1) + st.voltLv
        const hopPoints: { x: number; y: number; z: number }[] = []
        for (let k = 0; k < Math.min(8, hops); k++) {
          const ang = (k / Math.max(1, hops)) * Math.PI * 2 + rt.swingCount
          const jx = cx + Math.cos(ang) * (1.4 + (k % 3) * 0.7)
          const jz = cz + Math.sin(ang) * (1.4 + (k % 3) * 0.7)
          if (k < 4) hopPoints.push({ x: jx, y: cy + 0.15, z: jz })
          totalRem += this.clear(jx, cy, jz, 0.85 * st.radiusMul, Math.round(swingTicks * 0.35), undefined, 'aura', 0, 1, 0).removed
          rt.damageRollingHayNear(jx, jz, 1.5, 55 * st.hardHayMul, this, st, e => this.events.push(e))
        }
        rt.damageRollingHayNear(cx, cz, tool.radiusM * 1.4, 70 * st.hardHayMul, this, st, e => this.events.push(e))
        if (rt.bossShellHp > 0 && Math.hypot(cx - this.needle.x, cz - this.needle.z) <= tool.radiusM + 1.4) {
          rt.damageBossShell(42 * st.hardHayMul, e => this.events.push(e))
        }
        this.events.push({
          type: 'ThunderArc',
          x: cx, y: cy + 0.15, z: cz,
          r: tool.radiusM * (st.weaponEvo ? 1.5 : 1.0),
          hops: hopPoints,
          dual: st.dualMul > 0,
          evo: st.weaponEvo,
        })
        // Lv3+: Every 4th swing (Lv6: every 3rd swing) summons vertical Sky Lightning Bolt!
        const boltEvery = st.weaponLv >= 6 ? 3 : 4
        if (st.weaponLv >= 3 && rt.swingCount % boltEvery === 0) {
          const bolts = st.weaponLv >= 6 ? 2 : 1
          for (let b = 0; b < bolts; b++) {
            const bx = cx + (b === 0 ? 0 : rx * 1.8)
            const bz = cz + (b === 0 ? 0 : rz * 1.8)
            for (let yStep = 0.5; yStep <= 4.5; yStep += 1.0) {
              totalRem += this.clear(bx, yStep, bz, tool.radiusM * 0.9, Math.round(swingTicks * 0.8), undefined, 'blast', 0, -1, 0).removed
            }
            this.events.push({ type: 'ThunderBolt', x: bx, y: 0.2, z: bz, r: tool.radiusM })
          }
        }
        // EVO 360-degree storm pulse around player
        if (st.weaponEvo) {
          totalRem += this.clear(this.player.x, this.player.y + 0.8, this.player.z, tool.radiusM * 1.6, Math.round(swingTicks * 0.65), undefined, 'blast', 0, 1, 0).removed
          rt.addScorchZone(cx, cz, tool.radiusM * 1.4, 10)
        }
        triggerRogueProcs(cx, cy, cz, totalRem)
      }
      return
    }

    if (w.kind === 'laser') {
      // 激光巨枪：射出高亮红光束，不是立刻烧，1–3 秒后整条光轨轰然熔断塌陷！
      if (fireHeld) {
        const range = tool.rangeM
        const lHit = this.raycast(ox, oy, oz, dx, dy, dz, range)
        const tx = lHit ? lHit.x : ox + dx * range
        const ty = lHit ? lHit.y : oy + dy * range
        const tz = lHit ? lHit.z : oz + dz * range
        const sideTargets: { x: number; y: number; z: number }[] = []
        let dualTarget: { x: number; y: number; z: number } | undefined
        if (st.dualMul > 0) {
          const dOff = 0.55 + tool.radiusM * 0.35
          const hDual = this.subRay(ox, oy, oz, tx - rx * dOff, ty, tz - rz * dOff, range + 0.5)
          dualTarget = hDual
            ? { x: hDual.x, y: hDual.y, z: hDual.z }
            : { x: tx - rx * dOff, y: ty, z: tz - rz * dOff }
        }
        this.tools.firing = true
        if (lHit) {
          const maxMarks = st.weaponLv >= 4 ? 64 : 42
          const colH = this.grid.colH[lHit.i + this.grid.nx * lHit.k] || 2
          const thicknessScale = colH <= 2 ? 0.72 : colH >= 6 ? 1.22 : 1.0
          const delaySec = Math.max(0.95, Math.min(3.0, st.laserDelaySec * thicknessScale))
          const powerU = tool.rateUPerSec * 0.55 * (1 + st.dualMul * 0.5)
          rt.addLaserMark(
            lHit.x, lHit.y, lHit.z,
            tool.radiusM, powerU, delaySec, st.laserFocusMul,
            st.weaponEvo, st.weaponLv >= 3, maxMarks, dt,
          )
          // Lv6 Tri-Prism or RS_SPLIT: paint 2 offset parallel thermal lines!
          const wantSideBeams = st.weaponLv >= 6 || st.weaponEvo || (st.splitCount > 0 && Math.random() < st.splitChance)
          if (wantSideBeams) {
            const off = tool.radiusM * 1.25
            for (const s of [-1, 1]) {
              const hs = this.subRay(ox, oy, oz, lHit.x + rx * off * s, lHit.y, lHit.z + rz * off * s, range + 0.5)
              if (hs) {
                sideTargets.push({ x: hs.x, y: hs.y, z: hs.z })
                rt.addLaserMark(
                  hs.x, hs.y, hs.z,
                  tool.radiusM * 0.85, powerU * 0.8, delaySec, st.laserFocusMul,
                  st.weaponEvo, st.weaponLv >= 3, maxMarks, dt,
                )
              }
            }
          }
          rt.damageRollingHayNear(lHit.x, lHit.z, tool.radiusM * 1.1, 40 * dt * st.rateMul, this, st, e => this.events.push(e))
        }
        rt.activeBeam = {
          ox, oy: oy - 0.08, oz, tx, ty, tz,
          evo: st.weaponEvo, ttl: 0.09,
          dualTarget,
          sideTargets: sideTargets.length > 0 ? sideTargets : undefined,
        }
      }
      return
    }

    // Continuous RW_INCIN (fire) & RW_VACUUM (wind)
    this.tools.firing = Boolean(fireHeld)
    if (fireHeld && hit) {
      const src = w.kind === 'wind' ? 'wind' : 'fire'
      const ticks = Math.max(1, Math.round(tool.rateUPerSec * dt * dmax * this.tools.multiplier))
      let rem = this.applyHit(hit, dx, dy, dz, tool, ticks, src)
      if (w.kind === 'fire' && rem > 0) this.storm.recordFireHit(hit.x, hit.y, hit.z)
      if (w.kind === 'wind' && rem > 0 && (st.weaponLv >= 3 || st.stormLv > 0)) {
        this.storm.onWindHit(hit, dx, dz, rem, Math.max(1, st.stormLv || 1))
      }
      if (st.dualMul > 0) {
        const off = SKILL_TREE.flame.dualOffset + tool.radiusM * 0.4
        const h2 = this.subRay(ox, oy, oz, hit.x - rx * off, hit.y, hit.z - rz * off, tool.rangeM + 0.5)
        if (h2) {
          this.aim2 = h2
          rem += this.applyHit(h2, h2.dx || dx, h2.dy || dy, h2.dz || dz, tool, Math.max(1, Math.round(ticks * st.dualMul)), src)
        }
      }
      if (st.splitCount > 0 && Math.random() < st.splitChance) {
        const off = tool.radiusM * 1.15
        for (const s of [-1, 1]) {
          const hs = this.subRay(ox, oy, oz, hit.x + rx * off * s, hit.y, hit.z + rz * off * s, tool.rangeM + 0.5)
          if (hs) {
            this.sideAims.push(hs)
            rem += this.applyHit(hs, hs.dx || dx, hs.dy || dy, hs.dz || dz, tool, Math.max(1, Math.round(ticks * 0.35)), src)
          }
        }
      }
      rt.damageRollingHayNear(hit.x, hit.z, tool.radiusM * 1.2, 75 * dt * st.rateMul, this, st, e => this.events.push(e))
      if (rt.bossShellHp > 0 && Math.hypot(hit.x - this.needle.x, hit.z - this.needle.z) <= tool.radiusM + 1.2) {
        rt.damageBossShell(55 * dt * st.rateMul * st.hardHayMul, e => this.events.push(e))
      }
      triggerRogueProcs(hit.x, hit.y, hit.z, rem)
    }
  }

  private applyHit(hit: RayHit, dx: number, dy: number, dz: number, tool: EffectiveToolDef, ticks: number, src: string): number {
    if (this.escape && tool.fire) this.escape.registerHit(hit)
    const push = Math.min(tool.radiusM * 0.6, 0.15)
    const cx = hit.x + dx * push, cy = hit.y + dy * push, cz = hit.z + dz * push
    // Straw-bundle hits carry a negative id the grid ignores but the siege body uses as fallback.
    const fallback = hit.idx >= 0 || hit.runnerId !== undefined ? hit.idx : undefined
    const { removed, reach } = this.clear(cx, cy, cz, tool.radiusM, ticks, fallback, src, dx, dy, dz)
    if (removed > 0) {
      this.events.push({
        type: 'HayRemoved',
        sourceId: tool.id, removedDensity: removed, fx: src,
        x: hit.x, y: hit.y, z: hit.z,
        nx: hit.nx, ny: hit.ny, nz: hit.nz,
        r: tool.radiusM, cx, cy, cz, reach,
      })
    }
    return removed
  }

  fixedStep(dt: number, input: PlayerInput) {
    if (this.disaster && !this.disaster.beforeStep(input)) return
    this.playTime += dt
    if (this.boom) this.boom.update(dt)
    if (this.postClear) this.stats.postClearTime += dt

    const p = this.player
    const wasCharging = p.charging
    const prevX = p.x, prevZ = p.z
    p.update(dt, input)
    if (p.jumpedThisStep || p.airJumpedThisStep) this.events.push({ type: 'Jump', air: p.airJumpedThisStep })
    if (p.charging && !wasCharging) this.events.push({ type: 'ChargeStart' })

    const [ox, oy, oz] = p.eye()
    const [dx, dy, dz] = p.forward()
    const star = this.crates.hasBuff('B01')
    const base = this.tools.def(false)
    const tool = this.toolDef()
    if (TAPTAP_RULES) {
      // A-05：session.lua:443、:856-861。B03 只给「连续工具、还没双持」生成双持副本；
      // 已有 F01（本来就双持）或节奏工具时清理 ×2。海草塔手持神装仍按 not tool.dual。
      const rogueWeapon = Boolean(this.rogue && !this.rogue.build.usesStarterTool())
      const doubled = rogueWeapon ? !tool.dual : base.cadence !== null || base.dual
      this.tools.multiplier = this.crates.hasBuff('B03') && doubled ? 2.0 : 1.0
    } else {
      this.tools.multiplier = this.crates.hasBuff('B03') && !tool.dual ? 2.0 : 1.0
    }
    if (this.disaster) {
      this.tools.multiplier *= this.disaster.aidRush > 0 ? 1.5 : this.disaster.power > 0 ? 1.25 : 1.0
    }
    this.loot.coinMul = this.totalCoinMul()

    let hit = this.raycast(ox, oy, oz, dx, dy, dz, tool.rangeM)
    // 抖音版分钟救灾：设备缠草堆的瞄准辅助（LUA game/session.lua:861）。
    if (this.disaster instanceof TapTapDisasterController) hit = this.disaster.taskAim(ox, oy, oz, dx, dy, dz, tool.rangeM, hit)
    this.aim = hit

    // Bubble pickup check
    const pkHit = this.crates.rayHitPickup(ox, oy, oz, dx, dy, dz, SKILL_TREE.crates.breakRange)
    // A-26：抖音版照 session.lua:865、:881，气泡 / 箱子在草面后 0.2 m 内仍算对准
    const aimTol = TAPTAP_RULES ? 0.2 : 0.25
    const pk = pkHit && (!hit || pkHit.t <= hit.t + aimTol) ? pkHit.pickup : null
    this.aimPickup = pk
    let took = false
    if (pk && (input.firePressed || input.interactPressed)) {
      took = this.takePickup(pk) !== null
      this.aimPickup = null
    }
    if (!took) {
      const tp = this.crates.touchPickup(p.x, p.y, p.z)
      if (tp) took = this.takePickup(tp) !== null
    }
    if (this.treasure && !took) {
      took = this.treasure.step(ox, oy, oz, dx, dy, dz, hit?.t, Boolean(input.interactPressed), Boolean(input.firePressed), e => this.events.push(e))
    }

    // Crate check
    const crHit = this.crates.rayHit(ox, oy, oz, dx, dy, dz, SKILL_TREE.crates.breakRange)
    const crate = !this.aimPickup && !this.treasure?.aim && crHit && (!hit || crHit.t <= hit.t + aimTol) ? crHit.crate : null
    this.aimCrate = crate
    if (crate && !took && (input.firePressed || input.interactPressed || (input.fireHeld && tool.cadence === null))) {
      this.openCrate(crate)
      this.aimCrate = null
    }

    this.aim2 = null
    this.sideAims = []
    if (this.rogue && !this.rogue.build.usesStarterTool()) {
      this.stepRogueWeapon(dt, ox, oy, oz, dx, dy, dz, hit, Boolean(input.fireHeld), Boolean(input.firePressed), tool)
    } else {
      const ticks = this.tools.update(dt, Boolean(input.fireHeld), Boolean(input.firePressed), hit !== null)
      if (this.escape && ticks === 0 && hit && tool.fire && tool.cadence !== null && input.fireHeld && this.tools.switchTimer <= 0) {
        this.escape.registerHit(hit)
      }
      if (this.tools.swing) {
        this.stats.swings += 1
        this.events.push({ type: 'Swing', tool: tool.id })
      }
      if (this.monster) {
        // TapTap 只有火系能打断（session.lua:905），233 风系也算。
        this.monster.fireStep(dt, Boolean((tool.fire || (tool.wind && !TAPTAP_RULES)) && input.fireHeld && this.tools.switchTimer <= 0), ox, oy, oz, dx, dy, dz, tool.rangeM)
      }

      if (hit && ticks > 0) {
        const src = tool.fire ? 'fire' : tool.wind ? 'wind' : 'hand'
        const remMain = this.applyHit(hit, dx, dy, dz, tool, ticks, src)
        if (tool.fire && remMain > 0) this.storm.recordFireHit(hit.x, hit.y, hit.z)
        if (tool.wind && remMain > 0) this.storm.onWindHit(hit, dx, dz, remMain, this.eco.level('W01'))
        const hl = Math.hypot(dx, dz)
        const rx = hl > 1e-4 ? dz / hl : 1
        const rz = hl > 1e-4 ? -dx / hl : 0
        let ux = -rz * dy, uy = rz * dx - rx * dz, uz = rx * dy
        const ul = Math.hypot(ux, uy, uz)
        if (ul > 1e-4) { ux /= ul; uy /= ul; uz /= ul } else { ux = 0; uy = 1; uz = 0 }
        if (uy < 0) { ux = -ux; uy = -uy; uz = -uz }

        if (tool.dual && this.tools.firing) {
          const off = SKILL_TREE.flame.dualOffset + tool.radiusM * 0.4
          const h2 = this.subRay(ox, oy, oz, hit.x - rx * off, hit.y, hit.z - rz * off, tool.rangeM + 0.5)
          if (h2) {
            this.aim2 = h2
            const rem2 = this.applyHit(h2, h2.dx || dx, h2.dy || dy, h2.dz || dz, tool, ticks, src)
            if (tool.wind && rem2 > 0) this.storm.onWindHit(h2, h2.dx || dx, h2.dz || dz, rem2, this.eco.level('W01'))
          }
        }
        // A-24：抖音版照 session.lua:928，五管齐喷只对火系生效
        if (star && (tool.fire || (!TAPTAP_RULES && tool.wind))) {
          const sideTicks = Math.max(1, Math.round(ticks * 0.25))
          const off = tool.radiusM * 1.3 + 0.2
          const dirs: Point3[] = [[rx, 0, rz], [-rx, 0, -rz], [ux, uy, uz], [-ux, -uy, -uz]]
          for (const o of dirs) {
            const hs = this.subRay(ox, oy, oz, hit.x + o[0] * off, hit.y + o[1] * off, hit.z + o[2] * off, tool.rangeM + 0.8)
            if (hs) {
              this.sideAims.push(hs)
              this.applyHit(hs, hs.dx || dx, hs.dy || dy, hs.dz || dz, tool, sideTicks, src)
            }
          }
        }
      }
    }

    // C04 Bulldoze
    if (p.charging && p.perks.bulldoze) {
      const hl = Math.hypot(dx, dz)
      if (hl > 1e-4) {
        const fx = dx / hl, fz = dz / hl
        const rx = fz, rz = -fx
        const vx = rx * (input.moveX || 0) + fx * (input.moveZ || 0)
        const vz = rz * (input.moveX || 0) + fz * (input.moveZ || 0)
        const vl = Math.hypot(vx, vz)
        if (vl > 1e-3) {
          const nvx = vx / vl, nvz = vz / vl
          const ch = SKILL_TREE.charge
          p.bulldozeCarry += (ch.bulldozeU * dt * HAY_CFG.densityMax) / 3
          const b = Math.floor(p.bulldozeCarry)
          p.bulldozeCarry -= b
          if (b > 0) {
            const ax = p.x + nvx * (PLAYER_CFG.radius + ch.bulldozeAhead)
            const az = p.z + nvz * (PLAYER_CFG.radius + ch.bulldozeAhead)
            const r1 = this.clear(ax, p.y + 0.5, az, ch.bulldozeR, b, undefined, 'bulldoze').removed
            const r2 = this.clear(ax, p.y + 1.05, az, ch.bulldozeR, b, undefined, 'bulldoze').removed
            const r3 = this.clear(ax, p.y + 1.6, az, ch.bulldozeR, b, undefined, 'bulldoze').removed
            if (r1 + r2 + r3 > 0) {
              this.events.push({ type: 'HayRemoved', sourceId: 'C04', removedDensity: r1 + r2 + r3, fx: 'bulldoze', x: ax, y: p.y + 0.9, z: az, nx: nvx, ny: 0.3, nz: nvz, r: ch.bulldozeR })
            }
          }
        }
      }
    }

    // M02 Electric Aura (supports RB_AURA expanded radius in Rogue mode)
    const auraR = this.rogue ? this.rogue.build.computeStats().auraRadius : (this.eco.level('M02') > 0 ? SKILL_TREE.aura.radius : 0)
    if (auraR > 0) {
      this.auraTimer += dt
      if (this.auraTimer >= SKILL_TREE.aura.tick) {
        this.auraTimer -= SKILL_TREE.aura.tick
        const rateMul = this.rogue ? 1 + this.rogue.build.computeStats().auraLv * 0.35 : 1
        const b = Math.floor(SKILL_TREE.aura.rateU * rateMul * SKILL_TREE.aura.tick * HAY_CFG.densityMax)
        const { removed } = this.clear(p.x, p.y + 0.9, p.z, auraR, b, undefined, 'aura')
        if (removed > 0) this.events.push({ type: 'AuraZap', removed })
      }
    }

    // Animal Cannon
    if (this.cannonReady()) {
      if (this.cannon.charges < SKILL_TREE.cannon.charges) {
        const dailyMut = this.daily ? DAILY_MUTATOR_BY_ID[this.daily.mutatorId] : undefined
        const cMul = (this.crates.hasBuff('B04') ? 6 : 1) * (dailyMut?.cannonRateMul || 1)
        this.cannon.timer += dt * cMul
        if (this.cannon.timer >= SKILL_TREE.cannon.recharge) {
          this.cannon.timer -= SKILL_TREE.cannon.recharge
          this.cannon.charges += 1
        }
      } else {
        this.cannon.timer = 0
      }
      if (input.cannonPressed) {
        const res = this.fireCannon()
        if (!res.ok) this.events.push({ type: 'CannonEmpty', reason: res.reason })
      }
    }

    // 1.1 Storm Vacuum Pull & Fire Tornadoes
    if (tool.wind && this.tools.firing) {
      this.storm.pullPickupsAndCoins(dt, p.x, p.y, p.z, this.crates.pickups, this.loot.coins, tool.magnetR)
    }
    this.storm.update(dt, (tx, ty, tz, tr, tt, src) => this.clear(tx, ty, tz, tr, tt, undefined, src, 0, -1, 0).removed)
    for (const e of this.storm.popEvents()) this.events.push(e)

    // 抖音版广告武器礼包：本局有效游玩满 1 / 3 分钟各发一次解锁事件（LUA/game/session.lua:1015-1017）
    if (this.adWeapons) this.adWeapons.updateNotifications(this.playTime, this.eco, e => this.events.push(e))

    // Overload Blue-Flame Plasma Cannon (10s CD)
    if (this.plasmaCooldown > 0) {
      this.plasmaCooldown = Math.max(0, this.plasmaCooldown - dt)
    }
    if (input.plasmaPressed && this.plasmaAvailable()) {
      const pRes = this.firePlasmaCannon()
      if (!pRes.ok && pRes.wait) {
        this.events.push({ type: 'PlasmaCooldown', wait: pRes.wait })
      }
    }
    if (this.plasmaOrbs.length > 0) {
      this.updatePlasmaOrbs(dt)
    }

    this.animals.update(
      dt,
      (ax, ay, az, ar, at, src) => this.clear(ax, ay, az, ar, at, undefined, src).removed,
      this.monster ? a => this.monster!.animalCheck(a) : undefined,
    )
    for (const e of this.animals.popEvents()) this.events.push(e)

    // Magnet & Coins
    let magnet = this.loot.cfg.magnetRadius
    if (this.eco.level('M02') > 0) magnet += SKILL_TREE.aura.magnetBonus
    if (tool.wind) magnet = Math.max(magnet, this.tools.firing ? (tool.magnetR || 9.0) : magnet + SKILL_TREE.wind.passiveMagnetBonus)
    const dailyMut = this.daily ? DAILY_MUTATOR_BY_ID[this.daily.mutatorId] : undefined
    if (dailyMut?.magnetBonus) magnet += dailyMut.magnetBonus
    if (this.crates.hasBuff('B02')) magnet = Math.max(magnet, 8)
    const earnedBefore = this.eco.earned
    this.loot.update(dt, p.x, p.y, p.z, magnet, this.playTime)
    for (const e of this.loot.popEvents()) {
      // A-14：session.lua:1041，记下第一枚金币到账时间（新手提示 firstCoin）
      if (TAPTAP_RULES && e.type === 'CoinsGranted' && this.stats.firstCoinAt === undefined) this.stats.firstCoinAt = this.playTime
      this.events.push(e)
    }

    this.crates.update(dt)
    for (const e of this.crates.popEvents()) this.events.push(e)
    if (this.postClear) this.stats.postClearCoins += this.eco.earned - earnedBefore

    if (this.escape) {
      this.escape.burn(dt, e => this.events.push(e))
      this.escape.collectNear(e => this.events.push(e))
    }

    // Rogue Floor Dynamic Hazards (laser burn, rolling hay, regrowth, moving/blinking needle)
    if (this.rogue) {
      this.rogue.update(dt, this, this.rogue.build.computeStats(), e => this.events.push(e))
    }

    // Needle reveal & pick & place
    if (this.rogue && this.needle.state === 'buried') {
      const rSt = this.rogue.build.computeStats()
      if (rSt.needleRevealBonus > 0) {
        const [ni, nj, nk] = this.grid.cellOf(this.needle.x, this.needle.y, this.needle.z)
        const sum = this.grid.get(ni, nj, nk) + this.grid.get(ni, Math.min(this.grid.ny - 1, nj + 1), nk)
        if (sum <= 2 + Math.round(rSt.needleRevealBonus * 2)) {
          this.needle.state = 'exposed'
          this.events.push({ type: 'NeedleStateChanged', from: 'buried', to: 'exposed', x: this.needle.x, y: this.needle.y, z: this.needle.z })
          this.wantSave = true
        }
      }
    }
    if (this.needle.update() === 'exposed') {
      this.events.push({ type: 'NeedleStateChanged', from: 'buried', to: 'exposed', x: this.needle.x, y: this.needle.y, z: this.needle.z })
      this.wantSave = true
    }
    const bossLocked = Boolean(this.rogue && this.rogue.bossShellHp > 0)
    const rogueEye = this.rogue ? this.rogue.build.computeStats() : null
    const autoPickDist = rogueEye && rogueEye.needleEyeLv > 0 && this.needle.state === 'exposed' && !bossLocked
      ? Math.hypot(this.needle.x - p.x, this.needle.z - p.z)
      : Infinity
    this.canPickNeedle = !bossLocked && (
      this.needle.canPick(ox, oy, oz, dx, dy, dz, input.pickRadius) ||
      (rogueEye !== null && autoPickDist <= rogueEye.needlePickRange)
    )
    if (this.canPickNeedle && this.escape) {
      this.canPickNeedle = this.escape.lineClear(ox, oy, oz, this.needle.x, this.needle.y, this.needle.z)
    }
    let placedPress = false
    const autoMagnetPick = Boolean(rogueEye && rogueEye.needleEyeLv >= 5 && autoPickDist <= rogueEye.needlePickRange * 0.72)
    if (this.canPickNeedle && (input.interactPressed || autoMagnetPick) && this.needle.pick()) {
      this.events.push({ type: 'NeedleStateChanged', from: 'exposed', to: 'picked', x: this.needle.x, y: this.needle.y, z: this.needle.z })
      this.stats.needlePickedAt = this.playTime
      this.wantSave = true
      placedPress = true
    }
    this.canPlaceNeedle = !this.escape && this.needle.carried() && this.nearStand(ox, oy, oz, dx, dy, dz)
    if (this.canPlaceNeedle && !placedPress && (input.interactPressed || input.firePressed)) {
      this.placeNeedle()
      if (!this.disaster || this.disaster.done) return
    }

    if (this.monster) this.monster.update(dt)

    // M03 Metal Detector (+ M04 Sonar Filter in Treasure Hunt + RB_DETECTOR in Rogue Tower)
    if (!this.escape && this.eco.level('M03') > 0 && (this.needle.state === 'buried' || this.needle.state === 'exposed' || this.treasure !== null || this.rogue !== null)) {
      this.detTimer -= dt
      if (this.detTimer <= 0) {
        this.detTimer = this.rogue && this.rogue.build.baseLv('RB_DETECTOR') >= 2 ? 0.14 : SKILL_TREE.detector.refresh
        if (this.rogue) {
          this.detector = this.rogue.detectorSignal(p.x, p.y, p.z, p.yaw, this.needle, this.rogue.build.computeStats())
        } else if (this.treasure) {
          this.detector = this.treasure.detectorSignal(p.x, p.y, p.z, this.eco.level('M04') > 0, p.yaw)
        } else if (this.needle.state === 'buried' || this.needle.state === 'exposed') {
          const d = Math.hypot(this.needle.x - p.x, this.needle.y - (p.y + 1.0), this.needle.z - p.z)
          const b = SKILL_TREE.detector.bands
          const band = d <= b[0] ? 4 : d <= b[1] ? 3 : d <= b[2] ? 2 : 1
          const sonar = this.eco.level('M04') > 0
          this.detector = { band, dist: d, kind: 'needle', label: '金针信号', filtered: sonar }
          if (TAPTAP_RULES && sonar) {
            // A-19：session.lua:1125-1139，声呐报出金针方位 + 米数，5 米内准星出锁定环
            this.detector.sonar = true
            this.detector.ring = d <= 5 ? 30 : undefined
            this.detector.text = `声呐锁定 · 金针 ${compassDir(p.x, p.z, p.yaw, this.needle.x, this.needle.z)} ${Math.floor(d + 0.5)}m`
          }
        } else {
          this.detector = null
        }
      }
    } else {
      this.detector = null
    }

    if (this.escape) this.escape.updateSearch(dt) // 抖音版定位器（LUA/game/session.lua:1110-1111），233 规则下不做事
    if (this.escape && this.escape.afterMove(prevX, prevZ)) {
      if (this.needle.carried()) this.needle.placeOnStand()
      this.onSuccess()
      return
    }

    if (this.disaster) this.disaster.advance(input)
    if (this.siege) this.siege.advance(dt)
    this.tickCountdown()

    if (this.mechaTrialSec > 0 && this.state === 'playing') {
      this.mechaTrialSec = Math.max(0, this.mechaTrialSec - dt)
      if (this.mechaTrialSec <= 0) {
        if (this.mechaTempGrant && !this.mechaActive) {
          delete this.eco.levels.T05
          const fallback = this.eco.owned(this.mechaPrevTool) ? this.mechaPrevTool : 'T00'
          this.eco.equip(fallback)
          this.tools.sync()
        }
        this.mechaTempGrant = false
        this.wantSave = true
        this.events.push({ type: 'MechaTrialEnded' })
      }
    }

    if (this.stormTrialSec > 0 && this.state === 'playing') {
      this.stormTrialSec = Math.max(0, this.stormTrialSec - dt)
      if (this.stormTrialSec <= 0) {
        if (!this.stormActive) {
          if (this.stormTempGrantT06) delete this.eco.levels.T06
          if (this.stormTempGrantW01) delete this.eco.levels.W01
          if (this.eco.equipped === 'T06' && !this.eco.owned('T06')) {
            const fallback = this.eco.owned(this.stormPrevTool) ? this.stormPrevTool : 'T00'
            this.eco.equip(fallback)
            this.tools.sync()
          }
        }
        this.stormTempGrantT06 = false
        this.stormTempGrantW01 = false
        this.wantSave = true
        this.events.push({ type: 'StormTrialEnded' })
      }
    }

    this.autosaveTimer += dt
    if (this.autosaveTimer >= AUTOSAVE_SEC) {
      this.autosaveTimer = 0
      this.wantSave = true
    }
  }

  private tickCountdown() {
    const cd = this.countdown
    if (!cd || this.state !== 'playing' || !this.timerRunning()) return
    if (cd.unlimited) {
      cd.elapsed += 1
      return
    }
    if (cd.left > 0) {
      cd.left -= 1
      cd.elapsed += 1
    }
    if (cd.left > 0) return
    for (const pk of this.crates.pickups) {
      if (pk.buff === 'B07' && pk.age < this.crates.revealOf(pk) + 1.0) return
    }
    this.state = 'timeup'
    this.wantSave = true
    this.events.push({ type: 'TimeUp' })
  }

  interactionKind(): 'pickup' | 'crate' | 'pick_needle' | 'place_needle' | 'disaster' | 'curio' | 'decoy' | null {
    if (this.disaster && this.disaster.focus && this.disaster.ready(this.disaster.focus.id)) return 'disaster'
    if (this.canPlaceNeedle) return 'place_needle'
    if (this.canPickNeedle) return 'pick_needle'
    if (this.aimPickup) return 'pickup'
    if (this.treasure?.aim) return this.treasure.aim.kind
    if (this.aimCrate) return 'crate'
    return null
  }

  // Capture only state touched by the six reward actions. Restore in place so the
  // renderer, controllers, and input keep their live references and transient state.
  captureRewardRollback(restoreGrid = false): () => void {
    const economy = this.eco.snapshot()
    const chest = this.chestBonus.snapshot()
    const boom = this.boom ? { ...this.boom } : null
    const escape = this.escape ? { ...this.escape } : null
    const disaster = this.disaster ? { ...this.disaster } : null
    const disasterHay = this.disaster instanceof TapTapDisasterController ? this.disaster.captureRollback() : null
    const player = { ...this.player }, tools = { ...this.tools }
    const cannon = { ...this.cannon }, countdown = this.countdown ? { ...this.countdown } : null
    const state = this.state, wantSave = this.wantSave, eventCount = this.events.length
    const mechaSnap = {
      mechaActive: this.mechaActive,
      mechaTrialSec: this.mechaTrialSec,
      mechaTrialUsed: this.mechaTrialUsed,
      mechaTempGrant: this.mechaTempGrant,
      mechaPrevTool: this.mechaPrevTool,
    }
    const stormTrialSnap = {
      stormActive: this.stormActive,
      stormTrialSec: this.stormTrialSec,
      stormTrialUsed: this.stormTrialUsed,
      stormTempGrantT06: this.stormTempGrantT06,
      stormTempGrantW01: this.stormTempGrantW01,
      stormPrevTool: this.stormPrevTool,
    }
    const adRewards = JSON.parse(JSON.stringify(this.adRewards)) as DurableAdState
    const adWeaponsSnap = this.adWeapons ? this.adWeapons.snapshot() : null
    const rollbackBuffs = this.crates.captureBuffRollback()
    const endless = this.adSource
    const endlessState = endless ? JSON.parse(JSON.stringify(endless.snapshot())) : null
    const density = restoreGrid ? this.grid.D.slice() : null
    const remaining = this.grid.remaining
    return () => {
      this.eco.restore(economy)
      this.chestBonus.restore(chest)
      if (this.boom && boom) Object.assign(this.boom, boom)
      if (this.escape && escape) Object.assign(this.escape, escape)
      if (this.disaster && disaster) Object.assign(this.disaster, disaster)
      disasterHay?.()
      Object.assign(this.player, player)
      Object.assign(this.tools, tools)
      Object.assign(this.cannon, cannon)
      if (this.countdown && countdown) Object.assign(this.countdown, countdown)
      this.state = state
      this.wantSave = wantSave
      this.mechaActive = mechaSnap.mechaActive
      this.mechaTrialSec = mechaSnap.mechaTrialSec
      this.mechaTrialUsed = mechaSnap.mechaTrialUsed
      this.mechaTempGrant = mechaSnap.mechaTempGrant
      this.mechaPrevTool = mechaSnap.mechaPrevTool
      this.stormActive = stormTrialSnap.stormActive
      this.stormTrialSec = stormTrialSnap.stormTrialSec
      this.stormTrialUsed = stormTrialSnap.stormTrialUsed
      this.stormTempGrantT06 = stormTrialSnap.stormTempGrantT06
      this.stormTempGrantW01 = stormTrialSnap.stormTempGrantW01
      this.stormPrevTool = stormTrialSnap.stormPrevTool
      this.adRewards = adRewards
      if (this.adWeapons && adWeaponsSnap) this.adWeapons.restore(adWeaponsSnap)
      this.events.length = eventCount
      rollbackBuffs()
      if (endless && endlessState) Object.assign(endless, endlessState)
      if (density) {
        this.grid.D.set(density)
        this.grid.remaining = remaining
        this.grid.markAllDirty()
      }
    }
  }

  snapshot() {
    return {
      v: 5,
      levelId: this.levelId,
      seed: this.seed,
      runId: this.runId,
      ranked: this.ranked,
      state: this.state === 'result' ? 'result' : this.state === 'timeup' ? 'timeup' : 'playing',
      postClear: this.postClear,
      playTime: this.playTime,
      stats: { ...this.stats },
      grid: {
        rle: this.grid.encode(),
        initialTicks: this.grid.initialTicks,
        layout: this.venue.grid,
      },
      economy: this.eco.snapshot(),
      loot: this.loot.snapshot(),
      needle: this.needle.snapshot(),
      crates: this.crates.snapshot(),
      animals: this.animals.snapshot(),
      chestBonus: this.chestBonus.snapshot(),
      adRewards: JSON.parse(JSON.stringify(this.adRewards)) as DurableAdState,
      boom: this.boom ? this.boom.snapshot() : null,
      escape: this.escape ? this.escape.snapshot() : null,
      siege: this.siege ? this.siege.snapshot() : null,
      monster: this.monster ? this.monster.snapshot() : null,
      disaster: this.disaster ? this.disaster.snapshot() : null,
      storm: this.storm.snapshot(),
      treasure: this.treasure ? this.treasure.snapshot() : null,
      daily: this.daily ? { ...this.daily } : null,
      rogue: this.rogue
        ? {
            spec: this.rogue.spec,
            build: this.rogue.build.snapshot(),
            runtime: this.rogue.snapshot(),
          }
        : null,
      guide: this.guide ? this.guide.snapshot() : null,
      tutorial: this.tutorial ? this.tutorial.snapshot() : null,
      player: this.player.snapshot(),
      cannon: { ...this.cannon },
      countdown: this.countdown ? { ...this.countdown } : null,
      mechaTrial: {
        sec: this.mechaTrialSec,
        used: this.mechaTrialUsed,
        tempGrant: this.mechaTempGrant,
        prevTool: this.mechaPrevTool,
        plasmaCd: this.plasmaCooldown,
      },
      stormTrial: {
        sec: this.stormTrialSec,
        used: this.stormTrialUsed,
        tempGrantT06: this.stormTempGrantT06,
        tempGrantW01: this.stormTempGrantW01,
        prevTool: this.stormPrevTool,
      },
      // 抖音版：本局已领取 / 已弹过的广告武器礼包（233 不写这个字段）
      ...(this.adWeapons ? { adWeapons: this.adWeapons.snapshot() } : {}),
    }
  }

  static fromSnapshot(snap: any): GameSession {
    if (!snap || typeof snap !== 'object' || !snap.grid?.rle) {
      throw new Error('Invalid snapshot')
    }
    const s = new GameSession({
      levelId: snap.levelId || 'barn_main',
      seed: snap.seed || 20261028,
      restore: true,
      ranked: Boolean(snap.ranked),
      tutorialDone: snap.guide || snap.tutorial,
      rogueSpec: snap.rogue?.spec || undefined,
      rogueBuild: snap.rogue?.build ? RogueBuild.fromSnapshot(snap.rogue.build) : undefined,
    })
    s.grid.restore(snap.grid.rle, snap.grid.initialTicks || 0)
    s.eco.restore(snap.economy)
    s.tools.sync()
    s.loot.restore(snap.loot)
    s.needle.restore(snap.needle)
    s.crates.restore(snap.crates)
    s.animals.restore(snap.animals)
    s.chestBonus.restore(snap.chestBonus)
    if (snap.adRewards && typeof snap.adRewards === 'object' && !Array.isArray(snap.adRewards)) {
      const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value)
      s.adRewards.grantedAdIds = Array.from(new Set<string>(
        Array.isArray(snap.adRewards.grantedAdIds) ? snap.adRewards.grantedAdIds.filter(validId) : [],
      ))
      const last = snap.adRewards.lastAdReward
      if (last && validId(last.requestId)) {
        s.adRewards.lastAdReward = { requestId: last.requestId, rewardCode: last.rewardCode, quantity: last.quantity }
      }
    }
    if (s.boom && snap.boom) s.boom.restore(snap.boom)
    if (s.escape && snap.escape) s.escape.restore(snap.escape)
    if (s.siege && snap.siege) s.siege.restore(snap.siege)
    if (s.monster && snap.monster) s.monster.restore(snap.monster)
    if (s.disaster && snap.disaster) s.disaster.restore(snap.disaster)
    if (snap.storm) s.storm.restore(snap.storm)
    if (s.treasure && snap.treasure) s.treasure.restore(snap.treasure)
    if (s.rogue && snap.rogue?.runtime) s.rogue.restore(snap.rogue.runtime)
    if (s.level.daily && snap.daily && typeof snap.daily === 'object') {
      s.daily = { dateKey: Number(snap.daily.dateKey) || 0, mutatorId: String(snap.daily.mutatorId || '') }
    }
    s.applyPerks()
    s.player.restore(snap.player)
    if (snap.cannon) {
      s.cannon.charges = snap.cannon.charges ?? SKILL_TREE.cannon.charges
      s.cannon.timer = snap.cannon.timer || 0
    }
    if (snap.countdown && s.countdown) {
      Object.assign(s.countdown, snap.countdown)
    }
    if (snap.mechaTrial && typeof snap.mechaTrial === 'object') {
      s.mechaTrialSec = Math.max(0, Number(snap.mechaTrial.sec) || 0)
      s.mechaTrialUsed = Boolean(snap.mechaTrial.used)
      s.mechaTempGrant = Boolean(snap.mechaTrial.tempGrant)
      if (typeof snap.mechaTrial.prevTool === 'string') s.mechaPrevTool = snap.mechaTrial.prevTool
      s.plasmaCooldown = Math.max(0, Number(snap.mechaTrial.plasmaCd) || 0)
    }
    if (snap.stormTrial && typeof snap.stormTrial === 'object') {
      s.stormTrialSec = Math.max(0, Number(snap.stormTrial.sec) || 0)
      s.stormTrialUsed = Boolean(snap.stormTrial.used)
      s.stormTempGrantT06 = Boolean(snap.stormTrial.tempGrantT06)
      s.stormTempGrantW01 = Boolean(snap.stormTrial.tempGrantW01)
      if (typeof snap.stormTrial.prevTool === 'string') s.stormPrevTool = snap.stormTrial.prevTool
    }
    // 旧快照没有 adWeapons：按空记录处理（到点照常弹一次）
    if (s.adWeapons) s.adWeapons.restore(snap.adWeapons)
    s.playTime = snap.playTime || 0
    if (snap.stats) Object.assign(s.stats, snap.stats)
    s.postClear = Boolean(snap.postClear)
    s.state = snap.state === 'result' ? 'result' : snap.state === 'timeup' ? 'timeup' : 'playing'
    return s
  }
}

export const PLASMA_CANNON_CD = 10
export const PLASMA_ARM_SEC = 0.5
const ENDLESS_HOURGLASS_PER_LV = 0.10
