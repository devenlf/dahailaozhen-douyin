export type AdTrackStage = 'request' | 'complete' | 'dismiss' | 'fail' | 'cancel'

interface HmtQueue {
  push(cmd: unknown[]): unknown
}

interface HmtWindow extends Window {
  _hmt?: HmtQueue
}

let lastTrackedPage = ''
type VisitKind = 'first' | 'returning' | 'unknown'
let visitKind: VisitKind = 'unknown'
const uiViews = new Set<string>()

function getHmtQueue(): HmtQueue | null {
  if (typeof window === 'undefined') return null
  const win = window as HmtWindow
  if (!win._hmt || typeof win._hmt.push !== 'function') {
    win._hmt = []
  }
  return win._hmt
}

function pushHmt(cmd: unknown[]) {
  try {
    const queue = getHmtQueue()
    if (!queue) return
    queue.push(cmd)
  } catch {
    // Analytics must never interrupt gameplay.
  }
}

export function resetAnalyticsState() {
  lastTrackedPage = ''
  visitKind = 'unknown'
  uiViews.clear()
}

export function trackPage(path: string) {
  const raw = String(path || '').trim()
  if (!raw) return
  const normalized = raw.charAt(0) === '/' ? raw : `/${raw}`
  if (normalized === lastTrackedPage) return
  lastTrackedPage = normalized
  pushHmt(['_trackPageview', normalized])
}

export function trackEvent(category: string, action: string, label?: string, value?: number) {
  if (!category || !action) return
  const cmd: unknown[] = ['_trackEvent', category, action]
  if (label !== undefined && label !== '') {
    cmd.push(String(label))
    if (typeof value === 'number' && Number.isFinite(value)) {
      cmd.push(Math.round(value))
    }
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    cmd.push('', Math.round(value))
  }
  pushHmt(cmd)
}

export function trackAssetsLoaded(durationMs: number) {
  trackEvent('lifecycle', 'assets_loaded', 'web-mobile', Math.max(0, Math.round(durationMs)))
}

export function trackAssetsError() {
  trackEvent('lifecycle', 'assets_error', 'web-mobile')
}

export function trackLevelStart(levelId: string, resumed: boolean) {
  trackEvent('gameplay', 'level_start', `${levelId}:${resumed ? 'resume' : 'new'}`)
}

export function trackNeedleExposed(levelId: string) {
  trackEvent('gameplay', 'needle_exposed', levelId)
}

export function trackLevelClear(levelId: string, playTimeSec: number) {
  trackEvent('gameplay', 'level_clear', levelId, Math.max(0, Math.round(playTimeSec)))
}

const CLEAR_TIME_BUCKETS = [1, 2, 3, 5, 10, 15, 20, 30, 45, 60, 90]

/** Clear time by minute bucket (+ whether 金币支援 was used) for calibrating speed titles with real players. */
export function trackClearTime(levelId: string, sec: number, aided: boolean) {
  const min = Math.max(0, sec) / 60
  let bucket = `${CLEAR_TIME_BUCKETS[CLEAR_TIME_BUCKETS.length - 1]}m+`
  for (let i = 0; i < CLEAR_TIME_BUCKETS.length; i++) {
    if (min < CLEAR_TIME_BUCKETS[i]) {
      bucket = `${i ? CLEAR_TIME_BUCKETS[i - 1] : 0}-${CLEAR_TIME_BUCKETS[i]}m`
      break
    }
  }
  trackEvent('gameplay', 'clear_time', `${levelName(levelId)}:${bucket}:${aided ? 'aid' : 'noaid'}`, Math.max(0, Math.round(sec)))
}

export function trackLevelTimeup(levelId: string) {
  trackEvent('gameplay', 'level_timeup', levelId)
}

export function trackEndlessStageClear(clearedStages: number, levelId: string) {
  trackEvent('gameplay', 'endless_stage_clear', `${clearedStages}:${levelId}`, Math.max(0, Math.round(clearedStages)))
}

export function trackEndlessFinish(clearedStages: number, totalMs: number) {
  trackEvent('gameplay', 'endless_finish', `stages_${Math.max(0, Math.round(clearedStages))}`, Math.max(0, Math.round(totalMs / 1000)))
}

export function trackSkillBuy(skillId: string, levelId: string) {
  trackEvent('shop', 'skill_buy', `${skillId}@${levelId}`)
}

export function trackAd(stage: AdTrackStage, placement: string, quantity?: number) {
  trackEvent('ad', `ad_${stage}`, placement, quantity)
}

export function trackIap(stage: 'request' | 'success' | 'cancelled' | 'failed' | 'unknown' | 'error' | 'unavailable', productCode: string, priceFen?: number) {
  trackEvent('iap', `iap_${stage}`, productCode, priceFen)
}

