import { DOUYIN_REWARDED_AD_UNIT_ID, IS_DOUYIN, TAPTAP_RULES } from './platform'

export type AdPlacement =
  | 'coin-support'
  | 'boom-supply'
  | 'boom-firepower'
  | 'escape-supply'
  | 'endless-revive'
  | 'disaster-aid'
  | 'mecha-trial'
  | 'storm-trial'
  | 'rogue-fire-supply'
  | 'rogue-god-unlock'
  | 'rogue-free-upgrade'
  | 'rogue-revive'

export type RewardedAdResult = 'completed' | 'dismissed' | 'unavailable' | 'failed'

export const coinSupport: AdPlacement = 'coin-support'
export const boomSupply: AdPlacement = 'boom-supply'
export const boomFirepower: AdPlacement = 'boom-firepower'
export const escapeSupply: AdPlacement = 'escape-supply'
export const endlessRevive: AdPlacement = 'endless-revive'
export const disasterAid: AdPlacement = 'disaster-aid'
export const mechaTrial: AdPlacement = 'mecha-trial'
export const stormTrial: AdPlacement = 'storm-trial'
/** 海草塔开局火种补给：1.0.16 起看 1 次直接领喷火神器，quantity 固定为 4（旧版的 2 / 3 仍视为合法）。 */
export const rogueFireSupply: AdPlacement = 'rogue-fire-supply'
/** 海草塔宝箱开出的神装：看视频永久解锁。 */
export const rogueGodUnlock: AdPlacement = 'rogue-god-unlock'
/** 海草塔每层一次：看视频免费升级一次。 */
export const rogueFreeUpgrade: AdPlacement = 'rogue-free-upgrade'
export const rogueRevive: AdPlacement = 'rogue-revive'

export const ACTIVE_PLACEMENTS: readonly AdPlacement[] = [
  coinSupport,
  boomSupply,
  boomFirepower,
  escapeSupply,
  endlessRevive,
  disasterAid,
  mechaTrial,
  stormTrial,
  rogueFireSupply, rogueGodUnlock, rogueFreeUpgrade,
  rogueRevive,
]

const REWARD_VIDEO = 1

export interface RewardedAds {
  available(placement: AdPlacement): boolean
  show(placement: AdPlacement): Promise<RewardedAdResult>
  cancel?(): void
}

export const disabledAds: RewardedAds = {
  available: () => false,
  show: async () => 'unavailable',
}

interface MetaH5Ad {
  isAdSupport(type: number, callback: (result: { code: number; data: number }) => void): void
  showAd(type: number, callback: (result: { code: number; adType: number; data?: { status: number } }) => void): void
}

const findSdk = () =>
  typeof window !== 'undefined' ? (window as Window & { MetaH5Ad?: MetaH5Ad }).MetaH5Ad : undefined

