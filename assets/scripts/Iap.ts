export const IAP_SDK_SCRIPT_ID = '233-iap-sdk'
export const IAP_SDK_URL = 'https://wstatic-01-ali.233leyuan.com/common/h5API/mta-h5-api.js'
export const IAP_APP_KEY = '10000079638'
export const IAP_CP_ID = '112068707'

export interface IapProduct {
  readonly productCode: string
  readonly productName: string
  readonly price: number
  readonly priceText: string
  readonly description: string
}

function pricedProduct(product: Omit<IapProduct, 'priceText'>): IapProduct {
  return { ...product, priceText: `¥${product.price / 100}` }
}

export const AD_FREE_PRODUCT = pricedProduct({
  productCode: 'ad_free_permanent',
  productName: '永久免广告卡',
  price: 490,
  description: '一次开通，永久免看游戏内全部激励视频广告，并免费赠送「超载蓝焰 · 焚烧器」与「飓风吸草器 · 烈焰龙卷」两把超级武器！',
})

export const MECHA_SKIN_PRODUCT = pricedProduct({
  productCode: 'mecha_blue_flame',
  productName: '超载蓝焰 · 焚烧器',
  price: 290,
  description: `钛白冰蓝涂装 + 电光蓝焰 + 专属「超载等离子炮」技能（10s 冷却），清草速率 +20%、范围 +15%、射程 +10%（买 ${AD_FREE_PRODUCT.priceText} 永久免广告卡免费赠送）。`,
})

export const STORM_VACUUM_PRODUCT = pricedProduct({
  productCode: 'storm_vacuum',
  productName: '飓风吸草器 · 烈焰龙卷',
  price: 290,
  description: `永久解锁风系神器「飓风吸草器」+「烈焰龙卷」技能，9 米暴风吸金吸气泡，吸草蓄能或卷入火焰余烬自动掀起移动火龙卷（买 ${AD_FREE_PRODUCT.priceText} 永久免广告卡免费赠送）。`,
})

export const IAP_PRODUCTS: readonly IapProduct[] = [AD_FREE_PRODUCT, MECHA_SKIN_PRODUCT, STORM_VACUUM_PRODUCT]

export interface IapUserInfo {
  uid: string
  sid?: string
  userName?: string
  userIcon?: string
  age?: number
  isRealName?: boolean
}

export interface IapPayInfo {
  cpOrderId: string
  productCode: string
  productName: string
  price: number
  cpExtra: string
}

export interface H5MetaApi {
  init(appKey: string, cpId: string): Promise<unknown>
  login(): Promise<IapUserInfo>
  pay(payInfo: IapPayInfo): Promise<unknown>
}

export type IapReadyStatus = 'idle' | 'initializing' | 'ready' | 'unavailable' | 'login_failed'

export type IapPayOutcomeKind = 'success' | 'owned' | 'failed' | 'cancelled' | 'unknown' | 'error' | 'storage_error' | 'busy' | 'unavailable'

export interface IapPayOutcome {
  kind: IapPayOutcomeKind
  code?: number
  cpOrderId?: string
  productCode?: string
  uid?: string
  message: string
}

export interface DurableIapState {
  adFreePermanent?: boolean
  adFreeOrderId?: string
  adFreeUid?: string
  adFreeGrantedAt?: number
  mechaBlueFlame?: boolean
  mechaOrderId?: string
  mechaUid?: string
  mechaGrantedAt?: number
  stormVacuum?: boolean
  stormOrderId?: string
  stormUid?: string
  stormGrantedAt?: number
  grantedOrderIds?: string[]
  pendingOrder?: LocalIapOrder
}

export interface LocalIapOrder extends IapPayInfo {
  uid: string
  createdAt: number
  status: 'pending' | 'unknown' | 'paid'
}

