// 广告武器礼包（抖音版 TAPTAP_RULES，移植 LUA/game/adweapons.lua + LUA/game/config.lua:344-372）：
//   1 分钟（60s）：看视频领取「飓风吸草器 (T06)」+ 烈焰龙卷 Lv1，本局永久生效
//   3 分钟（180s）：看视频领取超级武器「超载蓝焰 (T07)」，本局永久生效，附带 10s 冷却「超载等离子炮」
// 不开放给新手教程、脱离草场、分钟救灾、无尽连闯、无尽海草塔（adweapons.lua:12-17）。
// 只记本局：claimed / notified 跟着关卡快照走，不写账号权益、不走内购。
// 等离子炮本体复用 GameSession 现有的 firePlasmaCannon / plasmaOrbs（与 adweapons.lua:197-370 同一套数值）。

export interface AdWeaponOffer {
  id: 'ad_vacuum' | 'ad_blue_flame'
  toolId: string
  bonusItems?: { id: string; level: number }[]
  unlockSec: number
  name: string
  shortName: string
  placement: string
  badge: string
  desc: string
}

/** LUA/game/config.lua:344-372 */
export const AD_WEAPON_OFFERS: AdWeaponOffer[] = [
  {
    id: 'ad_vacuum',
    toolId: 'T06',
    bonusItems: [{ id: 'W01', level: 1 }],
    unlockSec: 60,
    name: '飓风吸草器礼包',
    shortName: '龙卷风',
    placement: '广告武器·飓风吸草器',
    badge: '1 分钟武器礼包',
    desc: '本局永久解锁「飓风吸草器」+ 烈焰龙卷 Lv1！9m 强力吸金，蓄满或卷余烬自动掀移动火龙卷。',
  },
  {
    id: 'ad_blue_flame',
    toolId: 'T07',
    unlockSec: 180,
    name: '超载蓝焰 · 焚烧器',
    shortName: '超载蓝焰',
    placement: '广告超级武器·超载蓝焰',
    badge: '3 分钟超级武器',
    desc: '本局永久解锁超级武器！电光蓝焰速率+20%、范围+15%、射程+10%，附带 10s 冷却「超载等离子炮」大招！',
  },
]

export type AdWeaponState = 'owned' | 'ready' | 'locked'

export interface AdWeaponOfferView extends AdWeaponOffer {
  index: number
  state: AdWeaponState
  owned: boolean
  claimed: boolean
  waitSec: number
}

export interface AdWeaponView {
  enabled: boolean
  status: 'closed' | 'complete' | 'ready' | 'waiting'
  offers: AdWeaponOfferView[]
  readyCount: number
  ownedCount: number
  total: number
  readyOffer: AdWeaponOfferView | null
  nextOffer: AdWeaponOfferView | null
  nextWaitSec: number
}

export interface AdWeaponsSnapshot {
  claimed: string[]
  notified: string[]
}

/** 礼包要用到的那一小部分经济接口（systems.ts 的 Economy）。 */
interface AdWeaponEco {
  owned(id: string): boolean
  level(id: string): number
  grant(id: string): void
  equip(id: string): boolean
  levels: Record<string, number>
}

const CLOSED_VIEW: AdWeaponView = {
  enabled: false, status: 'closed', offers: [], readyCount: 0, ownedCount: 0, total: 0,
  readyOffer: null, nextOffer: null, nextWaitSec: 0,
}

export class AdWeapons {
  readonly claimed = new Set<string>()
  readonly notified = new Set<string>()

  constructor(public enabled: boolean) {}

  /** adweapons.lua:12-17：教程、脱离草场、分钟救灾、无尽连闯、海草塔都不开放。 */
  static enabledFor(level: { tutorial?: boolean; escape?: boolean; disaster?: boolean; endless?: boolean; rogue?: boolean } | null | undefined): boolean {
    if (!level) return false
    return !(level.tutorial || level.escape || level.disaster || level.endless || level.rogue)
  }

  /** adweapons.lua:43-47 */
  isOwned(o: AdWeaponOffer, eco: AdWeaponEco | null): boolean {
    if (this.claimed.has(o.id)) return true
    return Boolean(eco && eco.owned(o.toolId))
  }

