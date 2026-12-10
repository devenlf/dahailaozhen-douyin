import {
  BOOM_CFG, DISASTER_DATA, ENDLESS_CFG, ESCAPE_DATA, formatClock, formatMs,
  HAY_CFG, LEVELS, LOGIC_HZ, MONSTER_DATA, SIEGE_DATA, SKILL_TREE, TOOLS, VENUES,
  type Point3,
} from './config'
import type { AnimalEntity, BoomStepView } from './crates_animals'
import type { RayHit } from './grid'
import { deriveSeed, RNG } from './rng'
import type { GameSession } from './session'
import type { EconomySnapshot, PlayerInput } from './systems'
import { TAPTAP_RULES } from '../platform'

// ==================== Step-by-Step Guide (barn_test) ====================
export interface GuideCardView {
  id: string
  index: number
  total: number
  badge?: string
  title: string
  body: string | { pc: string; mobile: string }
  progress?: number
  progressText?: string
  focus?: 'move' | 'fire' | 'shop' | 'use' | 'cannon'
  shopTarget?: string
  shopText?: string
  marker?: { x: number; y: number; z: number; text: string }
}

interface GuideStepDef {
  id: string
  crate?: boolean
  done: (s: GameSession, g: Guide) => boolean
  view: (s: GameSession, g: Guide) => Omit<GuideCardView, 'id' | 'index' | 'total'>
}

const TICKS_PER_U = HAY_CFG.densityMax
const wan = (ticks: number) => ticks / TICKS_PER_U
const nodeName = (id: string) => SKILL_TREE.nodes.find(n => n.id === id)?.name || id
const toolName = (s: GameSession) => TOOLS.find(t => t.id === s.eco.equipped)?.name || '工具'

function buyStep(
  id: string,
  item: string,
  why: string,
  savingTitle?: (s: GameSession, name: string, price: number) => string,
): GuideStepDef {
  return {
    id,
    done: s => s.eco.owned(item),
    view: s => {
      const name = nodeName(item)
      const price = s.eco.nextCost(item) || 0
      const bal = s.eco.balance
      if (s.state === 'shop') {
        if (bal >= price) {
          return {
            title: `买下「${name}」`,
            body: why,
            shopTarget: item,
            shopText: `选中「${name}」（已帮你选好），点右下角「购买」`,
          }
        }
        return {
          title: savingTitle ? savingTitle(s, name, price) : `攒 ${price} 金币买「${name}」`,
          body: why,
          shopTarget: item,
          shopText: `还差 ${price - bal} 金币。先关掉商店，回去清草攒钱`,
        }
      }
      if (bal < price) {
        return {
          title: savingTitle ? savingTitle(s, name, price) : `攒 ${price} 金币，买「${name}」`,
          body: why,
          progress: bal / Math.max(1, price),
          progressText: `金币 ${bal} / ${price}`,
          focus: 'fire',
          shopTarget: item,
        }
      }
      return {
        title: `金币够了！打开商店买「${name}」`,
        body: { pc: '按 Tab，或点右上角「商店」', mobile: '点右上角「商店」' },
        focus: 'shop',
        shopTarget: item,
      }
    },
  }
}

function clearStep(
  id: string,
  amountU: number,
  title: string | ((s: GameSession) => string),
  body: string | { pc: string; mobile: string },
): GuideStepDef {
  return {
    id,
    done: (s, g) => s.stats.removedTicks - g.base >= amountU * TICKS_PER_U,
    view: (s, g) => {
      const got = Math.max(0, Math.min(amountU, wan(s.stats.removedTicks - g.base)))
      const v: Omit<GuideCardView, 'id' | 'index' | 'total'> = {
        title: typeof title === 'function' ? title(s) : title,
        body,
        progress: got / amountU,
        progressText: `已清理 ${got.toFixed(1)} 万 / ${amountU} 万根`,
        focus: 'fire',
      }
      if (s.state === 'shop') v.shopText = '买好了！点右上角「返回」关掉商店，去试试新工具'
      return v
    },
  }
}

const GUIDE_STEPS: GuideStepDef[] = [
  {
    id: 'g_walk',
    done: (s, g) => s.stats.removedTicks > 0 || (s.player.x - g.pile.x) ** 2 + (s.player.z - g.pile.z) ** 2 <= 16,
    view: (_s, g) => ({
      title: '走到前面的草垛旁',
      body: { pc: 'W A S D 移动 · 移动鼠标转动视角', mobile: '左下摇杆移动 · 右半屏滑动转向' },
      focus: 'move',
      marker: { x: g.pile.x, y: g.pile.y + 0.35, z: g.pile.z, text: '草垛' },
    }),
  },
  {
    id: 'g_clear',
    done: s => s.stats.removedTicks >= 3 * TICKS_PER_U,
    view: () => ({
      title: '对准草垛，按住清理，把草拨开',
      body: { pc: '准星对准草垛，按住鼠标左键', mobile: '准星对准草垛，按住右下「清理」键' },
      focus: 'fire',
    }),
  },
  buyStep('g_match', 'T01', '清草时会冒出金币，靠近就自动吸过来', (_s, name, price) => `攒 ${price} 金币，买第一件工具「${name}」`),
  clearStep('g_burn', 10, s => `「${toolName(s)}」已装备，点火烧草！`, {
    pc: '按住左键点火 · 火烧比手拔快 3 倍',
    mobile: '按住「清理」点火 · 火烧比手拔快 3 倍',
  }),
  buyStep('g_lighter', 'T02', '打火机可以按住连续喷火，又快 3 倍'),
  clearStep('g_spray', 10, '按住不放，连续喷火！', {
    pc: '按住左键喷火 · 按 F 可以自动连续清理',
    mobile: '按住「清理」喷火 · 点「连续」可以松手自动清理',
  }),
  {
    id: 'g_crate',
    crate: true,
    done: (s, g) => {
      const id = g.crateCfg.id
      if (s.crates.opened.has(id)) return true
      if (g.crateTried && g.t > 1.0 && !s.crates.list.some(c => c.id === id)) return true
      return false
    },
    view: (s, g) => {
      const cr = s.crates.list.find(c => c.id === g.crateCfg.id)
      return {
        title: '箱子冒出来了！砸开它',
        body: { pc: '准星对准箱子，按左键或 E', mobile: '准星对准箱子，按「清理」或「砸箱」' },
        focus: 'use',
        marker: cr ? { x: cr.x, y: cr.y + 0.45, z: cr.z, text: '箱子' } : undefined,
      }
    },
  },
  {
    id: 'g_pickup',
    done: s => s.stats.pickups > 0 || s.crates.pickups.length === 0,
    view: () => ({
      title: '拾取气泡里的道具',
      body: { pc: '对准气泡按 E，或者直接走过去 · 道具有时限', mobile: '对准气泡点「拾取」，或者直接走过去 · 道具有时限' },
      focus: 'use',
    }),
  },
  buyStep('g_mouse', 'A01', '机械鼠解锁「动物大炮」：射进草堆，自己啃草，啃饱了就炸', (s, name, price) =>
    s.crates.hasBuff('B02') ? `双倍金币生效中！攒 ${price} 金币买「${name}」` : `攒 ${price} 金币，买「${name}」`,
  ),
  {
    id: 'g_fire',
    done: s => s.stats.shots > 0,
    view: s => ({
      title: '发射动物大炮！',
      body: { pc: '准星对准草垛，按 Q', mobile: '准星对准草垛，点右下「大炮」键' },
      focus: 'cannon',
      shopText: s.state === 'shop' ? '买好了！点右上角「返回」关掉商店，去发射动物大炮' : undefined,
    }),
  },
  {
    id: 'g_find',
    done: s => s.needle.state !== 'buried',
    view: (s, g) => ({
      title: '继续清理，找出那根针',
      body: '针藏在草垛正中的最底下 · 看到反光就靠过去 · 大炮每 15 秒恢复一发',
      focus: 'fire',
      marker: s.needle.state === 'buried' ? { x: g.pile.x, y: g.pile.y + 0.35, z: g.pile.z, text: '针在这堆草底下' } : undefined,
    }),
  },
  {
    id: 'g_pick',
    done: s => s.needle.state === 'picked' || s.needle.state === 'placed',
    view: s => ({
      title: '找到了！拿起针',
      body: { pc: '准星对准针，按 E（或鼠标右键）', mobile: '准星对准针，点「拿针」' },
      focus: 'use',
      marker: { x: s.needle.x, y: s.needle.y + 0.25, z: s.needle.z, text: '针' },
    }),
  },
  {
    id: 'g_return',
    done: s => s.needle.state === 'placed',
    view: () => ({
      title: '把针送回入口的展示台',
      body: { pc: '跟着顶部的方位提示走 · 到台边按 E 放上去', mobile: '跟着顶部的方位提示走 · 到台边点「放针」' },
      focus: 'use',
    }),
  },
]

export class Guide {
  readonly isGuide = true
  readonly done = new Set<string>()
  readonly pile: { x: number; y: number; z: number }
  readonly crateCfg: { id: string; coins: number; buff: string }
  current: GuideStepDef | null = null
  base = 0
  t = 0
  crateTried = false

  constructor(private readonly s: GameSession, doneList?: string[]) {
    for (const id of doneList || []) this.done.add(id)
    const gcfg = s.level.guide
    this.pile = gcfg?.pile || { x: s.level.spawn.x + 6, y: 1.5, z: s.level.spawn.z }
    this.crateCfg = gcfg?.crate || { id: 'G1', coins: 40, buff: 'B02' }
  }

  needsIntro(): boolean {
    return !this.done.has('g_intro')
  }

  finishIntro() {
    this.done.add('g_intro')
    this.s.wantSave = true
  }

  finished(): boolean {
    return this.s.needle.state === 'placed'
  }

  private spawnCrate() {
    this.crateTried = true
    const cfg = this.crateCfg
    if (this.s.crates.opened.has(cfg.id) || this.s.crates.list.some(c => c.id === cfg.id)) return
    const p = this.s.player
    const [rawFx, , rawFz] = p.forward()
    const hl = Math.hypot(rawFx, rawFz)
    const fx = hl > 1e-4 ? rawFx / hl : 1
    const fz = hl > 1e-4 ? rawFz / hl : 0
    const rx = fz, rz = -fx
    let x = p.x + fx * 1.7 + rx * 0.75
    let z = p.z + fz * 1.7 + rz * 0.75
    if ((x - this.pile.x) ** 2 + (z - this.pile.z) ** 2 > 3.2 ** 2) {
      let dx = p.x - this.pile.x, dz = p.z - this.pile.z
      const d = Math.hypot(dx, dz) || 1
      if (d < 1e-3) { dx = -1; dz = 0 }
      x = this.pile.x + (dx / d) * 1.6
      z = this.pile.z + (dz / d) * 1.6
    }
    this.s.crates.spawnAt(cfg.id, x, p.y + 1.8, z, cfg.coins, cfg.buff)
  }

  private pick(): GuideStepDef | null {
    if (this.s.needle.state === 'picked') return GUIDE_STEPS[GUIDE_STEPS.length - 1]
    for (const st of GUIDE_STEPS) {
      if (!this.done.has(st.id)) return st
    }
    return null
  }

  update(dt: number): GuideCardView | null {
    if (!this.done.has('g_intro') || this.s.state === 'result' || this.finished()) {
      this.current = null
      return null
    }
    for (let k = 0; k <= GUIDE_STEPS.length; k++) {
      const st = this.pick()
      if (!st) { this.current = null; return null }
      if (st !== this.current) {
        this.current = st
        this.base = this.s.stats.removedTicks
        this.t = 0
        this.crateTried = false
      }
      if (st.crate && !this.crateTried && this.s.state === 'playing') this.spawnCrate()
      if (st.done(this.s, this)) {
        this.done.add(st.id)
        if (st.id === 'g_return') {
          this.done.add('g_find')
          this.done.add('g_pick')
        }
        this.s.wantSave = true
      } else {
        break
      }
    }
    const st = this.current
    if (!st || this.done.has(st.id)) return null
    if (this.s.state === 'playing') this.t += dt
    const idx = GUIDE_STEPS.indexOf(st) + 1
    return {
      ...st.view(this.s, this),
      id: st.id,
      index: idx,
      total: GUIDE_STEPS.length,
    }
  }

  snapshot(): string[] {
    return Array.from(this.done).sort()
  }
}

// ==================== 1-Line Tutorial Tips (Main Levels) ====================
/** 抖音版（TAPTAP_RULES）一行提示：照 TapTap game/tutorial.lua:6-32。 */
interface TutorialTipDef {
  id: string
  text: string
  when?: (s: GameSession) => boolean
  until?: (s: GameSession) => boolean
  minSec?: number
  maxSec?: number
}

// tutorial.lua:6-17 主线 7 步（注意先买「一拾五根」再买火柴）
const TAPTAP_TUTORIAL_STEPS: TutorialTipDef[] = [
  { id: 'enter', text: '你的针掉进了这堆干草里。找到它！', until: s => s.stats.swings > 0 || s.stats.removedTicks > 0, minSec: 3 },
  { id: 'firstClear', text: '对准草堆，按住清理键把草拨开', until: s => s.stats.removedTicks >= 16 * 4 },
  { id: 'firstCoin', text: '清草会露出金币，靠近就能自动拾取', until: s => s.stats.firstCoinAt !== undefined },
  {
    id: 'buyHand', text: '金币够了！打开商店买「一拾五根」，一把抓五根',
    when: s => s.eco.canBuy('H01') || s.eco.owned('H01'), until: s => s.eco.owned('H01') || s.eco.owned('T01'),
  },
  {
    id: 'buyMatch', text: '金币够了！打开商店买一盒火柴，火烧比手拔快得多',
    when: s => s.eco.canBuy('T01') || s.eco.owned('T01'), until: s => s.eco.owned('T01'),
  },
  { id: 'useMatch', text: '火柴能烧出更大的缺口，继续攒钱买打火机', until: s => s.stats.removedTicks >= 16 * 400, maxSec: 8 },
  { id: 'lighter', text: '打火机可以按住连续喷火', when: s => s.eco.owned('T02'), maxSec: 6 },
]