export interface IapStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type IapRecovery = 'none' | 'saving' | 'unresolved'
export const IAP_STATE_KEY = 'needle-haystack.v2.iap'
export const iapAccountKey = (uid: string) => `${IAP_STATE_KEY}.${encodeURIComponent(uid)}`
const AUTH_TIMEOUT_MS = 15000
const PAY_TIMEOUT_MS = 60000

function deadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('233 connection timed out')), ms)
    promise.then(value => { clearTimeout(timer); resolve(value) }, error => { clearTimeout(timer); reject(error) })
  })
}

const findMetaApi = (): H5MetaApi | undefined =>
  typeof window !== 'undefined' ? (window as Window & { H5MetaApi?: H5MetaApi }).H5MetaApi : undefined

function withTimeout<T>(ms: number, fallback: T, start: (finish: (value: T) => void) => void): Promise<T> {
  return new Promise<T>(resolve => {
    let settled = false
    const finish = (value: T) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => finish(fallback), ms)
    try {
      start(finish)
    } catch {
      finish(fallback)
    }
  })
}

async function waitForMetaApi(timeoutMs = 8000): Promise<H5MetaApi | undefined> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return undefined
  const existing = findMetaApi()
  if (existing) return existing

  const script = typeof document.getElementById === 'function' ? document.getElementById(IAP_SDK_SCRIPT_ID) : null
  if (!script) return undefined

  return withTimeout<H5MetaApi | undefined>(timeoutMs, undefined, finish => {
    const now = findMetaApi()
    if (now) {
      finish(now)
      return
    }
    let polls = 0
    const pollTimer = setInterval(() => {
      polls++
      const api = findMetaApi()
      if (api) {
        clearInterval(pollTimer)
        finish(api)
      } else if (polls >= 80) {
        clearInterval(pollTimer)
      }
    }, 100)
    const done = (val: H5MetaApi | undefined) => {
      clearInterval(pollTimer)
      finish(val)
    }
    script.addEventListener('load', () => {
      const api = findMetaApi()
      if (api) done(api)
    }, { once: true })
    script.addEventListener('error', () => done(undefined), { once: true })
  })
}

export function extractPayResultCode(result: unknown): number | undefined {
  if (typeof result === 'number' && Number.isFinite(result)) return result
  if (result && typeof result === 'object' && 'code' in result) {
    const code = (result as { code?: unknown }).code
    if (typeof code === 'number' && Number.isFinite(code)) return code
  }
  return undefined
}

export function classifyPayResult(result: unknown, cpOrderId: string, productCode?: string): IapPayOutcome {
  const code = extractPayResultCode(result)
  const successMessage =
    productCode === MECHA_SKIN_PRODUCT.productCode
      ? '支付成功，「超载蓝焰 · 焚烧器」已永久解锁！'
      : productCode === STORM_VACUUM_PRODUCT.productCode
      ? '支付成功，「飓风吸草器 · 烈焰龙卷」已永久解锁！'
      : '支付成功，永久免广告卡及赠送的两把超级武器（「超载蓝焰」+「飓风吸草器」）已生效！'
  switch (code) {
    case 0:
      return { kind: 'success', code: 0, cpOrderId, productCode, message: successMessage }
    case 8:
      return { kind: 'failed', code: 8, cpOrderId, productCode, message: '支付失败，请稍后重试。' }
    case 10:
      return { kind: 'cancelled', code: 10, cpOrderId, productCode, message: '已取消本次购买。' }
    default:
      return { kind: 'unknown', code, cpOrderId, productCode, message: '支付结果未知，本次未发放权益，请勿重复支付。' }
  }
}

export function normalizePaymentError(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    const raw = String((error as { message?: unknown }).message || '').trim()
    if (raw && !/sid|secret|token/i.test(raw) && raw.length <= 80) {
      return `支付调用异常：${raw}`
    }
  }
  return '支付服务暂时不可用，请在 233 乐园 App 内重试。'
}

export function generateClientOrderId(prefix = 'dhlz'): string {
  const ts = Date.now().toString(36)
  let rand = ''
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const bytes = window.crypto.getRandomValues(new Uint8Array(16))
    rand = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  } else {
    throw Error('Secure order ID generation unavailable')
  }
  return `${prefix}_${ts}_${rand}`
}