  /** adweapons.lua:50-112：每档 owned / ready / locked；到点的高阶档（超载蓝焰）优先推荐。 */
  view(playTime: number, eco: AdWeaponEco | null): AdWeaponView {
    if (!this.enabled) return CLOSED_VIEW
    const t = Math.max(0, playTime || 0)
    const offers: AdWeaponOfferView[] = []
    let readyCount = 0, ownedCount = 0
    let readyOffer: AdWeaponOfferView | null = null
    let nextOffer: AdWeaponOfferView | null = null
    let nextWait: number | null = null
    AD_WEAPON_OFFERS.forEach((o, i) => {
      const owned = this.isOwned(o, eco)
      const wait = Math.max(0, Math.ceil(o.unlockSec - t))
      let state: AdWeaponState
      if (owned) {
        state = 'owned'
        ownedCount++
      } else if (t >= o.unlockSec) {
        state = 'ready'
        readyCount++
      } else {
        state = 'locked'
      }
      const item: AdWeaponOfferView = { ...o, index: i + 1, state, owned, claimed: this.claimed.has(o.id), waitSec: wait }
      offers.push(item)
      if (state === 'locked' && (nextWait === null || wait < nextWait)) {
        nextOffer = item
        nextWait = wait
      }
      if (state === 'ready') readyOffer = item
    })
    const status = ownedCount >= offers.length ? 'complete' : readyCount > 0 ? 'ready' : 'waiting'
    return {
      enabled: true, status, offers, readyCount, ownedCount, total: offers.length,
      readyOffer, nextOffer, nextWaitSec: nextWait ?? 0,
    }
  }

  /**
   * adweapons.lua:114-147 的 begin + finish(success = true)。看视频的等待、取消与发奖回执由 Boot 的
   * runRewardedAdFlow 负责（只有视频完整看完才会调用这里），所以这里不再保留 pending 令牌。
   */
  claim(offerId: string, playTime: number, eco: AdWeaponEco): AdWeaponOffer | null {
    if (!this.enabled) return null
    const item = this.view(playTime, eco).offers.find(o => o.id === offerId)
    if (!item || item.state !== 'ready') return null
    const o = AD_WEAPON_OFFERS.find(x => x.id === offerId)!
    this.claimed.add(o.id)
    this.notified.add(o.id)
    if (!eco.owned(o.toolId)) eco.grant(o.toolId)
    for (const b of o.bonusItems || []) {
      if (eco.level(b.id) < (b.level || 1)) eco.levels[b.id] = b.level || 1
    }
    eco.equip(o.toolId)
    return o
  }

  /** adweapons.lua:150-167：首次到达 1 / 3 分钟时发一次 AdWeaponUnlocked（已拥有则只记已通知）。 */
  updateNotifications(playTime: number, eco: AdWeaponEco | null, emit: (e: any) => void) {
    if (!this.enabled) return
    const t = Math.max(0, playTime || 0)
    for (const o of AD_WEAPON_OFFERS) {
      if (this.notified.has(o.id) || t < o.unlockSec) continue
      this.notified.add(o.id)
      if (!this.isOwned(o, eco)) {
        emit({ type: 'AdWeaponUnlocked', id: o.id, toolId: o.toolId, name: o.name, shortName: o.shortName, badge: o.badge })
      }
    }
  }

  /** adweapons.lua:372-390 */
  snapshot(): AdWeaponsSnapshot {
    return { claimed: Array.from(this.claimed).sort(), notified: Array.from(this.notified).sort() }
  }

  /** 读旧快照（没有这个字段）时保持空：到点照常弹一次。 */
  restore(s?: Partial<AdWeaponsSnapshot> | null) {
    this.claimed.clear()
    this.notified.clear()
    if (!s || typeof s !== 'object') return
    const valid = new Set<string>(AD_WEAPON_OFFERS.map(o => o.id))
    for (const id of Array.isArray(s.claimed) ? s.claimed : []) if (valid.has(id)) this.claimed.add(id)
    for (const id of Array.isArray(s.notified) ? s.notified : []) if (valid.has(id)) this.notified.add(id)
  }
}
