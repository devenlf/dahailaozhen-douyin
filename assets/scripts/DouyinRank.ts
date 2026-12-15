// 抖音小游戏原生排行榜接入（tt.setImRankData / tt.getImRankList）：
// - 支持全服总榜（relationType: 'all'）与好友榜（relationType: 'friend'），免自建后端。
// - 完整保留本地「我的成绩」与 70 个称号墙；通关或破纪录时自动上报，老存档打开时也会补同步。
// - 严格遵守抖音 API 约束：
//   * dataType = 0（正整数字符串，从大到小）用于无尽海草塔最高层数；
//   * dataType = 1（字符串 + 正整数 priority 权重，从高到低）用于计时速通榜与无尽连闯榜；
//   * 计时与无尽统一按百分秒（10ms）量化，展示文案、排序 priority、去重 score 严格 1:1 一致；
//   * 同榜串行合并 + 回调单调防回退 + 跨日日期校验，避免并发/乱序覆盖与旧图污染日榜；
//   * 自定义分区数控制在 6 个（平台上限 10 个）。

import { IS_DOUYIN } from './platform'
import { dailyDateKey } from './game/storm_season'
import type { ProfileData, RecordModeId } from './game/profile'

export type DouyinRankBoardId = 'rogue' | 'classic' | 'endless' | 'daily' | 'siege_classic' | 'siege_boom'
export type DouyinRankRelation = 'all' | 'friend'

export interface DouyinRankBoardDef {
  id: DouyinRankBoardId
  zoneId: string
  name: string
  icon: string
  desc: string
  dataType: 0 | 1
  rankType: 'all' | 'day'
  suffix: string
  /** 对应本地 Profile 的模式或海草塔，用于展示个人最佳成绩与自动补同步。 */
  source: RecordModeId | 'rogue'
}

export const DOUYIN_RANK_BOARDS: DouyinRankBoardDef[] = [
  {
    id: 'rogue',
    zoneId: 'rogue_floor',
    name: '无尽海草塔榜',
    icon: '🏰',
    desc: '肉鸽无限爬塔 · 最高通关层数',
    dataType: 0,
    rankType: 'all',
    suffix: '层',
    source: 'rogue',
  },
  {
    id: 'classic',
    zoneId: 'classic_time',
    name: '经典谷仓速通榜',
    icon: '🌾',
    desc: '十亿干草经典谷仓 · 最快通关用时',
    dataType: 1,
    rankType: 'all',
    suffix: '',
    source: 'barn_main',
  },
  {
    id: 'endless',
    zoneId: 'endless_v2',
    name: '无尽挑战榜',
    icon: '🔥',
    desc: '七关无尽连闯 · 先比过关数再比总用时',
    dataType: 1,
    rankType: 'all',
    suffix: '',
    source: 'endless',
  },
  {
    id: 'daily',
    zoneId: 'daily_time',
    name: '每日一针 · 今日榜',
    icon: '📅',
    desc: '全服同图今日词缀 · 今日最快用时',
    dataType: 1,
    rankType: 'day',
    suffix: '',
    source: 'daily_challenge',
  },
  {
    id: 'siege_classic',
    zoneId: 'siege_classic',
    name: '围攻 · 经典速通榜',
    icon: '🛡️',
    desc: '稻草人围攻经典 · 最快找针用时',
    dataType: 1,
    rankType: 'all',
    suffix: '',
    source: 'siege_classic',
  },
  {
    id: 'siege_boom',
    zoneId: 'siege_boom',
    name: '围攻 · 爆爽速通榜',
    icon: '⚡',
    desc: '稻草人围攻爆爽 · 最快找针用时',
    dataType: 1,
    rankType: 'all',
    suffix: '',
    source: 'siege_boom',
  },
]

const BOARD_BY_ID: Record<DouyinRankBoardId, DouyinRankBoardDef> = DOUYIN_RANK_BOARDS.reduce(
  (acc, b) => {
    acc[b.id] = b
    return acc
  },
  {} as Record<DouyinRankBoardId, DouyinRankBoardDef>,
)

/** v3：升级权重刻度到百分秒（10ms）并自动作废旧 v2 存量错误同步缓存。 */
export const DOUYIN_RANK_STORE_KEY = 'needle-haystack.v3.dy_rank'
const LEGACY_STORE_KEY = 'needle-haystack.v2.dy_rank'
const SYNC_SCHEMA_VERSION = 3
/** 0.01 秒（10ms）步长上限 9,999,999（约 27.77 小时），确保 priority 远小于 32 位有符号整数上限。 */
export const MAX_TIME_CS = 9_999_999
const TIME_PRIORITY_BASE = MAX_TIME_CS + 1 // 10,000,000
/** 官方文档要求：getImRankList / setImRankData 最低基础库 2.70.0，自定义 zoneId 最低基础库 3.5.0。 */
export const MIN_RANK_SDK_VERSION = '2.70.0'
export const MIN_ZONE_SDK_VERSION = '3.5.0'

