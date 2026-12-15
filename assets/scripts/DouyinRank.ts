// 抖音小游戏原生排行榜接入（tt.setImRankData / tt.getImRankList）：
// - 支持全服总榜（relationType: 'all'）与好友榜（relationType: 'friend'），免自建后端。
// - 完整保留本地「我的成绩」与 70 个称号墙；通关或破纪录时自动上报，老存档打开时也会补同步。
// - 严格遵守抖音 API 约束：
//   * dataType = 0（正整数字符串，从大到小）用于无尽海草塔最高层数；
//   * dataType = 1（字符串 + 正整数 priority 权重，从高到低）用于计时速通榜与无尽连闯榜；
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

const STORE_KEY = 'needle-haystack.v2.dy_rank'
/** 0.1 秒步长上限 999,999（约 27.7 小时），确保 priority 始终为安全正整数。 */
export const MAX_TIME_DS = 999_999
const RANK_PAGE_SIZE = 20

export interface RankPayload {
  boardId: DouyinRankBoardId
  zoneId: string
  dataType: 0 | 1
  value: string
  priority: number
  /** 用于本地比较“是否优于已同步成绩”的统一单调递增分值（越大越好）。 */
  score: number
  /** 仅 daily 榜记录北京时间 YYYYMMDD，跨天后重新允许上报。 */
  dateKey?: number
}

interface SyncedEntry {
  score: number
  value: string
  dateKey?: number
}

export interface DouyinRankBoardStatus {
  board: DouyinRankBoardDef
  myValue: string | null
  synced: boolean
}

export interface DouyinRankView {
  /** 是否展示抖音排行榜入口（仅抖音小游戏及 ?platform=douyin 预览启用，233/虎扑隐藏）。 */
  supported: boolean
  /** 当前宿主是否支持 tt.getImRankList / tt.setImRankData 原生接口。 */
  nativeReady: boolean
  statusText: string
  boards: DouyinRankBoardStatus[]
}

interface Store {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** 格式化榜单用时：小于 1 小时显示 MM:SS.cc，满 1 小时显示 H:MM:SS。 */
export function formatRankDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '--:--'
  const totalCs = Math.max(1, Math.round(ms / 10))
  const h = Math.floor(totalCs / 360000)
  const m = Math.floor((totalCs % 360000) / 6000)
  const s = Math.floor((totalCs % 6000) / 100)
  const cs = totalCs % 100
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`
  return `${pad2(m)}:${pad2(s)}.${pad2(cs)}`
}

function formatCompactDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '--:--'
  const totalSec = Math.max(1, Math.round(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}:${pad2(m)}:${pad2(s)}`
  return `${pad2(m)}:${pad2(s)}`
}

/** 将通关毫秒数换算为降序权重（用时越短权重越大，范围 1..1,000,000）。 */
export function timeToPriority(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0
  const ds = Math.min(MAX_TIME_DS, Math.max(1, Math.round(ms / 100)))
  return MAX_TIME_DS + 1 - ds
}

/** 将无尽挑战成绩换算为降序权重（先比过关数 1..7，再比总用时越短越大）。 */
export function endlessToPriority(cleared: number, ms: number): number {
  const stages = Math.min(7, Math.max(0, Math.floor(cleared)))
  if (stages <= 0) return 0
  const ds = Math.min(MAX_TIME_DS, Math.max(0, Math.round((Number.isFinite(ms) && ms > 0 ? ms : 0) / 100)))
  return stages * 1_000_000 + (MAX_TIME_DS - ds)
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
): RankPayload | null {
  if (!Number.isFinite(ms) || ms <= 0) return null
  const b = BOARD_BY_ID[boardId]
  const priority = timeToPriority(ms)
  if (priority <= 0) return null
  return {
    boardId: b.id,
    zoneId: b.zoneId,
    dataType: 1,
    value: formatRankDuration(ms),
    priority,
    score: priority,
    dateKey: boardId === 'daily' ? (dateKey || dailyDateKey()) : undefined,
  }
}