// tutorial.lua:20-32 情境提示：主线走完（或在等前置条件）时按条件各弹一次
const TAPTAP_TUTORIAL_TIPS: TutorialTipDef[] = [
  { id: 'cannon', text: '动物大炮已就绪：按 Q（手机点「大炮」）把动物射进草堆', when: s => s.eco.owned('A01'), until: s => (s.stats.shots || 0) > 0, maxSec: 10 },
  { id: 'crate', text: '挖到箱子了！对准它按清理键砸开，里面有金币和强化', when: s => s.aimCrate !== null, until: s => (s.stats.cratesOpened || 0) > 0, maxSec: 8 },
  {
    id: 'pickup', text: '道具装在气泡里：对准气泡按拾取（或直接走过去）才会生效',
    when: s => s.crates.pickups.length > 0 && s.crates.pickupReady(s.crates.pickups[0]), until: s => (s.stats.pickups || 0) > 0, maxSec: 8,
  },
  { id: 'charge', text: '按住 Shift 冲锋（手机把摇杆推到底），注意体力', when: s => s.eco.owned('C01'), until: s => s.player.charging, maxSec: 8 },
  { id: 'jetpack', text: '跳起来后按住跳跃键，喷气背包就会点火', when: s => s.eco.owned('J02'), until: s => s.player.jetting, maxSec: 8 },
  { id: 'detector', text: '金属探测器：越靠近针，信号格越满', when: s => s.detector !== null, maxSec: 6 },
]

/** tutorial.lua:34：一条提示最多挂 15 秒（没写 maxSec 的也一样）。 */
const TAPTAP_TUTORIAL_MAX_SEC = 15

export class Tutorial {
  enabled = true
  private readonly done = new Set<string>()
  /** 抖音版：当前显示的提示和已显示时长（tutorial.lua:46），不存档。 */
  private current: TutorialTipDef | null = null
  private timer = 0

  constructor(private readonly s: GameSession, doneList?: string[]) {
    for (const id of doneList || []) this.done.add(id)
  }

  update(mobile: boolean, dt = 0): string | null {
    if (TAPTAP_RULES) return this.updateTapTap(dt)
    if (!this.enabled || this.s.state !== 'playing') return null
    if (!this.done.has('t_move')) {
      if (this.s.stats.removedTicks > 0) this.done.add('t_move')
      else return mobile ? '走近草垛，右侧滑动转向，按住右下「清理」拨开干草' : 'WASD 走近草垛，按住鼠标左键或 F 清理干草'
    }
    if (this.s.rogue) {
      // 海草塔：point at the HUD「升级」panel (fire supply while holding a starter tool, then coin upgrades).
      const needleBusy = this.s.needle.state === 'exposed' || this.s.needle.state === 'picked'
      const build = this.s.rogue.build
      if (!this.done.has('t_rogue_supply') && !needleBusy && build.nextFireTier() && build.usesStarterTool()) {
        if (this.s.stats.removedTicks > 0 && this.s.playTime >= 6) {
          this.done.add('t_rogue_supply')
        } else {
          return '火柴太弱？点左上角「升级」看 1 次视频，直接领喷火神器！'
        }
      }
      if (!this.done.has('t_rogue_upgrade') && !needleBusy && this.s.rogue.spec.floor <= 1 && this.s.stats.removedTicks > 0) {
        if (build.upgradesBought > 0 || build.freeTickets > 0) this.done.add('t_rogue_upgrade')
        else if (build.hasAffordableUpgrade(this.s.rogue.spec.floor, this.s.eco.balance)) return '金币够升级了！点左上角「升级」强化属性，宝箱还可能开出神装'
      }
    } else if (!this.done.has('t_shop')) {
      if (this.s.eco.purchases > 0) this.done.add('t_shop')
      else if (this.s.eco.balance >= 8) return '金币已够升级！点击右上角「商店」解锁火柴与强力技能'
    }
    if (!this.done.has('t_expose') && this.s.needle.state === 'exposed') {
      return mobile ? '金针已露出反光！靠近对准点「拿针」' : '金针已露出反光！靠近对准按 E 拾取'
    }
    if (this.s.needle.state === 'picked') {
      return '已拿到金针！跟着金色光柱送回入口展示台'
    }
    return null
  }

  /** A-14：抖音版照 tutorial.lua:76-112。每条最多 15 秒，挂过就算看过；针露出后不再出新手提示（只留送针方位）。 */
  private updateTapTap(dt: number): string | null {
    if (!this.enabled) { this.current = null; return null }
    const s = this.s
    if (s.rogue) { this.current = null; return this.rogueTipTapTap() }
    if (s.needle.state !== 'buried') return null
    if (this.current) {
      const st = this.current
      this.timer += dt
      const fin = (st.until !== undefined && st.until(s) && this.timer >= (st.minSec || 0)) ||
        this.timer >= (st.maxSec || TAPTAP_TUTORIAL_MAX_SEC)
      if (fin) { this.done.add(st.id); this.current = null }
    }
    if (!this.current) {
      for (const st of TAPTAP_TUTORIAL_STEPS) {
        if (this.done.has(st.id)) continue
        if (st.until && st.until(s) && !st.maxSec) {
          this.done.add(st.id) // 已经自己做到了，跳过
        } else if (!st.when || st.when(s)) {
          this.current = st
          this.timer = 0
          break
        } else {
          break // 等待前置条件
        }
      }
      if (!this.current) {
        for (const st of TAPTAP_TUTORIAL_TIPS) {
          if (this.done.has(st.id) || !st.when!(s)) continue
          if (st.until && st.until(s)) this.done.add(st.id)
          else { this.current = st; this.timer = 0; break }
        }
      }
    }
    return this.current ? this.current.text : null
  }

  /** tutorial.lua:50-74：无尽海草塔的一行提示，指向左上角「升级」面板；针露出 / 拿在手上时不出提示。 */
  private rogueTipTapTap(): string | null {
    const s = this.s, rt = s.rogue!
    if (s.state !== 'playing') return null
    if (!this.done.has('t_move')) {
      if (s.stats.removedTicks > 0) this.done.add('t_move')
      else return '对准草堆，按住清理键把草拨开'
    }
    if (s.needle.state !== 'buried') return null
    const build = rt.build
    if (!this.done.has('t_rogue_supply') && build.nextFireTier() && build.usesStarterTool()) {
      if (s.stats.removedTicks > 0 && s.playTime >= 6) this.done.add('t_rogue_supply')
      else return '火柴太弱？点左上角「升级」看 1 次视频，直接领喷火神器！'
    }
    if (!this.done.has('t_rogue_upgrade') && rt.spec.floor <= 1 && s.stats.removedTicks > 0) {
      if (build.upgradesBought > 0 || build.freeTickets > 0) this.done.add('t_rogue_upgrade')
      else if (build.hasAffordableUpgrade(rt.spec.floor, s.eco.balance)) return '金币够升级了！点左上角「升级」强化属性，宝箱还可能开出神装'
    }
    return null
  }

  snapshot(): string[] {
    return Array.from(this.done)
  }
}

// ==================== Endless 7-Stage Run ====================
export interface EndlessViewData {
  index: number
  count: number
  status: 'intro' | 'playing' | 'break' | 'failed' | 'complete' | 'ended'
  straw: string
  timeText: string
  timers: number
  hourglassSec: number
  tip: string
  venue: string
  recommendDetector: boolean
  canRevive: boolean
  reviveSec: number
  practice: boolean
  ranked: boolean
  cleared: number
  totalText: string
  totalMs: number
  straws: number
  bonus?: {
    used: string; left: string; timeCoins: number; autoCoins: number;
    hourglasses: number; levelEarned: number; straws: number
  }
  next?: {
    index: number; straw: string; timeText: string; timers: number; venue: string; newVenue: boolean
  }
}

export function strawText(n: number): string {
  if (n >= 1e8) {
    const v = n / 1e8
    return (Math.abs(v - Math.round(v)) < 1e-6 ? String(Math.round(v)) : v.toFixed(1)) + ' 亿'
  }
  return `${Math.round(n / 1e4)} 万`
}

export class EndlessRun {
  seed: number
  runId: string
  ranked: boolean
  index = 1
  attempt = 0
  status: EndlessViewData['status'] = 'intro'
  times: Record<number, number> = {}
  cleared = 0
  reviveUsed = false
  practice = false
  strawsDone = 0
  checkpoint: EconomySnapshot | null = null
  bonus: {
    index: number; usedSteps: number; leftSteps: number; timeCoins: number;
    autoCoins: number; hourglasses: number; levelEarned: number; straws: number
  } | null = null
  adCoins: Record<number, number> = {}
  adBusy = false

  constructor(seed = 20261028, ranked = true) {
    this.seed = seed >>> 0
    this.runId = 'endless-' + deriveSeed(this.seed, 'endless-run').toString(16)
    this.ranked = ranked
  }

  levelId(n = this.index): string {
    return ENDLESS_CFG.levelIds[n - 1] || 'E01'
  }

  levelSeed(n = this.index, attempt = this.attempt): number {
    return deriveSeed(this.seed, 'endless', n, attempt)
  }

  begin() {
    if (this.status === 'intro') this.status = 'playing'
  }

  ranks(): boolean {
    return this.ranked && !this.practice
  }

  totalSteps(): number {
    let t = 0
    for (let i = 1; i <= this.index; i++) t += this.times[i] || 0
    return t
  }

  straws(session?: GameSession | null): number {
    let ticks = this.strawsDone
    if (session && this.status !== 'break' && this.status !== 'complete' && this.status !== 'ended') {
      ticks += session.stats.removedTicks
    }
    return ticks * HAY_CFG.strawPerTick
  }

  onCleared(session: GameSession) {
    if (this.status !== 'playing' || !session.countdown) return this.bonus
    const cd = session.countdown
    const lv = LEVELS[this.levelId()]
    this.times[this.index] = cd.elapsed
    this.cleared = this.index
    const before = session.eco.earned
    let auto = 0
    while (session.loot.coins.length > 0) {
      auto += session.loot.coins[0].value
      session.loot.collect(0, 'level_end')
    }
    const leftSec = cd.left / LOGIC_HZ
    const timeCoins = Math.floor(leftSec * (lv.coinsPerSec || 0))
    if (timeCoins > 0) session.eco.credit(timeCoins)
    this.strawsDone += session.stats.removedTicks
    this.bonus = {
      index: this.index,
      usedSteps: cd.elapsed,
      leftSteps: cd.left,
      timeCoins,
      autoCoins: auto,
      hourglasses: cd.hourglasses,
      levelEarned: session.eco.earned - before,
      straws: session.stats.removedTicks * HAY_CFG.strawPerTick,
    }
    this.status = this.index >= ENDLESS_CFG.count ? 'complete' : 'break'
    session.wantSave = true
    return this.bonus
  }

  onTimeUp(session: GameSession) {
    if (this.status !== 'playing') return
    this.status = 'failed'
    if (session.countdown) this.times[this.index] = session.countdown.elapsed
  }

  canRevive(): boolean {
    return this.status === 'failed' && !this.reviveUsed
  }

  revive(session: GameSession): boolean {
    if (!this.canRevive()) return false
    this.reviveUsed = true
    delete this.times[this.index]
    session.addTime(ENDLESS_CFG.reviveSec, 'revive')
    this.status = 'playing'
    return true
  }

  bonusView() {
    const amount = ENDLESS_CFG.adCoins[this.index - 1] || 0
    const claimed = this.adCoins[this.index] !== undefined
    return {
      endless: true,
      index: this.index,
      amount,
      limit: 1,
      count: claimed ? 1 : 0,
      status: this.adBusy ? ('busy' as const) : claimed ? ('claimed' as const) : amount > 0 && this.status === 'playing' ? ('ready' as const) : ('closed' as const),
    }
  }

  claimAdCoins(session: GameSession): number {
    const v = this.bonusView()
    if (v.status !== 'ready') return 0
    this.adCoins[this.index] = v.amount
    session.eco.credit(v.amount)
    if (this.checkpoint) {
      this.checkpoint.balance += v.amount
      this.checkpoint.earned += v.amount
    }
    session.wantSave = true
    return v.amount
  }

  advanceStage(session: GameSession): EconomySnapshot | null {
    if (this.status !== 'break') return null
    const carry = session.eco.snapshot()
    this.index += 1
    this.attempt = 0
    this.status = 'intro'
    return carry
  }

  retryStage(): EconomySnapshot | null {
    if (this.status !== 'failed') return null
    this.practice = true
    this.attempt += 1
    delete this.times[this.index]
    this.status = 'intro'
    return this.checkpoint
  }

  finish() {
    if (this.status === 'failed') this.status = 'ended'
  }

  result() {
    let steps = 0
    for (let i = 1; i <= this.cleared; i++) steps += this.times[i] || 0
    return {
      cleared: this.cleared,
      ms: Math.round((steps * 1000) / LOGIC_HZ),
      practice: this.practice,
      ranked: this.ranks(),
    }
  }

  view(session?: GameSession | null): EndlessViewData {
    const lv = LEVELS[this.levelId()]
    const nextLv = this.index < ENDLESS_CFG.count ? LEVELS[this.levelId(this.index + 1)] : null
    const clock = (steps: number) => formatClock(Math.floor(steps / LOGIC_HZ))
    return {
      index: this.index,
      count: ENDLESS_CFG.count,
      status: this.status,
      straw: strawText(lv.displayTotal),
      timeText: clock((lv.timeSec || 0) * LOGIC_HZ),
      timers: lv.timers || 0,
      hourglassSec: session ? session.hourglassSec() : (lv.hourglassSec || 25),
      tip: lv.tip || '',
      venue: VENUES[lv.venue].name,
      recommendDetector: this.index >= ENDLESS_CFG.detectorHintFrom && Boolean(session && session.eco.level('M03') === 0),
      canRevive: this.canRevive(),
      reviveSec: ENDLESS_CFG.reviveSec,
      practice: this.practice,
      ranked: this.ranks(),
      cleared: this.cleared,
      totalText: clock(this.totalSteps()),
      totalMs: this.result().ms,
      straws: this.straws(session),
      bonus: this.bonus && (this.status === 'break' || this.status === 'complete') ? {
        used: clock(this.bonus.usedSteps),
        left: clock(this.bonus.leftSteps),
        timeCoins: this.bonus.timeCoins,
        autoCoins: this.bonus.autoCoins,
        hourglasses: this.bonus.hourglasses,
        levelEarned: this.bonus.levelEarned,
        straws: this.bonus.straws,
      } : undefined,
      next: nextLv ? {
        index: this.index + 1,
        straw: strawText(nextLv.displayTotal),
        timeText: clock((nextLv.timeSec || 0) * LOGIC_HZ),
        timers: nextLv.timers || 0,
        venue: VENUES[nextLv.venue].name,
        newVenue: nextLv.venue !== lv.venue,
      } : undefined,
    }
  }