export function buildClientPayInfo(product: IapProduct, uid: string): IapPayInfo {
  const safeUid = String(uid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48)
  const prefix =
    product.productCode === MECHA_SKIN_PRODUCT.productCode
      ? 'mecha'
      : product.productCode === STORM_VACUUM_PRODUCT.productCode
      ? 'storm'
      : 'adfree'
  const payInfo: IapPayInfo = {
    cpOrderId: generateClientOrderId(prefix),
    productCode: product.productCode,
    productName: product.productName,
    price: product.price,
    cpExtra: `uid=${safeUid};sku=${product.productCode}`.slice(0, 128),
  }
  validatePayInfo(payInfo)
  return payInfo
}

export function validatePayInfo(payInfo: IapPayInfo) {
  if (!payInfo || typeof payInfo !== 'object') throw Error('Invalid payInfo')
  if (typeof payInfo.cpOrderId !== 'string' || !payInfo.cpOrderId.trim()) throw Error('Invalid cpOrderId')
  if (typeof payInfo.productCode !== 'string' || !payInfo.productCode.trim()) throw Error('Invalid productCode')
  if (typeof payInfo.productName !== 'string' || !payInfo.productName.trim()) throw Error('Invalid productName')
  if (typeof payInfo.price !== 'number' || !Number.isSafeInteger(payInfo.price) || payInfo.price <= 0) {
    throw Error('Invalid price')
  }
  if (typeof payInfo.cpExtra !== 'string' || payInfo.cpExtra.length > 128) {
    throw Error('Invalid cpExtra')
  }
}

export function hasAdFreeEntitlement(state: DurableIapState, uid: string): boolean {
  return Boolean(uid && state && state.adFreePermanent === true && state.adFreeUid === uid)
}

export function hasMechaSkinEntitlement(state: DurableIapState, uid: string): boolean {
  return hasAdFreeEntitlement(state, uid) || Boolean(uid && state && state.mechaBlueFlame === true && state.mechaUid === uid)
}

export function hasStormVacuumEntitlement(state: DurableIapState, uid: string): boolean {
  return hasAdFreeEntitlement(state, uid) || Boolean(uid && state && state.stormVacuum === true && state.stormUid === uid)
}

export function persistAdFreeEntitlement(
  snapshot: DurableIapState,
  cpOrderId: string,
  uid: string,
  write: (next: DurableIapState) => void,
): DurableIapState {
  if (!cpOrderId || typeof cpOrderId !== 'string') throw Error('Invalid cpOrderId')
  if (
    !uid ||
    (snapshot.adFreeUid && snapshot.adFreeUid !== uid) ||
    (snapshot.mechaUid && snapshot.mechaUid !== uid) ||
    (snapshot.stormUid && snapshot.stormUid !== uid)
  ) {
    throw Error('Entitlement account mismatch')
  }
  const history = Array.isArray(snapshot.grantedOrderIds) ? snapshot.grantedOrderIds : []
  if (hasAdFreeEntitlement(snapshot, uid) && !snapshot.pendingOrder && (snapshot.adFreeOrderId === cpOrderId || history.indexOf(cpOrderId) >= 0)) {
    return snapshot
  }
  const draft: DurableIapState = JSON.parse(JSON.stringify(snapshot || {}))
  const nextIds = Array.isArray(draft.grantedOrderIds) ? draft.grantedOrderIds.slice(-15) : []
  if (nextIds.indexOf(cpOrderId) < 0) nextIds.push(cpOrderId)
  draft.adFreePermanent = true
  draft.adFreeOrderId = cpOrderId
  draft.adFreeUid = uid
  draft.adFreeGrantedAt = Date.now()
  draft.mechaBlueFlame = true
  draft.mechaOrderId = draft.mechaOrderId || cpOrderId
  draft.mechaUid = uid
  draft.mechaGrantedAt = draft.mechaGrantedAt || draft.adFreeGrantedAt
  draft.stormVacuum = true
  draft.stormOrderId = draft.stormOrderId || cpOrderId
  draft.stormUid = uid
  draft.stormGrantedAt = draft.stormGrantedAt || draft.adFreeGrantedAt
  draft.grantedOrderIds = nextIds
  delete draft.pendingOrder
  write(draft)
  return draft
}