export function buildEndlessPayload(cleared: number, ms: number): RankPayload | null {
  const stages = Math.min(7, Math.max(0, Math.floor(cleared)))
  if (stages <= 0 || !Number.isFinite(ms) || ms < 0) return null
  const b = BOARD_BY_ID.endless
  const priority = endlessToPriority(stages, ms)
  const value = stages >= 7
    ? `通关 ${formatCompactDuration(ms)}`
    : `第${stages}关 ${formatCompactDuration(ms)}`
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
    const p = buildTimePayload('classic', classicBest.bestMs)
    if (p) out.classic = p
  }

  const sc = best.siege_classic
  if (sc && sc.bestMs && sc.bestMs > 0) {
    const p = buildTimePayload('siege_classic', sc.bestMs)
    if (p) out.siege_classic = p
  }

  const sb = best.siege_boom
  if (sb && sb.bestMs && sb.bestMs > 0) {
    const p = buildTimePayload('siege_boom', sb.bestMs)
    if (p) out.siege_boom = p
  }

  // 每日一针只取今天（北京时间）的纪录，避免跨日把昨天的旧成绩写进今日日榜。
  const todayKey = dailyDateKey(nowMs)
  let todayDailyMs: number | null = null
  const recent = profile.recent || []
  for (let i = 0; i < recent.length; i++) {
    const r = recent[i]
    if (r.mode === 'daily_challenge' && r.ms > 0 && dailyDateKey(r.at) === todayKey) {
      if (todayDailyMs === null || r.ms < todayDailyMs) todayDailyMs = r.ms
    }
  }
  if (todayDailyMs === null && best.daily_challenge && best.daily_challenge.bestMs && best.daily_challenge.lastAt) {
    if (dailyDateKey(best.daily_challenge.lastAt) === todayKey) {
      todayDailyMs = best.daily_challenge.bestMs
    }
  }
  if (todayDailyMs !== null) {
    const p = buildTimePayload('daily', todayDailyMs, todayKey)
    if (p) out.daily = p
  }

  // 无尽挑战：优先取七关全通最快成绩；未全通时从最近战绩里取最远关数的最好一局。
  const eb = best.endless
  if (eb) {
    if (eb.clears > 0 && eb.bestMs && eb.bestMs > 0) {
      const p = buildEndlessPayload(7, eb.bestMs)
      if (p) out.endless = p
    } else if ((eb.bestStages || 0) > 0) {
      let bestEndMs = 0
      for (let i = 0; i < recent.length; i++) {
        const r = recent[i]
        if (r.mode === 'endless' && r.ms > 0) {
          if (bestEndMs === 0 || r.ms < bestEndMs) bestEndMs = r.ms
        }
      }
      const p = buildEndlessPayload(eb.bestStages || 0, bestEndMs)
      if (p) out.endless = p
    }
  }

  return out
}

export class DouyinRankService {
  private synced: Partial<Record<DouyinRankBoardId, SyncedEntry>> = {}
  private loggedIn = false
  private loginInFlight: Array<(ok: boolean) => void> | null = null
  private statusText = ''
  private readonly douyinMode: boolean

  constructor(
    private readonly store: Store,
    private readonly onChange: () => void,
    opts?: { douyinMode?: boolean },
  ) {
    this.douyinMode = opts?.douyinMode ?? IS_DOUYIN
    try {
      const raw = store.getItem(STORE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') this.synced = parsed
      }
    } catch {}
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

  /** 是否在 UI 中露出抖音排行榜能力。 */
  isSupported(): boolean {
    return this.douyinMode || this.hasNativeApi()
  }

  /** 启动时静默探测登录态（绝不弹授权框打扰玩家）。 */
  init() {
    if (!this.hasNativeApi()) return
    this.ensureLogin(false, () => {})
  }

  /** 按当前 Profile 生成排行榜面板视图数据。 */
  view(profile: ProfileData, nowMs = Date.now()): DouyinRankView {
    const supported = this.isSupported()
    const nativeReady = this.hasNativeApi()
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
      nativeReady,
      statusText: this.statusText,
      boards,
    }
  }

  /** 检查单个成绩是否比已同步的更好（或今日首次同步）。 */
  shouldSubmit(payload: RankPayload): boolean {
    const prev = this.synced[payload.boardId]
    if (!prev) return true
    if (payload.boardId === 'daily' && prev.dateKey !== payload.dateKey) return true
    return payload.score > prev.score
  }