  snapshot() {
    return {
      seed: this.seed, runId: this.runId, ranked: this.ranked,
      index: this.index, attempt: this.attempt, status: this.status,
      times: { ...this.times }, cleared: this.cleared,
      reviveUsed: this.reviveUsed, practice: this.practice,
      strawsDone: this.strawsDone,
      checkpoint: this.checkpoint ? { ...this.checkpoint, levels: { ...this.checkpoint.levels } } : null,
      bonus: this.bonus ? { ...this.bonus } : null,
      adCoins: { ...this.adCoins },
    }
  }

  static restore(snap: any): EndlessRun {
    const r = new EndlessRun(snap.seed || 20261028, Boolean(snap.ranked))
    r.runId = snap.runId || r.runId
    r.index = Math.max(1, Math.min(ENDLESS_CFG.count, snap.index || 1))
    r.attempt = snap.attempt || 0
    r.status = snap.status || 'intro'
    r.times = { ...(snap.times || {}) }
    r.cleared = snap.cleared || 0
    r.reviveUsed = Boolean(snap.reviveUsed)
    r.practice = Boolean(snap.practice)
    r.strawsDone = snap.strawsDone || 0
    r.checkpoint = snap.checkpoint || null
    r.bonus = snap.bonus || null
    r.adCoins = { ...(snap.adCoins || {}) }
    return r
  }
}

// ==================== Escape Field Controller ====================
interface EscapeSpan { j: number; k: number; n: number }
const ESCAPE_SPANS: Record<string, EscapeSpan[]> = {}
for (const g of ESCAPE_DATA.groups) {
  const rows: EscapeSpan[] = []
  let left = g.count
  for (let j = 0; j < g.h && left > 0; j++) {
    for (let k = g.k0; k <= g.k1 && left > 0; k++) {
      const n = Math.min(left, g.i1 - g.i0 + 1)
      rows.push({ j, k, n })
      left -= n
    }
  }
  const center = (g.k0 + g.k1) * 0.5
  const weight = (r: EscapeSpan) => r.j * 1.5 + Math.abs(r.k - center) * 0.75
  rows.sort((a, b) => weight(a) - weight(b) || a.j - b.j || a.k - b.k)
  ESCAPE_SPANS[g.id!] = rows
}

// 抖音版（TAPTAP_RULES）定位器档名照 LUA/game/escapesearch.lua:6；233 保持罗马数字。
const LOCATOR_TIERS = TAPTAP_RULES ? ['冷热感应', '四向指引', '八向测距', '近距锁定'] : ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ']
const SEARCH_DIRS = ['前方', '右前', '右侧', '右后', '身后', '左后', '左侧', '左前'] // escapesearch.lua:7
const NEEDLE_PILE = ESCAPE_DATA.groups.find(g => g.id === 'needle')!

/** 定位器信号（LUA/game/escapesearch.lua:62）：band 1～4 信号格，text 文案，ring 准星锁定环直径（像素）。 */
export interface EscapeSearchSignal { band: number; text: string; ring?: number }

// escapesearch.lua:13-20：目标相对视线的角度（-180～180），按 90° / 45° 取方向名。
function searchRelative(yaw: number, dx: number, dz: number): number {
  return ((((Math.atan2(dx, dz) * 180) / Math.PI - yaw + 540) % 360) + 360) % 360 - 180
}
function searchDirection(angle: number, fine: boolean): string {
  const step = fine ? 45 : 90
  return SEARCH_DIRS[(((Math.floor(angle / step + 0.5) * (step / 45)) % 8) + 8) % 8]
}

export class EscapeController {
  readonly collected = new Set<number>()
  readonly visible = new Set<number>()
  readonly active: Record<string, number> = {}
  readonly contact: Record<string, boolean> = {}
  readonly heat: Record<string, number> = {}
  count = 0
  route = 0
  checkpoint = 0
  supplyTier = 0
  supplyShown = false
  supplyBusy = false
  // 抖音版定位器（LUA/game/escapesearch.lua）：当前信号与刷新状态，不入存档（与 TapTap 一致）。
  detector: EscapeSearchSignal | null = null
  searchRefresh = 0
  private searchNeedleState: string | null = null
  private searchPrevDist: number | null = null
  private searchTrend = ''

  constructor(private readonly s: GameSession) {}

  start() {
    const n = this.s.needle
    n.x = ESCAPE_DATA.needle.x
    n.y = ESCAPE_DATA.needle.y
    n.z = ESCAPE_DATA.needle.z
    n.yaw = 25; n.pitch = 0
    n.initialSum = Math.max(1, this.s.grid.sumInSphere(n.x, n.y, n.z, 0.25, n.coverMinY()))
    this.s.eco.grant('T01')
    this.s.eco.equip('T01')
    this.s.tools.sync()
  }

  supplyCount(): number {
    for (let i = 0; i < ESCAPE_DATA.supply.length; i++) {
      if (!this.s.eco.owned(ESCAPE_DATA.supply[i].id)) return i
    }
    return ESCAPE_DATA.supply.length
  }

  supplyView(): BoomStepView {
    const c = this.supplyCount()
    return {
      count: c,
      total: ESCAPE_DATA.supply.length,
      complete: c >= ESCAPE_DATA.supply.length,
      busy: this.supplyBusy,
      escape: true,
      next: c < ESCAPE_DATA.supply.length ? ESCAPE_DATA.supply[c] : null,
      steps: ESCAPE_DATA.supply.map((st, idx) => ({
        index: idx + 1,
        id: st.id,
        name: st.name,
        desc: st.desc,
        state: idx < c ? 'done' : idx === c ? 'next' : 'locked',
      })),
    }
  }

  applySupply() {
    const c = this.supplyCount()
    if (c >= ESCAPE_DATA.supply.length) return null
    const st = ESCAPE_DATA.supply[c]
    this.s.eco.grant(st.id)
    this.s.eco.equip(st.id)
    this.s.tools.sync()
    this.supplyTier = c + 1
    return st
  }

  limitRay(x: number, y: number, z: number, dx: number, dy: number, dz: number, range: number): number {
    for (const b of this.s.player.boxes) {
      if (x + range >= b[0] && x - range <= b[3] && y + range >= b[1] && y - range <= b[4] && z + range >= b[2] && z - range <= b[5]) {
        let near = 0, far = range
        const pos = [x, y, z], dir = [dx, dy, dz]
        for (let a = 0; a < 3; a++) {
          if (Math.abs(dir[a]) < 1e-8) {
            if (pos[a] < b[a] || pos[a] > b[a + 3]) { far = -1; break }
          } else {
            const u = (b[a] - pos[a]) / dir[a], v = (b[a + 3] - pos[a]) / dir[a]
            near = Math.max(near, Math.min(u, v))
            far = Math.min(far, Math.max(u, v))
            if (near > far) break
          }
        }
        if (near <= far) range = Math.max(0, near - 0.001)
      }
    }
    return range
  }

  lineClear(x: number, y: number, z: number, px: number, py: number, pz: number): boolean {
    const dx = px - x, dy = py - y, dz = pz - z
    const d = Math.hypot(dx, dy, dz)
    if (d < 0.01) return true
    return this.limitRay(x, y, z, dx / d, dy / d, dz / d, d) >= d && this.s.grid.segmentClear(x, y, z, px, py, pz)
  }

  markerHit(x: number, y: number, z: number, dx: number, dy: number, dz: number, range: number, hit: RayHit | null): RayHit | null {
    if (dx <= 0.001) return hit
    let limit = hit ? hit.t + 0.015 : range
    for (const g of ESCAPE_DATA.groups) {
      const id = g.id!
      const t = (g.x! - x) / dx
      if (this.active[id] === undefined && t >= 0 && t <= limit) {
        const my = y + dy * t, mz = z + dz * t
        if (my >= 0.5 && my <= 2.6 && Math.abs(mz - g.z!) <= 0.73) {
          const [i, j, k] = this.s.grid.cellOf(g.x! + 0.01, my, mz)
          hit = { i, j, k, idx: this.s.grid.idx(i, j, k), x: g.x!, y: my, z: mz, nx: -1, ny: 0, nz: 0, t, escapeGroup: id }
          limit = t
        }
      }
    }
    return hit
  }

  registerHit(hit: RayHit) {
    if (hit.escapeGroup) {
      this.contact[hit.escapeGroup] = true
      return
    }
    for (const g of ESCAPE_DATA.groups) {
      const id = g.id!
      if (this.active[id] === undefined && hit.i >= g.i0 && hit.i <= g.i1 && hit.k >= g.k0 && hit.k <= g.k1 && hit.y <= 2.6 && Math.abs(hit.z - g.z!) <= 0.8) {
        this.contact[id] = true
        return
      }
    }
  }

  burn(dt: number, emit: (e: any) => void) {
    for (const g of ESCAPE_DATA.groups) {
      const id = g.id!
      if (this.contact[id] && this.active[id] === undefined) {
        this.heat[id] = (this.heat[id] || 0) + dt
        if (this.heat[id] >= 0.55) {
          this.active[id] = 0
          this.s.wantSave = true
          emit({ type: 'EscapeIgnite', x: g.x, z: g.z, id, side: g.side })
        }
      } else if (this.active[id] === undefined) {
        delete this.heat[id]
      }
      const progress = this.active[id]
      const duration = Math.ceil((g.seconds || 6) * LOGIC_HZ)
      if (progress !== undefined && progress < duration) {
        const rows = ESCAPE_SPANS[id]
        const n = rows.length
        const first = Math.floor((progress * n) / duration)
        const last = Math.floor(((progress + 1) * n) / duration)
        let removed = 0
        let ymin = this.s.grid.ny, ymax = 0, zmin = this.s.grid.nz, zmax = 0
        for (let r = first; r < last; r++) {
          const span = rows[r]
          const baseIdx = this.s.grid.idx(g.i0, span.j, span.k)
          for (let offset = 0; offset < span.n; offset++) {
            const v = this.s.grid.D[baseIdx + offset]
            if (v > 0) {
              this.s.grid.D[baseIdx + offset] = 0
              removed += v
            }
          }
          if (span.j < ymin) ymin = span.j; if (span.j > ymax) ymax = span.j
          if (span.k < zmin) zmin = span.k; if (span.k > zmax) zmax = span.k
        }
        if (removed > 0) {
          this.s.grid.remaining = Math.max(0, this.s.grid.remaining - removed)
          this.s.grid.markDirtyBox(g.i0, ymin, zmin, g.i1, ymax, zmax)
          this.s.stats.removedTicks += removed
          this.s.stats.fireTicks = (this.s.stats.fireTicks || 0) + removed
        }
        this.active[id] = progress + 1
      }
      delete this.contact[id]
    }
  }

  private reachedTier(c = this.count): number {
    let tier = 0
    ESCAPE_DATA.upgrades.forEach((u, idx) => {
      if (c >= u.count) tier = idx + 1
    })
    return tier
  }

  collectNear(emit: (e: any) => void) {
    const p = this.s.player
    const [ex, ey, ez] = p.eye()
    for (const pt of ESCAPE_DATA.points) {
      if (this.collected.has(pt.id)) continue
      const dx = p.x - pt.x, dz = p.z - pt.z
      const d2 = dx * dx + dz * dz
      if (d2 >= 144) continue
      if (!this.visible.has(pt.id)) {
        const [i, j, k] = this.s.grid.cellOf(pt.x, pt.y, pt.z)
        if (this.s.grid.get(i, j, k) <= this.s.grid.solidMin) this.visible.add(pt.id)
      }
      // 抖音版拾取高度差 < 1（LUA/game/escape.lua:257），233 为 1.1。
      if (this.visible.has(pt.id) && d2 <= 1.44 && Math.abs(p.y - pt.y) < (TAPTAP_RULES ? 1 : 1.1) && this.lineClear(ex, ey, ez, pt.x, pt.y, pt.z)) {
        const before = this.reachedTier()
        this.collected.add(pt.id)
        this.count += pt.amount
        const after = this.reachedTier()
        let upgrade: string | undefined
        for (let t = before + 1; t <= after; t++) {
          const st = ESCAPE_DATA.upgrades[t - 1]
          upgrade = '定位器' + LOCATOR_TIERS[t - 1]
          if (!this.s.eco.owned(st.id)) {
            if (t === 1) this.s.eco.grant('T02')
            this.s.eco.grant(st.id)
            this.s.eco.equip(st.equip || st.id)
            upgrade = `${st.name} · ${upgrade}`
          }
          if (TAPTAP_RULES) this.searchRefresh = 0 // escape.lua:273：升级后定位器立即刷新
        }
        this.s.tools.sync()
        this.s.wantSave = true
        emit({ type: 'EscapePickup', name: ESCAPE_DATA.kinds[pt.kind - 1], amount: pt.amount, upgrade, x: pt.x, y: pt.y, z: pt.z })
      }
    }
  }

  afterMove(prevX: number, prevZ: number): boolean {
    const p = this.s.player
    if (prevX < -24.5 && p.x >= -24.5) {
      if (p.z >= -8 && p.z <= 6) this.route |= 1
      else if (p.z >= 10 && p.z <= 24) this.route |= 2
    }
    // 抖音版容差照 LUA/game/escape.lua:291、:297、:299（检查点 |Δz| < 1.5，出口单帧位移 < 1 且 y < 2）。
    const nextCp = ESCAPE_DATA.checkpoints[this.checkpoint + 1]
    if (nextCp && p.x >= nextCp.x && Math.abs(p.z - nextCp.z) < (TAPTAP_RULES ? 1.5 : 1.8) && !p.blocked(nextCp.x, nextCp.y, nextCp.z)) {
      this.checkpoint += 1
      p.setSafePoint(nextCp.x, nextCp.y, nextCp.z, nextCp.yaw)
    }
    const exit = ESCAPE_DATA.exit
    if (prevX < exit.x && p.x >= exit.x && p.x - prevX < (TAPTAP_RULES ? 1 : 1.5)) {
      const z = prevZ + ((p.z - prevZ) * (exit.x - prevX)) / (p.x - prevX)
      return z >= exit.z0 && z <= exit.z1 && p.y < (TAPTAP_RULES ? 2 : 2.2)
    }
    return false
  }