export function persistMechaSkinEntitlement(
  snapshot: DurableIapState,
  cpOrderId: string,
  uid: string,
  write: (next: DurableIapState) => void,
): DurableIapState {
  if (!cpOrderId || typeof cpOrderId !== 'string') throw Error('Invalid cpOrderId')
  if (
    !uid ||
    (snapshot.adFreeUid && snapshot.adFreeUid !== uid) ||
    (snapshot.mechaUid && snapshot.mechaUid !== uid) ||
    (snapshot.stormUid && snapshot.stormUid !== uid)
  ) {
    throw Error('Entitlement account mismatch')
  }
  const history = Array.isArray(snapshot.grantedOrderIds) ? snapshot.grantedOrderIds : []
  if (hasMechaSkinEntitlement(snapshot, uid) && !snapshot.pendingOrder && (snapshot.mechaOrderId === cpOrderId || history.indexOf(cpOrderId) >= 0)) {
    return snapshot
  }
  const draft: DurableIapState = JSON.parse(JSON.stringify(snapshot || {}))
  const nextIds = Array.isArray(draft.grantedOrderIds) ? draft.grantedOrderIds.slice(-15) : []
  if (nextIds.indexOf(cpOrderId) < 0) nextIds.push(cpOrderId)
  draft.mechaBlueFlame = true
  draft.mechaOrderId = cpOrderId
  draft.mechaUid = uid
  draft.mechaGrantedAt = Date.now()
  draft.grantedOrderIds = nextIds
  delete draft.pendingOrder
  write(draft)
  return draft
}

export function persistStormVacuumEntitlement(
  snapshot: DurableIapState,
  cpOrderId: string,
  uid: string,
  write: (next: DurableIapState) => void,
): DurableIapState {
  if (!cpOrderId || typeof cpOrderId !== 'string') throw Error('Invalid cpOrderId')
  if (
    !uid ||
    (snapshot.adFreeUid && snapshot.adFreeUid !== uid) ||
    (snapshot.mechaUid && snapshot.mechaUid !== uid) ||
    (snapshot.stormUid && snapshot.stormUid !== uid)
  ) {
    throw Error('Entitlement account mismatch')
  }
  const history = Array.isArray(snapshot.grantedOrderIds) ? snapshot.grantedOrderIds : []
  if (hasStormVacuumEntitlement(snapshot, uid) && !snapshot.pendingOrder && (snapshot.stormOrderId === cpOrderId || history.indexOf(cpOrderId) >= 0)) {
    return snapshot
  }
  const draft: DurableIapState = JSON.parse(JSON.stringify(snapshot || {}))
  const nextIds = Array.isArray(draft.grantedOrderIds) ? draft.grantedOrderIds.slice(-15) : []
  if (nextIds.indexOf(cpOrderId) < 0) nextIds.push(cpOrderId)
  draft.stormVacuum = true
  draft.stormOrderId = cpOrderId
  draft.stormUid = uid
  draft.stormGrantedAt = Date.now()
  draft.grantedOrderIds = nextIds
  delete draft.pendingOrder
  write(draft)
  return draft
}

export class H5IapClient {
  private api: H5MetaApi | null = null
  private userUid = ''
  private status: IapReadyStatus = 'idle'
  private pending = false
  private initPromise: Promise<IapReadyStatus> | null = null
  private loginRefreshRequested = false
  private readonly accounts = new Map<string, { state: DurableIapState; dirty: boolean; readError: boolean }>()
  private activePayment: LocalIapOrder | null = null