export function trackAdFreeClaim(placement: string, quantity?: number) {
  trackEvent('iap', 'ad_free_claim', placement, quantity)
}

export function trackMechaSkinToggle(enabled: boolean) {
  trackEvent('gameplay', 'mecha_skin_toggle', enabled ? 'on' : 'off')
}

export function trackStormVacuumToggle(enabled: boolean) {
  trackEvent('gameplay', 'storm_vacuum_toggle', enabled ? 'on' : 'off')
}

export type UiFunnelAction = 'iap_entry_view' | 'iap_entry_click' | 'iap_dialog_view' | 'iap_dialog_close' | 'mode_menu_view' | 'mode_choice'
export type UiFunnelSource = 'home' | 'scenes' | 'shop' | 'boost' | 'reward' | 'endless' | 'pause' | 'result' | 'other'
const UI_ACTIONS: readonly UiFunnelAction[] = ['iap_entry_view', 'iap_entry_click', 'iap_dialog_view', 'iap_dialog_close', 'mode_menu_view', 'mode_choice']
const UI_SOURCES: readonly UiFunnelSource[] = ['home', 'scenes', 'shop', 'boost', 'reward', 'endless', 'pause', 'result', 'other']

// Views are once per source per runtime. Click/close events must be called only
// from an actual UI transition, never from render() or a per-frame callback.
export function trackUiFunnel(action: UiFunnelAction, source: UiFunnelSource) {
  if (UI_ACTIONS.indexOf(action) < 0) return
  const safeSource = UI_SOURCES.indexOf(source) >= 0 ? source : 'other'
  const key = `${action}:${safeSource}`
  if (action.endsWith('_view')) {
    if (uiViews.has(key)) return
    uiViews.add(key)
  }
  trackEvent('flow_ui', action, `${safeSource}:${visitKind}`)
}

const LEVEL_NAMES = [
  'barn_test', 'barn_main', 'barn_boom', 'farm_main', 'farm_boom',
  'escape_field', 'siege_classic', 'siege_boom', 'disaster_v1', 'straw_monster',
  'treasure_main', 'treasure_boom', 'daily_challenge', 'rogue_tower',
  'E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07',
] as const
const PAGE_NAMES = ['loading', 'error', 'home', 'scenes', 'playing', 'intro', 'pause', 'shop', 'boost', 'reward', 'endless', 'rogue_panel', 'rogue_drop', 'result', 'confirm', 'leaderboard', 'saves']
const GUIDE_NAMES = ['g_intro', 'g_walk', 'g_clear', 'g_match', 'g_burn', 'g_lighter', 'g_spray', 'g_crate', 'g_pickup', 'g_mouse', 'g_fire', 'g_find', 'g_pick', 'g_return']
const PLACEMENT_NAMES = ['coin-support', 'boom-supply', 'boom-firepower', 'escape-supply', 'endless-revive', 'disaster-aid', 'mecha-trial', 'storm-trial', 'rogue-fire-supply', 'rogue-god-unlock', 'rogue-free-upgrade', 'rogue-revive']
const VISIT_KEY = 'needle-haystack.analytics.visited.v1'
const seconds = (ms: number) => Math.max(0, Math.round(ms / 1000))
const levelName = (raw: string) => raw.startsWith('rogue_f') ? 'rogue_tower' : ((LEVEL_NAMES as readonly string[]).indexOf(raw) >= 0 ? raw : 'other')
const modeName = (raw: string) => {
  const level = levelName(raw)
  if (/^E0[1-7]$/.test(level)) return 'endless'
  if (level === 'rogue_tower') return 'rogue'
  if (level === 'barn_test') return 'tutorial'
  if (level === 'escape_field') return 'escape'
  if (level.startsWith('siege_')) return 'siege'
  if (level === 'disaster_v1') return 'disaster'
  if (level === 'straw_monster') return 'monster'
  if (level.startsWith('treasure_')) return 'treasure'
  if (level === 'daily_challenge') return 'daily'
  if (level.endsWith('_boom')) return 'boom'
  return level === 'other' ? 'other' : 'classic'
}

export type RewardFlowStage = 'attempt' | 'sdk_called' | 'video_complete' | 'granted' | 'ad_free_granted' | 'cancelled' | 'dismissed' | 'sdk_failed'
export type RewardRejectReason = 'no_run' | 'busy' | 'tutorial' | 'not_ready' | 'cooldown' | 'limit' | 'unavailable' | 'storage' | 'invalid_request' | 'precondition' | 'stale' | 'duplicate'
export type PurchaseFlowStage = 'attempt' | 'success' | 'owned' | 'failed' | 'cancelled' | 'unknown' | 'error' | 'storage_error' | 'unavailable' | 'busy'