  objective(): string {
    const px = this.s.player.x
    if (px < -47) return '烧开草墙，走进草场'
    if (this.count < 10 && px < -39) {
      if (this.count >= 6 && !this.collected.has(3)) return '大草堆下沿露出了齿轮，烧开草边收集零件'
      return '沿通道捡零件，集齐 10 件升级火具和定位器'
    }
    if (px < -14) return '沿正面或侧巷烧开草墙，收集零件'
    if (px < 20) return '瞄准发亮的草带，让火连起来'
    return '烧开三道草帘，从有天光的门出去'
  }

  progressText(): string {
    const tier = this.reachedTier()
    const nextStep = ESCAPE_DATA.upgrades[tier]
    if (nextStep) {
      // 抖音版只写档名（LUA/game/escape.lua:319-320），233 为「定位器Ⅰ」。
      const label = this.s.eco.owned(nextStep.id) ? (TAPTAP_RULES ? '' : '定位器') + LOCATOR_TIERS[tier] : nextStep.name
      return `${this.count}/${nextStep.count} · ${label}`
    }
    return `${this.count}/64 · 双焰`
  }

  routeName(): string {
    return ['自由路线', '正面', '绕行', '混合'][this.route] || '自由路线'
  }

  highestName(): string {
    for (let i = ESCAPE_DATA.upgrades.length - 1; i >= 0; i--) {
      if (this.s.eco.owned(ESCAPE_DATA.upgrades[i].id)) return ESCAPE_DATA.upgrades[i].name
    }
    return this.s.eco.owned('T02') ? '打火机' : '火柴'
  }

  locatorSignal(): { label: string; dist: number; band: number } | null {
    const tier = this.reachedTier()
    if (tier <= 0) return null
    const p = this.s.player
    let bestLabel = '撤离出口'
    let tx = ESCAPE_DATA.exit.x, tz = 0
    if (tier >= 3 && this.s.needle.state !== 'picked' && this.s.needle.state !== 'placed') {
      bestLabel = '金针信号'
      tx = this.s.needle.x; tz = this.s.needle.z
    } else {
      let bestD = Infinity
      for (const pt of ESCAPE_DATA.points) {
        if (this.collected.has(pt.id)) continue
        const d = Math.hypot(pt.x - p.x, pt.z - p.z)
        if (d < bestD) { bestD = d; tx = pt.x; tz = pt.z; bestLabel = ESCAPE_DATA.kinds[pt.kind - 1] }
      }
    }
    const dist = Math.hypot(tx - p.x, tz - p.z)
    const band = dist <= 4 ? 4 : dist <= 10 ? 3 : dist <= 22 ? 2 : 1
    return { label: bestLabel, dist, band }
  }

  /**
   * 抖音版定位器信号，1:1 移植 LUA/game/escapesearch.lua:22-63。始终指向金针，拿到针后指出口；
   * d 为玩家到针的水平距离。0～9 件：16 米内微弱脉冲；≥10：信号变强 / 变弱；≥20：四向；≥35：八向 + 距离档；
   * ≥50：5 米内准星对着针所在草堆时出锁定环。
   */
  searchSignal(d: number): EscapeSearchSignal | null {
    const s = this.s, p = s.player, n = s.needle
    if (n.carried()) {
      return { band: 2, text: '撤离出口 · ' + searchDirection(searchRelative(p.yaw, ESCAPE_DATA.exit.x - p.x, -p.z), true) }
    }
    const tier = this.reachedTier()
    if (tier === 0 && d > 16) return null
    const angle = searchRelative(p.yaw, n.x - p.x, n.z - p.z)
    let band = d <= 2 ? 4 : d <= 5 ? 3 : d <= 10 ? 2 : 1
    if (this.searchPrevDist === null || Math.abs(d - this.searchPrevDist) >= 0.25) {
      this.searchTrend = this.searchPrevDist !== null ? (d < this.searchPrevDist ? '信号变强' : '信号变弱') : '移动探测'
      this.searchPrevDist = d
    }
    let text: string
    let ring: number | undefined
    if (tier === 0) {
      band = 1
      text = Math.floor(s.playTime * 2) % 2 === 0 ? '金针 · 微弱脉冲' : '金针 · 感应中'
    } else if (tier === 1) {
      band = 1
      text = this.searchTrend
    } else {
      const fine = tier >= 3
      text = '金针 · ' + searchDirection(angle, fine)
      if (!fine) band = 1
      else text += d <= 2 ? ' · 2米内' : d <= 5 ? ' · 5米内' : d <= 10 ? ' · 10米内' : ' · 10米外'
      if (tier === 4 && d <= 5) {
        const [x, y, z] = p.eye()
        const [dx, dy, dz] = p.forward()
        const aim = s.grid.raycast(x, y, z, dx, dy, dz, this.limitRay(x, y, z, dx, dy, dz, d + 2))
        if (aim && aim.i >= NEEDLE_PILE.i0 && aim.i <= NEEDLE_PILE.i1 && aim.k >= NEEDLE_PILE.k0 && aim.k <= NEEDLE_PILE.k1) {
          const length = Math.hypot(n.x - x, n.y - y, n.z - z)
          const cosine = (dx * (n.x - x) + dy * (n.y - y) + dz * (n.z - z)) / Math.max(0.01, length)
          ring = Math.floor(12 + 22 * Math.min(1, Math.max(0, 1 - cosine) * 12))
          text += ' · 目标草面'
        }
      }
    }
    return { band, text, ring }
  }

  /** escapesearch.lua:65-72：每 0.25 秒刷新一次，针状态变化（拿到针）时立即刷新。只在 TAPTAP_RULES 下运行。 */
  updateSearch(dt: number) {
    if (!TAPTAP_RULES) return
    const s = this.s
    this.searchRefresh -= dt
    if (this.searchRefresh > 0 && this.searchNeedleState === s.needle.state) return
    this.searchRefresh = 0.25
    this.searchNeedleState = s.needle.state
    this.detector = this.searchSignal(Math.hypot(s.needle.x - s.player.x, s.needle.z - s.player.z))
  }

  snapshot() {
    return {
      collected: Array.from(this.collected),
      active: { ...this.active },
      route: this.route,
      checkpoint: this.checkpoint,
      count: this.count,
      supplyTier: this.supplyTier,
      supplyShown: this.supplyShown,
    }
  }

  restore(snap?: any) {
    if (!snap) return
    this.collected.clear()
    for (const id of snap.collected || []) this.collected.add(id)
    for (const k of Object.keys(this.active)) delete this.active[k]
    Object.assign(this.active, snap.active || {})
    this.route = snap.route || 0
    this.checkpoint = snap.checkpoint || 0
    this.count = snap.count || 0
    this.supplyTier = snap.supplyTier || 0
    this.supplyShown = Boolean(snap.supplyShown)
    const cp = ESCAPE_DATA.checkpoints[this.checkpoint] || ESCAPE_DATA.spawn
    this.s.player.setSafePoint(cp.x, cp.y, cp.z, cp.yaw)
  }
}

// ==================== Siege Controller ====================
export interface SiegeRunner {
  id: number
  wave: number
  lane: number
  x: number
  z: number
  tx: number
  tz: number
  dx: number
  dz: number
  // 'arriving'：抖音版（TAPTAP_RULES）撞入后正在分批回填，只在该规则下出现。
  state: 'walking' | 'arriving' | 'fallen' | 'merged'
  left: number
  removed: number
  delivered: number
  slow: number
  age: number
  scorchAt: number
  // Remaining straw per bundle (SIEGE_BODY_TEMPLATE order); always sums to `left`.
  cells: number[]
  /** 抖音版回填游标（LUA/game/siege.lua:137 的 a.delivery），state === 'arriving' 时存在并随存档保存。 */
  delivery?: SiegeDelivery
}

// ---------------- Siege straw body (1:1 with Maker game/siegebody.lua) ----------------
// The body is made of small, independently destructible straw bundles. Logic and
// rendering share the same positions/sizes, so a hit removes exactly what the player sees.
//   front:      [head]
//        [arm][chest][arm]
//             [leg][leg]
export const SIEGE_BODY_TEMPLATE: { x: number; y: number; z: number }[] = []
for (let y = 0; y <= 8; y++) for (let x = -4; x <= 4; x++) for (let z = -1; z <= 1; z++) {
  const body = (y >= 3 && y <= 6 && Math.abs(x) <= 1)
    || (y >= 7 && Math.abs(x) <= 1 && z === 0)
    || (y === 5 && Math.abs(x) <= 4 && z === 0)
    || (y <= 2 && Math.abs(x) === 1 && z === 0)
  if (body) SIEGE_BODY_TEMPLATE.push({ x: x * 0.45, y: (y + 0.5) * 0.45, z: z * 0.45 })
}

/** Ray id for a straw bundle hit; negative so the hay grid never treats it as a cell. */
export function siegeCellRayId(runnerId: number, cell: number): number {
  return -(runnerId * 1000 + cell + 1)
}

export function siegeCellCapacity(cell: number, total = SIEGE_DATA.bodyTicks): number {
  const n = SIEGE_BODY_TEMPLATE.length
  return Math.floor(((cell + 1) * total) / n) - Math.floor((cell * total) / n)
}

/** Spread `left` over the bundles proportionally (new runners and pre-bundle saves). */
export function siegeCellsFromLeft(left: number, total = SIEGE_DATA.bodyTicks): number[] {
  const n = SIEGE_BODY_TEMPLATE.length
  const amount = Math.max(0, Math.min(total, Math.floor(left)))
  const cells: number[] = []
  let sum = 0
  for (let i = 0; i < n; i++) {
    const v = Math.floor((siegeCellCapacity(i, total) * amount) / total)
    cells.push(v)
    sum += v
  }
  for (let i = 0; i < n && sum < amount; i++) {
    const add = Math.min(siegeCellCapacity(i, total) - cells[i], amount - sum)
    cells[i] += add
    sum += add
  }
  return cells
}

/** World-space centre of bundle `cell` (logic coordinates, +z forward). */
export function siegeCellPoint(a: SiegeRunner, cell: number): [number, number, number] {
  const c = SIEGE_BODY_TEMPLATE[cell]
  const k = cell + 1
  if (a.state === 'fallen') {
    // Broken bodies scatter on the ground and can still be burned.
    const angle = k * 2.399963
    const r = 0.4 + (k % 13) * 0.13
    return [a.x + Math.cos(angle) * r, 0.16 + (k % 3) * 0.09, a.z + Math.sin(angle) * r]
  }
  const swing = Math.sin(a.age * 5) * (c.x < 0 ? -1 : 1)
  const z = c.z + (c.y < 1.4 ? swing * 0.14 : 0)
  const y = c.y + (Math.abs(c.x) > 1 ? swing * 0.08 : 0)
  return [a.x + c.x * a.dz + z * a.dx, y, a.z - c.x * a.dx + z * a.dz]
}

/** Full bundle size; shrinks with the cube root of what is left. */
export function siegeCellSize(a: SiegeRunner, cell: number): [number, number, number] {
  const ratio = Math.cbrt(Math.max(0, a.cells[cell]) / Math.max(1, siegeCellCapacity(cell)))
  return [0.6 * ratio, a.state === 'fallen' ? 0.22 * ratio : 0.6 * ratio, 0.6 * ratio]
}

/** Ray versus axis-aligned box (centre + half extents), including rays starting inside. */
export function siegeBoxRay(
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number,
  x: number, y: number, z: number, hx: number, hy: number, hz: number,
): number | null {
  let lo = 0, hi = range
  const o = [ox - x, oy - y, oz - z], d = [dx, dy, dz], h = [hx, hy, hz]
  for (let a = 0; a < 3; a++) {
    if (Math.abs(d[a]) < 1e-9) {
      if (Math.abs(o[a]) > h[a]) return null
    } else {
      const p = (-h[a] - o[a]) / d[a], q = (h[a] - o[a]) / d[a]
      lo = Math.max(lo, Math.min(p, q))
      hi = Math.min(hi, Math.max(p, q))
    }
    if (lo > hi) return null
  }
  return lo
}

export interface SiegeBurnMark { time: number; charred: boolean }
export const SIEGE_BURN = { burnSec: 0.55, charSec: 0.65 }

/** Render-only burn state: 'burning' then 'char', then the mark expires. Never deals damage. */
export function siegeBurnPhase(age: number, charred: boolean): 'burning' | 'char' | null {
  if (age >= SIEGE_BURN.burnSec + SIEGE_BURN.charSec) return null
  if (charred || age >= SIEGE_BURN.burnSec) return 'char'
  return 'burning'
}

// ---------------- 抖音版稻草人回填（TAPTAP_RULES；1:1 移植 LUA/game/siegehay.lua） ----------------
/** 回填游标：index 是按距离排好的列序号（从 1 起，同 Lua），round 是第几轮（每轮每列堆一格）。 */
export interface SiegeDelivery {
  index: number
  round: number
  player: { x: number; z: number }
  crates: { x: number; z: number }[]
}

/** 回填来源存档（siegehay.lua:153-178）：packed 是有回填的格子（delta 变长整数 + base64，格号从 1 起，同 Lua）。 */
export interface SiegeHaySnapshot {
  encoding: 'delta'
  packed: string
  original: number
  live: number
  delivered: number
  removed: number
  rewardCarry: number
}

interface SiegeHayColumn { i: number; k: number; x: number; z: number; col: number; base: number }

/** 每批访问的列数（siege.lua:119）与每个逻辑步的回填时间预算（saveflow.lua:42 的 1.5 ms）。 */
const SIEGE_DEPOSIT_COLUMNS = 128
const SIEGE_DEPOSIT_BUDGET_MS = 1.5
const siegeClock = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())

const SIEGE_B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const SIEGE_B64_INDEX = new Int16Array(128).fill(-1)
for (let i = 0; i < 64; i++) SIEGE_B64_INDEX[SIEGE_B64.charCodeAt(i)] = i

function siegeB64Encode(bytes: number[]): string {
  const parts: string[] = []
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0)
    parts.push(SIEGE_B64[(n >>> 18) & 63] + SIEGE_B64[(n >>> 12) & 63] +
      (i + 1 < bytes.length ? SIEGE_B64[(n >>> 6) & 63] : '=') + (i + 2 < bytes.length ? SIEGE_B64[n & 63] : '='))
  }
  return parts.join('')
}