  constructor(
    private readonly storage: IapStorage,
    private readonly onChange: (outcome?: IapPayOutcome) => void = () => {},
  ) {}

  private notify(outcome?: IapPayOutcome) {
    try { this.onChange(outcome) } catch { /* UI failures cannot discard a paid order. */ }
  }

  get hasAdFreePass(): boolean {
    const account = this.accounts.get(this.userUid)
    return Boolean(account && !account.readError && hasAdFreeEntitlement(account.state, this.userUid))
  }

  get hasMechaSkin(): boolean {
    const account = this.accounts.get(this.userUid)
    return Boolean(account && !account.readError && hasMechaSkinEntitlement(account.state, this.userUid))
  }

  get hasStormVacuum(): boolean {
    const account = this.accounts.get(this.userUid)
    return Boolean(account && !account.readError && hasStormVacuumEntitlement(account.state, this.userUid))
  }

  get recovery(): IapRecovery {
    const order = this.accounts.get(this.userUid)?.state.pendingOrder
    return order?.status === 'paid' ? 'saving' : order ? 'unresolved' : 'none'
  }

  get recoveryProductCode(): string | undefined {
    return this.accounts.get(this.userUid)?.state.pendingOrder?.productCode
  }

  private loadAccount(uid: string) {
    const previous = this.accounts.get(uid)
    // Keep an uncommitted success receipt and the object owned by an active SDK call.
    if (previous && (previous.dirty || this.activePayment?.uid === uid)) return previous
    const account = { state: {} as DurableIapState, dirty: false, readError: false }
    try {
      const raw = this.storage.getItem(iapAccountKey(uid))
      if (raw !== null) {
        const state = JSON.parse(raw) as DurableIapState
        if (!state || typeof state !== 'object' || Array.isArray(state)) throw Error('Invalid purchase record')
        if (state.adFreeUid && state.adFreeUid !== uid) throw Error('Purchase account mismatch')
        if (state.mechaUid && state.mechaUid !== uid) throw Error('Purchase account mismatch')
        if (state.stormUid && state.stormUid !== uid) throw Error('Purchase account mismatch')
        if (state.adFreePermanent === true && (state.adFreeUid !== uid || !state.adFreeOrderId)) throw Error('Invalid entitlement')
        if (state.mechaBlueFlame === true && (state.mechaUid !== uid || !state.mechaOrderId)) throw Error('Invalid entitlement')
        if (state.stormVacuum === true && (state.stormUid !== uid || !state.stormOrderId)) throw Error('Invalid entitlement')
        const order = state.pendingOrder
        if (order) {
          validatePayInfo(order)
          const knownSku = IAP_PRODUCTS.some(p => p.productCode === order.productCode)
          if (order.uid !== uid || !knownSku || !['pending', 'unknown', 'paid'].includes(order.status)) {
            throw Error('Invalid pending order')
          }
        }
        account.state = state
      } else {
        // Existing installations used one device-wide record. Only its recorded owner may inherit it.
        const legacyRaw = this.storage.getItem(IAP_STATE_KEY)
        if (legacyRaw) {
          const legacy = JSON.parse(legacyRaw) as DurableIapState
          if (hasAdFreeEntitlement(legacy, uid) && legacy.adFreeOrderId) account.state = legacy
        }
      }
    } catch {
      account.readError = true
    }
    this.accounts.set(uid, account)
    return account
  }

  private writeAccount(uid: string, state: DurableIapState) {
    this.storage.setItem(iapAccountKey(uid), JSON.stringify(state))
  }

  private unresolved(order: LocalIapOrder): IapPayOutcome {
    return {
      kind: 'unknown', cpOrderId: order.cpOrderId, productCode: order.productCode, uid: order.uid,
      message: `订单 ${order.cpOrderId} 的支付结果待确认，已暂停重复购买。请保留订单号及支付凭证，联系 233 乐园客服核对；可返回继续游戏。`,
    }
  }