function withTimeout<T>(ms: number, fallback: T, start: (finish: (value: T) => void) => void) {
  let cancelFn = () => {}
  const promise = new Promise<T>(resolve => {
    let settled = false
    const finish = (value: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    cancelFn = () => finish(fallback)
    const timer = setTimeout(() => finish(fallback), ms)
    try {
      start(finish)
    } catch {
      finish(fallback)
    }
  })
  return { promise, cancel: cancelFn }
}

/** 抖音小游戏激励视频（tt.createRewardedVideoAd）。没有广告位 ID 或接口不可用时返回 disabledAds。 */
function loadDouyinRewardedAds(adUnitId: string): RewardedAds {
  const tt = (globalThis as any).tt
  if (!adUnitId || !tt || typeof tt.createRewardedVideoAd !== 'function') return disabledAds
  let ad: any
  try {
    ad = tt.createRewardedVideoAd({ adUnitId })
  } catch {
    return disabledAds
  }
  let pending: ((r: RewardedAdResult) => void) | null = null
  const settle = (r: RewardedAdResult) => {
    const fn = pending
    pending = null
    fn?.(r)
  }
  ad.onClose?.((res: any) => {
    // 旧版基础库不带 isEnded：视为看完
    settle(!res || res.isEnded === undefined || res.isEnded ? 'completed' : 'dismissed')
    ad.load?.().catch?.(() => {})
  })
  ad.onError?.(() => settle('failed'))
  ad.load?.().catch?.(() => {})
  return {
    available: placement => ACTIVE_PLACEMENTS.indexOf(placement) >= 0,
    show: placement => {
      if (ACTIVE_PLACEMENTS.indexOf(placement) < 0) return Promise.resolve('unavailable')
      if (pending) return Promise.resolve('failed')
      return new Promise<RewardedAdResult>(resolve => {
        pending = resolve
        const fail = () => settle('failed')
        // Every path (incl. a synchronous throw from show/load) must settle, or `pending` blocks all later ads.
        Promise.resolve()
          .then(() => ad.show())
          .catch(() => Promise.resolve().then(() => ad.load?.()).then(() => ad.show()))
          .catch(fail)
      })
    },
    cancel: () => settle('dismissed'),
  }
}

export async function loadRewardedAds(): Promise<RewardedAds> {
  if (IS_DOUYIN) return loadDouyinRewardedAds(DOUYIN_REWARDED_AD_UNIT_ID)
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof document.getElementById !== 'function') {
    return disabledAds
  }
  const script = document.getElementById('233-reward-sdk')
  if (!script || !window.crypto?.getRandomValues) return disabledAds

  const sdk =
    findSdk() ??
    (await withTimeout<MetaH5Ad | undefined>(8000, undefined, finish => {
      const now = findSdk()
      if (now) {
        finish(now)
        return
      }
      if (document.readyState === 'complete') {
        finish(undefined)
        return
      }
      script.addEventListener('load', () => finish(findSdk()), { once: true })
      script.addEventListener('error', () => finish(undefined), { once: true })
    }).promise)

  if (!sdk || typeof sdk.isAdSupport !== 'function' || typeof sdk.showAd !== 'function') return disabledAds

  const supported = await withTimeout(5000, false, finish => {
    sdk.isAdSupport(REWARD_VIDEO, result => finish(result?.code === 0 && result.data === 1))
  }).promise
  if (!supported) return disabledAds

  let currentCancel: (() => void) | undefined
  return {
    available: placement => ACTIVE_PLACEMENTS.indexOf(placement) >= 0,
    show: placement => {
      if (ACTIVE_PLACEMENTS.indexOf(placement) < 0) return Promise.resolve('unavailable')
      if (currentCancel) return Promise.resolve('failed')
      const { promise, cancel } = showVideo(sdk)
      currentCancel = () => {
        const fn = currentCancel
        currentCancel = undefined
        if (fn) cancel()
      }
      return promise.then(outcome => {
        currentCancel = undefined
        return outcome
      })
    },
    cancel: () => {
      if (currentCancel) currentCancel()
    },
  }
}

function showVideo(sdk: MetaH5Ad) {
  return withTimeout<RewardedAdResult>(120000, 'failed', finish => {
    sdk.showAd(REWARD_VIDEO, result => {
      if (result?.code !== 0 || result.adType !== REWARD_VIDEO) {
        finish('failed')
        return
      }
      switch (result.data?.status) {
        case 0:
        case 3:
          return
        case 1:
        case 2:
          finish('dismissed')
          return
        case 4:
          finish('completed')
          return
        default:
          finish('failed')
      }
    })
  })
}

const CHEST_TIERS = [
  [0, 10],
  [1, 20],
  [5, 50],
  [10, 100],
  [16, 200],
] as const

const VALID_COIN_REWARDS = new Set<number>([5, 10, 20, 30, 50, 55, 85, 100, 130, 200, 280, 300, 400])