function siegeB64Decode(s: string): Uint8Array | null {
  if (s.length % 4 !== 0) return null
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0
  const out = new Uint8Array((s.length / 4) * 3 - pad)
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    let n = 0
    for (let c = 0; c < 4; c++) {
      const code = s.charCodeAt(i + c)
      const v = code === 61 && i + c >= s.length - pad ? 0 : code < 128 ? SIEGE_B64_INDEX[code] : -1
      if (v < 0) return null
      n = (n << 6) | v
    }
    if (o < out.length) out[o++] = (n >>> 16) & 255
    if (o < out.length) out[o++] = (n >>> 8) & 255
    if (o < out.length) out[o++] = n & 255
  }
  return out
}

// siegehay.lua:148-152
function siegeVarint(out: number[], n: number) {
  do {
    const b = n & 127
    n = Math.floor(n / 128)
    out.push(n > 0 ? b | 128 : b)
  } while (n > 0)
}

/**
 * 围攻主草堆的回填与来源记账（抖音版，LUA/game/siegehay.lua）。挂在 grid.provenance 上（GridProvenance）：
 * 清掉回填草只给 1/5 金币，余数按 rewardCarry 结转；清理进度只算原始草（original）。
 */
export class SiegeHay {
  original: number
  live = 0
  delivered = 0
  removed = 0
  rewardCarry = 0
  /** 每格的回填刻度（Lua added[id]），0 表示没有。 */
  readonly added: Uint8Array
  /** 有回填来源的行（j + ny * k），存档只扫这些行（siegehay.lua:162-164）。 */
  readonly addedRows: Uint8Array
  private readonly columns: SiegeHayColumn[] = []
  private readonly orders = new Map<string, Int32Array>()
  // 列顶缓存（Lua 的 g.colH）：-1 表示要重扫；清草时作废、回填后更新。只给回填用，不动 grid.colH。
  private readonly tops: Int16Array
  private readonly blockedPlans = new WeakMap<SiegeDelivery, Set<number>>()
  private packed: string | null = null

  constructor(private readonly s: GameSession) {
    const g = s.grid
    this.original = g.remaining
    this.added = new Uint8Array(g.count)
    this.addedRows = new Uint8Array(g.ny * g.nz)
    this.tops = new Int16Array(g.nx * g.nz).fill(-1)
    g.provenance = this
    // siegehay.lua:31-37：只在中央草堆（area 各边内缩 0.5 米）回填。
    const area = s.level.area ?? SIEGE_DATA.area
    for (let k = 8; k <= g.nz - 9; k++) {
      for (let i = 8; i <= g.nx - 9; i++) {
        const [x, , z] = g.center(i, 0, k)
        if (x > area.x0 + 0.5 && x < area.x1 - 0.5 && z > area.z0 + 0.5 && z < area.z1 - 0.5) {
          this.columns.push({ i, k, x, z, col: i + g.nx * k, base: i + g.nx * g.ny * k })
        }
      }
    }
    // siegehay.lua:38-41：入场目标固定，加载关卡时就排好顺序（第 5 轮北路两只左右各偏 2 米）。
    for (const lane of SIEGE_DATA.lanes) this.order(lane.tx, lane.tz)
    const north = SIEGE_DATA.lanes[0]
    this.order(north.tx - 2, north.tz)
    this.order(north.tx + 2, north.tz)
  }

  /** siegehay.lua:43-50：全部列按到 (tx, tz) 的距离排序，同距按列序号。 */
  order(tx: number, tz: number): Int32Array {
    const key = `${tx},${tz}`
    let ids = this.orders.get(key)
    if (ids) return ids
    const n = this.columns.length
    const dist = new Float64Array(n)
    ids = new Int32Array(n)
    for (let i = 0; i < n; i++) {
      const c = this.columns[i]
      dist[i] = (c.x - tx) ** 2 + (c.z - tz) ** 2
      ids[i] = i
    }
    ids.sort((a, b) => dist[a] - dist[b] || a - b)
    this.orders.set(key, ids)
    return ids
  }

  /** siegehay.lua:51-61（GridProvenance.remove）：先扣回填草；原始草全额、回填草 1/5 计奖励，余数结转。 */
  remove(id: number, take: number): number {
    const g = this.s.grid
    this.tops[(id % g.nx) + g.nx * Math.floor(id / (g.nx * g.ny))] = -1
    const added = Math.min(take, this.added[id])
    if (added > 0) {
      this.packed = null
      this.added[id] -= added
    }
    this.live -= added
    this.removed += added
    this.original -= take - added
    const reward = added + this.rewardCarry
    this.rewardCarry = reward % 5
    return take - added + Math.floor(reward / 5)
  }

  /** siegehay.lua:73-98：避开玩家 2 米、箱子 1 米，以及玩家通往最近外侧的 1.8 米通道。 */
  blockedColumns(plan: SiegeDelivery): Set<number> {
    const g = this.s.grid, p = plan.player
    const blocked = new Set<number>()
    const iHi = g.nx - 9, kHi = g.nz - 9
    const disc = (x: number, z: number, r: number) => {
      const [i0, , k0] = g.cellOf(x - r, 0, z - r)
      const [i1, , k1] = g.cellOf(x + r, 0, z + r)
      for (let k = Math.max(8, k0); k <= Math.min(kHi, k1); k++) {
        for (let i = Math.max(8, i0); i <= Math.min(iHi, i1); i++) {
          const [cx, , cz] = g.center(i, 0, k)
          const dx = cx - x, dz = cz - z
          if (dx * dx + dz * dz < r * r) blocked.add(i + g.nx * k)
        }
      }
    }
    disc(p.x, p.z, 2)
    for (const c of plan.crates) disc(c.x, c.z, 1)
    const area = this.s.level.area ?? SIEGE_DATA.area
    const [i0, , k0] = g.cellOf(p.x - 0.9, 0, p.z - 0.9)
    const [i1, , k1] = g.cellOf(p.x + 0.9, 0, p.z + 0.9)
    if (area.x1 - Math.abs(p.x) < area.z1 - Math.abs(p.z)) {
      for (let k = Math.max(8, k0); k <= Math.min(kHi, k1); k++) {
        for (let i = 8; i <= iHi; i++) {
          const [x, , z] = g.center(i, 0, k)
          if (Math.abs(z - p.z) < 0.9 && ((p.x >= 0 && x >= p.x) || (p.x < 0 && x <= p.x))) blocked.add(i + g.nx * k)
        }
      }
    } else {
      for (let i = Math.max(8, i0); i <= Math.min(iHi, i1); i++) {
        for (let k = 8; k <= kHi; k++) {
          const [x, , z] = g.center(i, 0, k)
          if (Math.abs(x - p.x) < 0.9 && ((p.z >= 0 && z >= p.z) || (p.z < 0 && z <= p.z))) blocked.add(i + g.nx * k)
        }
      }
    }
    return blocked
  }

  /**
   * siegehay.lua:100-140：按距离顺序访问至多 limit 列，每列往柱顶加一格（顶格满了加在上一格，最上一层不填）；
   * 全部列访问一遍算一轮，再从最近的列堆下一层，直到 ny 轮。返回实际入草量，done 表示已无处可填。
   */
  depositBatch(amount: number, tx: number, tz: number, plan: SiegeDelivery, limit = SIEGE_DEPOSIT_COLUMNS): { actual: number; done: boolean } {
    const g = this.s.grid, D = g.D, nx = g.nx
    const order = this.order(tx, tz)
    let blocked = this.blockedPlans.get(plan)
    if (!blocked) {
      blocked = this.blockedColumns(plan)
      this.blockedPlans.set(plan, blocked)
    }
    let left = amount
    const blocks = new Map<number, number[]>()
    for (let n = 0; n < limit; n++) {
      if (left === 0 || plan.round > g.ny) break
      const c = this.columns[order[plan.index - 1]]
      if (!c) { plan.round = g.ny + 1; break }
      if (!blocked.has(c.col)) {
        let top = this.tops[c.col]
        if (top < 0) {
          top = 0
          for (let j = g.ny - 1; j >= 0; j--) if (D[c.base + nx * j] > 0) { top = j + 1; break }
        }
        let j = Math.max(0, top - 1)
        let id = c.base + nx * j
        if (D[id] >= g.dmax) { j++; id += nx }
        if (j < g.ny - 1) {
          const take = Math.min(left, g.dmax - D[id])
          if (take > 0) {
            D[id] += take
            this.added[id] += take
            this.addedRows[Math.floor(id / nx)] = 1
            this.tops[c.col] = j + 1
            left -= take
            const key = Math.floor(c.i / g.chunk) + g.chunksX * Math.floor(c.k / g.chunk)
            const b = blocks.get(key)
            if (!b) blocks.set(key, [c.i, j, c.k, c.i, j, c.k])
            else {
              b[0] = Math.min(b[0], c.i); b[1] = Math.min(b[1], j); b[2] = Math.min(b[2], c.k)
              b[3] = Math.max(b[3], c.i); b[4] = Math.max(b[4], j); b[5] = Math.max(b[5], c.k)
            }
          }
        }
      }
      plan.index++
      if (plan.index > order.length) { plan.index = 1; plan.round++ }
    }
    blocks.forEach(b => g.markDirtyBox(b[0], b[1], b[2], b[3], b[4], b[5]))
    const actual = amount - left
    if (actual > 0) this.packed = null
    this.live += actual
    this.delivered += actual
    g.remaining += actual
    return { actual, done: plan.round > g.ny }
  }

  /** siegehay.lua:153-178：只扫有回填的行，按格号做游程；与上一游程的间距和密度合并成一个变长整数。 */
  snapshot(): SiegeHaySnapshot {
    if (this.packed === null) {
      const g = this.s.grid, nx = g.nx
      const out: number[] = []
      let first = -1, prev = -1, value = 0, length = 0, last = 0
      const emit = () => {
        if (first < 0) return
        siegeVarint(out, (first - last - 1) * 16 + (value - 1))
        siegeVarint(out, length)
        last = first + length - 1
      }
      for (let row = 0; row < g.ny * g.nz; row++) {
        if (!this.addedRows[row]) continue
        for (let id = row * nx; id < (row + 1) * nx; id++) {
          const n = this.added[id]
          if (!n) continue
          const lid = id + 1 // Lua 格号从 1 起，存档字节与 TapTap 相同
          if (prev >= 0 && lid === prev + 1 && n === value) length++
          else { emit(); first = lid; value = n; length = 1 }
          prev = lid
        }
      }
      emit()
      this.packed = siegeB64Encode(out)
    }
    return {
      encoding: 'delta', packed: this.packed, original: this.original, live: this.live,
      delivered: this.delivered, removed: this.removed, rewardCarry: this.rewardCarry,
    }
  }

  /** siegehay.lua:206-216。没有回填记录的旧存档（233 规则时回填草直接写进网格）：全部按原始草计。 */
  restore(t?: any) {
    const g = this.s.grid
    this.packed = null
    this.added.fill(0)
    this.addedRows.fill(0)
    this.tops.fill(-1)
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)
    const bytes = t && typeof t.packed === 'string' && (t.encoding === undefined || t.encoding === 'delta') ? siegeB64Decode(t.packed) : null
    let ok = Boolean(bytes)
    if (bytes) {
      let at = 0, prev = 0
      const readVar = (): number => {
        let value = 0, mul = 1
        for (;;) {
          const b = bytes[at++]
          if (b === undefined || mul > 2 ** 28) return -1
          value += (b & 127) * mul
          if (b < 128) return value
          mul *= 128
        }
      }
      while (ok && at < bytes.length) {
        const v = readVar(), len = readVar()
        const id = prev + 1 + Math.floor(v / 16), n = (v % 16) + 1
        if (v < 0 || len <= 0 || id + len - 1 > g.count) { ok = false; break }
        for (let cell = id - 1; cell < id - 1 + len; cell++) {
          this.added[cell] = n
          this.addedRows[Math.floor(cell / g.nx)] = 1
        }
        prev = id + len - 1
      }
    }
    if (!ok) {
      this.added.fill(0)
      this.addedRows.fill(0)
      this.original = g.remaining
      this.live = this.delivered = this.removed = this.rewardCarry = 0
      return
    }
    this.live = num(t.live)
    this.original = typeof t.original === 'number' ? num(t.original) : Math.max(0, g.remaining - this.live)
    this.delivered = num(t.delivered)
    this.removed = num(t.removed)
    this.rewardCarry = num(t.rewardCarry) % 5
  }
}

function normalizeRunner(r: any): SiegeRunner {
  const a = { ...r } as SiegeRunner
  a.left = Math.max(0, Math.min(SIEGE_DATA.bodyTicks, Math.floor(a.left || 0)))
  const ok = Array.isArray(r.cells) && r.cells.length === SIEGE_BODY_TEMPLATE.length &&
    r.cells.reduce((sum: number, n: number) => sum + (Number(n) || 0), 0) === a.left
  a.cells = ok ? r.cells.map((n: number) => Math.max(0, Math.floor(n))) : siegeCellsFromLeft(a.left)
  if (typeof a.scorchAt !== 'number') a.scorchAt = -10
  return a
}

export class SiegeController {
  runners: SiegeRunner[] = []
  wave = 0
  warned = 0
  intercepted = 0
  impacts = 0
  moves = 0
  rewardCarry = 0
  message = '五轮来袭 · 破坏65%散架 · 每只撞入都会移针'
  messageUntil = 120
  // Render-only burn marks per runner/bundle; not saved and never deal damage.
  readonly scorch = new Map<number, Map<number, SiegeBurnMark>>()
  private readonly rng: RNG
  /** 抖音版（TAPTAP_RULES）回填与来源记账，挂在 grid.provenance 上；233 规则下为 null。 */
  readonly hay: SiegeHay | null

  constructor(private readonly s: GameSession, restore = false) {
    this.rng = new RNG(deriveSeed(s.seed, 'siege'))
    const cfg = s.level.siege === 'boom' ? SIEGE_DATA.boom : SIEGE_DATA.classic
    if (!restore && !s.boom) {
      for (const id of ['T01', 'T02', 'T03', 'T04', 'C01', 'A01']) s.eco.grant(id)
      s.eco.equip(cfg.tool)
      s.tools.sync()
    }
    this.hay = TAPTAP_RULES ? new SiegeHay(s) : null // LUA/game/siege.lua:14
  }