  private finishPaidOrder(order: LocalIapOrder): IapPayOutcome {
    const account = this.accounts.get(order.uid)!
    // Retain the successful receipt in memory even if the final atomic write fails.
    account.state = { ...account.state, pendingOrder: { ...order, status: 'paid' } }
    account.dirty = true
    try {
      const persistFn =
        order.productCode === MECHA_SKIN_PRODUCT.productCode
          ? persistMechaSkinEntitlement
          : order.productCode === STORM_VACUUM_PRODUCT.productCode
          ? persistStormVacuumEntitlement
          : persistAdFreeEntitlement
      account.state = persistFn(account.state, order.cpOrderId, order.uid,
        next => this.writeAccount(order.uid, next))
      account.dirty = false
      return { ...classifyPayResult(0, order.cpOrderId, order.productCode), uid: order.uid }
    } catch {
      return {
        kind: 'storage_error', cpOrderId: order.cpOrderId, productCode: order.productCode, uid: order.uid,
        message: `支付已成功，权益尚未保存。请保留当前页面，释放设备空间后点击「重试保存权益」，不会再次扣款。订单：${order.cpOrderId}`,
      }
    }
  }

  private settleOrder(order: LocalIapOrder, outcome: IapPayOutcome): IapPayOutcome {
    if (outcome.kind === 'success') return this.finishPaidOrder(order)
    const account = this.accounts.get(order.uid)!
    if (outcome.kind === 'failed' || outcome.kind === 'cancelled') {
      const next = { ...account.state }
      delete next.pendingOrder
      // A failed write leaves the durable lock in place until a later safe retry.
      account.state = next
      account.dirty = true
      try { this.writeAccount(order.uid, next); account.dirty = false } catch { /* retry before another payment */ }
      return { ...outcome, uid: order.uid }
    }
    account.state = { ...account.state, pendingOrder: { ...order, status: 'unknown' } }
    account.dirty = true
    try { this.writeAccount(order.uid, account.state); account.dirty = false } catch { /* pending was persisted before pay */ }
    return this.unresolved(order)
  }

  get readyStatus(): IapReadyStatus {
    return this.status
  }

  get isPending(): boolean {
    return this.pending
  }

  get uid(): string {
    return this.userUid
  }

  async ensureReady(forceLogin = false): Promise<IapReadyStatus> {
    if (this.initPromise) {
      if (forceLogin) this.loginRefreshRequested = true
      return this.initPromise
    }
    if (!forceLogin && this.status === 'ready' && this.api && this.userUid) return 'ready'

    this.status = 'initializing'
    this.userUid = ''
    this.loginRefreshRequested = false
    this.initPromise = (async () => {
      // Install the shared promise before callbacks can request another refresh.
      await Promise.resolve()
      try {
        while (true) {
          let nextStatus: IapReadyStatus = 'unavailable'
          let nextUid = ''
          try {
            const api = await waitForMetaApi()
            if (!api || typeof api.init !== 'function' || typeof api.login !== 'function' || typeof api.pay !== 'function') {
              this.api = null
            } else {
              if (this.api !== api) {
                await deadline(Promise.resolve(api.init(IAP_APP_KEY, IAP_CP_ID)), AUTH_TIMEOUT_MS)
                this.api = api
              }
              const userInfo = await deadline(Promise.resolve(api.login()), AUTH_TIMEOUT_MS)
              nextUid = userInfo && typeof userInfo.uid === 'string' ? userInfo.uid.trim() : ''
              nextStatus = nextUid ? 'ready' : 'login_failed'
            }
          } catch {
            nextStatus = this.api ? 'login_failed' : 'unavailable'
          }
          // Coalesce requests from this round, but keep requests received during
          // the next round. Never expose a superseded account or its entitlement.
          if (this.loginRefreshRequested) {
            this.loginRefreshRequested = false
            continue
          }
          this.userUid = nextUid
          if (nextUid) this.loadAccount(nextUid)
          this.status = nextStatus
          return this.status
        }
      } finally {
        this.initPromise = null
        this.notify()
      }
    })()
    this.notify()
    return this.initPromise
  }