export function coinSupportAmount(clearedRatio: number) {
  let amount: number = CHEST_TIERS[0][1]
  for (const [percent, reward] of CHEST_TIERS) {
    if (clearedRatio * 100 + 1e-8 >= percent) amount = reward
  }
  return amount
}

export interface AdRewardRequest {
  requestId: string
  rewardCode: AdPlacement
  quantity: number
}

function generateRequestId(): string {
  const bytes = new Uint8Array(16)
  const cryptoApi = (typeof window !== 'undefined' && (window as any).crypto) || (globalThis as any).crypto
  if (cryptoApi?.getRandomValues) cryptoApi.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256) // 小游戏没有 crypto
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function validateAdRewardQuantity(rewardCode: AdPlacement, quantity: number) {
  if (ACTIVE_PLACEMENTS.indexOf(rewardCode) < 0 || !Number.isSafeInteger(quantity) || quantity <= 0) {
    throw Error('Invalid ad reward request')
  }
  if (rewardCode === coinSupport && !VALID_COIN_REWARDS.has(quantity)) {
    throw Error('Invalid coin support reward')
  }
  if ((rewardCode === boomSupply || rewardCode === escapeSupply || rewardCode === disasterAid) && (quantity < 1 || quantity > 3)) {
    throw Error('Invalid step reward quantity')
  }
  if (rewardCode === boomFirepower && quantity !== 30) {
    throw Error('Invalid boom firepower duration')
  }
  if (rewardCode === endlessRevive && quantity !== 60 && quantity !== 45) {
    throw Error('Invalid endless revive duration')
  }
  // 抖音版（TAPTAP_RULES）：这两个广告位改为「广告武器礼包」，看完本局永久拥有 1 件，quantity 固定为 1。
  const weaponQty = TAPTAP_RULES ? 1 : 60
  if (rewardCode === mechaTrial && quantity !== weaponQty) {
    throw Error('Invalid mecha trial duration')
  }
  if (rewardCode === stormTrial && quantity !== weaponQty) {
    throw Error('Invalid storm trial duration')
  }
  if (rewardCode === rogueFireSupply && (quantity < 2 || quantity > 4)) {
    throw Error('Invalid rogue fire supply step')
  }
  if ((rewardCode === rogueGodUnlock || rewardCode === rogueFreeUpgrade) && quantity !== 1) {
    throw Error('Invalid rogue reward quantity')
  }
  if (rewardCode === rogueRevive && quantity !== 60) {
    throw Error('Invalid rogue revive duration')
  }
}

export function newAdRewardRequest(rewardCode: AdPlacement, quantity: number): AdRewardRequest {
  validateAdRewardQuantity(rewardCode, quantity)
  return { requestId: generateRequestId(), rewardCode, quantity }
}

export interface DurableAdState {
  lastAdReward?: AdRewardRequest
  grantedAdIds?: string[]
}

export function hasGrantedAdReward(snapshot: DurableAdState, requestId: string) {
  if (snapshot.lastAdReward?.requestId === requestId) return true
  return Array.isArray(snapshot.grantedAdIds) && snapshot.grantedAdIds.indexOf(requestId) >= 0
}

export function persistAdReward<T extends DurableAdState>(
  snapshot: T,
  request: AdRewardRequest,
  applyReward: (draft: T) => void,
  write: (next: T) => void,
): T {
  if (!request || typeof request.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(request.requestId)) {
    throw Error('Invalid ad reward request')
  }
  validateAdRewardQuantity(request.rewardCode, request.quantity)
  if (hasGrantedAdReward(snapshot, request.requestId)) return snapshot

  const draft = JSON.parse(JSON.stringify(snapshot)) as T
  applyReward(draft)
  const history = Array.isArray(draft.grantedAdIds) ? draft.grantedAdIds.slice(-31) : []
  history.push(request.requestId)
  draft.lastAdReward = { ...request }
  draft.grantedAdIds = history
  write(draft)
  return draft
}