  /** 上报单条成绩（静默登录，不打断游戏）。 */
  submit(payload: RankPayload | null, opts?: { forceLogin?: boolean; onDone?: (ok: boolean) => void }) {
    if (!payload) {
      opts?.onDone?.(false)
      return
    }
    if (!this.hasNativeApi()) {
      opts?.onDone?.(false)
      return
    }
    if (!this.shouldSubmit(payload)) {
      opts?.onDone?.(true)
      return
    }
    const doWrite = () => {
      const tt = this.tt
      if (!tt || typeof tt.setImRankData !== 'function') {
        opts?.onDone?.(false)
        return
      }
      try {
        tt.setImRankData({
          dataType: payload.dataType,
          value: payload.value,
          priority: payload.dataType === 1 ? payload.priority : 0,
          zoneId: payload.zoneId,
          success: () => {
            this.synced[payload.boardId] = {
              score: payload.score,
              value: payload.value,
              dateKey: payload.dateKey,
            }
            this.save()
            this.onChange()
            opts?.onDone?.(true)
          },
          fail: () => {
            opts?.onDone?.(false)
          },
        })
      } catch {
        opts?.onDone?.(false)
      }
    }
    this.ensureLogin(Boolean(opts?.forceLogin), ok => {
      if (ok) doWrite()
      else opts?.onDone?.(false)
    })
  }

  /** 批量补同步本地 Profile 中的所有历史最佳成绩（未同步或破纪录的才会发请求）。 */
  syncProfile(profile: ProfileData, opts?: { forceLogin?: boolean; nowMs?: number; onDone?: () => void }) {
    if (!this.hasNativeApi()) {
      opts?.onDone?.()
      return
    }
    const payloads = extractProfilePayloads(profile, opts?.nowMs)
    const pending: RankPayload[] = []
    for (let i = 0; i < DOUYIN_RANK_BOARDS.length; i++) {
      const p = payloads[DOUYIN_RANK_BOARDS[i].id]
      if (p && this.shouldSubmit(p)) pending.push(p)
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
          onDone: () => {
            remain -= 1
            if (remain <= 0) opts?.onDone?.()
          },
        })
      }
    })
  }

  /** 便捷入口：单关通关后上报（仅属于排行榜的模式才会上报）。 */
  submitModeClear(mode: RecordModeId, ms: number, dateKey?: number) {
    const boardId = modeToRankBoardId(mode)
    if (!boardId) return
    this.submit(buildTimePayload(boardId, ms, dateKey))
  }

  /** 便捷入口：无尽挑战结算上报。 */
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
      notify('请在抖音小游戏客户端（基础库 2.70.0+）内查看实时排行榜。')
      return
    }

    const openNative = () => {
      const tt = this.tt
      if (!tt || typeof tt.getImRankList !== 'function') {
        notify('当前抖音版本暂不支持排行榜，请更新抖音后再试。')
        return
      }
      try {
        tt.getImRankList({
          relationType: relation,
          dataType: board.dataType,
          rankType: board.rankType,
          zoneId: board.zoneId,
          rankTitle: `${board.name} · ${label}`,
          suffix: board.suffix,
          pageNum: 1,
          pageSize: RANK_PAGE_SIZE,
          success: () => {
            this.statusText = ''
            this.onChange()
          },
          fail: (err: any) => {
            const raw = err && typeof err.errMsg === 'string' ? err.errMsg : ''
            if (raw.toLowerCase().indexOf('cancel') >= 0) {
              this.statusText = ''
              this.onChange()
              return
            }
            if (relation === 'friend' && (raw.toLowerCase().indexOf('auth') >= 0 || raw.toLowerCase().indexOf('deny') >= 0)) {
              notify('需要授权抖音好友关系后才能查看好友榜。')
              return
            }
            notify(`暂时无法打开${board.name}（${label}），请稍后重试。`)
          },
        })
      } catch {
        notify(`暂时无法打开${board.name}（${label}），请更新抖音后重试。`)
      }
    }

    this.ensureLogin(true, ok => {
      if (!ok) {
        notify('请先登录抖音账号后再查看排行榜。')
        return
      }
      if (profile) {
        // 先把本榜单尚未同步的最佳成绩写入，再拉起原生榜单确保玩家能立刻看到自己。
        const payloads = extractProfilePayloads(profile)
        const cur = payloads[boardId]
        if (cur && this.shouldSubmit(cur)) {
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
      this.store.setItem(STORE_KEY, JSON.stringify(this.synced))
    } catch {}
  }
}