// Aggregated events do not identify players or prove churn. VisitKind means
// this browser/device's local marker, not a 233 account or cross-device cohort.
export class GameFunnel {
  private started = false
  private hidden = false
  private lastAt = 0
  private hiddenAt = 0
  private page = 'loading'
  private pageMs = 0
  private activeMs = 0
  private segmentMs = 0
  private readonly sessionMarks = new Set<string>()
  private run: {
    level: string; mode: string; activeMs: number; state: 'playing' | 'failed' | 'complete'
    marks: Set<string>; guideDone: Set<string>; guideViews: Set<string>
  } | null = null

  constructor(private readonly clock: () => number = () => typeof performance !== 'undefined' ? performance.now() : Date.now()) {}

  start(storage: { getItem(key: string): string | null; setItem(key: string, value: string): void }) {
    if (this.started) return
    this.started = true
    this.lastAt = this.clock()
    try {
      visitKind = storage.getItem(VISIT_KEY) ? 'returning' : 'first'
      storage.setItem(VISIT_KEY, '1')
    } catch { visitKind = 'unknown' }
    trackEvent('flow', 'app_start', visitKind)
  }

  private context() { return `${this.run?.mode || 'menu'}:${visitKind}` }

  private checkpoint() {
    if (!this.started) return
    const now = this.clock()
    const elapsed = Math.max(0, now - this.lastAt)
    this.lastAt = now
    if (this.hidden) return
    this.activeMs += elapsed
    this.segmentMs += elapsed
    this.pageMs += elapsed
    if (this.run && this.run.state !== 'complete' && this.page === 'playing') this.run.activeMs += elapsed
  }

  private flushPage() {
    if (this.pageMs >= 500) trackEvent('lifecycle', 'page_stay', this.page, seconds(this.pageMs))
    this.pageMs = 0
  }

  tick() {
    if (!this.started || this.hidden) return
    this.checkpoint()
    // These bounded checkpoints survive lost pagehide/unload events. They are
    // active-session depth, not retention or an individual player's churn date.
    for (const sec of [30, 60, 180, 300, 600, 1800]) {
      const mark = `active_${sec}s`
      if (this.activeMs >= sec * 1000 && !this.sessionMarks.has(mark)) {
        this.sessionMarks.add(mark)
        trackEvent('flow', mark, visitKind, sec)
      }
    }
  }

  pageChanged(page: string) {
    if (!this.started) return
    const next = PAGE_NAMES.indexOf(page) >= 0 ? page : 'other'
    if (next !== this.page) {
      this.checkpoint()
      this.flushPage()
      this.page = next
    }
    if (next === 'home' && !this.sessionMarks.has('home_view')) {
      this.sessionMarks.add('home_view')
      trackEvent('flow', 'home_view', visitKind, seconds(this.activeMs))
    }
  }

  assetsReady(durationMs: number) {
    if (!this.started || this.sessionMarks.has('assets_ready')) return
    this.sessionMarks.add('assets_ready')
    trackEvent('flow', 'assets_ready', visitKind, seconds(durationMs))
  }

  chooseMode(levelId: string) {
    if (this.started) trackEvent('flow', 'mode_select', `${modeName(levelId)}:${visitKind}`)
  }

  beginRun(levelId: string, resumed: boolean, initialPercent = 0, completedGuide: Iterable<string> = [], initialState: 'playing' | 'result' | 'timeup' = 'playing') {
    if (!this.started) return
    this.leaveRun('replaced')
    this.checkpoint()
    const marks = new Set<string>()
    // Resuming a 60%-cleared save is not a new 10/25/50% progression conversion.
    for (const threshold of [10, 25, 50, 75]) if (resumed && initialPercent >= threshold) marks.add(`progress_${threshold}`)
    this.run = {
      level: levelName(levelId), mode: modeName(levelId), activeMs: 0,
      state: initialState === 'result' ? 'complete' : initialState === 'timeup' ? 'failed' : 'playing', marks,
      guideDone: new Set(completedGuide), guideViews: new Set(),
    }
    trackEvent('flow', initialState === 'result' ? 'run_open_completed' : initialState === 'timeup' ? 'run_open_failed' : resumed ? 'run_start_resume' : 'run_start_new', this.context())
  }

  milestone(action: 'first_move' | 'first_action' | 'needle_exposed' | 'needle_picked') {
    if (!this.started || !this.run || this.run.marks.has(action)) return
    this.checkpoint()
    this.run.marks.add(action)
    trackEvent('gameplay_detail', action, this.run.level, seconds(this.run.activeMs))
  }