  async purchase(product: IapProduct = AD_FREE_PRODUCT): Promise<IapPayOutcome> {
    if (this.pending) {
      return { kind: 'busy', productCode: product.productCode, message: '正在处理支付，请稍候…' }
    }
    this.pending = true
    try {
      const ready = await this.ensureReady(true)
      if (ready !== 'ready' || !this.api || !this.userUid) {
        return {
          kind: 'unavailable',
          productCode: product.productCode,
          message:
            ready === 'login_failed'
              ? '233 账号登录已失效，请重新打开游戏后重试购买。'
              : '当前环境暂不支持购买，请在 233 乐园 App 内打开游戏购买。',
        }
      }
      const uid = this.userUid
      const account = this.accounts.get(uid)!
      if (account.readError) {
        return { kind: 'storage_error', productCode: product.productCode, message: '购买记录暂时无法读取，未发起支付。请保留游戏数据并稍后重试。' }
      }
      const previousOrder = account.state.pendingOrder
      if (previousOrder?.status === 'paid') return this.finishPaidOrder(previousOrder)
      if (previousOrder) return this.unresolved(previousOrder)
      if (!IAP_PRODUCTS.some(p => p.productCode === product.productCode)) throw Error('Unsupported product')
      if (product.productCode === AD_FREE_PRODUCT.productCode && this.hasAdFreePass) {
        return { kind: 'owned', uid, productCode: product.productCode, message: '当前账号已开通永久免广告卡（含两把超级武器），无需重复购买。' }
      }
      if (product.productCode === MECHA_SKIN_PRODUCT.productCode && this.hasMechaSkin) {
        return { kind: 'owned', uid, productCode: product.productCode, message: '当前账号已拥有「超载蓝焰 · 焚烧器」，无需重复购买。' }
      }
      if (product.productCode === STORM_VACUUM_PRODUCT.productCode && this.hasStormVacuum) {
        return { kind: 'owned', uid, productCode: product.productCode, message: '当前账号已拥有「飓风吸草器 · 烈焰龙卷」，无需重复购买。' }
      }
      if (this.activePayment) {
        return { kind: 'busy', productCode: product.productCode, message: '上一笔支付仍在等待返回，请勿重复付款，可先返回继续游戏。' }
      }

      const payInfo = buildClientPayInfo(product, uid)
      const order: LocalIapOrder = { ...payInfo, uid, createdAt: Date.now(), status: 'pending' }
      const next = { ...account.state, pendingOrder: order }
      try {
        // This write is both a storage preflight and a durable lock across page reloads.
        this.writeAccount(uid, next)
      } catch {
        return { kind: 'storage_error', productCode: product.productCode, message: '当前无法保存购买记录，未发起支付。请释放设备空间后重试。' }
      }
      account.state = next
      account.dirty = false
      this.activePayment = order
      const api = this.api
      let timedOut = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const payment = Promise.resolve().then(() => api.pay(payInfo)).then(
        result => this.settleOrder(order, classifyPayResult(result, order.cpOrderId, order.productCode)),
        () => this.settleOrder(order, this.unresolved(order)),
      ).then(outcome => {
        if (this.activePayment === order) this.activePayment = null
        // A timeout only ends the UI wait. A late receipt must still be fulfilled for its original UID.
        this.notify(timedOut ? outcome : undefined)
        return outcome
      })
      const timeout = new Promise<IapPayOutcome>(resolve => {
        timer = setTimeout(() => {
          timedOut = true
          resolve(this.settleOrder(order, this.unresolved(order)))
        }, PAY_TIMEOUT_MS)
      })
      try { return await Promise.race([payment, timeout]) } finally { clearTimeout(timer) }
    } catch (error) {
      return {
        kind: 'error',
        productCode: product.productCode,
        message: normalizePaymentError(error),
      }
    } finally {
      this.pending = false
      this.notify()
    }
  }
}