  private notice(text: string) {
    this.message = text
    this.messageUntil = (this.s.countdown?.elapsed || 0) + (TAPTAP_RULES ? 100 : 120) // 抖音版 100 tick（siege.lua:25）
    this.s.events.push({ type: 'SiegeNotice', text })
    this.s.wantSave = true
  }

  private spawnWave(w: number) {
    this.wave = w
    const form = SIEGE_DATA.formations[w - 1] || [1]
    form.forEach((laneIdx, slot) => {
      const ln = SIEGE_DATA.lanes[laneIdx - 1]
      const offset = w === 5 && laneIdx === 1 ? (slot === 0 ? -1 : 1) * (TAPTAP_RULES ? 2 : 2.2) : 0
      let x = ln.x + (ln.x === 0 ? offset : 0)
      let z = ln.z + (ln.z === 0 ? offset : 0)
      let tx = ln.tx + (ln.x === 0 ? offset : 0)
      let tz = ln.tz + (ln.z === 0 ? offset : 0)
      if (TAPTAP_RULES) {
        // 抖音版照 LUA/game/siegebody.lua:19-22：沿来路的垂直方向偏移 ±2 米（siege.lua:31）。
        const ldx = ln.tx - ln.x, ldz = ln.tz - ln.z, len = Math.hypot(ldx, ldz)
        x = ln.x + (ldz / len) * offset; z = ln.z - (ldx / len) * offset
        tx = ln.tx + (ldz / len) * offset; tz = ln.tz - (ldx / len) * offset
      }
      const d = Math.hypot(tx - x, tz - z) || 1
      this.runners.push({
        id: this.runners.length + 1,
        wave: w,
        lane: laneIdx,
        x, z, tx, tz,
        dx: (tx - x) / d, dz: (tz - z) / d,
        state: 'walking',
        left: SIEGE_DATA.bodyTicks,
        removed: 0,
        delivered: 0,
        slow: 0,
        age: 0,
        scorchAt: -10,
        cells: siegeCellsFromLeft(SIEGE_DATA.bodyTicks),
      })
    })
    this.notice(`第${w}/5轮 · ${form.length}只稻草人来袭！`)
  }

  private bodyRay(a: SiegeRunner, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number): RayHit | null {
    // 'arriving' 只在抖音版出现：回填中的稻草人不能被命中（siegebody.lua:54）。
    if (a.state === 'merged' || a.state === 'arriving' || a.left <= 0) return null
    if (siegeBoxRay(ox, oy, oz, dx, dy, dz, range, a.x, 2, a.z, 2.5, 2.5, 2.5) === null) return null
    let bestT = Infinity, bestCell = -1
    for (let i = 0; i < a.cells.length; i++) {
      if (a.cells[i] <= 0) continue
      const [x, y, z] = siegeCellPoint(a, i)
      const [sx, sy, sz] = siegeCellSize(a, i)
      const t = siegeBoxRay(ox, oy, oz, dx, dy, dz, range, x, y, z, sx / 2, sy / 2, sz / 2)
      if (t !== null && t < bestT) { bestT = t; bestCell = i }
    }
    if (bestCell < 0) return null
    const hx = ox + dx * bestT, hy = oy + dy * bestT, hz = oz + dz * bestT
    const [i, j, k] = this.s.grid.cellOf(hx, hy, hz)
    return { i, j, k, idx: siegeCellRayId(a.id, bestCell), x: hx, y: hy, z: hz, nx: -dx, ny: -dy, nz: -dz, t: bestT, runnerId: a.id }
  }

  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number, ground: RayHit | null): RayHit | null {
    let hit = ground
    for (const a of this.runners) {
      const h = this.bodyRay(a, ox, oy, oz, dx, dy, dz, hit ? Math.min(range, hit.t) : range)
      if (h && (!hit || h.t < hit.t)) hit = h
    }
    // Fences/supports between the player and the target block the shot.
    // 抖音版对所有命中（含主草堆）都检查（LUA/game/siege.lua:42-46），233 只检查稻草人。
    if (hit && (TAPTAP_RULES || hit.runnerId !== undefined)) {
      for (const b of this.s.grid.supportBoxes) {
        const t = siegeBoxRay(ox, oy, oz, dx, dy, dz, hit.t,
          (b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2,
          (b[3] - b[0]) / 2, (b[4] - b[1]) / 2, (b[5] - b[2]) / 2)
        if (t !== null) return null
      }
    }
    return hit
  }

  private touchScorch(runnerId: number, cell: number) {
    let marks = this.scorch.get(runnerId)
    if (!marks) { marks = new Map(); this.scorch.set(runnerId, marks) }
    const now = this.s.playTime
    const mark = marks.get(cell)
    const was = mark ? siegeBurnPhase(now - mark.time, mark.charred) : null
    marks.set(cell, { time: now, charred: was === 'char' })
  }

  /** Burn state for rendering a bundle, or null when fresh. Expired marks are dropped. */
  burnState(runnerId: number, cell: number): 'burning' | 'char' | null {
    const marks = this.scorch.get(runnerId)
    const mark = marks?.get(cell)
    if (!mark) return null
    const phase = siegeBurnPhase(this.s.playTime - mark.time, mark.charred)
    if (phase === 'char') mark.charred = true
    if (!phase) marks!.delete(cell)
    return phase
  }

  // Body bundles, fallen debris and the main pile share the tool's real budget: only the
  // straw inside the blast radius (or the exact bundle that was aimed at) is removed.
  damage(x: number, y: number, z: number, r: number, budget: number, src: string, fallback?: number): { bodyRemoved: number; bodyReward: number; leftBudget: number } {
    let left = budget
    let removed = 0
    for (const a of this.runners) {
      if (left <= 0) break
      if (a.state === 'merged' || a.state === 'arriving' || a.left <= 0) continue // siege.lua:68
      if ((a.x - x) ** 2 + (a.z - z) ** 2 >= (r + 3) ** 2) continue
      const cands: { id: number; d: number }[] = []
      for (let i = 0; i < a.cells.length; i++) {
        if (a.cells[i] <= 0) continue
        const [cx, cy, cz] = siegeCellPoint(a, i)
        const [sx, sy, sz] = siegeCellSize(a, i)
        const d = Math.max(0, Math.abs(x - cx) - sx / 2) ** 2 + Math.max(0, Math.abs(y - cy) - sy / 2) ** 2 + Math.max(0, Math.abs(z - cz) - sz / 2) ** 2
        if (d <= r * r || fallback === siegeCellRayId(a.id, i)) cands.push({ id: i, d })
      }
      cands.sort((p, q) => p.d - q.d || p.id - q.id)
      let hit = 0, capacity = Math.floor(left)
      for (const c of cands) {
        if (capacity <= 0) break
        const take = Math.min(a.cells[c.id], capacity)
        a.cells[c.id] -= take
        a.left -= take
        a.removed += take
        removed += take
        hit += take
        capacity -= take
        if (take > 0 && (src === 'fire' || src === 'aura' || src === 'blast')) {
          this.touchScorch(a.id, c.id)
          a.scorchAt = this.s.playTime
        }
      }
      left = Math.max(0, left - hit)
      if (hit > 0 && a.state === 'walking') {
        if (this.s.eco.level('S02') > 0) a.slow = SIEGE_DATA.slowSeconds
        if (a.removed >= SIEGE_DATA.breakTicks) {
          a.state = 'fallen'
          a.slow = 0
          this.intercepted += 1
          this.notice(`拦截成功！第${a.id}只已散架 · 已标记针的搜索区`)
        }
      }
    }
    const reward = removed + this.rewardCarry
    this.rewardCarry = reward % 5
    return { bodyRemoved: removed, bodyReward: Math.floor(reward / 5), leftBudget: left }
  }

  private moveNeedle(): boolean {
    const g = this.s.grid, n = this.s.needle
    if (n.state === 'picked' || n.state === 'placed') return false
    let choices: [number, number, number, number][] = []
    const far: [number, number, number, number][] = []
    for (let k = 12; k < g.nz - 12; k += 3) {
      for (let i = 12; i < g.nx - 12; i += 3) {
        const [x, y, z] = g.center(i, 1, k)
        const d2 = (x - n.x) ** 2 + (z - n.z) ** 2
        if (TAPTAP_RULES) {
          // 抖音版照 LUA/game/siege.lua:99-108：离原针 3～8 米、离玩家 2 米以上；没有就退到任意 ≥3 米的位置。
          if (d2 >= 9 && (x - this.s.player.x) ** 2 + (z - this.s.player.z) ** 2 > 4 && g.get(i, 1, k) > g.solidMin) {
            far.push([x, y, z, i])
            if (d2 <= 64) choices.push([x, y, z, i])
          }
        } else if (d2 >= 9 && d2 <= 81 && (x - this.s.player.x) ** 2 + (z - this.s.player.z) ** 2 > 4 && g.get(i, 1, k) > g.solidMin) {
          choices.push([x, y, z, i])
        }
      }
    }
    if (TAPTAP_RULES && !choices.length) choices = far
    if (!choices.length) return false
    const [cx, cy, cz] = choices[this.rng.int(0, choices.length - 1)]
    n.x = cx; n.y = cy; n.z = cz
    n.state = 'buried'
    n.initialSum = Math.max(1, g.sumInSphere(cx, cy, cz, 0.25, n.coverMinY()))
    this.moves += 1
    if (TAPTAP_RULES) {
      // siege.lua:113：移针后清空探测器，拿针判定下一步重算。
      this.s.detTimer = 0
      this.s.detector = null
      this.s.canPickNeedle = false
    }
    this.s.events.push({ type: 'NeedleMoved', x: cx, y: cy, z: cz })
    return true
  }

  private impact(a: SiegeRunner) {
    a.state = 'merged'
    const deposit = a.left
    a.delivered = deposit
    a.left = 0
    a.cells = a.cells.map(() => 0)
    this.scorch.delete(a.id)
    this.impacts += 1
    // Deposit straw around impact border
    const g = this.s.grid
    const [ci, , ck] = g.cellOf(a.tx, 0.5, a.tz)
    let rem = Math.min(deposit, 96000)
    let added = 0
    for (let r = 0; r <= 12 && rem > 0; r++) {
      for (let dk = -r; dk <= r && rem > 0; dk++) {
        for (let di = -r; di <= r && rem > 0; di++) {
          const i = ci + di, k = ck + dk
          if (i < 4 || i >= g.nx - 4 || k < 4 || k >= g.nz - 4) continue
          const [wx, , wz] = g.center(i, 0, k)
          if ((wx - this.s.player.x) ** 2 + (wz - this.s.player.z) ** 2 < 3) continue
          for (let j = 0; j < Math.min(g.ny - 2, 18) && rem > 0; j++) {
            const idx = g.idx(i, j, k)
            const space = g.dmax - g.D[idx]
            if (space > 0) {
              const put = Math.min(space, rem)
              g.D[idx] += put
              rem -= put
              added += put
              g.markDirtyCell(i, j, k)
            }
          }
        }
      }
    }
    g.remaining += added
    const moved = this.moveNeedle()
    this.notice('稻草人撞入 · ' + (moved ? '针被撞走了！' : '针的位置保持不变'))
  }

  /** 抖音版撞入（LUA/game/siege.lua:133-139 impact(a, staged)）：记下撞入当刻玩家和箱子的位置，之后分批回填。 */
  private arrive(a: SiegeRunner) {
    if (a.state !== 'walking') return
    const p = this.s.player
    a.state = 'arriving'
    a.slow = 0
    a.delivery = { index: 1, round: 1, player: { x: p.x, z: p.z }, crates: this.s.crates.list.map(c => ({ x: c.x, z: c.z })) }
  }

  /**
   * siege.lua:118-132：回填一批（128 列），从草身里扣掉同样的量。第一次真正入草（> 0）才算撞入并移针；
   * 草身填完或场上已无处可填时结束（填不下的草身散落在地，仍可烧掉）。
   */
  private depositStep(a: SiegeRunner) {
    const plan = a.delivery || (a.delivery = { index: 1, round: 1, player: { x: this.s.player.x, z: this.s.player.z }, crates: [] })
    const { actual: amount, done } = this.hay!.depositBatch(a.left, a.tx, a.tz, plan, SIEGE_DEPOSIT_COLUMNS)
    const first = a.delivered === 0
    let left = amount
    for (let i = 0; i < a.cells.length; i++) {
      const take = Math.min(left, a.cells[i])
      a.cells[i] -= take
      left -= take
    }
    a.left -= amount
    a.delivered += amount
    if (first && amount > 0) {
      this.impacts += 1
      const moved = this.moveNeedle()
      this.notice('稻草人撞入 · ' + (moved ? '针被撞走了！' : '针的位置保持不变'))
    }
    if (a.left === 0 || done) {
      a.state = a.left > 0 ? 'fallen' : 'merged'
      delete a.delivery
      this.s.wantSave = true
    }
  }

  /** siege.lua:140-147：依次推进回填中的稻草人；不给 deadline 时只做一批。 */
  workDeposits(deadline?: number) {
    for (const a of this.runners) {
      while (a.state === 'arriving') {
        this.depositStep(a)
        if (deadline === undefined || siegeClock() >= deadline) return
      }
    }
  }

  /** siege.lua:148：一次填完所有回填中的稻草人。 */
  finishDeposits() {
    this.workDeposits(Infinity)
  }

  advance(dt: number) {
    if (!this.s.timerRunning() || this.s.state !== 'playing' || !this.s.countdown) {
      // 抖音版：停表后（已拿到针）回填仍按帧预算推进（LUA/game/saveflow.lua:42）。
      if (this.hay && this.s.state === 'playing') this.workDeposits(siegeClock() + SIEGE_DEPOSIT_BUDGET_MS)
      return
    }
    const ticks = this.s.countdown.elapsed + (TAPTAP_RULES ? 1 : 0) // 抖音版按 elapsed + 1（siege.lua:153）
    const waves = (this.s.level.siege === 'boom' ? SIEGE_DATA.boom : SIEGE_DATA.classic).waves
    const nextWave = this.wave + 1
    if (waves[nextWave - 1] !== undefined && ticks >= waves[nextWave - 1] * 20 - 60 && this.warned < nextWave) {
      this.warned = nextWave
      this.notice(`准备拦截：第${nextWave}轮，${nextWave}只即将出现`)
    }
    while (this.wave < 5 && waves[this.wave] !== undefined && ticks >= waves[this.wave] * 20) {
      this.spawnWave(this.wave + 1)
    }
    for (const a of this.runners) {
      a.age += dt
      if (a.state !== 'walking') continue
      a.slow = Math.max(0, a.slow - dt)
      const speed = SIEGE_DATA.speed * (a.slow > 0 ? 1 - 0.1 * this.s.eco.level('S02') : 1)
      const dx = a.tx - a.x, dz = a.tz - a.z
      const dist = Math.hypot(dx, dz)
      if (dist <= speed * dt) {
        a.x = a.tx; a.z = a.tz
        if (this.hay) this.arrive(a) // 抖音版：分批回填（siege.lua:165）
        else this.impact(a)
      } else {
        const vx = dx / dist, vz = dz / dist
        const p = this.s.player
        if ((a.x - p.x) ** 2 + (a.z - p.z) ** 2 < 2.25) {
          const sign = (p.x - a.x) * vz - (p.z - a.z) * vx > 0 ? -1 : 1
          a.x += vz * speed * dt * sign
          a.z -= vx * speed * dt * sign
        }
        a.x += vx * speed * dt
        a.z += vz * speed * dt
        a.dx = vx; a.dz = vz
      }
    }
    // 抖音版：每步至少回填一批（siege.lua:178），并给 1.5 ms 预算（saveflow.lua:42）。
    if (this.hay) this.workDeposits(siegeClock() + SIEGE_DEPOSIT_BUDGET_MS)
  }

  needleHint() {
    const n = this.s.needle, p = this.s.player
    if (this.moves + this.intercepted === 0 || n.state === 'picked' || n.state === 'placed') return null
    const cell = SIEGE_DATA.hintCell
    const x = (Math.floor(n.x / cell) + 0.5) * cell
    const z = (Math.floor(n.z / cell) + 0.5) * cell
    const dx = x - p.x, dz = z - p.z
    const dist = Math.hypot(dx, dz)
    const angle = (((Math.atan2(dx, dz) * 180) / Math.PI - p.yaw + 180) % 360 + 360) % 360 - 180
    const sectors = ['前方', '右前方', '右侧', '右后方', '后方', '左后方', '左侧', '左前方']
    const idx = ((Math.floor((angle + 22.5) / 45) % 8) + 8) % 8
    return { x, y: 0.375, z, radius: cell / Math.SQRT2, distance: dist, direction: sectors[idx], exposed: n.state === 'exposed' }
  }

  snapshot() {
    return {
      wave: this.wave, warned: this.warned, intercepted: this.intercepted,
      impacts: this.impacts, moves: this.moves, rewardCarry: this.rewardCarry,
      runners: this.runners.map(r => ({
        ...r, cells: r.cells.slice(),
        ...(r.delivery ? { delivery: { ...r.delivery, player: { ...r.delivery.player }, crates: r.delivery.crates.map(c => ({ ...c })) } } : {}),
      })),
      // 抖音版照 LUA/game/siege.lua:186-188 另存移针随机数状态和回填来源（回填游标随 runners 保存）。
      ...(this.hay ? { rng: this.rng.s, hay: this.hay.snapshot() } : {}),
    }
  }

  restore(snap?: any) {
    if (!snap) return
    this.wave = snap.wave || 0
    this.warned = snap.warned || 0
    this.intercepted = snap.intercepted || 0
    this.impacts = snap.impacts || 0
    this.moves = snap.moves || 0
    this.rewardCarry = snap.rewardCarry || 0
    // Saves from before the straw-bundle body only stored `left`; spread it over the bundles.
    this.runners = (snap.runners || []).map(normalizeRunner)
    this.scorch.clear()
    if (this.hay) {
      // 抖音版（siege.lua:190-194）：旧存档没有 rng / hay 字段时保持种子初值、回填全部按原始草计。
      if (typeof snap.rng === 'number' && snap.rng >>> 0) this.rng.s = snap.rng >>> 0
      this.hay.restore(snap.hay)
      for (const a of this.runners) {
        const d = a.delivery
        if (a.state !== 'arriving') delete a.delivery
        else if (!d || !(d.index >= 1) || !(d.round >= 1) || !d.player || !Array.isArray(d.crates)) {
          a.delivery = { index: 1, round: 1, player: { x: this.s.player.x, z: this.s.player.z }, crates: [] }
        }
      }
    }
  }
}