export interface RankPayload {
  boardId: DouyinRankBoardId
  zoneId: string
  dataType: 0 | 1
  value: string
  priority: number
  /** 用于本地比较“是否优于已同步成绩”的统一单调递增分值（越大越好，与展示/排序同精度）。 */
  score: number
  /** 仅 daily 榜记录北京时间 YYYYMMDD，跨天后重新允许上报，旧日期拒绝上报。 */
  dateKey?: number
}

interface SyncedEntry {
  score: number
  value: string
  dateKey?: number
}

interface InFlightJob {
  payload: RankPayload
  waiters: Array<(ok: boolean) => void>
  overrideNowMs?: number
}

interface QueuedJob {
  payload: RankPayload
  waiters: Array<(ok: boolean) => void>
  forceLogin: boolean
  overrideNowMs?: number
}

export interface DouyinRankBoardStatus {
  board: DouyinRankBoardDef
  myValue: string | null
  synced: boolean
}

export type DouyinRankReadiness = 'ready' | 'devtools' | 'sdk_too_old' | 'unavailable' | 'error'
export type DouyinRankBadgeTone = 'ok' | 'warn' | 'error'

export interface DouyinRankHostEnv {
  isDevtools: boolean
  platform: string
  sdkVersion: string | null
  appName: string | null
  rankSdkSupported: boolean
  customZoneSupported: boolean
}

export interface DouyinRankErrorInfo {
  api: 'getImRankList' | 'setImRankData' | 'login'
  boardId: DouyinRankBoardId
  zoneId: string
  relation?: DouyinRankRelation
  dataType: 0 | 1
  rankType?: 'all' | 'day'
  errNo?: number
  errMsg: string
  isDevtools: boolean
  platform: string
  sdkVersion: string | null
  at: number
}

export interface DouyinRankDiagnostics {
  env: DouyinRankHostEnv
  readiness: DouyinRankReadiness
  verifiedOpen: boolean
  lastError: DouyinRankErrorInfo | null
  lastWriteError: DouyinRankErrorInfo | null
}

export interface DouyinRankView {
  /** 是否展示抖音排行榜入口（仅抖音小游戏及 ?platform=douyin 预览启用，233/虎扑隐藏）。 */
  supported: boolean
  /** 仅当宿主 API 存在、基础库支持自定义分区、非模拟器受限且无近期调用失败时为 true。 */
  nativeReady: boolean
  readiness: DouyinRankReadiness
  badgeText: string
  badgeTone: DouyinRankBadgeTone
  env: DouyinRankHostEnv
  statusText: string
  lastError: DouyinRankErrorInfo | null
  boards: DouyinRankBoardStatus[]
}

interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** 比较三位语义化版本号（如 "4.33.0" vs "3.5.0"），返回 -1 / 0 / 1；无法解析返回 null。 */
export function compareSemver(version: string | null | undefined, target: string): number | null {
  if (!version || typeof version !== 'string') return null
  const mA = version.trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  const mB = target.trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  if (!mA || !mB) return null
  const a = [Number(mA[1] || 0), Number(mA[2] || 0), Number(mA[3] || 0)]
  const b = [Number(mB[1] || 0), Number(mB[2] || 0), Number(mB[3] || 0)]
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1
  }
  return 0
}

/** 读取抖音宿主环境信息（区分 devtools 模拟器、真机平台与基础库版本）。 */
export function detectDouyinRankHostEnv(ttObj?: any): DouyinRankHostEnv {
  let platform = ''
  let sdkVersion: string | null = null
  let appName: string | null = null
  try {
    if (ttObj && typeof ttObj.getSystemInfoSync === 'function') {
      const info = ttObj.getSystemInfoSync()
      if (info && typeof info === 'object') {
        if (typeof info.platform === 'string') platform = info.platform.trim()
        if (typeof info.SDKVersion === 'string' && info.SDKVersion.trim()) sdkVersion = info.SDKVersion.trim()
        if (typeof info.appName === 'string' && info.appName.trim()) appName = info.appName.trim()
      }
    }
  } catch {}
  const isDevtools = platform.toLowerCase() === 'devtools'
  const cmpRank = compareSemver(sdkVersion, MIN_RANK_SDK_VERSION)
  const cmpZone = compareSemver(sdkVersion, MIN_ZONE_SDK_VERSION)
  return {
    isDevtools,
    platform,
    sdkVersion,
    appName,
    rankSdkSupported: cmpRank === null ? true : cmpRank >= 0,
    customZoneSupported: cmpZone === null ? true : cmpZone >= 0,
  }
}

function extractErrNo(err: any): number | undefined {
  if (!err || typeof err !== 'object') return undefined
  const raw = err.errNo ?? err.errno ?? err.errCode
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw)
    if (Number.isFinite(n)) return n
  }
  return undefined
}

function extractErrMsg(err: any): string {
  if (!err) return ''
  if (typeof err === 'string') return err
  if (typeof err.errMsg === 'string') return err.errMsg
  if (typeof err.message === 'string') return err.message
  return ''
}

/** 统一量化毫秒到百分秒（10ms，范围 1..MAX_TIME_CS）；非正数或非法值返回 0。 */
export function quantizeTimeCs(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0
  return Math.min(MAX_TIME_CS, Math.max(1, Math.round(ms / 10)))
}