  progress(percent: number) {
    if (!this.started || !this.run || !Number.isFinite(percent)) return
    for (const threshold of [10, 25, 50, 75]) {
      const mark = `progress_${threshold}`
      if (percent < threshold || this.run.marks.has(mark)) continue
      this.checkpoint()
      this.run.marks.add(mark)
      trackEvent('gameplay_detail', mark, this.run.level, seconds(this.run.activeMs))
    }
  }

  guide(completed: Iterable<string>, currentId?: string) {
    if (!this.started || !this.run || this.run.level !== 'barn_test') return
    this.checkpoint()
    for (const id of completed) {
      if (GUIDE_NAMES.indexOf(id) < 0 || this.run.guideDone.has(id)) continue
      this.run.guideDone.add(id)
      trackEvent('tutorial', 'step_complete', id, seconds(this.run.activeMs))
    }
    if (currentId && GUIDE_NAMES.indexOf(currentId) >= 0 && !this.run.guideViews.has(currentId)) {
      this.run.guideViews.add(currentId)
      trackEvent('tutorial', 'step_view', currentId, seconds(this.run.activeMs))
    }
  }

  outcome(kind: 'complete' | 'failed') {
    if (!this.started || !this.run || this.run.marks.has(`outcome_${kind}`)) return
    this.checkpoint()
    this.run.marks.add(`outcome_${kind}`)
    this.run.state = kind === 'complete' ? 'complete' : 'failed'
    trackEvent('flow', `run_${kind}`, this.context(), seconds(this.run.activeMs))
    trackEvent('gameplay_detail', `run_${kind}`, this.run.level, seconds(this.run.activeMs))
  }

  leaveRun(reason: 'home' | 'restart' | 'replaced' | 'endless_finish') {
    if (!this.started || !this.run) return
    this.checkpoint()
    if (this.run.state !== 'complete') {
      trackEvent('flow', this.run.state === 'failed' ? 'run_exit_failed' : 'run_exit', this.context(), seconds(this.run.activeMs))
      trackEvent('gameplay_detail', `exit_${reason}`, this.run.level, seconds(this.run.activeMs))
    }
    this.run = null
  }

  shopRejected(reason: 'insufficient_coins' | 'prerequisite') {
    if (!this.started || !this.run) return
    const mark = `shop_${reason}`
    if (this.run.marks.has(mark)) return
    this.run.marks.add(mark)
    trackEvent('gameplay_detail', mark, this.run.level)
  }

  private interaction(category: string, action: string, label: string, value?: number) {
    const marks = this.run?.marks || this.sessionMarks
    const key = `interaction:${category}:${action}:${label}`
    if (marks.has(key)) return
    // Each fixed action/placement or action/source is reported once per run.
    // Do not cap the shared stream: it could retain an attempt and drop its
    // successful terminal event, creating a false funnel failure.
    marks.add(key)
    trackEvent(category, action, label, value)
  }

  reward(stage: RewardFlowStage, placement: string, elapsedMs?: number) {
    if (!this.started || PLACEMENT_NAMES.indexOf(placement) < 0) return
    this.interaction('ad_flow', stage, placement, elapsedMs === undefined ? undefined : seconds(elapsedMs))
  }

  rewardRejected(reason: RewardRejectReason, placement: string) {
    if (!this.started || PLACEMENT_NAMES.indexOf(placement) < 0) return
    this.interaction('ad_flow', `reject_${reason}`, placement)
  }

  purchase(stage: PurchaseFlowStage, source: string, elapsedMs?: number) {
    if (!this.started) return
    const label = UI_SOURCES.indexOf(source as UiFunnelSource) >= 0 ? source : 'other'
    this.interaction('iap_flow', stage, label, elapsedMs === undefined ? undefined : seconds(elapsedMs))
  }

  background() {
    if (!this.started || this.hidden) return
    this.checkpoint()
    this.flushPage()
    trackEvent('flow', 'background', this.context(), seconds(this.segmentMs))
    this.segmentMs = 0
    this.hidden = true
    this.hiddenAt = this.lastAt
  }

  foreground() {
    if (!this.started || !this.hidden) return
    const now = this.clock()
    trackEvent('flow', 'foreground', this.context(), seconds(now - this.hiddenAt))
    this.hidden = false
    this.lastAt = now
  }

  pageHide() {
    if (!this.started || this.sessionMarks.has('page_leave')) return
    this.checkpoint()
    this.flushPage()
    this.sessionMarks.add('page_leave')
    trackEvent('flow', 'page_leave', this.context(), seconds(this.activeMs))
    this.segmentMs = 0
    this.hidden = true
    this.hiddenAt = this.lastAt
  }

  pageShow() {
    this.sessionMarks.delete('page_leave')
    this.foreground()
  }
}
