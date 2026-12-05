import {
  AUTOSAVE_SEC, BOOM_CFG, HAY_CFG, LEVELS, LOGIC_HZ, MAX_FRAME_DT, PLAYER_CFG,
  SKILL_TREE, STAND_CFG, STEP_SEC, VENUES,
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
import { deriveSeed } from './rng'
import {
  Economy, Loot, Needle, Player, Tools,
  type EconomySnapshot, type EffectiveToolDef, type PlayerInput,
} from './systems'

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
  swings: number
  shots: number
  animalsFired: number
  cratesOpened: number
  byAnimals: number
  pickups: number
  postClearTime: number
  postClearCoins: number
  needlePickedAt?: number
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

  escape: EscapeController | null = null
  siege: SiegeController | null = null
  monster: MonsterController | null = null
  disaster: DisasterController | null = null
  guide: Guide | null = null
  tutorial: Tutorial | null = null
  adSource: EndlessRun | null = null

  state: 'playing' | 'shop' | 'paused' | 'result' | 'timeup' = 'playing'
  prevState: 'playing' | 'shop' = 'playing'
  playTime = 0
  acc = 0
  events: any[] = []
  stats: SessionStats = {
    removedTicks: 0, swings: 0, shots: 0, animalsFired: 0,
    cratesOpened: 0, byAnimals: 0, pickups: 0,
    postClearTime: 0, postClearCoins: 0, success: null,
  }
  autosaveTimer = 0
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
  detector: { band: number; dist: number } | null = null
  detTimer = 0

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
  }) {
    this.levelId = LEVELS[opts.levelId] ? opts.levelId : 'barn_main'
    this.level = LEVELS[this.levelId]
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
        this.crates.placeFixed(this.level, this.needle)
        this.crates.placeRaised(this.level)
        this.crates.placeTimers(this.level, this.needle, this.venue)
      }
      this.player.teleport(sp.x, sp.y, sp.z, sp.yaw)
    }

    if (this.level.monster) this.monster = new MonsterController(this)
    if (this.level.disaster) this.disaster = new DisasterController(this, Boolean(opts.restore))
    if (this.level.siege) this.siege = new SiegeController(this, Boolean(opts.restore))
    if (this.level.tutorial) this.guide = new Guide(this, opts.tutorialDone)
    else this.tutorial = new Tutorial(this, opts.tutorialDone)

    this.applyPerks()
  }

  popEvents() {
    const out = this.events
    this.events = []
    return out
  }

  displayRemaining(): number {
    return this.grid.remaining * HAY_CFG.strawPerTick
  }

  clearedPercent(): number {
    return this.grid.clearedRatio() * 100
  }

  boomCoinMul(): number {
    return this.boom ? this.boom.coinMul() : 1
  }

  totalCoinMul(): number {
    return (this.crates.hasBuff('B02') ? SKILL_TREE.coinBuffMul : 1) * this.boomCoinMul()
  }

  chestBonusOpen(): boolean {
    return (
      this.levelId === 'barn_main' ||
      this.levelId === 'farm_main' ||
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

  toolDef(): EffectiveToolDef {
    const frenzy = this.crates.hasBuff('B03')
    return this.tools.def(frenzy)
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
    const sw = st.size[0] * 0.5 + 0.08, sh = st.size[1] + 0.12, sd = st.size[2] * 0.5 + 0.08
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

  clear(cx: number, cy: number, cz: number, r: number, ticks: number, fallbackIdx: number | undefined, src: string, dx = 0, dy = -1, dz = 0): { removed: number; reach: number } {
    if (ticks <= 0) return { removed: 0, reach: 0 }
    let bodyRemoved = 0, bodyReward = 0
    if (this.siege) {
      const dmg = this.siege.damage(cx, cy, cz, r, ticks, src)
      bodyRemoved = dmg.bodyRemoved
      bodyReward = dmg.bodyReward
      ticks = dmg.leftBudget
    }
    const { removed: gRem, reach } = this.grid.removeSphere(cx, cy, cz, r, ticks, fallbackIdx)
    let removed = gRem + bodyRemoved
    let reward = gRem + bodyReward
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

  frame(dt: number, input: PlayerInput): number {
    dt = Math.min(dt, MAX_FRAME_DT)
    if (this.state !== 'playing') return 0
    this.acc += dt
    let steps = 0
    while (this.acc >= STEP_SEC) {
      this.acc -= STEP_SEC
      this.fixedStep(STEP_SEC, input)
      input.jump = false
      input.firePressed = false
      input.interactPressed = false
      input.cannonPressed = false
      steps += 1
      if (this.state !== 'playing') break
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

  private applyHit(hit: RayHit, dx: number, dy: number, dz: number, tool: EffectiveToolDef, ticks: number, src: string) {
    if (this.escape && tool.fire) this.escape.registerHit(hit)
    const push = Math.min(tool.radiusM * 0.6, 0.15)
    const cx = hit.x + dx * push, cy = hit.y + dy * push, cz = hit.z + dz * push
    const { removed, reach } = this.clear(cx, cy, cz, tool.radiusM, ticks, hit.idx >= 0 ? hit.idx : undefined, src, dx, dy, dz)
    if (removed > 0) {
      this.events.push({
        type: 'HayRemoved',
        sourceId: tool.id, removedDensity: removed, fx: src,
        x: hit.x, y: hit.y, z: hit.z,
        nx: hit.nx, ny: hit.ny, nz: hit.nz,
        r: tool.radiusM, cx, cy, cz, reach,
      })
    }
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
    this.tools.multiplier = this.crates.hasBuff('B03') && !tool.dual ? 2.0 : 1.0
    if (this.disaster) {
      this.tools.multiplier *= this.disaster.aidRush > 0 ? 1.5 : this.disaster.power > 0 ? 1.25 : 1.0
    }
    this.loot.coinMul = this.totalCoinMul()

    const hit = this.raycast(ox, oy, oz, dx, dy, dz, tool.rangeM)
    this.aim = hit

    // Bubble pickup check
    const pkHit = this.crates.rayHitPickup(ox, oy, oz, dx, dy, dz, SKILL_TREE.crates.breakRange)
    const pk = pkHit && (!hit || pkHit.t <= hit.t + 0.25) ? pkHit.pickup : null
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

    // Crate check
    const crHit = this.crates.rayHit(ox, oy, oz, dx, dy, dz, SKILL_TREE.crates.breakRange)
    const crate = !this.aimPickup && crHit && (!hit || crHit.t <= hit.t + 0.25) ? crHit.crate : null
    this.aimCrate = crate
    if (crate && !took && (input.firePressed || input.interactPressed || (input.fireHeld && tool.cadence === null))) {
      this.openCrate(crate)
      this.aimCrate = null
    }

    const ticks = this.tools.update(dt, Boolean(input.fireHeld), Boolean(input.firePressed), hit !== null)
    if (this.escape && ticks === 0 && hit && tool.fire && tool.cadence !== null && input.fireHeld && this.tools.switchTimer <= 0) {
      this.escape.registerHit(hit)
    }
    if (this.tools.swing) {
      this.stats.swings += 1
      this.events.push({ type: 'Swing', tool: tool.id })
    }

    this.aim2 = null
    this.sideAims = []
    if (this.monster) {
      this.monster.fireStep(dt, Boolean(tool.fire && input.fireHeld && this.tools.switchTimer <= 0), ox, oy, oz, dx, dy, dz, tool.rangeM)
    }

    if (hit && ticks > 0) {
      const src = tool.fire ? 'fire' : 'hand'
      this.applyHit(hit, dx, dy, dz, tool, ticks, src)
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
          this.applyHit(h2, h2.dx || dx, h2.dy || dy, h2.dz || dz, tool, ticks, 'fire')
        }
      }
      if (star && tool.fire) {
        const sideTicks = Math.max(1, Math.round(ticks * 0.25))
        const off = tool.radiusM * 1.3 + 0.2
        const dirs: Point3[] = [[rx, 0, rz], [-rx, 0, -rz], [ux, uy, uz], [-ux, -uy, -uz]]
        for (const o of dirs) {
          const hs = this.subRay(ox, oy, oz, hit.x + o[0] * off, hit.y + o[1] * off, hit.z + o[2] * off, tool.rangeM + 0.8)
          if (hs) {
            this.sideAims.push(hs)
            this.applyHit(hs, hs.dx || dx, hs.dy || dy, hs.dz || dz, tool, sideTicks, 'fire')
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

    // M02 Electric Aura
    if (this.eco.level('M02') > 0) {
      this.auraTimer += dt
      if (this.auraTimer >= SKILL_TREE.aura.tick) {
        this.auraTimer -= SKILL_TREE.aura.tick
        const b = Math.floor(SKILL_TREE.aura.rateU * SKILL_TREE.aura.tick * HAY_CFG.densityMax)
        const { removed } = this.clear(p.x, p.y + 0.9, p.z, SKILL_TREE.aura.radius, b, undefined, 'aura')
        if (removed > 0) this.events.push({ type: 'AuraZap', removed })
      }
    }

    // Animal Cannon
    if (this.cannonReady()) {
      if (this.cannon.charges < SKILL_TREE.cannon.charges) {
        this.cannon.timer += dt * (this.crates.hasBuff('B04') ? 6 : 1)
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

    this.animals.update(
      dt,
      (ax, ay, az, ar, at, src) => this.clear(ax, ay, az, ar, at, undefined, src).removed,
      this.monster ? a => this.monster!.animalCheck(a) : undefined,
    )
    for (const e of this.animals.popEvents()) this.events.push(e)

    // Magnet & Coins
    let magnet = this.loot.cfg.magnetRadius
    if (this.eco.level('M02') > 0) magnet += SKILL_TREE.aura.magnetBonus
    if (this.crates.hasBuff('B02')) magnet = 8
    const earnedBefore = this.eco.earned
    this.loot.update(dt, p.x, p.y, p.z, magnet, this.playTime)
    for (const e of this.loot.popEvents()) this.events.push(e)

    this.crates.update(dt)
    for (const e of this.crates.popEvents()) this.events.push(e)
    if (this.postClear) this.stats.postClearCoins += this.eco.earned - earnedBefore

    if (this.escape) {
      this.escape.burn(dt, e => this.events.push(e))
      this.escape.collectNear(e => this.events.push(e))
    }

    // Needle reveal & pick & place
    if (this.needle.update() === 'exposed') {
      this.events.push({ type: 'NeedleStateChanged', from: 'buried', to: 'exposed', x: this.needle.x, y: this.needle.y, z: this.needle.z })
      this.wantSave = true
    }
    this.canPickNeedle = this.needle.canPick(ox, oy, oz, dx, dy, dz, input.pickRadius)
    if (this.canPickNeedle && this.escape) {
      this.canPickNeedle = this.escape.lineClear(ox, oy, oz, this.needle.x, this.needle.y, this.needle.z)
    }
    let placedPress = false
    if (this.canPickNeedle && input.interactPressed && this.needle.pick()) {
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

    // M03 Metal Detector
    if (!this.escape && this.eco.level('M03') > 0 && (this.needle.state === 'buried' || this.needle.state === 'exposed')) {
      this.detTimer -= dt
      if (this.detTimer <= 0) {
        this.detTimer = SKILL_TREE.detector.refresh
        const d = Math.hypot(this.needle.x - p.x, this.needle.y - (p.y + 1.0), this.needle.z - p.z)
        const b = SKILL_TREE.detector.bands
        const band = d <= b[0] ? 4 : d <= b[1] ? 3 : d <= b[2] ? 2 : 1
        this.detector = { band, dist: d }
      }
    } else {
      this.detector = null
    }

    if (this.escape && this.escape.afterMove(prevX, prevZ)) {
      if (this.needle.carried()) this.needle.placeOnStand()
      this.onSuccess()
      return
    }

    if (this.disaster) this.disaster.advance(input)
    if (this.siege) this.siege.advance(dt)
    this.tickCountdown()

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

  interactionKind(): 'pickup' | 'crate' | 'pick_needle' | 'place_needle' | 'disaster' | null {
    if (this.disaster && this.disaster.focus && this.disaster.ready(this.disaster.focus.id)) return 'disaster'
    if (this.canPlaceNeedle) return 'place_needle'
    if (this.canPickNeedle) return 'pick_needle'
    if (this.aimPickup) return 'pickup'
    if (this.aimCrate) return 'crate'
    return null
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
      boom: this.boom ? this.boom.snapshot() : null,
      escape: this.escape ? this.escape.snapshot() : null,
      siege: this.siege ? this.siege.snapshot() : null,
      monster: this.monster ? this.monster.snapshot() : null,
      disaster: this.disaster ? this.disaster.snapshot() : null,
      guide: this.guide ? this.guide.snapshot() : null,
      tutorial: this.tutorial ? this.tutorial.snapshot() : null,
      player: this.player.snapshot(),
      cannon: { ...this.cannon },
      countdown: this.countdown ? { ...this.countdown } : null,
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
    })
    s.grid.restore(snap.grid.rle, snap.grid.initialTicks || 0)
    s.eco.restore(snap.economy)
    s.tools.sync()
    s.loot.restore(snap.loot)
    s.needle.restore(snap.needle)
    s.crates.restore(snap.crates)
    s.animals.restore(snap.animals)
    s.chestBonus.restore(snap.chestBonus)
    if (s.boom && snap.boom) s.boom.restore(snap.boom)
    if (s.escape && snap.escape) s.escape.restore(snap.escape)
    if (s.siege && snap.siege) s.siege.restore(snap.siege)
    if (s.monster && snap.monster) s.monster.restore(snap.monster)
    if (s.disaster && snap.disaster) s.disaster.restore(snap.disaster)
    s.applyPerks()
    s.player.restore(snap.player)
    if (snap.cannon) {
      s.cannon.charges = snap.cannon.charges ?? SKILL_TREE.cannon.charges
      s.cannon.timer = snap.cannon.timer || 0
    }
    if (snap.countdown && s.countdown) {
      Object.assign(s.countdown, snap.countdown)
    }
    s.playTime = snap.playTime || 0
    if (snap.stats) Object.assign(s.stats, snap.stats)
    s.postClear = Boolean(snap.postClear)
    s.state = snap.state === 'result' ? 'result' : snap.state === 'timeup' ? 'timeup' : 'playing'
    return s
  }
}

const ENDLESS_HOURGLASS_PER_LV = 0.10