function formatCsDuration(totalCs: number): string {
  const h = Math.floor(totalCs / 360000)
  const m = Math.floor((totalCs % 360000) / 6000)
  const s = Math.floor((totalCs % 6000) / 100)
  const cs = totalCs % 100
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`
  return `${pad2(m)}:${pad2(s)}.${pad2(cs)}`
}

/** 格式化榜单用时（与排序、去重共用同一百分秒量化精度）。 */
export function formatRankDuration(ms: number): string {
  const cs = quantizeTimeCs(ms)
  if (cs <= 0) return '--:--'
  return formatCsDuration(cs)
}

/** 将通关毫秒数换算为降序权重（百分秒精度，用时越短权重越大，范围 1..10,000,000）。 */
export function timeToPriority(ms: number): number {
  const cs = quantizeTimeCs(ms)
  if (cs <= 0) return 0
  return TIME_PRIORITY_BASE - cs
}

/** 将无尽挑战成绩换算为降序权重（先比过关数 1..7，再比总用时越短越大；拒绝非法关数与 <=0 用时）。 */
export function endlessToPriority(cleared: number, ms: number): number {
  if (typeof cleared !== 'number' || !Number.isFinite(cleared) || !Number.isInteger(cleared) || cleared < 1 || cleared > 7) return 0
  const cs = quantizeTimeCs(ms)
  if (cs <= 0) return 0
  return cleared * TIME_PRIORITY_BASE + (TIME_PRIORITY_BASE - cs)
}

export function buildRoguePayload(floor: number): RankPayload | null {
  const f = Math.floor(floor)
  if (!Number.isFinite(f) || f < 1) return null
  const b = BOARD_BY_ID.rogue
  return {
    boardId: b.id,
    zoneId: b.zoneId,
    dataType: 0,
    value: String(f),
    priority: 0,
    score: f,
  }
}

export function buildTimePayload(
  boardId: 'classic' | 'daily' | 'siege_classic' | 'siege_boom',
  ms: number,
  dateKey?: number,
  nowMs = Date.now(),
): RankPayload | null {
  const cs = quantizeTimeCs(ms)
  if (cs <= 0) return null
  const b = BOARD_BY_ID[boardId]
  let resolvedDateKey: number | undefined
  if (boardId === 'daily') {
    const todayKey = dailyDateKey(nowMs)
    const dk = typeof dateKey === 'number' && Number.isFinite(dateKey) ? Math.floor(dateKey) : 0
    // 严格校验每日一针关卡日期必须是今天（北京时间），防止跨零点旧图写入今日日榜。
    if (dk !== todayKey) return null
    resolvedDateKey = dk
  }
  const priority = TIME_PRIORITY_BASE - cs
  return {
    boardId: b.id,
    zoneId: b.zoneId,
    dataType: 1,
    value: formatCsDuration(cs),
    priority,
    score: priority,
    dateKey: resolvedDateKey,
  }
}

export function buildEndlessPayload(cleared: number, ms: number): RankPayload | null {
  if (typeof cleared !== 'number' || !Number.isFinite(cleared) || !Number.isInteger(cleared) || cleared < 1 || cleared > 7) return null
  const cs = quantizeTimeCs(ms)
  if (cs <= 0) return null
  const b = BOARD_BY_ID.endless
  const priority = cleared * TIME_PRIORITY_BASE + (TIME_PRIORITY_BASE - cs)
  const timeText = formatCsDuration(cs)
  const value = cleared >= 7 ? `通关 ${timeText}` : `第${cleared}关 ${timeText}`
  return {
    boardId: b.id,
    zoneId: b.zoneId,
    dataType: 1,
    value,
    priority,
    score: priority,
  }
}

export function modeToRankBoardId(mode: RecordModeId): 'classic' | 'daily' | 'siege_classic' | 'siege_boom' | null {
  if (mode === 'barn_main') return 'classic'
  if (mode === 'daily_challenge') return 'daily'
  if (mode === 'siege_classic') return 'siege_classic'
  if (mode === 'siege_boom') return 'siege_boom'
  return null
}

/** 判断 candidate 是否严格优于 current（含 daily 榜跨日比较）。 */
export function isBetterPayload(candidate: RankPayload, current: Pick<SyncedEntry, 'score' | 'dateKey'> | undefined): boolean {
  if (!current) return true
  if (candidate.boardId === 'daily') {
    const cDay = candidate.dateKey || 0
    const pDay = current.dateKey || 0
    if (cDay < pDay) return false
    if (cDay > pDay) return true
    return candidate.score > current.score
  }
  return candidate.score > current.score
}

/** 从本地 Profile 提取各榜单当前可展示/可补同步的最佳成绩。 */
export function extractProfilePayloads(profile: ProfileData, nowMs = Date.now()): Partial<Record<DouyinRankBoardId, RankPayload>> {
  const out: Partial<Record<DouyinRankBoardId, RankPayload>> = {}
  const rogueFloor = profile.counters?.rogueBestFloor || 0
  if (rogueFloor > 0) {
    const p = buildRoguePayload(rogueFloor)
    if (p) out.rogue = p
  }

  const best = profile.best || {}
  const classicBest = best.barn_main
  if (classicBest && classicBest.bestMs && classicBest.bestMs > 0) {
    const p = buildTimePayload('classic', classicBest.bestMs, undefined, nowMs)
    if (p) out.classic = p
  }

  const sc = best.siege_classic
  if (sc && sc.bestMs && sc.bestMs > 0) {
    const p = buildTimePayload('siege_classic', sc.bestMs, undefined, nowMs)
    if (p) out.siege_classic = p
  }

  const sb = best.siege_boom
  if (sb && sb.bestMs && sb.bestMs > 0) {
    const p = buildTimePayload('siege_boom', sb.bestMs, undefined, nowMs)
    if (p) out.siege_boom = p
  }

  // 每日一针：仅信任持久化按北京时间关卡日期保存的 dailyBestKey / dailyBestMs，
  // 杜绝用历史最佳 bestMs + lastAt 或缺关卡日期的 recent 误把昨日成绩写入今日日榜。
  const todayKey = dailyDateKey(nowMs)
  const db = best.daily_challenge
  if (db && db.dailyBestKey === todayKey && typeof db.dailyBestMs === 'number' && db.dailyBestMs > 0) {
    const p = buildTimePayload('daily', db.dailyBestMs, db.dailyBestKey, nowMs)
    if (p) out.daily = p
  }

  // 无尽挑战：仅使用同一局持久化的最佳 (bestStages, bestStageMs) 或七关全通 bestMs；
  // 绝不从 recent 拼凑跨局用时，旧档缺可靠正用时直接跳过。
  const eb = best.endless
  if (eb) {
    if (eb.clears > 0 && typeof eb.bestMs === 'number' && eb.bestMs > 0) {
      const p = buildEndlessPayload(7, eb.bestMs)
      if (p) out.endless = p
    } else if ((eb.bestStages || 0) > 0 && typeof eb.bestStageMs === 'number' && eb.bestStageMs > 0) {
      const p = buildEndlessPayload(eb.bestStages || 0, eb.bestStageMs)
      if (p) out.endless = p
    }
  }

  return out
}

function parseSyncedStore(raw: string | null): Partial<Record<DouyinRankBoardId, SyncedEntry>> {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || parsed.version !== SYNC_SCHEMA_VERSION) return {}
    const entries = parsed.entries
    if (!entries || typeof entries !== 'object') return {}
    const out: Partial<Record<DouyinRankBoardId, SyncedEntry>> = {}
    for (let i = 0; i < DOUYIN_RANK_BOARDS.length; i++) {
      const id = DOUYIN_RANK_BOARDS[i].id
      const e = entries[id]
      if (!e || typeof e !== 'object') continue
      const score = Number(e.score)
      const value = typeof e.value === 'string' ? e.value : ''
      if (!Number.isFinite(score) || score <= 0 || !value || value.indexOf('--:--') >= 0) continue
      if (id === 'daily') {
        const dk = Number(e.dateKey)
        if (!Number.isFinite(dk) || dk <= 0) continue
        out[id] = { score, value, dateKey: Math.floor(dk) }
      } else {
        out[id] = { score, value }
      }
    }
    return out
  } catch {
    return {}
  }
}

export class DouyinRankService {
  private synced: Partial<Record<DouyinRankBoardId, SyncedEntry>> = {}
  private inFlight: Partial<Record<DouyinRankBoardId, InFlightJob>> = {}
  private queued: Partial<Record<DouyinRankBoardId, QueuedJob>> = {}
  private loggedIn = false
  private loginInFlight: Array<(ok: boolean) => void> | null = null
  private verifiedOpen = false
  private lastError: DouyinRankErrorInfo | null = null
  private lastWriteError: DouyinRankErrorInfo | null = null
  private statusText = ''
  private readonly douyinMode: boolean
  private readonly now: () => number

  constructor(
    private readonly store: Store,
    private readonly onChange: () => void,
    opts?: { douyinMode?: boolean; now?: () => number },
  ) {
    this.douyinMode = opts?.douyinMode ?? IS_DOUYIN
    this.now = opts?.now ?? (() => Date.now())
    try {
      this.synced = parseSyncedStore(store.getItem(DOUYIN_RANK_STORE_KEY))
      if (typeof store.removeItem === 'function' && store.getItem(LEGACY_STORE_KEY) !== null) {
        store.removeItem(LEGACY_STORE_KEY)
      }
    } catch {
      this.synced = {}
    }
  }

  private get tt(): any {
    return (globalThis as any).tt
  }

  /** 当前宿主是否支持抖音原生排行榜 API。 */
  hasNativeApi(): boolean {
    const tt = this.tt
    return Boolean(
      tt &&
      typeof tt.setImRankData === 'function' &&
      typeof tt.getImRankList === 'function',
    )
  }

  /** 读取当前抖音宿主环境（模拟器 / 真机 / 基础库版本）。 */
  getHostEnv(): DouyinRankHostEnv {
    return detectDouyinRankHostEnv(this.tt)
  }

  /** 返回当前排行榜运行诊断信息，用于排障与区分模拟器限制。 */
  getDiagnostics(): DouyinRankDiagnostics {
    const env = this.getHostEnv()
    const { readiness } = this.computeReadiness(env)
    return {
      env,
      readiness,
      verifiedOpen: this.verifiedOpen,
      lastError: this.lastError ? { ...this.lastError } : null,
      lastWriteError: this.lastWriteError ? { ...this.lastWriteError } : null,
    }
  }

  private computeReadiness(env: DouyinRankHostEnv): {
    readiness: DouyinRankReadiness
    badgeText: string
    badgeTone: DouyinRankBadgeTone
    nativeReady: boolean
  } {
    if (!this.hasNativeApi()) {
      return {
        readiness: 'unavailable',
        badgeText: '需在抖音客户端查看',
        badgeTone: 'warn',
        nativeReady: false,
      }
    }
    if (!env.rankSdkSupported || !env.customZoneSupported) {
      return {
        readiness: 'sdk_too_old',
        badgeText: env.sdkVersion
          ? `基础库 ${env.sdkVersion} 低于 ${MIN_ZONE_SDK_VERSION}`
          : `需更新抖音（基础库 ${MIN_ZONE_SDK_VERSION}+）`,
        badgeTone: 'warn',
        nativeReady: false,
      }
    }
    if (this.lastError) {
      const errNo = this.lastError.errNo
      if (env.isDevtools && errNo === 21102) {
        return {
          readiness: 'error',
          badgeText: '模拟器暂不支持自定义分区（21102）',
          badgeTone: 'error',
          nativeReady: false,
        }
      }
      return {
        readiness: 'error',
        badgeText: errNo !== undefined ? `排行榜调用失败（errNo ${errNo}）` : '排行榜暂不可用',
        badgeTone: 'error',
        nativeReady: false,
      }
    }
    if (env.isDevtools) {
      return {
        readiness: 'devtools',
        badgeText: '模拟器预览（自定义分区需真机验证）',
        badgeTone: 'warn',
        nativeReady: false,
      }
    }
    return {
      readiness: 'ready',
      badgeText: this.verifiedOpen ? '抖音排行榜已就绪' : '抖音客户端可用',
      badgeTone: 'ok',
      nativeReady: true,
    }
  }

  /** 是否在 UI 中露出抖音排行榜能力。 */
  isSupported(): boolean {
    return this.douyinMode || this.hasNativeApi()
  }

  /** 启动时静默探测登录态（绝不弹授权框打扰玩家）。 */
  init() {
    if (!this.hasNativeApi()) return
    const env = this.getHostEnv()
    if (!env.rankSdkSupported || !env.customZoneSupported) return
    this.ensureLogin(false, () => {})
  }

  /** 按当前 Profile 生成排行榜面板视图数据。 */
  view(profile: ProfileData, nowMs = this.now()): DouyinRankView {
    const supported = this.isSupported()
    const env = this.getHostEnv()
    const state = this.computeReadiness(env)
    const payloads = extractProfilePayloads(profile, nowMs)
    const todayKey = dailyDateKey(nowMs)
    const boards: DouyinRankBoardStatus[] = DOUYIN_RANK_BOARDS.map(board => {
      const payload = payloads[board.id]
      const prev = this.synced[board.id]
      const sameDay = board.id !== 'daily' || (prev?.dateKey === todayKey)
      const isSynced = Boolean(
        payload &&
        prev &&
        sameDay &&
        prev.score >= payload.score,
      )
      return {
        board,
        myValue: payload ? (board.suffix ? `${payload.value}${board.suffix}` : payload.value) : null,
        synced: isSynced,
      }
    })
    return {
      supported,
      nativeReady: state.nativeReady,
      readiness: state.readiness,
      badgeText: state.badgeText,
      badgeTone: state.badgeTone,
      env,
      statusText: this.statusText,
      lastError: this.lastError ? { ...this.lastError } : null,
      boards,
    }
  }

  /** 检查单个成绩是否有效且严格优于已同步成绩（含 daily 当日校验）。 */
  shouldSubmit(payload: RankPayload, nowMs = this.now()): boolean {
    if (payload.boardId === 'daily' && payload.dateKey !== dailyDateKey(nowMs)) return false
    return isBetterPayload(payload, this.synced[payload.boardId])
  }

  /** 上报单条成绩（同榜串行合并 + 单调防回退 + 跨日校验）。 */
  submit(payload: RankPayload | null, opts?: { forceLogin?: boolean; nowMs?: number; onDone?: (ok: boolean) => void }) {
    const onDone = opts?.onDone
    const getNow = () => (opts?.nowMs !== undefined ? opts.nowMs : this.now())
    if (!payload) {
      onDone?.(false)
      return
    }
    if (!this.hasNativeApi()) {
      onDone?.(false)
      return
    }
    const env = this.getHostEnv()
    if (!env.rankSdkSupported || !env.customZoneSupported) {
      // 基础库低于 3.5.0 不支持自定义 zoneId，禁止静默降级写入 default 导致六榜混区。
      onDone?.(false)
      return
    }
    const nowMs = getNow()
    if (payload.boardId === 'daily' && payload.dateKey !== dailyDateKey(nowMs)) {
      onDone?.(false)
      return
    }
    if (!this.shouldSubmit(payload, nowMs)) {
      onDone?.(true)
      return
    }

    const id = payload.boardId
    const flight = this.inFlight[id]
    if (flight) {
      // 若新成绩不优于正在发出的成绩，复用在途请求结果，不并发重复写入。
      if (!isBetterPayload(payload, flight.payload)) {
        if (onDone) flight.waiters.push(onDone)
        return
      }
      // 若新成绩更优，合并到待发队列（仅保留最优一条），待在途完成后串行发出。
      const q = this.queued[id]
      if (!q) {
        this.queued[id] = {
          payload,
          waiters: onDone ? [onDone] : [],
          forceLogin: Boolean(opts?.forceLogin),
          overrideNowMs: opts?.nowMs,
        }
      } else if (isBetterPayload(payload, q.payload)) {
        q.payload = payload
        q.forceLogin = q.forceLogin || Boolean(opts?.forceLogin)
        q.overrideNowMs = opts?.nowMs
        if (onDone) q.waiters.push(onDone)
      } else {
        q.forceLogin = q.forceLogin || Boolean(opts?.forceLogin)
        if (onDone) q.waiters.push(onDone)
      }
      return
    }

    const job: InFlightJob = { payload, waiters: onDone ? [onDone] : [], overrideNowMs: opts?.nowMs }
    this.inFlight[id] = job
    this.dispatchJob(id, job, Boolean(opts?.forceLogin))
  }

  private dispatchJob(id: DouyinRankBoardId, job: InFlightJob, forceLogin: boolean) {
    let settled = false
    const getNow = () => (job.overrideNowMs !== undefined ? job.overrideNowMs : this.now())
    const finishJob = (ok: boolean) => {
      if (settled) return
      settled = true
      if (this.inFlight[id] === job) {
        delete this.inFlight[id]
      }
      const waiters = job.waiters
      job.waiters = []
      for (let i = 0; i < waiters.length; i++) waiters[i](ok)

      // 若在途期间排入了更优的新成绩，立即串行续发。
      const next = this.queued[id]
      if (next) {
        delete this.queued[id]
        const nowMs = next.overrideNowMs !== undefined ? next.overrideNowMs : this.now()
        if (!this.shouldSubmit(next.payload, nowMs)) {
          const valid = next.payload.boardId !== 'daily' || next.payload.dateKey === dailyDateKey(nowMs)
          for (let i = 0; i < next.waiters.length; i++) next.waiters[i](valid)
          return
        }
        const nextJob: InFlightJob = {
          payload: next.payload,
          waiters: next.waiters,
          overrideNowMs: next.overrideNowMs,
        }
        this.inFlight[id] = nextJob
        this.dispatchJob(id, nextJob, next.forceLogin)
      }
    }

    this.ensureLogin(forceLogin, logged => {
      if (!logged) {
        finishJob(false)
        return
      }
      const payload = job.payload
      const nowMs = getNow()
      if (!this.shouldSubmit(payload, nowMs)) {
        const valid = payload.boardId !== 'daily' || payload.dateKey === dailyDateKey(nowMs)
        finishJob(valid)
        return
      }
      const tt = this.tt
      if (!tt || typeof tt.setImRankData !== 'function') {
        finishJob(false)
        return
      }
      try {
        tt.setImRankData({
          dataType: payload.dataType,
          value: payload.value,
          priority: payload.dataType === 1 ? payload.priority : 0,
          zoneId: payload.zoneId,
          success: () => {
            this.lastWriteError = null
            if (this.lastError && this.lastError.api === 'setImRankData' && this.lastError.boardId === payload.boardId) {
              this.lastError = null
            }
            this.recordSynced(payload, getNow())
            finishJob(true)
          },
          fail: (err: any) => {
            const env = this.getHostEnv()
            const errNo = extractErrNo(err)
            const errMsg = extractErrMsg(err)
            const info: DouyinRankErrorInfo = {
              api: 'setImRankData',
              boardId: payload.boardId,
              zoneId: payload.zoneId,
              dataType: payload.dataType,
              errNo,
              errMsg,
              isDevtools: env.isDevtools,
              platform: env.platform,
              sdkVersion: env.sdkVersion,
              at: getNow(),
            }
            this.lastWriteError = info
            if (errNo === 21102 || errNo === 21104 || errNo === 20001 || errNo === 10301 || errNo === 20000) {
              this.lastError = info
              this.onChange()
            }
            try { console.warn('[DouyinRank] setImRankData fail', info) } catch {}
            finishJob(false)
          },
        })
      } catch {
        finishJob(false)
      }
    })
  }

  /** 单调合并已同步缓存：拒绝低分回退与过期跨日回调覆盖。 */
  private recordSynced(payload: RankPayload, nowMs = this.now()) {
    if (payload.boardId === 'daily' && payload.dateKey !== dailyDateKey(nowMs)) {
      return
    }
    if (!isBetterPayload(payload, this.synced[payload.boardId])) {
      return
    }
    this.synced[payload.boardId] = {
      score: payload.score,
      value: payload.value,
      ...(payload.boardId === 'daily' ? { dateKey: payload.dateKey } : {}),
    }
    this.save()
    this.onChange()
  }

  /** 批量补同步本地 Profile 中的所有历史最佳成绩（未同步或破纪录的才会发请求）。 */
  syncProfile(profile: ProfileData, opts?: { forceLogin?: boolean; nowMs?: number; onDone?: () => void }) {
    if (!this.hasNativeApi()) {
      opts?.onDone?.()
      return
    }
    const env = this.getHostEnv()
    if (!env.rankSdkSupported || !env.customZoneSupported) {
      opts?.onDone?.()
      return
    }
    const nowMs = opts?.nowMs ?? this.now()
    const payloads = extractProfilePayloads(profile, nowMs)
    const pending: RankPayload[] = []
    for (let i = 0; i < DOUYIN_RANK_BOARDS.length; i++) {
      const p = payloads[DOUYIN_RANK_BOARDS[i].id]
      if (p && this.shouldSubmit(p, nowMs)) pending.push(p)
    }
    if (!pending.length) {
      opts?.onDone?.()
      return
    }
    this.ensureLogin(Boolean(opts?.forceLogin), ok => {
      if (!ok) {
        opts?.onDone?.()
        return
      }
      let remain = pending.length
      for (let i = 0; i < pending.length; i++) {
        this.submit(pending[i], {
          forceLogin: false,
          nowMs: opts?.nowMs,
          onDone: () => {
            remain -= 1
            if (remain <= 0) opts?.onDone?.()
          },
        })
      }
    })
  }

  /** 便捷入口：单关通关后上报（仅属于排行榜的模式，且每日一针必须为今日关卡）。 */
  submitModeClear(mode: RecordModeId, ms: number, dateKey?: number) {
    const boardId = modeToRankBoardId(mode)
    if (!boardId) return
    this.submit(buildTimePayload(boardId, ms, dateKey, this.now()))
  }

  /** 便捷入口：无尽挑战结算上报（拒绝 <=0 用时）。 */
  submitEndless(cleared: number, ms: number) {
    this.submit(buildEndlessPayload(cleared, ms))
  }

  /** 便捷入口：无尽海草塔通关层数上报。 */
  submitRogueFloor(floor: number) {
    this.submit(buildRoguePayload(floor))
  }

  /** 拉起抖音原生排行榜（支持全服榜 'all' 与好友榜 'friend'）。 */
  openBoard(
    boardId: DouyinRankBoardId,
    relation: DouyinRankRelation,
    profile?: ProfileData,
    onFeedback?: (msg: string) => void,
  ) {
    const board = BOARD_BY_ID[boardId]
    if (!board) return
    const label = relation === 'friend' ? '好友榜' : '全服榜'
    const notify = (msg: string) => {
      this.statusText = msg
      this.onChange()
      onFeedback?.(msg)
    }
    if (!this.hasNativeApi()) {
      notify(`请在抖音小游戏客户端（基础库 ${MIN_ZONE_SDK_VERSION}+）内查看实时排行榜。`)
      return
    }
    const env = this.getHostEnv()
    if (!env.rankSdkSupported || !env.customZoneSupported) {
      const sdkDesc = env.sdkVersion ? `（当前基础库 ${env.sdkVersion}）` : ''
      notify(`当前抖音版本不支持多榜独立分区${sdkDesc}，请更新抖音至基础库 ${MIN_ZONE_SDK_VERSION}+ 后重试。`)
      return
    }

    const openNative = () => {
      const tt = this.tt
      if (!tt || typeof tt.getImRankList !== 'function') {
        notify('当前抖音版本暂不支持排行榜，请更新抖音后再试。')
        return
      }
      try {
        // 严格按官方 tt.getImRankList 文档传参（不含仅限 getImRankData 的 pageNum/pageSize），
        // 且始终保留各榜独立 zoneId，不因模拟器限制混入 default/test 或伪造成功。
        tt.getImRankList({
          relationType: relation,
          dataType: board.dataType,
          rankType: board.rankType,
          zoneId: board.zoneId,
          rankTitle: `${board.name} · ${label}`,
          suffix: board.suffix,
          success: () => {
            this.verifiedOpen = true
            this.lastError = null
            this.statusText = ''
            this.onChange()
          },
          fail: (err: any) => {
            const curEnv = this.getHostEnv()
            const errNo = extractErrNo(err)
            const raw = extractErrMsg(err)
            const lower = raw.toLowerCase()
            if (lower.indexOf('cancel') >= 0) {
              this.lastError = null
              this.statusText = ''
              this.onChange()
              return
            }
            const info: DouyinRankErrorInfo = {
              api: 'getImRankList',
              boardId: board.id,
              zoneId: board.zoneId,
              relation,
              dataType: board.dataType,
              rankType: board.rankType,
              errNo,
              errMsg: raw,
              isDevtools: curEnv.isDevtools,
              platform: curEnv.platform,
              sdkVersion: curEnv.sdkVersion,
              at: this.now(),
            }
            this.lastError = info
            try { console.warn('[DouyinRank] getImRankList fail', info) } catch {}
            if (relation === 'friend' && (lower.indexOf('auth') >= 0 || lower.indexOf('deny') >= 0)) {
              notify('需要授权抖音好友关系后才能查看好友榜。')
              return
            }
            const sdkTag = curEnv.sdkVersion ? ` SDK ${curEnv.sdkVersion}` : ''
            const msgTag = raw ? `（${raw}）` : ''
            if (errNo === 21102) {
              if (curEnv.isDevtools) {
                notify(`开发者工具模拟器（devtools${sdkTag}）暂不支持自定义分区 zoneId="${board.zoneId}"（errNo=21102）${msgTag}；请使用抖音真机扫码预览验证六榜独立分区。`)
                return
              }
              notify(`无法打开${board.name}（${label}，zoneId="${board.zoneId}"，errNo=21102）${msgTag}：该自定义分区可能尚未写入首条成绩或受宿主限制，请在真机完成一局后复核。`)
              return
            }
            if (errNo === 21104) {
              notify(`自定义排行榜分区数超出平台上限（errNo=21104，zoneId="${board.zoneId}"）。`)
              return
            }
            if (errNo === 21101 || errNo === 10601) {
              notify(`请先登录抖音账号后再查看${board.name}（errNo=${errNo}）。`)
              return
            }
            if (errNo === 21105) {
              notify('排行榜正在展示中，请稍候。')
              return
            }
            if (errNo === 10301 || errNo === 20000) {
              notify(`当前抖音客户端暂不支持该排行榜能力（errNo=${errNo}），请更新抖音后重试。`)
              return
            }
            if (errNo === 20001) {
              notify(`排行榜请求参数校验失败（errNo=20001，zoneId="${board.zoneId}"）${msgTag}。`)
              return
            }
            const codeTag = errNo !== undefined ? `，errNo=${errNo}` : ''
            notify(`暂时无法打开${board.name}（${label}，zoneId="${board.zoneId}"${codeTag}）${msgTag}，请稍后重试。`)
          },
        })
      } catch (e: any) {
        const curEnv = this.getHostEnv()
        const raw = extractErrMsg(e)
        this.lastError = {
          api: 'getImRankList',
          boardId: board.id,
          zoneId: board.zoneId,
          relation,
          dataType: board.dataType,
          rankType: board.rankType,
          errMsg: raw || 'throw',
          isDevtools: curEnv.isDevtools,
          platform: curEnv.platform,
          sdkVersion: curEnv.sdkVersion,
          at: this.now(),
        }
        try { console.warn('[DouyinRank] getImRankList throw', this.lastError) } catch {}
        notify(`暂时无法打开${board.name}（${label}，zoneId="${board.zoneId}"），请更新抖音后重试。`)
      }
    }

    this.ensureLogin(true, ok => {
      if (!ok) {
        const curEnv = this.getHostEnv()
        this.lastError = {
          api: 'login',
          boardId: board.id,
          zoneId: board.zoneId,
          relation,
          dataType: board.dataType,
          rankType: board.rankType,
          errMsg: 'login failed or cancelled',
          isDevtools: curEnv.isDevtools,
          platform: curEnv.platform,
          sdkVersion: curEnv.sdkVersion,
          at: this.now(),
        }
        notify('请先登录抖音账号后再查看排行榜。')
        return
      }
      if (profile) {
        // 先把本榜单尚未同步的最佳成绩写入，再拉起原生榜单确保玩家能立刻看到自己。
        const nowMs = this.now()
        const payloads = extractProfilePayloads(profile, nowMs)
        const cur = payloads[boardId]
        if (cur && this.shouldSubmit(cur, nowMs)) {
          this.submit(cur, { forceLogin: false, onDone: () => openNative() })
          return
        }
      }
      openNative()
    })
  }

  private ensureLogin(force: boolean, cb: (ok: boolean) => void) {
    if (this.loggedIn) {
      cb(true)
      return
    }
    const tt = this.tt
    if (!tt || typeof tt.login !== 'function') {
      // 某些测试或容器环境下未暴露 tt.login 时，直接尝试调用排行榜接口由宿主自行处理。
      cb(true)
      return
    }
    if (this.loginInFlight) {
      this.loginInFlight.push(cb)
      return
    }
    this.loginInFlight = [cb]
    const finish = (ok: boolean) => {
      if (ok) this.loggedIn = true
      const q = this.loginInFlight || []
      this.loginInFlight = null
      for (let i = 0; i < q.length; i++) q[i](ok)
    }
    try {
      tt.login({
        force,
        success: (res: any) => {
          const isLogin = res && typeof res.isLogin === 'boolean' ? res.isLogin : true
          finish(isLogin)
        },
        fail: () => finish(false),
      })
    } catch {
      finish(false)
    }
  }

  private save() {
    try {
      this.store.setItem(
        DOUYIN_RANK_STORE_KEY,
        JSON.stringify({ version: SYNC_SCHEMA_VERSION, entries: this.synced }),
      )
    } catch {}
  }
}