// ==================== Straw Monster Controller ====================
export class MonsterController {
  phase: 'grace' | 'idle' | 'refill_windup' | 'refill' | 'move_windup' | 'stunned' | 'defeated' = 'grace'
  timer = 0
  idleDuration = MONSTER_DATA.graceSec
  clock = 0
  moveCount = 0
  lastMove = -MONSTER_DATA.moveCooldown
  bodyRatio = 1.0
  fireCharge = 0
  fireMiss = 0
  target: { x: number; y: number; z: number } | null = null
  private bodyScanTimer = 0
  private readonly rng: RNG

  constructor(private readonly s: GameSession) {
    this.rng = new RNG(deriveSeed(s.seed, 'monster'))
  }

  active(): boolean {
    return this.phase === 'refill_windup' || this.phase === 'refill' || this.phase === 'move_windup'
  }

  weakRay(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number): number | null {
    if (!this.active()) return null
    const w = MONSTER_DATA.weakpoint
    const vx = w.x - ox, vy = w.y - oy, vz = w.z - oz
    const t = vx * dx + vy * dy + vz * dz
    const r = MONSTER_DATA.weakpointRadius
    const d2 = vx * vx + vy * vy + vz * vz - t * t
    if (t < 0 || d2 > r * r) return null
    const near = Math.max(0, t - Math.sqrt(Math.max(0, r * r - d2)))
    if (near > range) return null
    if (this.s.grid.raycast(ox, oy, oz, dx, dy, dz, Math.max(0, near - 0.05))) return null
    return near
  }

  interrupt() {
    if (!this.active()) return false
    this.phase = 'stunned'
    this.timer = 0
    this.target = null
    this.fireCharge = 0
    this.s.events.push({ type: 'MonsterInterrupted' })
    return true
  }

  fireStep(dt: number, firing: boolean, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, range: number) {
    if (!this.active()) return
    if (firing && this.weakRay(ox, oy, oz, dx, dy, dz, range) !== null) {
      this.fireMiss = 0
      this.fireCharge += dt
      if (this.fireCharge >= MONSTER_DATA.fireInterruptSec) this.interrupt()
    } else {
      this.fireMiss += dt
      if (this.fireMiss > MONSTER_DATA.fireMissGrace) {
        this.fireCharge = Math.max(0, this.fireCharge - dt)
      }
    }
  }

  animalCheck(a: AnimalEntity): boolean {
    if (!this.active()) return false
    const w = MONSTER_DATA.weakpoint
    if ((a.x - w.x) ** 2 + (a.y - w.y) ** 2 + (a.z - w.z) ** 2 <= (MONSTER_DATA.weakpointRadius + 0.35) ** 2) {
      this.interrupt()
      return true
    }
    return false
  }

  update(dt: number) {
    this.clock += dt
    // Estimate body ratio from upper cells around monster center (throttled to 4Hz instead of 60Hz)
    const g = this.s.grid
    this.bodyScanTimer -= dt
    if (this.bodyScanTimer <= 0) {
      this.bodyScanTimer = 0.25
      let bodySum = 0
      const [i0, j0, k0] = g.cellOf(0.5, 2.5, -4.5)
      const [i1, j1, k1] = g.cellOf(7.5, 12.0, 4.5)
      const kHi = Math.min(g.nz - 1, k1), jHi = Math.min(g.ny - 1, j1), iHi = Math.min(g.nx - 1, i1)
      for (let k = Math.max(0, k0); k <= kHi; k++) {
        for (let j = Math.max(0, j0); j <= jHi; j++) {
          const rowBase = g.nx * (j + g.ny * k)
          for (let i = Math.max(0, i0); i <= iHi; i++) {
            bodySum += g.D[rowBase + i]
          }
        }
      }
      this.bodyRatio = Math.min(1, bodySum / Math.max(1, g.initialTicks * 0.35))
    }

    const n = this.s.needle
    if (n.state === 'picked' || n.state === 'placed' || this.bodyRatio <= MONSTER_DATA.stopRatio) {
      if (this.phase !== 'defeated') {
        this.phase = 'defeated'
        this.target = null
        this.s.events.push({ type: 'MonsterStopped' })
      }
      return
    }

    this.timer += dt
    if (this.phase === 'grace' || this.phase === 'idle') {
      const wait = this.phase === 'grace' ? MONSTER_DATA.graceSec : this.idleDuration
      if (this.timer < wait) return
      const canMove = n.state === 'buried' && this.clock >= MONSTER_DATA.moveGraceSec &&
        this.moveCount < MONSTER_DATA.maxMoves && this.clock - this.lastMove >= MONSTER_DATA.moveCooldown
      if (canMove && this.rng.float() < 0.32) {
        this.phase = 'move_windup'; this.timer = 0; this.fireCharge = 0
        this.s.events.push({ type: 'MonsterWindup', action: 'move' })
      } else {
        this.phase = 'refill_windup'; this.timer = 0; this.fireCharge = 0
        this.target = { x: this.rng.range(-8, 6), y: 0.2, z: this.rng.range(-7, 7) }
        this.s.events.push({ type: 'MonsterWindup', action: 'refill' })
      }
    } else if (this.phase === 'refill_windup' && this.timer >= MONSTER_DATA.windupSec) {
      this.phase = 'refill'; this.timer = 0
    } else if (this.phase === 'refill') {
      if (this.target) {
        const p = this.s.player
        const [ci, , ck] = g.cellOf(this.target.x, 0.2, this.target.z)
        let budget = Math.floor((MONSTER_DATA.refillTicks * dt) / MONSTER_DATA.channelSec)
        for (let dk = -6; dk <= 6 && budget > 0; dk++) {
          for (let di = -6; di <= 6 && budget > 0; di++) {
            const i = ci + di, k = ck + dk
            if (!g.inBounds(i, 1, k)) continue
            const [wx, , wz] = g.center(i, 0, k)
            if (wx < -11.5 || (wx - p.x) ** 2 + (wz - p.z) ** 2 < 5) continue
            for (let j = 0; j < 8 && budget > 0; j++) {
              const id = g.idx(i, j, k)
              const space = g.dmax - g.D[id]
              if (space > 0) {
                const put = Math.min(space, budget)
                g.D[id] += put; g.remaining += put; budget -= put
                g.markDirtyCell(i, j, k)
              }
            }
          }
        }
      }
      if (this.timer >= MONSTER_DATA.channelSec) {
        this.phase = 'idle'; this.timer = 0; this.target = null
        this.idleDuration = this.rng.range(MONSTER_DATA.idleMin, MONSTER_DATA.idleMax)
      }
    } else if (this.phase === 'move_windup' && this.timer >= MONSTER_DATA.moveWindupSec) {
      if (n.state === 'buried') {
        const nx = this.rng.range(-10, 8), nz = this.rng.range(-8, 8)
        if ((nx - this.s.player.x) ** 2 + (nz - this.s.player.z) ** 2 > 9) {
          n.x = nx; n.z = nz; n.y = 0.375
          n.initialSum = Math.max(1, g.sumInSphere(nx, 0.375, nz, 0.25, n.coverMinY()))
          this.moveCount += 1; this.lastMove = this.clock
          this.s.events.push({ type: 'NeedleMoved', x: nx, y: 0.375, z: nz })
        }
      }
      this.phase = 'idle'; this.timer = 0
      this.idleDuration = this.rng.range(MONSTER_DATA.idleMin, MONSTER_DATA.idleMax)
    } else if (this.phase === 'stunned' && this.timer >= MONSTER_DATA.stunSec) {
      this.phase = 'idle'; this.timer = 0
      this.idleDuration = this.rng.range(MONSTER_DATA.idleMin, MONSTER_DATA.idleMax)
    }
  }

  guide(): GuideCardView {
    const n = this.s.needle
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
    if (this.phase === 'stunned') timing = `眩晕 ${Math.max(0, MONSTER_DATA.stunSec - this.timer).toFixed(1)}秒`
    else if (this.active()) {
      const dur = this.phase === 'refill' ? MONSTER_DATA.channelSec : this.phase === 'move_windup' ? MONSTER_DATA.moveWindupSec : MONSTER_DATA.windupSec
      timing = `动作 ${Math.max(0, dur - this.timer).toFixed(1)}秒 · 打断 ${Math.round(this.fireCharge * 100)}%`
    }
    const title = n.state === 'picked' || n.state === 'placed' ? '把针送回入口展示台' : n.state === 'exposed' ? '针露出来了！靠近拿起' : titles[this.phase]
    return {
      id: 'monster_guide',
      index: 1,
      total: 1,
      badge: '特殊关 · 大海捞针',
      title,
      body,
      progress: n.state === 'picked' || n.state === 'placed' ? undefined : this.bodyRatio,
      progressText: `稻草人身体 ${Math.round(this.bodyRatio * 100)}% · ${timing}`,
    }
  }

  snapshot() {
    return {
      phase: this.phase, timer: this.timer, clock: this.clock,
      moveCount: this.moveCount, lastMove: this.lastMove,
    }
  }

  restore(snap?: any) {
    if (!snap) return
    this.phase = snap.phase || 'idle'
    this.timer = snap.timer || 0
    this.clock = snap.clock || 0
    this.moveCount = snap.moveCount || 0
    this.lastMove = snap.lastMove || -60
  }
}

// ==================== Disaster 8-Minute Challenge ====================
export interface DisasterTarget {
  id: string
  name: string
  x: number
  y: number
  z: number
  round: number
  hold: number
  kind: string
  late?: boolean
  clump?: boolean
}

