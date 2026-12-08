// 抖音「首页侧边栏复访」礼包（平台必接能力）：
// 首页礼包入口 → 引导去抖音首页侧边栏（tt.navigateToScene）→ 玩家从侧边栏回到游戏 → 每天可领一次开局金币。
// 只有从侧边栏进入（onShow / 启动参数里 location=sidebar_card 或侧边栏场景值）才能领奖。

export const SIDEBAR_REWARD_COINS = 100

/** 各宿主首页侧边栏的场景值（抖音、抖音极速版、番茄小说、红果短剧）。 */
const SIDEBAR_SCENES = new Set(['021036', '101036', '181036', '261036'])

const STORE_KEY = 'needle-haystack.v2.sidebar'

export interface SidebarView {
  supported: boolean
  /** 本次是从侧边栏进入的（可以领奖）。 */
  fromSidebar: boolean
  claimedToday: boolean
  reward: number
}

interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

export function isSidebarLaunch(opts: any): boolean {
  if (!opts) return false
  if (opts.location === 'sidebar_card') return true
  const scene = opts.scene === undefined || opts.scene === null ? '' : String(opts.scene)
  return SIDEBAR_SCENES.has(scene)
}

export class SidebarGift {
  supported = false
  fromSidebar = false
  private claimedDay = ''
  private pendingCoins = 0

  constructor(private readonly store: Store, private readonly onChange: () => void) {
    try {
      const raw = store.getItem(STORE_KEY)
      if (raw) {
        const d = JSON.parse(raw)
        this.claimedDay = typeof d.claimedDay === 'string' ? d.claimedDay : ''
        this.pendingCoins = Number.isFinite(d.pendingCoins) ? Math.max(0, Math.floor(d.pendingCoins)) : 0
      }
    } catch {}
  }

  private get tt(): any {
    return (globalThis as any).tt
  }

  init() {
    const tt = this.tt
    if (!tt) return
    try {
      if (typeof tt.checkScene === 'function') {
        tt.checkScene({
          scene: 'sidebar',
          success: (res: any) => {
            this.supported = Boolean(res && res.isExist)
            this.onChange()
          },
          fail: () => {
            this.supported = false
            this.onChange()
          },
        })
      }
    } catch {}
    try {
      if (typeof tt.getLaunchOptionsSync === 'function' && isSidebarLaunch(tt.getLaunchOptionsSync())) {
        this.fromSidebar = true
      }
    } catch {}
    try {
      if (typeof tt.onShow === 'function') {
        tt.onShow((res: any) => {
          if (isSidebarLaunch(res)) {
            this.fromSidebar = true
            this.onChange()
          }
        })
      }
    } catch {}
  }

  view(): SidebarView {
    return { supported: this.supported, fromSidebar: this.fromSidebar, claimedToday: this.claimedDay === today(), reward: SIDEBAR_REWARD_COINS }
  }

  /** 跳到抖音首页侧边栏。 */
  go(onFail?: (msg: string) => void) {
    const tt = this.tt
    if (!tt || typeof tt.navigateToScene !== 'function') {
      onFail?.('当前版本不支持侧边栏，请更新抖音后再试。')
      return
    }
    tt.navigateToScene({
      scene: 'sidebar',
      success: () => {},
      fail: () => onFail?.('暂时无法打开侧边栏，请从抖音首页侧边栏进入本游戏。'),
    })
  }

  /** 领取今日奖励；成功返回奖励金币数，否则 0。 */
  claim(): number {
    if (!this.fromSidebar || this.claimedDay === today()) return 0
    this.claimedDay = today()
    this.pendingCoins += SIDEBAR_REWARD_COINS
    this.save()
    this.onChange()
    return SIDEBAR_REWARD_COINS
  }

  /** 取出待发放的金币（进入关卡时调用）。 */
  takePendingCoins(): number {
    const n = this.pendingCoins
    if (n > 0) {
      this.pendingCoins = 0
      this.save()
    }
    return n
  }

  private save() {
    try {
      this.store.setItem(STORE_KEY, JSON.stringify({ claimedDay: this.claimedDay, pendingCoins: this.pendingCoins }))
    } catch {}
  }
}