export class DisasterController {
  ticks = 0
  prep = DISASTER_DATA.prepTicks
  round = 1
  tasks: { status: 'pending' | 'active' | 'success' | 'failed' | 'cancelled'; parts: Record<string, boolean>; clumps: Record<string, boolean>; reward: number }[] = []
  failures = 0
  blackout = 0
  power = 0
  speed = 0
  fuse = false
  done = false
  sealed = false
  hold = 0
  holdId = ''
  focus: DisasterTarget | null = null
  aidCount = 0
  aidCooldown = 0
  aidRush = 0
  aidBusy = false
  message = '前6轮盲找；第7轮解锁探测。针归位＋封仓才通关'
  messageUntil = 120
  result: { win: boolean; stars: number; ticks: number; failures: number; sealed: boolean; recovered: boolean } | null = null

  constructor(private readonly s: GameSession, restore = false) {
    for (let i = 0; i < 8; i++) {
      this.tasks.push({ status: i === 0 ? 'active' : 'pending', parts: {}, clumps: {}, reward: 0 })
    }
    s.crates.disaster = true
    if (!restore) {
      for (const id of ['T01', 'T02', 'T03', 'C01', 'A01']) s.eco.grant(id)
      s.eco.equip('T03')
      s.tools.sync()
      s.eco.credit(20)
      // Place initial obstacle clumps
      for (const cl of DISASTER_DATA.clumps) {
        const [ci, , ck] = s.grid.cellOf(cl.x, 0.3, cl.z)
        for (let dk = -2; dk <= 2; dk++) {
          for (let di = -2; di <= 2; di++) {
            for (let j = 0; j < 5; j++) {
              if (s.grid.inBounds(ci + di, j, ck + dk)) {
                const idx = s.grid.idx(ci + di, j, ck + dk)
                if (s.grid.D[idx] === 0) {
                  s.grid.D[idx] = s.grid.dmax
                  s.grid.remaining += s.grid.dmax
                  s.grid.initialTicks += s.grid.dmax
                }
              }
            }
          }
        }
      }
      s.grid.markAllDirty()
    }
    this.syncSkills()
  }

  private syncSkills() {
    if (this.round >= 7) {
      this.s.eco.disabled.delete('M03')
      this.s.eco.grant('M03')
    } else {
      this.s.eco.disabled.add('M03')
    }
  }

  private emit(text: string) {
    this.message = text
    this.messageUntil = this.ticks + 100
    this.s.events.push({ type: 'DisasterNotice', text })
    this.s.wantSave = true
  }

  secondsLeftInRound(): number {
    return Math.max(0, (this.round * DISASTER_DATA.roundTicks - this.ticks) / DISASTER_DATA.hz)
  }

  totalSecondsLeft(): number {
    return Math.max(0, (DISASTER_DATA.totalTicks - this.ticks) / DISASTER_DATA.hz)
  }

  private refreshClumps() {
    for (const c of DISASTER_DATA.clumps) {
      if (c.round <= this.round) {
        const t = this.tasks[c.round - 1]
        if (!t.clumps[c.id]) {
          const sum = this.s.grid.sumInSphere(c.x, 0.5, c.z, 0.85)
          if (sum <= HAY_CFG.densityMax * 2) t.clumps[c.id] = true
        }
      }
    }
  }

  ready(id: string): boolean {
    const dev = DISASTER_DATA.devices[id]
    if (!dev) return true
    const t = this.tasks[dev.round - 1]
    if (dev.needs?.some(k => !t.parts[k])) return false
    if (dev.clumps?.some(k => !t.clumps[k])) return false
    return true
  }

  requirement(id: string): string {
    const dev = DISASTER_DATA.devices[id]
    if (!dev) return ''
    const t = this.tasks[dev.round - 1]
    if (dev.clumps?.some(k => !t.clumps[k])) return '先清理白色框内缠草'
    for (const k of dev.needs || []) {
      if (!t.parts[k]) return '先完成：' + (DISASTER_DATA.devices[k]?.name || k)
    }
    return ''
  }

  targets(): DisasterTarget[] {
    if (this.done) return []
    const out: DisasterTarget[] = []
    const addRound = (r: number, late: boolean) => {
      if (r === 8 && this.sealed) return
      if (late && r >= 7) return
      const t = this.tasks[r - 1]
      if (t.status !== 'active' && t.status !== 'failed') return
      for (const id of DISASTER_DATA.rounds[r - 1].targets) {
        if (!t.parts[id]) {
          const d = DISASTER_DATA.devices[id]
          out.push({ id, name: d.name, x: d.x, y: 1.1, z: d.z, round: d.round, hold: d.hold, kind: d.kind, late })
        }
      }
    }
    addRound(this.round, false)
    for (let r = 1; r < this.round; r++) addRound(r, true)
    return out
  }

  nextObjective(): DisasterTarget | null {
    if (this.done) return null
    const t = this.tasks[this.round - 1]
    if (t.status === 'success' || (this.round === 8 && this.sealed)) return null
    for (const id of DISASTER_DATA.rounds[this.round - 1].targets) {
      if (!t.parts[id]) {
        const dev = DISASTER_DATA.devices[id]
        for (const key of dev.clumps || []) {
          if (!t.clumps[key]) {
            const c = DISASTER_DATA.clumps.find(x => x.id === key)
            if (c) return { id: key, name: c.name, x: c.x, y: 0.8, z: c.z, round: this.round, hold: 0, kind: 'clump', clump: true }
          }
        }
        return { id, name: dev.name, x: dev.x, y: 1.1, z: dev.z, round: dev.round, hold: dev.hold, kind: dev.kind }
      }
    }
    return null
  }

  findFocus(): DisasterTarget | null {
    const p = this.s.player
    const [ox, oy, oz] = p.eye()
    const [dx, dy, dz] = p.forward()
    let best: DisasterTarget | null = null
    let score = -1
    for (const v of this.targets()) {
      const vx = v.x - ox, vy = v.y - oy, vz = v.z - oz
      const dist = Math.hypot(vx, vy, vz)
      const dot = (vx * dx + vy * dy + vz * dz) / Math.max(0.001, dist)
      if (dist <= 2.6 && dot > 0.62 && dot > score && this.s.grid.segmentClear(ox, oy, oz, v.x, v.y, v.z)) {
        best = v; score = dot
      }
    }
    this.focus = best
    return best
  }

  beforeStep(input: PlayerInput): boolean {
    if (this.done) return true
    if (this.prep > 0) { this.prep -= 1; return false }
    this.ticks += 1
    this.refreshClumps()
    this.findFocus()
    if (this.focus && input.interactHeld) {
      input.fireHeld = false
      input.firePressed = false
    }
    this.s.player.speedMul = this.aidRush > 0 ? 1.25 : this.speed > 0 ? 1.2 : 1
    return true
  }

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

  advance(input: PlayerInput) {
    if (this.done) return
    this.blackout = Math.max(0, this.blackout - 1)
    this.power = Math.max(0, this.power - 1)
    this.speed = Math.max(0, this.speed - 1)
    this.aidRush = Math.max(0, this.aidRush - 1)
    this.aidCooldown = Math.max(0, this.aidCooldown - 1)

    const f = this.findFocus()
    if (f && input.interactHeld && this.ready(f.id)) {
      if (this.holdId !== f.id) { this.holdId = f.id; this.hold = 0 }
      this.hold += 1
      const reqTicks = Math.max(1, Math.round(f.hold * DISASTER_DATA.hz))
      if (this.hold >= reqTicks) {
        this.hold = 0; this.holdId = ''
        const t = this.tasks[f.round - 1]
        const cfg = DISASTER_DATA.rounds[f.round - 1]
        t.parts[f.id] = true
        if (f.id === 'fuse') this.fuse = true
        else if (f.id === 'panel') this.fuse = false
        if (f.id === 'gate' || f.id === 'emergencyGate') this.sealed = true
        const complete = cfg.targets.every(tid => t.parts[tid])
        if (t.status === 'active' && f.round < 8) {
          const rw = complete ? cfg.coins - t.reward : Math.floor(cfg.coins / cfg.targets.length)
          t.reward += rw
          this.s.eco.credit(rw)
        }
        if (complete && f.round === 4) this.blackout = 0
        if (complete && t.status === 'active') {
          t.status = 'success'
          if (this.round === 2 || this.round === 6) this.power = 400
          else if (this.round === 3) this.speed = 300
          this.s.cannon.charges = Math.min(3, this.s.cannon.charges + 1)
          this.emit(`抢修成功 · 本轮共${t.reward}金币 · 大炮补充1发`)
        } else {
          this.emit((f.late ? '补修完成：' : '完成：') + f.name)
        }
      }
    } else {
      this.hold = 0
      this.holdId = ''
    }

    if (this.checkWin()) return

    if (this.ticks >= DISASTER_DATA.totalTicks) {
      this.finish(false)
      this.s.state = 'timeup'
      return
    }

    if (this.ticks % DISASTER_DATA.roundTicks === 0) {
      const cur = this.tasks[this.round - 1]
      const rCfg = DISASTER_DATA.rounds[this.round - 1]
      if (cur.status === 'active' && this.round < 8) {
        cur.status = 'failed'
        this.failures += 1
        if (this.round === 4) this.blackout = 400
        // Pour hazard hay into zones
        for (const rect of rCfg.zones) {
          const [i0, , k0] = this.s.grid.cellOf(rect[0], 0, rect[2])
          const [i1, , k1] = this.s.grid.cellOf(rect[1], 0, rect[3])
          for (let k = Math.max(0, k0); k <= Math.min(this.s.grid.nz - 1, k1); k++) {
            for (let i = Math.max(0, i0); i <= Math.min(this.s.grid.nx - 1, i1); i++) {
              for (let j = 0; j < Math.min(10, this.round + 2); j++) {
                const idx = this.s.grid.idx(i, j, k)
                const add = this.s.grid.dmax - this.s.grid.D[idx]
                if (add > 0) {
                  this.s.grid.D[idx] = this.s.grid.dmax
                  this.s.grid.remaining += add
                  this.s.grid.markDirtyCell(i, j, k)
                }
              }
            }
          }
        }
        this.emit(`抢修超时：${rCfg.failure}`)
      }
      this.round = Math.min(8, this.round + 1)
      this.tasks[this.round - 1].status = 'active'
      this.syncSkills()
      if (this.round === 7) this.emit('第7轮：已获得金属探测器。关闭总闸＋针归位才通关')
      else if (this.round === 8) this.emit(this.sealed ? '最后60秒：封仓已完成，尽快把针送回入口' : '最后60秒：两侧应急电源→手动封仓，同时取针归位')
    }
  }

  finish(win: boolean) {
    if (this.done) return
    this.done = true
    this.blackout = 0; this.power = 0; this.speed = 0; this.aidRush = 0
    this.s.player.speedMul = 1
    let stars = win ? 1 : 0
    if (win && this.failures <= 1) stars = 2
    if (win && this.failures === 0 && this.ticks <= 8400) stars = 3
    this.result = {
      win, stars, ticks: this.ticks, failures: this.failures,
      sealed: this.sealed, recovered: this.s.needle.state === 'placed',
    }
    this.s.wantSave = true
  }

  aidView() {
    const left = Math.max(0, 3 - this.aidCount)
    return {
      disaster: true,
      status: this.aidBusy ? ('busy' as const) : this.done || left <= 0 ? ('closed' as const) : this.aidCooldown > 0 ? ('cooldown' as const) : ('ready' as const),
      left,
      cooldownSec: Math.ceil(this.aidCooldown / DISASTER_DATA.hz),
      offers: DISASTER_DATA.aidOffers,
    }
  }

  applyAid(offerId: string): boolean {
    if (this.done || this.aidCount >= 3 || this.aidCooldown > 0) return false
    this.aidCount += 1
    this.aidCooldown = 30 * DISASTER_DATA.hz
    if (offerId === 'supply') {
      this.s.eco.credit(90)
      this.s.cannon.charges = 3
      this.emit('救灾支援：+90 金币，动物大炮已补满！')
    } else if (offerId === 'rush') {
      this.aidRush = 25 * DISASTER_DATA.hz
      this.emit('救灾支援：25 秒抢修强化已开启！')
    } else if (offerId === 'clear') {
      let cleared = 0
      const target = Math.floor(this.s.grid.remaining * 0.25)
      for (let j = this.s.grid.ny - 1; j >= 2 && cleared < target; j--) {
        for (let k = 0; k < this.s.grid.nz && cleared < target; k++) {
          for (let i = 0; i < this.s.grid.nx && cleared < target; i++) {
            const idx = this.s.grid.idx(i, j, k)
            if (this.s.grid.D[idx] > 0) {
              cleared += this.s.grid.D[idx]
              this.s.grid.D[idx] = 0
            }
          }
        }
      }
      this.s.grid.remaining = Math.max(0, this.s.grid.remaining - cleared)
      this.s.grid.markAllDirty()
      this.emit('救灾支援：已紧急清运大批灾草！')
    }
    this.s.wantSave = true
    return true
  }

  guideText(): string {
    if (this.s.needle.state === 'placed') return this.sealed ? '针已回收 · 封仓完成' : '针已回收 · 等待第7轮关闭总闸'
    if (this.s.needle.carried()) return '拿着针仍计时，送回入口展示台后继续封仓'
    return this.round < 7 ? '前6轮盲找 · 第7轮自动获得探测器' : '按探测信号找针；针归位＋封仓才通关'
  }

  snapshot() {
    return {
      ticks: this.ticks, prep: this.prep, round: this.round,
      tasks: JSON.parse(JSON.stringify(this.tasks)),
      failures: this.failures, blackout: this.blackout,
      power: this.power, speed: this.speed, fuse: this.fuse,
      done: this.done, sealed: this.sealed,
      aidCount: this.aidCount, aidCooldown: this.aidCooldown, aidRush: this.aidRush,
      result: this.result,
    }
  }

  restore(snap?: any) {
    if (!snap) return
    this.ticks = snap.ticks || 0
    this.prep = snap.prep ?? 0
    this.round = snap.round || 1
    if (Array.isArray(snap.tasks) && snap.tasks.length === 8) this.tasks = JSON.parse(JSON.stringify(snap.tasks))
    this.failures = snap.failures || 0
    this.blackout = snap.blackout || 0
    this.power = snap.power || 0
    this.speed = snap.speed || 0
    this.fuse = Boolean(snap.fuse)
    this.done = Boolean(snap.done)
    this.sealed = Boolean(snap.sealed)
    this.aidCount = snap.aidCount || 0
    this.aidCooldown = snap.aidCooldown || 0
    this.aidRush = snap.aidRush || 0
    this.result = snap.result || null
    this.syncSkills()
  }
}
