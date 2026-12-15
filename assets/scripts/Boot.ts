import {
  _decorator, Component, Game, ResolutionPolicy, director, game, screen, sys, view,
} from 'cc'
import {
  boomFirepower, boomSupply, coinSupport, disabledAds, disasterAid, endlessRevive, escapeSupply,
  hasGrantedAdReward, loadRewardedAds, mechaTrial, newAdRewardRequest, persistAdReward,
  rogueFireSupply, rogueFreeUpgrade, rogueGodUnlock, rogueRevive, stormTrial,
  type AdPlacement, type AdRewardRequest, type DurableAdState, type RewardedAds,
} from './Ads'
import {
  GameFunnel, trackAd, trackAdFreeClaim, trackAssetsError, trackAssetsLoaded, trackEndlessFinish, trackEndlessStageClear,
  trackClearTime, trackIap, trackLevelClear, trackLevelStart, trackLevelTimeup, trackMechaSkinToggle, trackNeedleExposed, trackPage, trackSkillBuy, trackStormVacuumToggle,
} from './Analytics'
import {
  AD_FREE_PRODUCT, H5IapClient, MECHA_SKIN_PRODUCT, STORM_VACUUM_PRODUCT, type IapPayOutcome, type IapProduct,
} from './Iap'
import {
  BOOM_CFG, CAMERA_CFG, DISASTER_DATA, ENDLESS_CFG, HAY_CFG, LEVELS, SCENES, SKILL_TREE, TOOLS,
} from './game/config'
import { EndlessRun, type GuideCardView } from './game/modes'
import {
  LEGACY_LEADERBOARD_KEY, ProfileStore, recordModeOf, RunTracker, TITLE_BY_ID, type ClearOutcome,
} from './game/profile'
import { RelicStore } from './game/relics'
import { RogueBuild, ROGUE_FIRE_MAX_TIER, ROGUE_REVIVE_SEC, ROGUE_TICKETS_ON_WEAPONS, ROGUE_WEAPON_BY_ID, type RogueWeaponId } from './game/rogue_cards'
import { ROGUE_AFFIX_META, RogueTowerRun, type RogueTowerRunSnapshot } from './game/rogue_tower'
import { GameSession } from './game/session'
import { dailyDateKey, dailySpec } from './game/storm_season'
import { tapTapMonsterToast } from './game/taptap_monster'
import type { PlayerInput } from './game/systems'
import { Sfx, type SfxName } from './Sfx'
import { DomUi, type GameSettings, type UiPage, type WorldProjectedTag } from './ui/DomUi'
import { getMiniDom, useMiniDom } from './ui/dom-env'
import { MiniDomLayer } from './ui/MiniDomLayer'
import { IAP_ENABLED, IS_DOUYIN, MIN_SPLASH_MS, TAPTAP_RULES } from './platform'
import { DouyinRankService, type DouyinRankBoardId, type DouyinRankRelation } from './DouyinRank'
import { SidebarGift } from './Sidebar'
import { runAutoTest } from './dev/AutoTest'
import { World } from './World'

const SETTINGS_KEY = 'needle-haystack.v2.settings'
const SAVE_PREFIX = 'needle-haystack.v2.save.'
const ENDLESS_KEY = 'needle-haystack.v2.endless'
const ENDLESS_STAGE_KEY = 'needle-haystack.v2.endless.stage'
const ROGUE_KEY = 'needle-haystack.v2.rogue'
const AD_LEDGER_KEY = 'needle-haystack.v2.adledger'

const SAVABLE_LEVELS = [
  'barn_test', 'barn_main', 'barn_boom',
  'treasure_main', 'treasure_boom', 'daily_challenge',
  'farm_main', 'farm_boom',
  'escape_field', 'siege_classic', 'siege_boom',
  'disaster_v1', 'straw_monster',
]

interface FloatingShout {
  id: number
  x: number
  y: number
  z: number
  text: string
  red: boolean
  age: number
}

const freshSeed = () => (Math.floor(Math.random() * 0x100000000) >>> 0) || 20261028

const DEFAULT_SETTINGS: GameSettings = {
  sound: true,
  tutorial: true,
  compactHud: false,
  invertY: false,
  sensitivity: 5,
  cameraDistance: CAMERA_CFG.pullback,
  layout: 'auto',
  renderMode: 'standard',
  mechaSkin: true,
  stormVacuum: true,
}

@_decorator.ccclass('NeedleGame')
export class Boot extends Component {
  private world!: World
  private sfx!: Sfx
  private domUi!: DomUi
  // Local "my records" + titles (replaces the old local leaderboard; 233 H5 has no cloud ranking).
  private readonly profile = new ProfileStore({
    getItem: key => sys.localStorage.getItem(key),
    setItem: (key, value) => sys.localStorage.setItem(key, value),
  })
  private readonly relics = new RelicStore({
    getItem: key => sys.localStorage.getItem(key),
    setItem: (key, value) => sys.localStorage.setItem(key, value),
  })
  private readonly runTracker = new RunTracker(this.profile)
  private profileNextSaveAt = 0
  private profileSaveFails = 0
  private lastClear: (ClearOutcome & { runId: string }) | null = null
  private readonly pendingTitles: string[] = []
  private nextTitleToastAt = 0
  private readonly funnel = new GameFunnel()
  private iapFlowAttempt = 0
  private iapFlowStartedAt = 0
  private iapFlowSource: UiPage = 'home'
  private readonly iapFlowResults = new Set<string>()
  private readonly iapFlowOrderContext = new Map<string, { startedAt: number; source: UiPage }>()

  private ads: RewardedAds = disabledAds
  private activeReward: AdRewardRequest | null = null
  private adLedger: DurableAdState = {}
  private readonly iap = new H5IapClient(sys.localStorage, outcome => this.onIapChange(outcome))
  private iapPending = false
  private iapNotice = ''
  private iapNoticeUid = ''
  private iapAuthRefreshQueued = false
  private paidAwaitingAccount: IapPayOutcome | null = null

  private settings: GameSettings = { ...DEFAULT_SETTINGS }
  private readonly saves: Record<string, any> = {}
  private endlessSave: any | null = null
  private rogueSave: any | null = null

  private run: GameSession | null = null
  private endlessRun: EndlessRun | null = null
  private rogueRun: RogueTowerRun | null = null
  /** 海草塔：宝箱开出神装弹框当前展示的神装，以及关闭弹框后回到的页面。 */
  private rogueGodFocus: RogueWeaponId | null = null
  private rogueDropReturn: UiPage = 'playing'
  private nextRogueOfferCheck = 0
  /** A-08：海草塔视频当场失败后，到这个时间（this.time）前按「视频不可用」处理（LUA/app/RogueFlow.lua:80-81）。 */
  private rogueAdDownUntil = 0
  private rogueAdEndedAt = -1e9
  /** A-18：海草塔放针后先展示 1.6 秒再结转（LUA/app/RogueFlow.lua:377-383）。 */
  private rogueCelebrateFor: GameSession | null = null
  private rogueCelebrateLeft = 0

  private page: UiPage = 'loading'
  private overlayReturn: UiPage = 'playing'
  private restartTarget: { levelId: string; backTo: UiPage; endless?: boolean } | null = null

  private time = 0
  private hidden = false
  private notice = ''
  private toastText = ''
  private toastUntil = 0
  private shownStraws = 0
  private nextCountRefresh = 0
  private shoutSeq = 1
  private readonly shouts: FloatingShout[] = []

  // Input state
  private readonly keys = new Set<string>()
  private pcAutoFire = false
  private mouseLeft = false
  private mouseRight = false
  private mobileSimMouseDown = false
  private lastTouchTs = 0
  private lastMouseX = 0
  private lastMouseY = 0
  private lookDeltaX = 0
  private lookDeltaY = 0
  private pressedJump = false
  private pressedFire = false
  private pressedInteract = false
  private pressedCannon = false
  private pressedPlasma = false

  private cleanupDomListeners: (() => void) | null = null
  /** 小游戏（无 DOM）时把 DomUi 画到 Cocos 上的图层。 */
  private miniLayer: MiniDomLayer | null = null
  /** 抖音首页侧边栏复访礼包（必接能力）。 */
  private sidebar: SidebarGift | null = null
  /** 抖音小游戏原生排行榜（全服榜 / 好友榜）。 */
  private douyinRank: DouyinRankService | null = null

  start() {
    this.funnel.start(sys.localStorage)
    this.fitScreen()
    this.loadPersistentState()

    this.world = new World(this.node)
    this.sfx = new Sfx(this.node)
    this.applySettingsToRuntime()

    this.domUi = new DomUi({
      onStartBoom: () => this.startBoomQuick(),
      onStartClassicScenes: () => {
        this.domUi.setSceneMode('classic')
        this.changePage('scenes', '')
      },
      onStartBoomScenes: () => {
        this.domUi.setSceneMode('boom')
        this.changePage('scenes', '')
      },
      onStartEndless: fresh => this.startEndless(fresh),
      onStartTutorial: () => this.startTutorial(),
      onSelectScene: (sceneId, mode, fresh) => this.selectScene(sceneId, mode, fresh),
      onCloseScenes: () => this.changePage('home', ''),

      onOpenLeaderboard: () => this.changePage('leaderboard', ''),
      onOpenSaves: () => this.changePage('saves', ''),
      onDeleteSave: slotKey => this.deleteSaveSlot(slotKey),
      onEquipTitle: id => {
        if (this.profile.equip(id)) this.saveProfile()
        this.domUi.invalidate()
      },
      onMarkTitlesSeen: ids => {
        this.profile.markSeen(ids)
        this.saveProfile()
      },
      onStartRecordMode: modeId => this.startRecordMode(modeId),

      onFinishIntro: () => {
        if (this.run?.guide) {
          this.run.guide.finishIntro()
          this.run.wantSave = true
          this.saveCurrent()
        }
        this.changePage('playing', '')
      },
      onPause: () => this.pauseGame(),
      onResume: () => this.resumeGame(),
      onReturnEntrance: () => {
        if (!this.run) return
        // 抖音版分钟救灾：只有卡住时才回到外圈安全点（LUA game/session.lua:600-603）。
        const p = this.run.player
        if (TAPTAP_RULES && this.run.disaster && !p.blocked(p.x, p.y, p.z)) {
          this.showToast('没有卡住：救灾挑战只在卡住时返回安全点')
          this.changePage('playing', '')
          return
        }
        this.run.player.returnToEntrance()
        this.run.wantSave = true
        this.saveCurrent()
        this.showToast('已返回安全点')
        this.changePage('playing', '')
      },
      onAskRestart: (levelId, backTo) => {
        const isEndless = levelId === 'endless' || Boolean(this.endlessRun && this.run?.adSource === this.endlessRun && backTo !== 'home')
        this.restartTarget = { levelId, backTo, endless: isEndless }
        this.changePage('confirm', '')
      },
      onConfirmRestart: () => {
        const target = this.restartTarget
        this.restartTarget = null
        if (!target) return
        this.funnel.leaveRun('restart')
        if (target.endless || target.levelId === 'endless') {
          this.startEndless(true)
        } else {
          this.enterLevel(target.levelId, true)
        }
      },
      onCancelRestart: () => {
        const back = this.restartTarget?.backTo || 'home'
        this.restartTarget = null
        this.changePage(back, '')
      },
      onBackToHome: () => this.backToHome(),

      onOpenShop: () => this.openShop(),
      onCloseShop: () => this.closeShop(),
      onBuyOrEquipSkill: id => this.buyOrEquipSkill(id),
      onEquipSlot: toolId => {
        if (!this.run) return
        if (this.run.equip(toolId)) {
          this.saveCurrent()
          this.domUi.invalidate()
        }
      },
      onFirePlasma: () => {
        this.pressedPlasma = true
      },

      onOpenBonusModal: () => this.openBonusModal(),
      onCloseOverlay: () => this.changePage(this.overlayReturn, ''),
      onWatchCoinSupport: () => { void this.watchCoinSupport() },
      onWatchBoomStep: () => { void this.watchBoomOrEscapeStep() },
      onWatchFirepower: buffId => { void this.watchFirepower(buffId) },
      onWatchEndlessRevive: () => { void this.watchEndlessRevive() },
      onWatchDisasterAid: offerId => { void this.watchDisasterAid(offerId) },
      onWatchMechaTrial: () => { void this.watchMechaTrial() },
      onWatchStormTrial: () => { void this.watchStormTrial() },
      onOpenAdWeapon: () => { this.openAdWeapon('', false) },
      onCloseAdWeapon: () => this.closeAdWeapon(),
      onWatchAdWeapon: offerId => { void this.watchAdWeapon(offerId) },
      onGuideToMode: mode => this.guideToMode(mode),
      onEndlessRestart: () => this.restartEndlessRun(),
      onCancelAdWait: () => this.cancelActiveAd(),
      onBuyAdFree: () => { void this.buyAdFreePass() },
      onBuyMechaSkin: () => { void this.buyMechaSkin() },
      onBuyStormVacuum: () => { void this.buyStormVacuum() },
      onToggleMechaSkin: enabled => this.toggleMechaSkin(enabled),
      onToggleStormVacuum: enabled => this.toggleStormVacuum(enabled),
      onRetryIapInit: () => { void this.refreshIap(true) },
      onCloseAdFreeDialog: () => this.closeAdFreeDialog(),

      onEndlessBeginStage: () => {
        if (!this.endlessRun) return
        this.endlessRun.begin()
        if (this.run) this.run.wantSave = true
        this.saveEndless()
        this.changePage('playing', '')
      },
      onEndlessNextStage: () => this.advanceEndlessStage(),
      onEndlessRetryPractice: () => this.retryEndlessPractice(),
      onEndlessFinish: () => this.finishEndlessRun(),
      onStartRogueTower: fresh => this.startRogueTower(fresh),
      onSwitchRogueWeapon: id => this.switchRogueWeapon(id),
      onOpenRoguePanel: () => this.openRoguePanel(),
      onCloseRoguePanel: () => this.closeRoguePanel(),
      onBuyRogueUpgrade: key => this.buyRogueUpgrade(key),
      onBuyRogueFireTier: () => this.buyRogueFireTier(),
      onWatchRogueFireSupply: () => { void this.watchRogueFireSupply() },
      onWatchRogueGodUnlock: id => { void this.watchRogueGodUnlock(id as RogueWeaponId) },
      onWatchRogueFreeUpgrade: () => { void this.watchRogueFreeUpgrade() },
      onOpenRogueGodOffer: id => this.openRogueGodOffer(id as RogueWeaponId),
      onCloseRogueGodOffer: () => this.closeRogueGodOffer(),
      onWatchRogueRevive: () => { void this.watchRogueRevive() },
      onFinishRogueRun: () => this.finishRogueRun(),
      onContinuePostClear: () => {
        if (!this.run) return
        this.run.continueAfterClear()
        this.run.wantSave = true
        this.saveCurrent()
        this.changePage('playing', '')
      },

      onChangeSettings: patch => {
        this.settings = { ...this.settings, ...patch }
        this.persistSettings()
        this.applySettingsToRuntime()
        this.domUi.invalidate()
      },
      onUiClickSfx: () => this.sfx.play('ui'),
      onSidebarGo: () => this.sidebar?.go(msg => {
        this.notice = msg
        this.domUi.invalidate()
      }),
      onSidebarClaim: () => {
        const n = this.sidebar?.claim() || 0
        this.notice = n > 0 ? `侧边栏礼包已领取：下一局开局 +${n} 金币` : '请从抖音首页侧边栏进入游戏后再领取'
        this.domUi.invalidate()
      },
      onOpenDouyinRank: (boardId: DouyinRankBoardId, relation: DouyinRankRelation) => {
        this.douyinRank?.openBoard(boardId, relation, this.profile.data)
      },
    })
    if (IS_DOUYIN) {
      this.sidebar = new SidebarGift(sys.localStorage, () => this.domUi?.invalidate())
      this.sidebar.init()
      this.douyinRank = new DouyinRankService(sys.localStorage, () => this.domUi?.invalidate())
      this.douyinRank.init()
      this.douyinRank.syncProfile(this.profile.data)
    }
    if (useMiniDom) {
      const mini = getMiniDom()
      if (mini) {
        this.miniLayer = new MiniDomLayer(mini, () => {
          const tp = this.domUi?.touchPad
          return tp ? { canvas: tp.canvas, active: tp.active, drawVersion: tp.drawVersion } : null
        })
      }
    }

    this.bindDomEvents()
    view?.on?.('canvas-resize', this.onEngineCanvasResize, this)
    // 仅 DOUYIN_AUTOTEST=1 构建的测试包会设置这个全局开关
    if ((globalThis as any).__DY_AUTOTEST__) void runAutoTest(this)
    game.on(Game.EVENT_HIDE, this.onHide, this)
    game.on(Game.EVENT_SHOW, this.onShow, this)

    this.refreshAds()
    void this.refreshIap()
    void this.loadAssets()
  }

  onDestroy() {
    this.funnel.pageHide()
    this.activeReward = null
    this.ads.cancel?.()
    view?.off?.('canvas-resize', this.onEngineCanvasResize, this)
    game.off(Game.EVENT_HIDE, this.onHide, this)
    game.off(Game.EVENT_SHOW, this.onShow, this)
    this.cleanupDomListeners?.()
    this.sfx?.stopAll()
    this.world?.dispose()
    this.domUi?.dispose()
    this.miniLayer?.dispose()
    this.miniLayer = null
  }

  lateUpdate() {
    this.miniLayer?.sync()
  }

  private inFitScreen = false

  private onEngineCanvasResize() {
    this.fitScreen()
  }

  private fitScreen() {
    if (this.inFitScreen) return
    const ws = screen.windowSize
    if (!ws || !ws.width || !ws.height) return
    this.inFitScreen = true
    try {
      const dpr = Math.max(1, screen.devicePixelRatio || (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1)
      const lowMode = this.settings.renderMode === 'low' || this.autoLowQuality
      const renderScale = lowMode
        ? (dpr > 1.05 ? Math.min(0.65, 1.0 / dpr) : 0.75)
        : Math.min(1, 2.0 / dpr)

      const { width, height } = ws
      const policy = width * 540 >= height * 960 ? ResolutionPolicy.FIXED_HEIGHT : ResolutionPolicy.FIXED_WIDTH
      view.setDesignResolutionSize(960, 540, policy)

      // Cocos 3.8.8 commented out screen.resolutionScale and Forward/Builtin pipelines without PostProcess
      // render directly to camera.window.framebuffer at swapchain size. Resize director.root (mainWindow +
      // swapchain + Camera) after setDesignResolutionSize while keeping GameCanvas CSS stretched to 100%.
      const renderW = Math.max(2, Math.round(width * renderScale))
      const renderH = Math.max(2, Math.round(height * renderScale))
      const canvas = (game as { canvas?: HTMLCanvasElement | null }).canvas
      const root = director?.root as {
        resize?: (w: number, h: number) => void
        mainWindow?: { width: number; height: number }
        pipeline?: { shadingScale?: number }
      } | null
      if (
        root?.resize &&
        (root.mainWindow?.width !== renderW ||
          root.mainWindow?.height !== renderH ||
          (canvas && (canvas.width !== renderW || canvas.height !== renderH)))
      ) {
        root.resize(renderW, renderH)
      }
      if (root?.pipeline && typeof root.pipeline.shadingScale === 'number' && root.pipeline.shadingScale !== 1) {
        root.pipeline.shadingScale = 1
      }
      if (canvas) {
        if (canvas.width !== renderW) canvas.width = renderW
        if (canvas.height !== renderH) canvas.height = renderH
        if (canvas.style) {
          canvas.style.width = '100%'
          canvas.style.height = '100%'
        }
      }
    } finally {
      this.inFitScreen = false
    }
  }

  private isMobileLayout(): boolean {
    if (this.settings.layout === 'mobile') return true
    if (this.settings.layout === 'pc') return false
    if (sys.isMobile || sys.platform === sys.Platform.WECHAT_GAME || sys.platform === sys.Platform.BYTEDANCE_MINI_GAME) {
      return true
    }
    if (typeof window !== 'undefined') {
      if (window.matchMedia?.('(pointer: coarse)')?.matches) return true
      if (Math.min(window.innerWidth || 852, window.innerHeight || 393) <= 500) return true
    }
    return false
  }

  private autoLowQuality = false
  private slowFrameAcc = 0
  private slowFrameCount = 0
  private lastAutoSaveAt = -10
  private wantSaveSince = -1
  private autoSaveFailCount = 0
  // Run whose clear (leaderboard/analytics/save) was already recorded; guards the result self-heal.
  private resultHandledFor: GameSession | null = null
  private readonly loggedFrameErrors = new Set<string>()
  private autoSaveRetryAt = -1
  private readonly emptyWorldTags: WorldProjectedTag[] = []

  private resetAutoSaveState() {
    this.wantSaveSince = -1
    this.autoSaveFailCount = 0
    this.autoSaveRetryAt = -1
  }

  private applySettingsToRuntime() {
    if (this.settings.renderMode === 'low') this.autoLowQuality = false
    if (this.world) {
      this.world.cameraDist = this.settings.cameraDistance
      this.world.lowQuality = this.settings.renderMode === 'low' || this.autoLowQuality
    }
    this.fitScreen()
    if (this.sfx) this.sfx.muted = !this.settings.sound
    if (this.run?.tutorial) this.run.tutorial.enabled = this.settings.tutorial
  }

  private loadPersistentState() {
    try {
      const rawSettings = sys.localStorage.getItem(SETTINGS_KEY)
      if (rawSettings) {
        const parsed = JSON.parse(rawSettings)
        this.settings = { ...DEFAULT_SETTINGS, ...parsed }
      }
    } catch {
      // ignore corrupted settings
    }

    try {
      const rawLedger = sys.localStorage.getItem(AD_LEDGER_KEY)
      if (rawLedger) this.adLedger = JSON.parse(rawLedger) || {}
    } catch {
      this.adLedger = {}
    }

    for (const id of SAVABLE_LEVELS) {
      try {
        const raw = sys.localStorage.getItem(SAVE_PREFIX + id)
        if (raw) this.saves[id] = JSON.parse(raw)
      } catch {
        // ignore corrupted level save
      }
    }

    try {
      const rawEndless = sys.localStorage.getItem(ENDLESS_KEY)
      if (rawEndless) this.endlessSave = JSON.parse(rawEndless)
    } catch {
      this.endlessSave = null
    }

    try {
      const rawRogue = sys.localStorage.getItem(ROGUE_KEY)
      if (rawRogue) this.rogueSave = JSON.parse(rawRogue)
    } catch {
      this.rogueSave = null
    }

    // A-09：「教程已通关」是设置里的持久标记（LUA/app/Game.lua:1788）；老玩家按教程存档补记一次，之后重玩教程不会退回。
    if (TAPTAP_RULES && !this.settings.tutorialCleared) {
      const tut = this.saves.barn_test
      if (tut && (tut.needle?.state === 'placed' || tut.state === 'result')) this.markTutorialCleared()
    }

    this.initProfile()
  }

  /** Reload the profile, import the old leaderboard/cleared saves once, and count today as a play day. */
  private initProfile() {
    try {
      this.profile.data = this.profile.load()
      let legacy: any = null
      try {
        const raw = sys.localStorage.getItem(LEGACY_LEADERBOARD_KEY)
        if (raw) legacy = JSON.parse(raw)
      } catch {
        legacy = null
      }
      const granted = this.profile.migrate(legacy, this.saves)
      this.profile.markDay()
      this.announceTitles([...granted, ...this.profile.checkTitles()])
      this.saveProfile()
    } catch (err) {
      console.error('[HayGame] profile init', err)
    }
  }

  /**
   * Profile writes are small and independent of level saves: at most every 30 s while playing,
   * right away on clears/unlocks/equip/hide, and backed off (10 s -> 120 s) while storage fails.
   */
  private saveProfile(): boolean {
    const ok = this.profile.save()
    if (ok) {
      this.profileSaveFails = 0
      this.profileNextSaveAt = this.time + 30
    } else {
      this.profileSaveFails = Math.min(5, this.profileSaveFails + 1)
      this.profileNextSaveAt = this.time + Math.min(120, 10 * Math.pow(2, this.profileSaveFails - 1))
    }
    return ok
  }

  private announceTitles(ids: string[]) {
    for (const id of ids) if (TITLE_BY_ID[id] && !this.pendingTitles.includes(id)) this.pendingTitles.push(id)
    if (ids.length && this.profileSaveFails === 0) this.profileNextSaveAt = Math.min(this.profileNextSaveAt, this.time + 1)
  }

  /** Show queued title unlocks one by one (never on the loading screen). */
  private flushTitleToasts() {
    if (!this.pendingTitles.length || !this.domUi || this.page === 'loading' || this.page === 'error') return
    if (this.time < this.nextTitleToastAt) return
    if (this.pendingTitles.length > 4) {
      const rest = this.pendingTitles.splice(0)
      const first = TITLE_BY_ID[rest[0]]
      if (first) this.domUi.pushTitleToast?.(first.name, first.rarity, `等 ${rest.length} 个称号`, first.icon)
    } else {
      const def = TITLE_BY_ID[this.pendingTitles.shift() as string]
      if (def) this.domUi.pushTitleToast?.(def.name, def.rarity, '', def.icon)
    }
    this.nextTitleToastAt = this.time + 1.1
  }

  private startRecordMode(modeId: string) {
    if (modeId === 'endless') this.startEndless(false)
    else if (modeId === 'barn_test') this.startTutorial()
    else if (LEVELS[modeId]) this.enterLevel(modeId, false)
  }

  private recordProfileClear(run: GameSession) {
    const mode = recordModeOf(run.levelId)
    const suc = run.stats.success
    if (!mode || !suc) return
    let sec = suc.playTime
    if (run.siege) sec = suc.searchTime ?? suc.playTime
    if (run.disaster?.result) sec = run.disaster.result.ticks / DISASTER_DATA.hz
    const now = new Date()
    const pickedAt = run.stats.needlePickedAt
    const out = this.profile.recordClear({
      mode,
      runId: run.runId,
      ms: Math.round(sec * 1000),
      at: now.getTime(),
      hour: now.getHours(),
      needle: run.needle.state === 'placed',
      clearedPct: suc.clearedPercent,
      quickReturnSec: !run.escape && !run.disaster && typeof pickedAt === 'number' ? suc.playTime - pickedAt : null,
      intercepted: run.siege ? run.siege.intercepted : undefined,
      failures: run.disaster?.result ? run.disaster.result.failures : undefined,
      interrupts: run.monster ? this.runTracker.interrupts : undefined,
      aided: run.chestBonus.count > 0,
      dailyDateKey: run.daily?.dateKey,
    })
    trackClearTime(run.levelId, sec, run.chestBonus.count > 0)
    if (out.recorded) this.lastClear = { ...out, runId: run.runId }
    this.announceTitles(out.titles)
    this.saveProfile()
    if (out.recorded) this.douyinRank?.submitModeClear(mode, Math.round(sec * 1000), run.daily?.dateKey)
  }

  private recordProfileEndless() {
    const er = this.endlessRun
    if (!er) return
    const r = er.result()
    const out = this.profile.recordEndless(er.runId, r.cleared, r.ms, er.reviveUsed, er.ranks())
    if (out.recorded) this.lastClear = { ...out, runId: er.runId }
    this.announceTitles(out.titles)
    this.saveProfile()
    if (out.recorded && er.ranks() && r.cleared > 0) this.douyinRank?.submitEndless(r.cleared, r.ms)
  }

  private persistSettings() {
    try {
      sys.localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
    } catch {
      // ignore storage quota errors
    }
  }

  /** 抖音版：记下「教程已通关」（LUA/app/Game.lua:1788 settings_.tutorialCleared）。 */
  private markTutorialCleared() {
    if (this.settings.tutorialCleared) return
    this.settings = { ...this.settings, tutorialCleared: true }
    this.persistSettings()
  }

  private hasAdFreePass(): boolean {
    // B-02：没开内购的平台（抖音）显式兜底，「免广告直接领」分支永远走不到
    return IAP_ENABLED && !this.iapAuthRefreshQueued && this.iap.hasAdFreePass
  }

  private hasMechaSkin(): boolean {
    return !this.iapAuthRefreshQueued && this.iap.hasMechaSkin
  }

  private hasStormVacuum(): boolean {
    return !this.iapAuthRefreshQueued && this.iap.hasStormVacuum
  }

  private isMechaSkinEnabled(): boolean {
    return this.hasMechaSkin() && (this.settings.mechaSkin ?? true)
  }

  private isStormVacuumEnabled(): boolean {
    return this.hasStormVacuum() && (this.settings.stormVacuum ?? true)
  }

  private syncRunMecha(autoEquipOnUnlock = false) {
    if (!this.run) return
    this.run.syncPermanentMecha(this.isMechaSkinEnabled(), autoEquipOnUnlock)
  }

  private syncRunStorm(autoEquipOnUnlock = false) {
    if (!this.run) return
    this.run.syncPermanentStorm(this.isStormVacuumEnabled(), autoEquipOnUnlock)
  }

  private toggleMechaSkin(enabled: boolean) {
    this.settings = { ...this.settings, mechaSkin: enabled }
    this.persistSettings()
    trackMechaSkinToggle(enabled)
    this.syncRunMecha(enabled)
    this.saveCurrent()
    this.showToast(enabled ? '已切换为「超载蓝焰 · 焚烧器」' : '已切换为原版焚烧器外观', 2.5)
    this.domUi?.invalidate()
  }

  private toggleStormVacuum(enabled: boolean) {
    this.settings = { ...this.settings, stormVacuum: enabled }
    this.persistSettings()
    trackStormVacuumToggle(enabled)
    this.syncRunStorm(enabled)
    this.saveCurrent()
    this.showToast(enabled ? '已启用「飓风吸草器 · 烈焰龙卷」开局特权' : '已关闭「飓风吸草器」开局自动配发', 2.5)
    this.domUi?.invalidate()
  }

  private async refreshIap(showFeedback = false, forceLogin = false) {
    this.iapAuthRefreshQueued = false
    if (!IAP_ENABLED) return 'unavailable' as const
    const status = await this.iap.ensureReady(forceLogin || showFeedback)
    if (!this.isValid) return
    this.syncRunMecha(false)
    this.syncRunStorm(false)
    if (status !== 'ready' && this.paidAwaitingAccount) this.showIapOutcome(this.paidAwaitingAccount)
    if (showFeedback && !this.paidAwaitingAccount) {
      if (status === 'ready') {
        this.iapNotice = this.hasAdFreePass()
          ? '当前账号的永久免广告卡（含超载蓝焰与飓风吸草器）已开通。'
          : this.hasMechaSkin() && this.hasStormVacuum()
          ? `当前账号已解锁两把超级武器，也可随时开通 ${AD_FREE_PRODUCT.priceText} 永久免广告卡。`
          : this.hasMechaSkin()
          ? `当前账号已解锁「超载蓝焰」，也可随时开通 ${AD_FREE_PRODUCT.priceText} 永久免广告卡。`
          : this.hasStormVacuum()
          ? `当前账号已解锁「飓风吸草器」，也可随时开通 ${AD_FREE_PRODUCT.priceText} 永久免广告卡。`
          : '233 支付环境已就绪，可正常购买。'
      }
      else if (status === 'login_failed') this.iapNotice = '233 账号登录失败，请重新打开游戏后再试。'
      else this.iapNotice = '当前环境暂不支持购买，请在 233 乐园 App 内使用。'
    }
    this.domUi?.invalidate()
    return status
  }

  private onIapChange(outcome?: IapPayOutcome) {
    if (outcome) this.recordIapOutcome(outcome)
    if (!this.isValid) return
    if (this.iapNoticeUid !== this.iap.uid) {
      this.clearIapFeedback()
      this.iapNoticeUid = this.iap.uid
    }
    this.syncRunMecha(false)
    this.syncRunStorm(false)
    if (this.paidAwaitingAccount && this.iap.readyStatus === 'ready') {
      const paid = this.paidAwaitingAccount
      this.paidAwaitingAccount = null
      const ownedNow =
        paid.productCode === MECHA_SKIN_PRODUCT.productCode
          ? this.hasMechaSkin()
          : paid.productCode === STORM_VACUUM_PRODUCT.productCode
          ? this.hasStormVacuum()
          : this.hasAdFreePass()
      if (paid.uid === this.iap.uid && ownedNow) this.showIapOutcome(paid)
    }
    if (outcome && !this.iapAuthRefreshQueued &&
      (outcome.uid === this.iap.uid || (outcome.kind === 'success' && !this.iap.uid))) this.showIapOutcome(outcome)
    this.domUi?.invalidate()
  }

  private clearIapFeedback() {
    if (this.notice === this.iapNotice) this.notice = ''
    if (
      this.toastText === '永久免广告卡已开通，所有激励奖励免看直接领！' ||
      this.toastText === '永久免广告卡已开通，并获赠「超载蓝焰」与「飓风吸草器」两把超级武器！' ||
      this.toastText === '「超载蓝焰 · 焚烧器」已永久解锁并装备！' ||
      this.toastText === '「飓风吸草器 · 烈焰龙卷」已永久解锁并装备！' ||
      this.toastText === '支付已成功，账号同步暂未完成，请重试连接。'
    ) {
      this.toastUntil = 0
    }
    this.iapNotice = ''
  }

  private showIapOutcome(outcome: IapPayOutcome) {
    this.recordIapOutcome(outcome)
    if (outcome.kind !== 'success' && this.paidAwaitingAccount && !this.iap.uid) {
      this.showIapOutcome(this.paidAwaitingAccount)
      return
    }
    if (outcome.kind === 'success' && !this.iap.uid) {
      this.paidAwaitingAccount = outcome
      this.iapNotice = '支付已成功，权益已保存在本设备，账号同步暂未完成。请点「重试连接」或重新进入游戏查看已开通权益，无需再次购买。'
      this.notice = this.iapNotice
      this.showToast('支付已成功，账号同步暂未完成，请重试连接。', 6)
      this.domUi?.invalidate()
      return
    }
    if (outcome.uid && outcome.uid !== this.iap.uid) return
    this.iapNotice = outcome.message
    this.notice = outcome.message
    if (outcome.kind === 'success') {
      this.paidAwaitingAccount = null
      let changedSettings = false
      if (this.settings.mechaSkin === false && outcome.productCode !== STORM_VACUUM_PRODUCT.productCode) {
        this.settings = { ...this.settings, mechaSkin: true }
        changedSettings = true
      }
      if (this.settings.stormVacuum === false && outcome.productCode !== MECHA_SKIN_PRODUCT.productCode) {
        this.settings = { ...this.settings, stormVacuum: true }
        changedSettings = true
      }
      if (changedSettings) this.persistSettings()
      if (outcome.productCode === STORM_VACUUM_PRODUCT.productCode) {
        this.syncRunStorm(true)
      } else if (outcome.productCode === MECHA_SKIN_PRODUCT.productCode) {
        this.syncRunMecha(true)
      } else {
        this.syncRunStorm(false)
        this.syncRunMecha(true)
      }
      this.saveCurrent()
      this.sfx?.play('confirm')
      const toast =
        outcome.productCode === MECHA_SKIN_PRODUCT.productCode
          ? '「超载蓝焰 · 焚烧器」已永久解锁并装备！'
          : outcome.productCode === STORM_VACUUM_PRODUCT.productCode
          ? '「飓风吸草器 · 烈焰龙卷」已永久解锁并装备！'
          : '永久免广告卡已开通，并获赠「超载蓝焰」与「飓风吸草器」两把超级武器！'
      this.showToast(toast, 4.0)
    }
    this.domUi?.invalidate()
  }

  private closeAdFreeDialog() {
    if (!this.iapPending && this.iap.recovery === 'none' && !this.paidAwaitingAccount) {
      this.clearIapFeedback()
      this.domUi?.invalidate()
    }
  }

  private async buyAdFreePass() {
    await this.buyIapProduct(AD_FREE_PRODUCT)
  }

  private async buyMechaSkin() {
    await this.buyIapProduct(MECHA_SKIN_PRODUCT)
  }

  private async buyStormVacuum() {
    await this.buyIapProduct(STORM_VACUUM_PRODUCT)
  }

  private async buyIapProduct(product: IapProduct) {
    if (this.iapPending || this.activeReward) {
      this.funnel.purchase('busy', this.page)
      return
    }

    this.iapFlowAttempt++
    this.iapFlowStartedAt = Date.now()
    this.iapFlowSource = this.page
    this.funnel.purchase('attempt', this.iapFlowSource)
    this.iapPending = true
    this.iapNotice = ''
    this.notice = ''
    this.clearInputs()
    this.domUi?.invalidate()
    trackIap('request', product.productCode, product.price)

    try {
      const outcome = await this.iap.purchase(product)
      this.recordIapOutcome(outcome)
      // Do not lose a host account switch that happened while the native panel was open.
      if (this.iapAuthRefreshQueued) await this.refreshIap(false, true)
      if (!this.isValid) return
      this.showIapOutcome(outcome)
    } finally {
      this.iapPending = false
      if (this.isValid) this.domUi?.invalidate()
    }
  }

  private recordIapOutcome(outcome: IapPayOutcome) {
    // Order IDs remain in memory for deduplication only; they are never sent to analytics.
    const key = `${outcome.cpOrderId || `attempt_${this.iapFlowAttempt}`}:${outcome.kind}`
    if (this.iapFlowResults.has(key)) return
    if (this.iapFlowResults.size >= 64) this.iapFlowResults.delete(this.iapFlowResults.values().next().value!)
    this.iapFlowResults.add(key)
    let context = { startedAt: this.iapFlowStartedAt, source: this.iapFlowSource }
    if (outcome.cpOrderId) {
      const original = this.iapFlowOrderContext.get(outcome.cpOrderId)
      if (original) context = original
      else {
        if (this.iapFlowOrderContext.size >= 64) this.iapFlowOrderContext.delete(this.iapFlowOrderContext.keys().next().value!)
        this.iapFlowOrderContext.set(outcome.cpOrderId, context)
      }
    }
    const prod =
      outcome.productCode === MECHA_SKIN_PRODUCT.productCode
        ? MECHA_SKIN_PRODUCT
        : outcome.productCode === STORM_VACUUM_PRODUCT.productCode
        ? STORM_VACUUM_PRODUCT
        : AD_FREE_PRODUCT
    this.funnel.purchase(outcome.kind, context.source, Math.max(0, Date.now() - context.startedAt))
    if (outcome.kind !== 'busy' && outcome.kind !== 'owned') {
      trackIap(outcome.kind === 'storage_error' ? 'error' : outcome.kind, prod.productCode, prod.price)
    }
  }

  private refreshAds() {
    void loadRewardedAds().then(ads => {
      if (!this.isValid) return
      this.ads = ads
      this.domUi?.invalidate()
    })
  }

  private async loadAssets() {
    const loadStartMs = Date.now()
    this.domUi.render(this.buildUiState(0, null))
    try {
      await Promise.all([this.world.load(), this.sfx.load(), new Promise(r => setTimeout(r, MIN_SPLASH_MS))])
      if (!this.isValid) return
      trackAssetsLoaded(Date.now() - loadStartMs)
      this.funnel.assetsReady(Date.now() - loadStartMs)
      this.world.setMenuPose()
      this.changePage('home', '')
    } catch (err) {
      console.error(err)
      if (!this.isValid) return
      trackAssetsError()
      this.changePage('error', '场景与模型资源加载失败，请刷新重试。')
    }
  }

  // ==================== Navigation & Session Lifecycle ====================
  private clearInputs() {
    this.keys.clear()
    this.mouseLeft = false
    this.mouseRight = false
    this.mobileSimMouseDown = false
    this.pcAutoFire = false
    this.lookDeltaX = 0
    this.lookDeltaY = 0
    this.pressedJump = false
    this.pressedFire = false
    this.pressedInteract = false
    this.pressedCannon = false
    this.pressedPlasma = false
    this.run?.clearPendingInputs()
    this.domUi?.touchPad?.resetTouches()
    this.sfx?.setFlame?.(false)
  }

  private logFrameError(where: string, err: unknown) {
    const msg = `${where}: ${err instanceof Error ? err.message : String(err)}`
    if (this.loggedFrameErrors.has(msg)) return
    this.loggedFrameErrors.add(msg)
    console.error('[HayGame]', msg, err)
  }

  private changePage(next: UiPage, notice = this.notice) {
    this.funnel.pageChanged(next)
    if (next === 'playing') this.profile.markDay()
    this.page = next
    this.notice = notice
    this.clearInputs()
    this.trackVirtualPage(next)
    this.domUi.invalidate()
    this.domUi.render(this.buildUiState(0, this.currentGuideCard(0)))
  }

  private trackVirtualPage(page: UiPage) {
    if (page === 'home' || page === 'scenes' || page === 'shop' || page === 'endless' || page === 'leaderboard' || page === 'saves') {
      trackPage(`/${page}`)
    } else if (page === 'playing' || page === 'result') {
      trackPage(`/${page}/${this.run?.levelId || 'unknown'}`)
    }
  }

  private showToast(text: string, duration = 3.0) {
    this.toastText = text
    this.toastUntil = this.time + duration
  }

  private startBoomQuick() {
    this.enterLevel('barn_boom', false)
  }

  private startTutorial() {
    const snap = this.saves.barn_test
    const alreadyCleared = Boolean(snap && (snap.needle?.state === 'placed' || snap.state === 'result'))
    this.enterLevel('barn_test', alreadyCleared || !snap)
  }

  private selectScene(sceneId: string, mode: 'classic' | 'boom', fresh: boolean) {
    if (sceneId === 'endless') {
      this.startEndless(fresh)
      return
    }
    const sc = SCENES.find(s => s.id === sceneId)
    if (!sc) return
    const levelId = mode === 'boom' && sc.boom ? sc.boom : sc.classic || sc.boom || 'barn_main'
    this.enterLevel(levelId, fresh)
  }

  private enterLevel(levelId: string, fresh: boolean) {
    this.funnel.chooseMode(levelId)
    this.endlessRun = null
    const isDaily = Boolean(LEVELS[levelId]?.daily)
    const today = isDaily ? dailyDateKey() : 0
    const rawExisting = !fresh ? this.saves[levelId] : null
    const existing = isDaily && rawExisting && rawExisting.daily?.dateKey !== today ? null : rawExisting
    let session: GameSession
    let restored = false
    try {
      if (existing) {
        session = GameSession.fromSnapshot(existing)
        restored = true
      } else {
        const dSpec = isDaily ? dailySpec(today) : null
        session = new GameSession({
          levelId,
          seed: dSpec ? dSpec.seed : freshSeed(),
          ranked: !fresh ? false : true,
          dateKey: dSpec ? dSpec.dateKey : undefined,
        })
      }
    } catch {
      const dSpec = isDaily ? dailySpec(today) : null
      session = new GameSession({
        levelId,
        seed: dSpec ? dSpec.seed : freshSeed(),
        ranked: true,
        dateKey: dSpec ? dSpec.dateKey : undefined,
      })
      restored = false
    }

    if (session.tutorial) session.tutorial.enabled = this.settings.tutorial
    this.run = session
    this.resetAutoSaveState()
    this.syncRunMecha(false)
    this.syncRunStorm(false)
    this.shouts.length = 0
    this.toastText = ''
    this.world.reset()
    this.shownStraws = session.displayRemaining()
    this.nextCountRefresh = 0
    if (!this.saveCurrent() && !restored) session.wantSave = true
    trackLevelStart(levelId, restored)
    this.funnel.beginRun(levelId, restored, session.clearedPercent(), session.guide?.done,
      session.state === 'result' ? 'result' : session.state === 'timeup' ? 'timeup' : 'playing')

    if (session.guide?.needsIntro()) {
      this.changePage('intro', '')
      return
    }
    // A-11：进入已通关的存档直接继续清理（围攻、脱离草场除外，仍看结算）——LUA/app/Game.lua:576
    if (TAPTAP_RULES && restored && session.state === 'result' && !session.siege && !session.escape) {
      session.continueAfterClear()
      session.wantSave = true
      this.saveCurrent()
    }
    if (session.state === 'result') {
      this.changePage('result', '')
      return
    }
    // A-06 / A-07：三步补给没领完就自动弹（爆爽每次进入、含读档；脱离草场只弹一次）——LUA/app/Game.lua:1681-1688
    const autoBoost = TAPTAP_RULES
      ? session.state === 'playing' && Boolean(
        (session.boom && !session.boom.complete()) ||
        (session.escape && !session.escape.supplyView().complete && !session.escape.supplyShown))
      : !restored && session.boom && !session.boom.complete()
    if (autoBoost) {
      this.overlayReturn = 'playing'
      if (TAPTAP_RULES && session.escape) {
        session.escape.supplyShown = true
        this.saveCurrent()
      }
      this.changePage('boost', '')
      return
    }
    this.changePage('playing', '')
  }

  // ==================== Endless 7-Stage Flow ====================
  private startEndless(fresh: boolean) {
    this.funnel.chooseMode('E01')
    if (!fresh && this.endlessSave && this.endlessSave.status !== 'ended' && this.endlessSave.status !== 'complete') {
      try {
        const er = EndlessRun.restore(this.endlessSave)
        let stSession: GameSession | null = null
        const rawStage = this.endlessSave.stage ? null : sys.localStorage.getItem(ENDLESS_STAGE_KEY)
        if (this.endlessSave.stage || rawStage) {
          const parsedStage = this.endlessSave.stage || JSON.parse(rawStage!)
          if (parsedStage?.levelId === er.levelId()) {
            stSession = GameSession.fromSnapshot(parsedStage)
          }
        }
        if (!stSession) {
          stSession = new GameSession({
            levelId: er.levelId(),
            seed: er.levelSeed(),
            carry: er.checkpoint,
            ranked: er.ranks(),
          })
        }
        stSession.adSource = er
        this.endlessRun = er
        this.run = stSession
        this.resetAutoSaveState()
        this.syncRunMecha(false)
        this.syncRunStorm(false)
        this.world.reset()
        this.shownStraws = stSession.displayRemaining()
        this.nextCountRefresh = 0
        trackLevelStart(`endless_${er.levelId()}`, true)
        const restoredState = er.status === 'break' || stSession.state === 'result' ? 'result'
          : er.status === 'failed' || stSession.state === 'timeup' ? 'timeup' : 'playing'
        this.funnel.beginRun(stSession.levelId, true, stSession.clearedPercent(), stSession.guide?.done, restoredState)
        this.changePage(er.status === 'playing' ? 'playing' : 'endless', '')
        return
      } catch {
        // Fallback to fresh endless run
      }
    }

    const er = new EndlessRun(freshSeed(), true)
    const stSession = new GameSession({
      levelId: er.levelId(1),
      seed: er.levelSeed(1, 0),
      ranked: true,
    })
    er.checkpoint = stSession.eco.snapshot()
    stSession.adSource = er
    this.endlessRun = er
    this.run = stSession
    this.resetAutoSaveState()
    this.syncRunMecha(false)
    this.syncRunStorm(false)
    this.shouts.length = 0
    this.toastText = ''
    this.world.reset()
    this.shownStraws = stSession.displayRemaining()
    this.nextCountRefresh = 0
    if (!this.saveEndless()) stSession.wantSave = true
    trackLevelStart(`endless_${er.levelId(1)}`, false)
    this.funnel.beginRun(stSession.levelId, false)
    this.changePage('endless', '')
  }

  private advanceEndlessStage() {
    if (!this.endlessRun || !this.run) return
    const carry = this.endlessRun.advanceStage(this.run)
    if (!carry) return
    this.endlessRun.checkpoint = carry
    const nextSession = new GameSession({
      levelId: this.endlessRun.levelId(),
      seed: this.endlessRun.levelSeed(),
      carry,
      ranked: this.endlessRun.ranks(),
    })
    nextSession.adSource = this.endlessRun
    this.run = nextSession
    this.resetAutoSaveState()
    this.syncRunMecha(false)
    this.syncRunStorm(false)
    this.world.reset()
    this.shownStraws = nextSession.displayRemaining()
    this.nextCountRefresh = 0
    if (!this.saveEndless()) nextSession.wantSave = true
    trackLevelStart(`endless_${this.endlessRun.levelId()}`, false)
    this.funnel.beginRun(nextSession.levelId, false)
    this.changePage('endless', '')
  }

  private retryEndlessPractice() {
    if (!this.endlessRun) return
    this.funnel.leaveRun('restart')
    const carry = this.endlessRun.retryStage()
    const retrySession = new GameSession({
      levelId: this.endlessRun.levelId(),
      seed: this.endlessRun.levelSeed(),
      carry,
      ranked: false,
    })
    retrySession.adSource = this.endlessRun
    this.run = retrySession
    this.resetAutoSaveState()
    this.syncRunMecha(false)
    this.syncRunStorm(false)
    this.world.reset()
    this.shownStraws = retrySession.displayRemaining()
    this.nextCountRefresh = 0
    if (!this.saveEndless()) retrySession.wantSave = true
    this.funnel.beginRun(retrySession.levelId, false)
    trackLevelStart(`endless_${retrySession.levelId}`, false)
    this.changePage('endless', '')
  }

  private finishEndlessRun() {
    this.funnel.leaveRun('endless_finish')
    if (this.endlessRun) {
      const r = this.endlessRun.result()
      trackEndlessFinish(r.cleared, r.ms)
      if (this.endlessRun.cleared > 0) this.recordProfileEndless()
      this.endlessRun.finish()
    }
    this.clearEndlessStorage()
    this.endlessRun = null
    this.rogueRun = null
    this.run = null
    this.resetAutoSaveState()
    this.world.reset()
    this.world.setMenuPose()
    this.changePage('home', '')
  }

  // ==================== 无尽海草塔 (Roguelite Infinite Tower) ====================
  private startRogueTower(fresh: boolean) {
    this.funnel.chooseMode('rogue_tower')
    this.endlessRun = null
    this.rogueGodFocus = null
    if (!fresh && this.rogueSave) {
      try {
        const rr = RogueTowerRun.fromSnapshot(this.rogueSave)
        this.rogueRun = rr
        if (rr.stageSnapshot) {
          const restored = GameSession.fromSnapshot(rr.stageSnapshot)
          // Share one build object between the tower run and the floor so panel upgrades stick.
          if (restored.rogue) rr.build = restored.rogue.build
          this.rogueRun = rr
          this.run = restored
          this.resetAutoSaveState()
          this.world.reset()
          this.shownStraws = restored.displayRemaining()
          this.nextCountRefresh = 0
          trackLevelStart('rogue_tower', true)
          this.funnel.beginRun('rogue_tower', true, restored.clearedPercent(), undefined, restored.state === 'timeup' ? 'timeup' : 'playing')
          this.changePage(restored.state === 'timeup' ? 'result' : 'playing', '')
          return
        }
        // Between floors (incl. ≤1.0.14 saves that stopped on a 3-choice): the upgrade panel.
        this.run = null
        this.world.reset()
        this.world.setMenuPose()
        this.saveRogue()
        this.changePage('rogue_panel', '')
        return
      } catch {
        // Fallback to fresh rogue tower run
      }
    }

    // 新开一局：火柴起步，先在整备面板领开局火种补给，再进第 1 层。
    const rr = new RogueTowerRun(freshSeed())
    this.rogueRun = rr
    this.run = null
    this.shouts.length = 0
    this.toastText = ''
    this.world.reset()
    this.world.setMenuPose()
    this.saveRogue()
    this.changePage('rogue_panel', '')
  }

  private enterRogueFloor() {
    if (!this.rogueRun) return
    const spec = this.rogueRun.currentFloorSpec()
    const session = new GameSession({
      levelId: spec.level.id,
      seed: (this.rogueRun.seed ^ (spec.floor * 2654435761)) >>> 0,
      ranked: true,
      rogueSpec: spec,
      rogueBuild: this.rogueRun.build,
    })
    if (this.rogueRun.coins > 0) session.eco.credit(this.rogueRun.coins)
    this.run = session
    this.resetAutoSaveState()
    this.shouts.length = 0
    this.world.reset()
    this.shownStraws = session.displayRemaining()
    this.nextCountRefresh = 0
    this.saveRogue()
    trackLevelStart(`rogue_f${spec.floor}`, false)
    this.funnel.beginRun('rogue_tower', false)
    const affixText = spec.affixes.length
      ? `【${spec.affixes.map(a => ROGUE_AFFIX_META[a].name).join(' · ')}】`
      : '快速清草找针！'
    this.showToast(`🏰 无尽海草塔 · ${spec.title} ${affixText}`, 3.6)
    this.changePage('playing', '')
  }

  /** 海草塔：switch the held weapon (HUD weapon bar / number keys). */
  private switchRogueWeapon(id: string) {
    const run = this.run
    if (!run || !run.rogue || !run.switchRogueWeapon(id)) return
    const st = run.rogue.build.computeStats()
    this.sfx.play('confirm')
    this.showToast(`切换武器：${st.weaponDef.icon} ${st.weaponEvo ? st.weaponDef.evoName : `${st.weaponDef.name} Lv${st.weaponLv}`}`, 1.6)
    this.domUi.invalidate()
  }

  // ==================== 海草塔 · 升级面板（火种补给 / 神器升级 / 属性升级） ====================
  /** In-floor: opened from the HUD (the floor clock stops). Between floors: the page before the next floor. */
  private openRoguePanel() {
    if (!this.rogueRun || this.activeReward) return
    if (this.run && this.run.rogue) this.saveRogue()
    this.rogueGodFocus = null
    this.changePage('rogue_panel', '')
  }

  /** 宝箱开出神装：弹框（本层暂停）。关闭后 HUD 顶部留一个呼吸按钮，5 分钟内可再打开。 */
  private openRogueGodOffer(id: RogueWeaponId) {
    const rr = this.rogueRun
    if (!rr || this.activeReward || rr.build.pendingLeftMs(id) <= 0) return
    if (this.page !== 'rogue_drop') this.rogueDropReturn = this.page === 'rogue_panel' ? 'rogue_panel' : 'playing'
    if (this.run && this.run.rogue) this.saveRogue()
    this.rogueGodFocus = id
    this.changePage('rogue_drop', '')
  }

  private closeRogueGodOffer() {
    if (this.activeReward || this.page !== 'rogue_drop') return
    this.rogueGodFocus = null
    const back = this.rogueDropReturn === 'rogue_panel' || !(this.run && this.run.rogue) ? 'rogue_panel' : 'playing'
    if (back === 'playing' && this.run?.state === 'timeup') this.changePage('result', '')
    else this.changePage(back, '')
  }

  /** Once a second: offers older than 5 minutes disappear (they can drop again later). */
  private expireRogueOffers() {
    const rr = this.rogueRun
    if (!rr || this.time < this.nextRogueOfferCheck || !rr.build.pendingWeapons.length) return
    this.nextRogueOfferCheck = this.time + 1
    const gone = rr.build.expirePending(Date.now())
    if (!gone.length) return
    const names = gone.map(id => ROGUE_WEAPON_BY_ID[id]?.name || '神装').join('、')
    this.showToast(`神装「${names}」已超过 5 分钟，消失了`, 3)
    if (this.rogueGodFocus && gone.indexOf(this.rogueGodFocus) >= 0 && this.page === 'rogue_drop' && !this.activeReward) {
      this.closeRogueGodOffer()
    }
    if (this.run && this.run.rogue) this.run.wantSave = true
    else this.saveRogue()
    this.domUi.invalidate()
  }

  private closeRoguePanel() {
    if (!this.rogueRun || this.activeReward || this.page !== 'rogue_panel') return
    this.rogueGodFocus = null
    if (this.run && this.run.rogue) {
      if (this.run.state === 'timeup') this.changePage('result', '')
      else this.changePage('playing', '')
    } else {
      this.enterRogueFloor()
    }
  }

  /** Coins usable in the panel: the floor wallet in-floor, the carried coins between floors. */
  private rogueWallet(): number {
    if (this.run && this.run.rogue) return Math.floor(this.run.eco.balance)
    return this.rogueRun ? Math.floor(this.rogueRun.coins) : 0
  }

  private spendRogueCoins(cost: number) {
    if (this.run && this.run.rogue) this.run.eco.balance = Math.max(0, this.run.eco.balance - cost)
    else if (this.rogueRun) this.rogueRun.coins = Math.max(0, this.rogueRun.coins - cost)
  }

  /** Mirrors a build change into the live floor (perks, starter tool / god weapon in hand). */
  private syncRogueSession() {
    const run = this.run
    if (!run || !run.rogue) return
    run.applyPerks()
    run.syncRogueStarterTool()
    run.wantSave = true
  }

  private buyRogueUpgrade(key: string) {
    const rr = this.rogueRun
    if (!rr || this.activeReward || this.page !== 'rogue_panel') return
    const balance = this.rogueWallet()
    const res = rr.build.buyUpgrade(key, rr.floor, balance)
    if (!res.ok || !res.item) {
      this.notice = res.cost > balance ? `金币不足，还差 ${res.cost - balance} 金币` : '这一项暂时不能升级'
      this.domUi.invalidate()
      return
    }
    if (res.cost > 0) this.spendRogueCoins(res.cost)
    trackSkillBuy(`rogue_${key}${res.free ? '_free' : ''}`, `rogue_f${rr.floor}`)
    this.syncRogueSession()
    this.saveRogue()
    this.sfx.play('confirm')
    const it = res.item
    const what = it.kind === 'weapon_evo' ? `✨ 超武进化成功：${ROGUE_WEAPON_BY_ID[it.id as RogueWeaponId].evoName}`
      : it.kind === 'infinite' ? `🌟 ${it.name} +${it.toLv}`
      : `⬆️ ${it.name} 升至 Lv${it.toLv}`
    this.notice = `${what}${res.free ? '（免费升级）' : ` · 花费 ${res.cost} 金币`}`
    this.domUi.invalidate()
  }

  /** 火种也可以用金币买（打火机 / 喷灯）；喷火神器只能靠补给视频。 */
  private buyRogueFireTier() {
    const rr = this.rogueRun
    if (!rr || this.activeReward || this.page !== 'rogue_panel') return
    const next = rr.build.nextFireTier()
    if (!next || !next.coinCost) return
    const balance = this.rogueWallet()
    if (balance < next.coinCost) {
      this.notice = `金币不足，还差 ${next.coinCost - balance} 金币`
      this.domUi.invalidate()
      return
    }
    this.spendRogueCoins(next.coinCost)
    rr.build.advanceFireTier()
    trackSkillBuy(`rogue_fire_${next.tier}`, `rogue_f${rr.floor}`)
    this.syncRogueSession()
    this.saveRogue()
    this.sfx.play('confirm')
    this.notice = `🔥 ${next.name} 到手！花费 ${next.coinCost} 金币`
    this.domUi.invalidate()
  }

  /** 火种补给：看 1 次视频直接拿到喷火神器（不再分打火机 / 喷灯三步）。 */
  private async watchRogueFireSupply() {
    if (!this.rogueRun?.build.nextFireTier()) return
    await this.runRogueReward(rogueFireSupply, ROGUE_FIRE_MAX_TIER, rr => {
      if (!rr.build.unlockFireWeapon()) return false
      this.syncRogueSession()
      return true
    }, '🔥 喷火神器「终极焚烧器」已解锁！神器升级里可继续升级')
  }

  private async watchRogueGodUnlock(id: RogueWeaponId) {
    const def = ROGUE_WEAPON_BY_ID[id]
    if (!def || !this.rogueRun || this.rogueRun.build.pendingWeapons.indexOf(id) < 0) return
    const ok = await this.runRogueReward(rogueGodUnlock, 1, rr => {
      if (!rr.build.unlockPendingWeapon(id)) return false
      this.syncRogueSession()
      return true
    }, `🗡️ 神装「${def.name}」已永久解锁！神器里可继续升级`)
    if (ok && this.page === 'rogue_drop') {
      this.closeRogueGodOffer()
      if ((this.page as UiPage) === 'playing') this.showToast(`🗡️ 神装「${def.name}」已永久解锁，已换到手上！`, 3.2)
    }
  }

  private async watchRogueFreeUpgrade() {
    const rr = this.rogueRun
    if (!rr || !rr.build.canClaimAdFreeUpgrade(rr.floor)) return
    await this.runRogueReward(rogueFreeUpgrade, 1, r => r.build.claimAdFreeUpgrade(r.floor), ROGUE_TICKETS_ON_WEAPONS
      ? '🎁 获得 1 次免费升级，任选一项点「免费升级」！'
      : '🎁 获得 1 次免费升级，在「属性」里任选一项点「免费升级」！')
  }

  /**
   * 海草塔面板里的激励奖励（层间和局内都能领）。奖励和视频回执写进同一次塔存档；
   * 免广告卡直接领取；保存失败时把构筑回滚到领取前。
   */
  private async runRogueReward(
    placement: AdPlacement, quantity: number, apply: (rr: RogueTowerRun) => boolean, successMsg: string,
  ): Promise<boolean> {
    const rr = this.rogueRun
    if (!rr || this.activeReward || this.iapPending || (this.page !== 'rogue_panel' && this.page !== 'rogue_drop')) {
      this.funnel.rewardRejected(!rr ? 'no_run' : 'busy', placement)
      return false
    }
    const startedAt = Date.now()
    this.funnel.reward('attempt', placement)
    const before = RogueBuild.fromSnapshot(rr.build.snapshot())
    const rollback = () => {
      rr.build.assign(before)
      this.syncRogueSession()
    }
    const adFree = this.hasAdFreePass()
    let request: AdRewardRequest | null = null
    try {
      if (!adFree) {
        if (!this.ads.available(placement) || this.rogueAdDown()) {
          this.funnel.rewardRejected('unavailable', placement)
          this.notice = '视频暂不可用，请稍后再试。'
          return false
        }
        if (!this.saveRogue()) {
          this.funnel.rewardRejected('storage', placement)
          this.notice = '当前无法保存进度，请稍后重试。'
          return false
        }
        try {
          request = newAdRewardRequest(placement, quantity)
        } catch {
          this.funnel.rewardRejected('invalid_request', placement)
          this.notice = '视频暂时不可用，请稍后再试。'
          return false
        }
        if (hasGrantedAdReward(rr.adRewards, request.requestId)) {
          this.funnel.rewardRejected('duplicate', placement)
          return false
        }
        this.activeReward = request
        this.sfx.stopAll()
        this.notice = ''
        this.domUi.invalidate()
        trackAd('request', placement, quantity)
        this.funnel.reward('sdk_called', placement)
        const showAt = Date.now()
        const outcome = await this.ads.show(placement)
        if (!this.isValid || this.activeReward !== request || this.rogueRun !== rr) {
          this.funnel.rewardRejected('stale', placement)
          return false
        }
        this.noteRogueAdOutcome(outcome, showAt)
        if (outcome !== 'completed') {
          trackAd(outcome === 'dismissed' ? 'dismiss' : 'fail', placement, quantity)
          this.funnel.reward(outcome === 'dismissed' ? 'dismissed' : 'sdk_failed', placement, Date.now() - startedAt)
          this.notice = outcome === 'dismissed' ? '视频未看完，奖励未发放。' : '视频暂不可用，请稍后再试。'
          return false
        }
        this.funnel.reward('video_complete', placement, Date.now() - startedAt)
      }
      try {
        if (!apply(rr)) {
          rollback()
          this.funnel.rewardRejected('precondition', placement)
          this.notice = '当前暂不满足领取条件。'
          return false
        }
        const ids = rr.adRewards.grantedAdIds || []
        if (request) rr.adRewards.grantedAdIds = Array.from(new Set([...ids, request.requestId]))
        if (!this.saveRogue()) throw Error('Reward save failed')
      } catch {
        rollback()
        if (request) {
          rr.adRewards.grantedAdIds = (rr.adRewards.grantedAdIds || []).filter(x => x !== request!.requestId)
          trackAd('fail', placement, quantity)
        }
        this.funnel.rewardRejected('storage', placement)
        this.notice = '奖励保存失败，本次未发放，可稍后重试。'
        return false
      }
      if (request) {
        trackAd('complete', placement, quantity)
        this.funnel.reward('granted', placement, Date.now() - startedAt)
      } else {
        trackAdFreeClaim(placement, quantity)
        this.funnel.reward('ad_free_granted', placement, Date.now() - startedAt)
      }
      this.sfx.play('confirm')
      this.notice = adFree ? `免广告直接领：${successMsg}` : successMsg
      return true
    } finally {
      if (request && this.activeReward === request) this.activeReward = null
      this.domUi.invalidate()
    }
  }

  /** A-08：海草塔视频刚当场失败过（60 秒内），面板按「视频不可用」处理：露出金币买火种、隐藏续时。 */
  private rogueAdDown(): boolean {
    return TAPTAP_RULES && Boolean(this.rogueRun) && this.time < this.rogueAdDownUntil
  }

  /**
   * A-08：当场失败（平台不支持 / 没有填充，1 秒内就回来）记 60 秒不可用；上一条视频结束 4 秒内又点的不算
   * （SDK 防抖）。LUA/app/RogueFlow.lua:582-592。
   */
  private noteRogueAdOutcome(outcome: string, showAtMs: number) {
    if (!TAPTAP_RULES) return
    const sinceLast = this.time - this.rogueAdEndedAt
    this.rogueAdEndedAt = this.time
    const quick = outcome === 'unavailable' || (outcome === 'failed' && Date.now() - showAtMs <= 1000)
    if (quick && sinceLast >= 4) this.rogueAdDownUntil = this.time + 60
  }

  private async watchRogueRevive() {
    // Up to 5 time extensions per run, +1 minute each (ad-free pass: free).
    if (!this.rogueRun || !this.run || !this.run.rogue || this.rogueRun.revivesLeft() <= 0) return
    if (this.rogueAdDown() && !this.hasAdFreePass()) {
      this.notice = '视频暂不可用，请稍后再试。'
      this.domUi.invalidate()
      return
    }
    await this.runRewardedAdFlow(
      rogueRevive,
      ROGUE_REVIVE_SEC,
      target => {
        const ok = target.addTime(ROGUE_REVIVE_SEC, 'revive')
        if (ok && this.rogueRun) this.rogueRun.revivesUsed += 1
        return ok
      },
      '续时成功！已加时 1 分钟，继续冲关！',
      'playing',
    )
  }

  private finishRogueRun() {
    this.funnel.leaveRun('endless_finish')
    if (this.rogueRun && this.rogueRun.clearedFloors > 0) {
      this.profile.recordRogueFloor(this.rogueRun.clearedFloors)
      this.saveProfile()
      this.douyinRank?.submitRogueFloor(this.rogueRun.clearedFloors)
    }
    this.clearRogueStorage()
    this.rogueRun = null
    this.run = null
    this.resetAutoSaveState()
    this.world.reset()
    this.world.setMenuPose()
    this.changePage('home', '')
  }

  private saveRogue(): boolean {
    if (!this.rogueRun) return false
    try {
      const snap = this.rogueRun.snapshot(this.run && this.run.rogue ? this.run.snapshot() : null)
      this.writeRogueSnapshot(snap)
      if (this.run) this.run.wantSave = false
      this.resetAutoSaveState()
      this.lastAutoSaveAt = this.time
      return true
    } catch {
      return false
    }
  }

  private writeRogueSnapshot(snap: RogueTowerRunSnapshot) {
    sys.localStorage.setItem(ROGUE_KEY, JSON.stringify(snap))
    this.rogueSave = snap
  }

  private clearRogueStorage() {
    this.rogueSave = null
    try {
      sys.localStorage.removeItem(ROGUE_KEY)
    } catch {
      // ignore
    }
  }

  private clearEndlessStorage() {
    this.endlessSave = null
    try {
      sys.localStorage.removeItem(ENDLESS_KEY)
      sys.localStorage.removeItem(ENDLESS_STAGE_KEY)
    } catch {
      // ignore
    }
  }

  private deleteSaveSlot(slotKey: string) {
    if (slotKey === '__endless__') {
      this.clearEndlessStorage()
      if (this.endlessRun) {
        this.endlessRun = null
        this.run = null
      }
    } else if (slotKey === '__rogue__') {
      this.clearRogueStorage()
      if (this.rogueRun) {
        this.rogueRun = null
        this.run = null
      }
    } else {
      delete this.saves[slotKey]
      try {
        sys.localStorage.removeItem(SAVE_PREFIX + slotKey)
      } catch {
        // ignore
      }
    }
    this.domUi.invalidate()
  }

  // ==================== Save Helpers ====================
  private saveEndless(): boolean {
    if (!this.endlessRun || !this.run) return false
    try {
      // Keep the run and its stage in one atomic storage write. Older split saves remain readable.
      const eSnap = { ...this.endlessRun.snapshot(), stage: this.run.snapshot() }
      const serialized = JSON.stringify(eSnap)
      sys.localStorage.setItem(ENDLESS_KEY, serialized)
      this.endlessSave = eSnap
      this.run.wantSave = false
      this.resetAutoSaveState()
      this.lastAutoSaveAt = this.time
      return true
    } catch {
      return false
    }
  }

  private saveCurrent(): boolean {
    if (this.rogueRun && (!this.run || this.run.rogue)) {
      return this.saveRogue()
    }
    if (!this.run) return false
    if (this.endlessRun && this.run.adSource === this.endlessRun) {
      return this.saveEndless()
    }
    try {
      const snap = this.run.snapshot()
      const serialized = JSON.stringify(snap)
      sys.localStorage.setItem(SAVE_PREFIX + this.run.levelId, serialized)
      this.saves[this.run.levelId] = snap
      this.run.wantSave = false
      this.resetAutoSaveState()
      this.lastAutoSaveAt = this.time
      return true
    } catch {
      return false
    }
  }

  // ==================== Pause / Shop / Modals ====================
  private pauseGame() {
    if (!this.run) return
    this.saveCurrent()
    this.changePage('pause', '')
  }

  private resumeGame() {
    if (!this.run) return
    if (this.run.state === 'shop') this.run.state = 'playing'
    this.changePage('playing', '')
  }

  private backToHome() {
    this.funnel.leaveRun('home')
    if (this.endlessRun && this.endlessRun.status === 'complete') {
      this.clearEndlessStorage()
    } else {
      this.saveCurrent()
    }
    this.endlessRun = null
    this.rogueRun = null
    this.run = null
    this.resetAutoSaveState()
    this.shouts.length = 0
    this.world.reset()
    this.world.setMenuPose()
    this.changePage('home', '')
  }

  private openShop() {
    if (!this.run || this.run.level.escape) return
    if (this.run.rogue) {
      this.openRoguePanel()
      return
    }
    // A-13：无尽介绍卡 / 关间卡也能开商店，关掉回到那张卡（LUA/app/Game.lua:1090-1095、:1252-1253）
    const fromEndlessCard = TAPTAP_RULES && this.page === 'endless' && Boolean(this.endlessRun) &&
      (this.endlessRun!.status === 'intro' || this.endlessRun!.status === 'break')
    if (this.page === 'playing' || this.page === 'pause') {
      this.overlayReturn = this.page
    } else if (fromEndlessCard) {
      this.overlayReturn = 'endless'
    }
    if (!fromEndlessCard) this.run.state = 'shop'
    if (this.run.guide) {
      const gc = this.run.guide.update(0)
      if (gc?.shopTarget) this.domUi.skillTree.selectedId = gc.shopTarget
    }
    if (!this.ads.available(coinSupport)) this.refreshAds()
    this.changePage('shop', '')
  }

  private closeShop() {
    if (this.run && this.run.state === 'shop') {
      this.run.state = 'playing'
    }
    this.changePage(this.overlayReturn, '')
  }

  private buyOrEquipSkill(id: string) {
    if (!this.run) return
    const isTool = TOOLS.some(t => t.id === id)
    if (isTool && this.run.eco.owned(id)) {
      this.run.equip(id)
      this.sfx.play('confirm')
      this.saveCurrent()
      this.notice = ''
      this.domUi.invalidate()
      return
    }
    const res = this.run.purchase(id)
    if (res.ok) {
      if (isTool) this.run.equip(id)
      this.sfx.play('confirm')
      this.saveCurrent()
      trackSkillBuy(id, this.run.levelId)
      this.notice = ''
      this.domUi.invalidate()
    } else {
      this.funnel.shopRejected(res.gap > 0 ? 'insufficient_coins' : 'prerequisite')
      this.notice = res.gap > 0 ? `金币不足，还差 ${res.gap} 金币` : '请先解锁前置节点'
      this.domUi.invalidate()
    }
  }

  private openBonusModal() {
    if (!this.run || this.run.level.tutorial) return
    if (this.page === 'playing' || this.page === 'pause' || this.page === 'shop') {
      this.overlayReturn = this.page === 'shop' ? 'shop' : this.page
    }
    if (!this.ads.available(coinSupport)) this.refreshAds()
    if (this.run.escape || this.run.boom) {
      // A-06：打开过补给页就不再自动弹（LUA/app/Game.lua:845）
      if (TAPTAP_RULES && this.run.escape && !this.run.escape.supplyShown) {
        this.run.escape.supplyShown = true
        this.run.wantSave = true
      }
      this.changePage('boost', '')
    } else {
      this.changePage('reward', '')
    }
  }

  // ==================== 233 IAA Rewarded Video Flows (All 6 Placements) ====================
  private cancelActiveAd() {
    if (!this.activeReward) return
    const cancelled = this.activeReward
    this.activeReward = null
    this.ads.cancel?.()
    trackAd('cancel', cancelled.rewardCode, cancelled.quantity)
    this.funnel.reward('cancelled', cancelled.rewardCode)
    this.notice = '已取消等待激励视频。'
    this.domUi.invalidate()
  }

  private async runRewardedAdFlow(
    placement: AdPlacement,
    quantity: number,
    applyToSession: (target: GameSession) => boolean,
    successMsg: string,
    afterSuccessPage?: UiPage,
  ) {
    const run = this.run
    if (!run || this.activeReward || this.iapPending || run.level.tutorial) {
      this.funnel.rewardRejected(!run ? 'no_run' : run.level.tutorial ? 'tutorial' : 'busy', placement)
      return
    }
    const rewardStartedAt = Date.now()
    this.funnel.reward('attempt', placement)
    if (this.hasAdFreePass()) {
      if (!this.saveCurrent()) {
        this.funnel.rewardRejected('storage', placement)
        this.notice = '当前无法保存进度，暂不能领取奖励。'
        this.domUi.invalidate()
        return
      }
      const rollback = run.captureRewardRollback(placement === disasterAid)
      try {
        if (!applyToSession(run)) {
          rollback()
          this.funnel.rewardRejected('precondition', placement)
          this.notice = '当前暂不满足领取条件。'
          this.domUi.invalidate()
          return
        }
        if (!this.saveCurrent()) throw Error('Reward save failed')
      } catch {
        rollback()
        this.funnel.rewardRejected('storage', placement)
        this.notice = '奖励保存失败，本次未领取，可稍后重试。'
        this.domUi.invalidate()
        return
      }
      trackAdFreeClaim(placement, quantity)
      this.funnel.reward('ad_free_granted', placement, Date.now() - rewardStartedAt)
      this.sfx.play('confirm')
      const msg = `免广告直接领：${successMsg}`
      this.showToast(msg, 3.5)
      this.notice = msg
      if (afterSuccessPage) {
        if (run.state === 'shop' && afterSuccessPage === 'playing') run.state = 'playing'
        this.changePage(afterSuccessPage, '')
        return
      }
      this.domUi.invalidate()
      return
    }
    if (!this.ads.available(placement)) {
      this.funnel.rewardRejected('unavailable', placement)
      return
    }
    if (!this.saveCurrent()) {
      this.funnel.rewardRejected('storage', placement)
      this.notice = '当前无法保存进度，暂不能领取激励奖励。'
      this.domUi.invalidate()
      return
    }

    let request: AdRewardRequest
    try {
      request = newAdRewardRequest(placement, quantity)
    } catch {
      this.funnel.rewardRejected('invalid_request', placement)
      this.notice = '激励视频暂时不可用，请稍后再试。'
      this.domUi.invalidate()
      return
    }

    if (hasGrantedAdReward(run.adRewards, request.requestId) || hasGrantedAdReward(this.adLedger, request.requestId)) {
      this.funnel.rewardRejected('duplicate', placement)
      this.notice = '该奖励已经领取，无需重复发放。'
      this.domUi.invalidate()
      return
    }

    this.activeReward = request
    this.sfx.stopAll()
    this.clearInputs()
    this.notice = ''
    this.domUi.invalidate()
    trackAd('request', placement, quantity)

    // This means the SDK was called, not that a native impression was verified.
    this.funnel.reward('sdk_called', placement)
    const showAt = Date.now()
    const outcome = await this.ads.show(request.rewardCode)
    if (this.activeReward !== request || this.run !== run) {
      this.funnel.rewardRejected('stale', placement)
      return
    }
    this.activeReward = null
    if (placement === rogueRevive) this.noteRogueAdOutcome(outcome, showAt)

    if (outcome === 'completed') {
      this.funnel.reward('video_complete', placement, Date.now() - rewardStartedAt)
      if (hasGrantedAdReward(run.adRewards, request.requestId) || hasGrantedAdReward(this.adLedger, request.requestId)) {
        this.funnel.rewardRejected('duplicate', placement)
        this.notice = '该奖励已经领取，无需重复发放。'
        this.domUi.invalidate()
        return
      }
      let rewardRejection: 'precondition' | 'storage' = 'storage'
      const rollback = run.captureRewardRollback(placement === disasterAid)
      try {
        persistAdReward(
          run.adRewards,
          request,
          () => {
            if (!applyToSession(run)) {
              rewardRejection = 'precondition'
              throw Error('Reward precondition failed')
            }
          },
          receipt => {
            // Keep all receipts for this saved run. Trimming the compatibility
            // global index must not make an older granted request replayable.
            receipt.grantedAdIds = Array.from(new Set([...(run.adRewards.grantedAdIds || []), request.requestId]))
            run.adRewards = receipt
            // The snapshot (or endless envelope) atomically contains both the
            // reward mutation and its receipt. No second write decides delivery.
            if (!this.saveCurrent()) throw Error('Reward save failed')
          },
        )
      } catch {
        rollback()
        trackAd('fail', placement, quantity)
        this.funnel.rewardRejected(rewardRejection, placement)
        this.notice = '奖励保存失败，本次奖励未发放。'
        this.domUi.invalidate()
        return
      }
      // Older versions use a global index. Maintain it best-effort, after the
      // authoritative snapshot is committed; failure cannot undo a saved grant.
      try {
        this.adLedger = persistAdReward(this.adLedger, request, () => {}, () => {})
        sys.localStorage.setItem(AD_LEDGER_KEY, JSON.stringify(this.adLedger))
      } catch { /* Per-session receipts remain authoritative across restarts. */ }
      trackAd('complete', placement, quantity)
      this.funnel.reward('granted', placement, Date.now() - rewardStartedAt)
      this.sfx.play('confirm')
      this.showToast(successMsg, 3.5)
      this.notice = successMsg
      if (afterSuccessPage) {
        if (run.state === 'shop' && afterSuccessPage === 'playing') run.state = 'playing'
        this.changePage(afterSuccessPage, '')
        return
      }
    } else {
      trackAd(outcome === 'dismissed' ? 'dismiss' : 'fail', placement, quantity)
      this.funnel.reward(outcome === 'dismissed' ? 'dismissed' : 'sdk_failed', placement, Date.now() - rewardStartedAt)
      this.notice = outcome === 'dismissed' ? '激励视频未完整观看，未发放奖励。' : '激励视频暂时不可用，请稍后再试。'
    }
    this.domUi.invalidate()
  }

  private async watchCoinSupport() {
    if (!this.run) return
    if (this.endlessRun && this.run.adSource === this.endlessRun) {
      const bv = this.endlessRun.bonusView()
      if (bv.status !== 'ready') {
        this.funnel.rewardRejected('limit', coinSupport)
        return
      }
      await this.runRewardedAdFlow(
        coinSupport,
        bv.amount,
        target => this.endlessRun!.claimAdCoins(target) > 0,
        `金币支援 +${bv.amount} 金币已到账！`,
      )
      return
    }
    const bv = this.run.chestBonus.view(this.run.clearedPercent())
    if (bv.status !== 'ready') {
      this.funnel.rewardRejected('busy', coinSupport)
      return
    }
    await this.runRewardedAdFlow(
      coinSupport,
      bv.amount,
      target => {
        const gained = target.chestBonus.claim(target.clearedPercent())
        if (gained <= 0) return false
        target.eco.credit(gained)
        return true
      },
      `金币支援 +${bv.amount} 金币已到账！`,
    )
  }

  private async watchBoomOrEscapeStep() {
    if (!this.run) return
    if (this.run.escape) {
      const sv = this.run.escape.supplyView()
      if (sv.complete || !sv.next) {
        this.funnel.rewardRejected('limit', escapeSupply)
        return
      }
      const stepNum = sv.count + 1
      const stepName = sv.next.name
      await this.runRewardedAdFlow(
        escapeSupply,
        stepNum,
        target => Boolean(target.escape?.applySupply()),
        `已解锁「${stepName}」！`,
      )
      return
    }
    if (this.run.boom) {
      const bv = this.run.boom.view()
      if (bv.complete || !bv.next) {
        this.funnel.rewardRejected('limit', boomSupply)
        return
      }
      const stepNum = bv.count + 1
      const stepName = bv.next.name
      await this.runRewardedAdFlow(
        boomSupply,
        stepNum,
        target => {
          const st = target.boom?.applyStep(target.eco)
          if (!st) return false
          target.applyPerks()
          target.tools.sync()
          return true
        },
        `已解锁第 ${stepNum} 步「${stepName}」！`,
      )
    }
  }

  private async watchFirepower(buffId: string) {
    if (!this.run?.boom || !this.run.boom.complete() || this.run.boom.fireCooldown > 0) {
      this.funnel.rewardRejected(this.run?.boom?.fireCooldown ? 'cooldown' : 'not_ready', boomFirepower)
      return
    }
    const bName = SKILL_TREE.buffs[buffId]?.name || '狂暴火力'
    await this.runRewardedAdFlow(
      boomFirepower,
      30,
      target => {
        if (!target.boom?.claimFirepower()) return false
        target.crates.addBuff(buffId, BOOM_CFG.firepower.duration)
        return true
      },
      `30 秒「${bName}」已激活！`,
      'playing',
    )
  }

  private async watchEndlessRevive() {
    if (!this.endlessRun || !this.run || !this.endlessRun.canRevive()) {
      this.funnel.rewardRejected('limit', endlessRevive)
      return
    }
    await this.runRewardedAdFlow(
      endlessRevive,
      ENDLESS_CFG.reviveSec,
      target => this.endlessRun!.revive(target),
      `已续时 +${ENDLESS_CFG.reviveSec} 秒，继续冲关！`,
      'playing',
    )
  }

  private async watchDisasterAid(offerId: string) {
    if (!this.run?.disaster) {
      this.funnel.rewardRejected('not_ready', disasterAid)
      return
    }
    const av = this.run.disaster.aidView()
    if (av.status !== 'ready') {
      this.funnel.rewardRejected(av.status === 'cooldown' ? 'cooldown' : 'limit', disasterAid)
      return
    }
    // 抖音版（TapTap 规则）：每项最多 2 次、没有灾草不能选清运，看视频前先挡住（LUA game/disasteraid.lua:20-26）。
    const offer = av.offers.find(o => o.id === offerId) as { ready?: boolean } | undefined
    if (TAPTAP_RULES && !offer?.ready) {
      this.funnel.rewardRejected('limit', disasterAid)
      return
    }
    const stepNum = Math.min(3, this.run.disaster.aidCount + 1)
    await this.runRewardedAdFlow(
      disasterAid,
      stepNum,
      target => Boolean(target.disaster?.applyAid(offerId)),
      '紧急救灾支援已生效！',
      'playing',
    )
  }

  private async watchMechaTrial() {
    // 抖音版没有 60 秒试玩，改为到点弹出的广告武器礼包（watchAdWeapon）
    if (!this.run || !this.run.supportsMecha() || TAPTAP_RULES) {
      this.funnel.rewardRejected('not_ready', mechaTrial)
      return
    }
    if (this.hasMechaSkin() || this.run.mechaTrialUsed || this.run.mechaTrialSec > 0) {
      this.funnel.rewardRejected('limit', mechaTrial)
      return
    }
    await this.runRewardedAdFlow(
      mechaTrial,
      60,
      target => target.activateMechaTrial(60),
      '「超载蓝焰 · 焚烧器」60 秒试玩已激活！',
      'playing',
    )
  }

  private async watchStormTrial() {
    if (!this.run || !this.run.supportsStorm() || TAPTAP_RULES) {
      this.funnel.rewardRejected('not_ready', stormTrial)
      return
    }
    if (
      this.hasStormVacuum() ||
      this.run.stormTrialUsed ||
      this.run.stormTrialSec > 0 ||
      (this.run.eco.owned('T06') && this.run.eco.owned('W01'))
    ) {
      this.funnel.rewardRejected('limit', stormTrial)
      return
    }
    await this.runRewardedAdFlow(
      stormTrial,
      60,
      target => target.activateStormTrial(60),
      '「飓风吸草器 · 烈焰龙卷」60 秒试玩已激活！',
      'playing',
    )
  }

  // ==================== 抖音版广告武器礼包（A-01，LUA/app/Game.lua:909-984） ====================
  /**
   * 打开礼包弹框（本局暂停）。auto：到点自动弹出，只在正常游玩中弹（暂停、商店、结算、自动化测试都不打断）；
   * 手动（右上角入口 / V 键）可从游玩或暂停菜单打开。
   */
  private openAdWeapon(msg: string, auto: boolean): boolean {
    const run = this.run
    if (!TAPTAP_RULES || !run || !run.adWeaponView().enabled) return false
    if (auto) {
      if ((globalThis as any).__DY_AUTOTEST__) return false
      if (this.page === 'ad_weapon') {
        this.notice = msg
        this.domUi.invalidate()
        return true
      }
      if (this.page !== 'playing' || run.state !== 'playing') return false
    } else if (this.page !== 'playing' && this.page !== 'pause') {
      return false
    }
    this.overlayReturn = this.page === 'pause' ? 'pause' : 'playing'
    this.saveCurrent()
    if (!this.ads.available(coinSupport)) this.refreshAds()
    this.changePage('ad_weapon', msg)
    return true
  }

  private closeAdWeapon() {
    if (this.page !== 'ad_weapon') return
    if (this.activeReward) {
      this.cancelActiveAd()
      return
    }
    this.saveCurrent()
    this.changePage(this.overlayReturn, '')
  }

  private async watchAdWeapon(offerId: string) {
    const run = this.run
    if (!TAPTAP_RULES || !run || this.page !== 'ad_weapon') return
    const offer = run.adWeaponView().offers.find(o => o.id === offerId)
    const placement = offer?.toolId === 'T07' ? mechaTrial : stormTrial
    if (!offer || offer.state !== 'ready') {
      this.funnel.rewardRejected(offer?.state === 'owned' ? 'limit' : 'not_ready', placement)
      return
    }
    await this.runRewardedAdFlow(
      placement,
      1,
      target => Boolean(target.claimAdWeapon(offerId)),
      `已永久解锁并装备「${offer.name}」！` + (offer.toolId === 'T07'
        ? '按 R（或手机「蓝焰炮」键）可发射超载等离子炮。'
        : '已附带烈焰龙卷 Lv1，吸草即可掀起移动火龙卷！'),
    )
  }

  /** A-12：教程 / 爆爽结算页「爆爽玩法」「经典玩法」「去经典模式」——存档回主页再打开对应模式的选场景（LUA/app/Game.lua:1186-1199、:565-570）。 */
  private guideToMode(mode: 'classic' | 'boom') {
    if (!this.run) return
    this.backToHome()
    this.domUi.setSceneMode(mode)
    this.changePage('scenes', '')
  }

  /** A-13：无尽失败卡 / 全通卡「重新开始」「再来一局」：结束这一局（记成绩）后直接新开一局（LUA/app/Game.lua:1117-1123）。 */
  private restartEndlessRun() {
    const er = this.endlessRun
    this.funnel.leaveRun('restart')
    if (er && er.status !== 'complete' && er.status !== 'ended') {
      const r = er.result()
      trackEndlessFinish(r.cleared, r.ms)
      if (er.cleared > 0) this.recordProfileEndless()
      er.finish()
    }
    this.clearEndlessStorage()
    this.endlessRun = null
    this.run = null
    this.startEndless(true)
  }

  // ==================== App Visibility & DOM Input ====================
  private onHide() {
    this.funnel.background()
    this.hidden = true
    this.sfx?.stopAll()
    this.clearInputs()
    if (this.profile.dirty) this.saveProfile()
    if (this.page === 'playing' && this.run) {
      this.pauseGame()
    } else {
      this.saveCurrent()
    }
  }

  private onShow() {
    this.funnel.foreground()
    this.hidden = false
    this.domUi?.measureViewport()
    this.domUi?.invalidate()
    // A return from the host may follow an account switch. Revalidate outside an active purchase.
    this.iapAuthRefreshQueued = true
    this.clearIapFeedback()
    if (!this.iap.isPending) void this.refreshIap(false, true)
  }

  private isDomInteractiveTarget(target: EventTarget | null, x?: number, y?: number): boolean {
    if (this.miniLayer) return x !== undefined && y !== undefined && this.miniLayer.isInteractiveAt(x, y)
    let node = target as Node | null
    if (node && node.nodeType === 3) node = node.parentElement
    const el = node as Element | null
    if (!el || typeof el.closest !== 'function') return false
    return Boolean(el.closest('button, input, a, .hay-interactive, .hay-panel, .hay-skill-canvas, .hay-scene-cover, .hay-scroll'))
  }

  private toTouchPadPoint(clientX: number, clientY: number): [number, number] {
    // #hay-ui-root and .hay-touch-canvas are both fixed/inset-0 to the viewport;
    // avoid getBoundingClientRect() on every touchmove which forces synchronous DOM reflow.
    this.domUi.syncViewportIfChanged()
    return [clientX, clientY]
  }

  private bindDomEvents() {
    const onResize = () => {
      this.fitScreen()
      this.domUi.measureViewport()
      this.clearInputs()
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (this.hidden) return
      const code = e.code
      const firstPress = !this.keys.has(code)
      this.keys.add(code)

      if (code === 'Tab' && this.run && (this.page === 'playing' || this.page === 'shop' || (this.page === 'rogue_panel' && this.run.rogue))) {
        e.preventDefault()
        if (firstPress && !this.activeReward) {
          if (this.page === 'playing') this.openShop()
          else if (this.page === 'rogue_panel') this.closeRoguePanel()
          else this.closeShop()
        }
        return
      }

      if (!firstPress) return

      if (code === 'Escape') {
        if (this.activeReward) return
        if (this.page === 'home') {
          this.domUi.setHomeModal(null)
        } else if (this.page === 'scenes' || this.page === 'leaderboard' || this.page === 'saves') {
          this.changePage('home', '')
        } else if (this.page === 'playing') {
          this.pauseGame()
        } else if (this.page === 'pause') {
          this.resumeGame()
        } else if (this.page === 'shop') {
          this.closeShop()
        } else if (this.page === 'rogue_panel' && this.run && this.run.rogue) {
          this.closeRoguePanel()
        } else if (this.page === 'rogue_drop') {
          this.closeRogueGodOffer()
        } else if (this.page === 'boost' || this.page === 'reward') {
          this.changePage(this.overlayReturn, '')
        } else if (this.page === 'ad_weapon') {
          this.closeAdWeapon()
        } else if (this.page === 'confirm') {
          const back = this.restartTarget?.backTo || 'home'
          this.restartTarget = null
          this.changePage(back, '')
        }
        return
      }

      if (this.page === 'home') {
        if (code === 'Space') {
          e.preventDefault()
          this.domUi.setSceneMode('classic')
          this.changePage('scenes', '')
        } else if (code === 'Enter') {
          e.preventDefault()
          this.startTutorial()
        } else if (code === 'KeyT') {
          this.startTutorial()
        } else if (code === 'KeyL') {
          this.changePage('leaderboard', '')
        }
        return
      }

      if (this.page === 'intro' && (code === 'Space' || code === 'Enter')) {
        e.preventDefault()
        if (this.run?.guide) {
          this.run.guide.finishIntro()
          this.run.wantSave = true
          this.saveCurrent()
        }
        this.changePage('playing', '')
        return
      }

      if (this.page !== 'playing' || !this.run) return

      if (code === 'Space') {
        e.preventDefault()
        this.pressedJump = true
      } else if (code === 'KeyE') {
        this.pressedInteract = true
      } else if (code === 'KeyQ') {
        this.pressedCannon = true
      } else if (code === 'KeyR') {
        this.pressedPlasma = true
      } else if (code === 'KeyF') {
        this.pcAutoFire = !this.pcAutoFire
        if (this.pcAutoFire) this.pressedFire = true
      } else if (code === 'KeyB') {
        this.openBonusModal()
      } else if (code === 'KeyV' && TAPTAP_RULES) {
        if (!this.activeReward) this.openAdWeapon('', false)
      } else if (code === 'Digit8' && TAPTAP_RULES && !this.run.rogue) {
        // 1-8 切换工具，8 = T07 超载蓝焰（LUA/app/Hud.lua:509）
        const tool = TOOLS[7]
        if (tool && this.run.equip(tool.id)) {
          this.saveCurrent()
          this.domUi.invalidate()
        }
      } else if (code >= 'Digit1' && code <= 'Digit7' && this.run.rogue) {
        const wid = this.run.rogue.build.weaponIds()[Number(code.slice(5)) - 1]
        if (wid) this.switchRogueWeapon(wid)
      } else if (code >= 'Digit1' && code <= 'Digit7') {
        const idx = Number(code.slice(5)) - 1
        const tool = TOOLS[idx]
        if (tool && this.run.equip(tool.id)) {
          this.saveCurrent()
          this.domUi.invalidate()
        }
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code)
    }

    const onTouchStart = (e: TouchEvent) => {
      this.lastTouchTs = Date.now()
      if (this.hidden || this.page !== 'playing' || !this.isMobileLayout()) return
      const t0 = e.changedTouches[0]
      if (this.isDomInteractiveTarget(e.target, t0?.clientX, t0?.clientY)) return
      let handled = false
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i]
        const [px, py] = this.toTouchPadPoint(t.clientX, t.clientY)
        if (this.domUi.touchPad.pointerDown(t.identifier, px, py)) handled = true
      }
      if (handled) {
        if (e.cancelable) e.preventDefault()
        e.stopPropagation()
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      this.lastTouchTs = Date.now()
      if (this.hidden || this.page !== 'playing' || !this.isMobileLayout()) return
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i]
        const [px, py] = this.toTouchPadPoint(t.clientX, t.clientY)
        this.domUi.touchPad.pointerMove(t.identifier, px, py)
      }
      const tm0 = e.changedTouches[0]
      if (!this.isDomInteractiveTarget(e.target, tm0?.clientX, tm0?.clientY)) {
        if (e.cancelable) e.preventDefault()
        e.stopPropagation()
      }
    }

    const onTouchEnd = (e: TouchEvent) => {
      this.lastTouchTs = Date.now()
      for (let i = 0; i < e.changedTouches.length; i++) {
        this.domUi.touchPad.pointerUp(e.changedTouches[i].identifier)
      }
    }

    const onMouseDown = (e: MouseEvent) => {
      if (Date.now() - this.lastTouchTs < 700) return
      if (this.hidden || this.page !== 'playing' || !this.run) return
      if (this.isDomInteractiveTarget(e.target, e.clientX, e.clientY)) return
      if (this.isMobileLayout()) {
        if (e.button === 0) {
          const [px, py] = this.toTouchPadPoint(e.clientX, e.clientY)
          this.mobileSimMouseDown = true
          if (this.domUi.touchPad.pointerDown(-1, px, py)) {
            if (e.cancelable) e.preventDefault()
            e.stopPropagation()
          }
        }
        return
      }
      this.lastMouseX = e.clientX
      this.lastMouseY = e.clientY
      if (e.button === 0) {
        this.mouseLeft = true
        this.pressedFire = true
      } else if (e.button === 2) {
        this.mouseRight = true
        if (this.run.canPickNeedle || this.run.canPlaceNeedle) {
          this.pressedInteract = true
        } else if (this.run.plasmaAvailable()) {
          this.pressedPlasma = true
        }
      }
    }

    const onMouseMove = (e: MouseEvent) => {
      if (Date.now() - this.lastTouchTs < 700) return
      if (this.hidden || this.page !== 'playing' || !this.run) return
      if (this.isMobileLayout()) {
        if (this.mobileSimMouseDown) {
          const [px, py] = this.toTouchPadPoint(e.clientX, e.clientY)
          this.domUi.touchPad.pointerMove(-1, px, py)
        }
        return
      }
      if (typeof document !== 'undefined' && document.pointerLockElement) {
        this.lookDeltaX += e.movementX || 0
        this.lookDeltaY += e.movementY || 0
      } else if (this.mouseRight || this.mouseLeft) {
        this.lookDeltaX += e.clientX - this.lastMouseX
        this.lookDeltaY += e.clientY - this.lastMouseY
      }
      this.lastMouseX = e.clientX
      this.lastMouseY = e.clientY
    }

    const onMouseUp = (e: MouseEvent) => {
      if (Date.now() - this.lastTouchTs < 700) return
      if (this.mobileSimMouseDown && e.button === 0) {
        this.mobileSimMouseDown = false
        this.domUi.touchPad.pointerUp(-1)
      }
      if (e.button === 0) this.mouseLeft = false
      if (e.button === 2) this.mouseRight = false
    }

    const onWheel = (e: WheelEvent) => {
      if (this.hidden || this.page !== 'playing' || !this.run || this.isMobileLayout()) return
      if (this.isDomInteractiveTarget(e.target, e.clientX, e.clientY)) return
      const owned = TOOLS.filter(t => this.run!.eco.owned(t.id))
      if (owned.length <= 1) return
      const curIdx = Math.max(0, owned.findIndex(t => t.id === this.run!.eco.equipped))
      const dir = e.deltaY > 0 ? 1 : -1
      const next = owned[(curIdx + dir + owned.length) % owned.length]
      if (next && this.run.equip(next.id)) {
        this.saveCurrent()
        this.domUi.invalidate()
      }
    }

    const onContextMenu = (e: MouseEvent) => {
      if (this.page === 'playing') e.preventDefault()
    }

    window.addEventListener('resize', onResize)
    window.addEventListener('orientationchange', onResize)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('touchstart', onTouchStart, { passive: false, capture: true })
    window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
    window.addEventListener('touchend', onTouchEnd, true)
    window.addEventListener('touchcancel', onTouchEnd, true)
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('mousemove', onMouseMove, true)
    window.addEventListener('mouseup', onMouseUp, true)
    window.addEventListener('wheel', onWheel, { passive: true, capture: true })
    window.addEventListener('contextmenu', onContextMenu, true)
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (this.run?.wantSave) this.saveCurrent()
        this.funnel.background()
      } else {
        this.funnel.foreground()
      }
    }
    const onPageHide = () => {
      if (this.run?.wantSave) this.saveCurrent()
      this.funnel.pageHide()
    }
    const onPageShow = () => this.funnel.pageShow()
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)

    this.cleanupDomListeners = () => {
      window.removeEventListener('resize', onResize)
      window.removeEventListener('orientationchange', onResize)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('touchstart', onTouchStart, true)
      window.removeEventListener('touchmove', onTouchMove, true)
      window.removeEventListener('touchend', onTouchEnd, true)
      window.removeEventListener('touchcancel', onTouchEnd, true)
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('mousemove', onMouseMove, true)
      window.removeEventListener('mouseup', onMouseUp, true)
      window.removeEventListener('wheel', onWheel, true)
      window.removeEventListener('contextmenu', onContextMenu, true)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
    }
  }

  // ==================== Per-Frame Update ====================
  /**
   * A-18：海草塔放针后先存成功状态，留 1.6 秒展示（针在展示台上闪光）再结转进整备面板（LUA/app/RogueFlow.lua:377-383）。
   * 展示期间返回 true，本帧不切页。
   */
  private rogueCelebrating(run: GameSession, dt: number): boolean {
    if (!TAPTAP_RULES || !run.rogue || !this.rogueRun || this.resultHandledFor === run) return false
    if (this.rogueCelebrateFor !== run) {
      this.rogueCelebrateFor = run
      this.rogueCelebrateLeft = 1.6
      this.sfx.setFlame(false)
      this.saveRogue()
    }
    this.rogueCelebrateLeft -= dt
    if (this.rogueCelebrateLeft > 0) return true
    this.rogueCelebrateFor = null
    return false
  }

  private currentGuideCard(dt: number): GuideCardView | null {
    if (!this.run?.guide) return null
    const card = this.run.guide.update(dt)
    this.funnel.guide(this.run.guide.done, card?.id)
    return card
  }

  private buildWorldTags(run: GameSession, guideCard: GuideCardView | null): WorldProjectedTag[] {
    const tags: WorldProjectedTag[] = []
    const vw = Math.max(1, window.innerWidth || 852)
    const vh = Math.max(1, window.innerHeight || 393)

    // 1. Needle stand tag
    if (!run.level.escape) {
      const st = run.stand
      const dist = Math.hypot(run.player.x - st.x, run.player.z - st.z)
      if (run.needle.state === 'placed' || run.needle.state === 'picked' || dist < 9) {
        const proj = this.world.projectToScreen(st.x, st.topY + 0.55, st.z, vw, vh)
        if (proj.front) {
          const text =
            run.needle.state === 'placed'
              ? '金针已归位'
              : run.needle.state === 'picked'
              ? `放针展示台 · ${dist.toFixed(1)}m`
              : '入口展示台'
          tags.push({
            key: 'stand',
            x: proj.x,
            y: proj.y,
            text,
            tone: run.needle.state === 'picked' ? 'gold' : 'cream',
          })
        }
      }
    }

    // 1b. Needle tag (Maker Hud.needleTag): once exposed, or 99% cleared with the needle still
    // under the last crumbs, mark it on screen; off-screen the goal banner gives the direction.
    const goal = run.needleGoal()
    if (goal && goal.kind === 'needle') {
      const n = run.needle
      const proj = this.world.projectToScreen(n.x, n.y + 0.45, n.z, vw, vh)
      if (proj.front && proj.x > 0 && proj.x < vw && proj.y > vh * 0.2 && proj.y < vh * 0.82) {
        tags.push({
          key: 'needle',
          x: proj.x,
          y: proj.y,
          text: n.state === 'exposed' ? '金针在这里 · 拾取' : '针在这里 · 清开残草',
          tone: 'gold',
        })
      }
    }

    // 2. Tutorial marker
    if (guideCard?.marker) {
      const m = guideCard.marker
      const proj = this.world.projectToScreen(m.x, m.y + 0.35, m.z, vw, vh)
      if (proj.front) {
        tags.push({
          key: 'guide_marker',
          x: proj.x,
          y: proj.y,
          text: `▼ ${m.text}`,
          tone: 'marker',
        })
      }
    }

    // 3. Settled bubble pickups
    for (const pk of run.crates.pickups) {
      if (pk.age < run.crates.revealOf(pk)) continue
      const proj = this.world.projectToScreen(pk.x, pk.y + 0.45, pk.z, vw, vh)
      if (proj.front) {
        const b = SKILL_TREE.buffs[pk.buff]
        const aimed = run.aimPickup?.id === pk.id
        tags.push({
          key: 'pk_' + pk.id,
          x: proj.x,
          y: proj.y,
          text: b?.name || '强化道具',
          sub: aimed ? b?.desc : undefined,
          tone: 'bubble',
        })
      }
    }

    // 3b. Exposed Treasure Curios & Rusty Decoys
    if (run.treasure) {
      for (const curio of run.treasure.curios) {
        if (curio.state !== 'exposed') continue
        const proj = this.world.projectToScreen(curio.x, curio.y + 0.55, curio.z, vw, vh)
        if (proj.front) {
          tags.push({
            key: 'curio_' + curio.id,
            x: proj.x,
            y: proj.y,
            text: '🏺 传家奇物盲盒 · 拾取',
            tone: 'gold',
          })
        }
      }
      for (const decoy of run.treasure.decoys) {
        if (decoy.state !== 'exposed') continue
        const proj = this.world.projectToScreen(decoy.x, decoy.y + 0.45, decoy.z, vw, vh)
        if (proj.front) {
          tags.push({
            key: 'decoy_' + decoy.id,
            x: proj.x,
            y: proj.y,
            text: `🔩 ${decoy.name} · 引爆清理`,
            tone: 'cream',
          })
        }
      }
    }

    // 3c. Rogue Tower Exposed Fake Needles & Decoys & Boss Shell
    if (run.rogue) {
      if (run.rogue.bossShellHp > 0 && (run.needle.state === 'buried' || run.needle.state === 'exposed')) {
        const proj = this.world.projectToScreen(run.needle.x, run.needle.y + 0.95, run.needle.z, vw, vh)
        if (proj.front) {
          tags.push({
            key: 'rogue_boss_shell',
            x: proj.x,
            y: proj.y,
            text: `🛡️ 护针硬壳 · 剩余 ${Math.ceil(run.rogue.bossShellHp)}`,
            tone: 'gold',
          })
        }
      }
      for (const fn of run.rogue.fakeNeedles) {
        if (fn.state !== 'exposed') continue
        const proj = this.world.projectToScreen(fn.x, fn.y + 0.45, fn.z, vw, vh)
        if (proj.front) {
          tags.push({ key: 'fn_' + fn.id, x: proj.x, y: proj.y, text: '🪞 疑似金针…', tone: 'cream' })
        }
      }
    }

    // 4. Floating animal / parade shouts
    for (const sh of this.shouts) {
      const proj = this.world.projectToScreen(sh.x, sh.y + 0.45 + sh.age * 0.7, sh.z, vw, vh)
      if (proj.front) {
        tags.push({
          key: 'sh_' + sh.id,
          x: proj.x,
          y: proj.y,
          text: sh.text,
          tone: sh.red ? 'red' : 'gold',
        })
      }
    }

    return tags
  }

  private buildUiState(dt: number, guideCard: GuideCardView | null) {
    const mobile = this.isMobileLayout()
    const activeToast = this.page === 'playing' && this.time < this.toastUntil ? this.toastText : ''
    const effectiveNotice = this.page === 'playing' ? activeToast : this.notice
    const rogueWallet = this.rogueRun ? this.rogueWallet() : 0

    return {
      page: this.page,
      mobile,
      settings: this.settings,
      notice: effectiveNotice,
      adAvailable: this.hasAdFreePass() || (this.ads.available(coinSupport) && !this.rogueAdDown()),
      adWaiting: Boolean(this.activeReward),
      adFreeOwned: this.hasAdFreePass(),
      mechaOwned: this.hasMechaSkin(),
      mechaEnabled: this.settings.mechaSkin ?? true,
      stormOwned: this.hasStormVacuum(),
      stormEnabled: this.settings.stormVacuum ?? true,
      iapStatus: this.iap.readyStatus,
      iapPending: this.iapPending,
      iapRecovery: this.iap.recovery,
      iapNotice: this.iapNotice,
      saves: this.saves,
      endlessSave: this.endlessSave,
      endlessRun: this.endlessRun,
      rogueSave: this.rogueSave,
      rogueRun: this.rogueRun,
      rogueWallet,
      rogueGodFocus: this.rogueGodFocus,
      rogueAdAvailable: this.hasAdFreePass() || (this.ads.available(rogueGodUnlock) && !this.rogueAdDown()),
      run: this.run,
      profile: this.profile,
      relics: this.relics,
      clearInfo: this.page === 'result' && this.run && this.lastClear?.runId === this.run.runId ? this.lastClear : null,
      shownStraws: this.shownStraws,
      guideCard,
      worldTags: this.page === 'playing' && this.run ? this.buildWorldTags(this.run, guideCard) : this.emptyWorldTags,
      dt,
      sidebar: this.sidebar ? this.sidebar.view() : null,
      douyinRank: this.douyinRank ? this.douyinRank.view(this.profile.data) : null,
    }
  }

  update(dt: number) {
    if (this.hidden || !this.world || !this.domUi) return
    this.funnel.tick()
    this.time += dt
    this.flushTitleToasts()
    this.expireRogueOffers()
    if (this.profile.dirty && this.time >= this.profileNextSaveAt) this.saveProfile()

    // Decay floating shouts
    for (let i = this.shouts.length - 1; i >= 0; i--) {
      this.shouts[i].age += dt
      if (this.shouts[i].age >= 1.15) this.shouts.splice(i, 1)
    }

    const run = this.run
    const mobile = this.isMobileLayout()
    let firingNow = false

    // 抖音侧边栏礼包：进入关卡后发放待领金币
    if (this.sidebar && run && this.page === 'playing') {
      const gift = this.sidebar.takePendingCoins()
      if (gift > 0) {
        run.eco.credit(gift)
        run.wantSave = true
        this.saveCurrent()
        this.showToast(`侧边栏礼包 +${gift} 金币已到账！`, 3)
      }
    }

    if (this.page === 'playing' && run) {
      const sensScale = 0.22 * (0.4 + this.settings.sensitivity * 0.12)
      const invY = this.settings.invertY ? -1 : 1

      const padPress = mobile ? this.domUi.touchPad.consumePresses() : null
      if (padPress) {
        if (padPress.fire) this.pressedFire = true
        if (padPress.jump) this.pressedJump = true
        if (padPress.interact) this.pressedInteract = true
        if (padPress.cannon) this.pressedCannon = true
        if (padPress.plasma) this.pressedPlasma = true
      }
      const lx = this.lookDeltaX + (padPress ? padPress.lookX * 1.35 : 0)
      const ly = this.lookDeltaY + (padPress ? padPress.lookY * 1.35 : 0)
      this.lookDeltaX = 0
      this.lookDeltaY = 0

      const arrowX = (this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('ArrowLeft') ? 1 : 0)
      const arrowY = (this.keys.has('ArrowDown') ? 1 : 0) - (this.keys.has('ArrowUp') ? 1 : 0)
      if (lx || ly || arrowX || arrowY) {
        run.player.look((lx + arrowX * 14 * dt * 60) * sensScale, (ly + arrowY * 11 * dt * 60) * sensScale * invY)
      }

      const padMove = mobile ? this.domUi.touchPad.movement() : { x: 0, z: 0 }
      const kbX = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0)
      const kbZ = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0)
      const mx = Math.max(-1, Math.min(1, padMove.x + kbX))
      const mz = Math.max(-1, Math.min(1, padMove.z + kbZ))

      const fireHeld =
        this.mouseLeft ||
        this.pcAutoFire ||
        this.keys.has('KeyF') ||
        (mobile && this.domUi.touchPad.fireHeld())
      const firePressed = this.pressedFire
      const jumpPressed = this.pressedJump
      const jumpHeld = this.keys.has('Space') || (mobile && this.domUi.touchPad.jumpHeld())
      const interactPressed = this.pressedInteract
      const interactHeld = this.keys.has('KeyE') || (mobile && this.domUi.touchPad.interactHeld())
      const cannonPressed = this.pressedCannon
      const plasmaPressed = this.pressedPlasma
      const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || (mobile && Math.hypot(padMove.x, padMove.z) > 0.88)

      const pInput: PlayerInput = {
        moveX: mx,
        moveZ: mz,
        sprint,
        jump: jumpPressed,
        jumpHeld,
        fireHeld,
        firePressed,
        interactPressed,
        interactHeld,
        cannonPressed,
        plasmaPressed,
        pickRadius: mobile ? 0.24 : 0.14,
      }

      const prevState = run.state
      if (mx || mz) this.funnel.milestone('first_move')
      if (fireHeld || firePressed || jumpPressed || interactPressed || cannonPressed || plasmaPressed) this.funnel.milestone('first_action')
      const steps = run.frame(dt, pInput)
      if (steps > 0 || run.state !== 'playing') {
        this.pressedFire = false
        this.pressedJump = false
        this.pressedInteract = false
        this.pressedCannon = false
        this.pressedPlasma = false
      }
      this.funnel.progress(run.clearedPercent())
      if (run.guide) this.funnel.guide(run.guide.done)

      const tDef = run.toolDef()
      firingNow = Boolean((tDef.fire || tDef.wind || tDef.rogueKind === 'laser') && tDef.cadence === null && fireHeld && run.tools.switchTimer <= 0)
      this.sfx.setFlame(firingNow)

      // Effects, audio and autosave must never stop the result switch below.
      try {
        // Dispatch world visual & audio events
        const events = run.popEvents()
        try {
          this.runTracker.onEvents(run, events)
          this.announceTitles(this.runTracker.tick(run))
        } catch (err) {
          this.logFrameError('profile tracker', err)
        }
        let godDrop: RogueWeaponId | null = null
        let adWeaponMsg = '', adWeaponName = ''
        for (const ev of events) {
          // 抖音版（TapTap 规则）稻草怪提示照搬 TapTap 文案；233 规则下返回 null，走原来的分支。
          const monsterTip = tapTapMonsterToast(ev)
          if (monsterTip) { this.showToast(monsterTip, 3.0); continue }
          if (ev.type === 'Shout') {
            this.shouts.push({
              id: this.shoutSeq++,
              x: ev.x,
              y: ev.y,
              z: ev.z,
              text: ev.text,
              red: Boolean(ev.red),
              age: 0,
            })
          } else if (ev.type === 'EscapePickup') {
            this.showToast(ev.upgrade ? `收集 ${ev.name} · 解锁 ${ev.upgrade}！` : `收集 ${ev.name} +${ev.amount}`)
          } else if (ev.type === 'EscapeIgnite') {
            this.showToast('草墙已引燃，正在持续烧开通道！')
          } else if (ev.type === 'TimeAdded') {
            this.showToast(`蓝色沙漏生效：时间 +${ev.sec} 秒！`)
          } else if (ev.type === 'DisasterNotice') {
            this.showToast(ev.text, 3.5)
          } else if (ev.type === 'SiegeMoved') {
            this.showToast('警告：稻草人冲入草堆，金针位置已被转移！', 3.5)
          } else if (ev.type === 'MonsterInterrupted') {
            this.showToast('漂亮！击中草垛精弱点，打断埋针！', 3.0)
          } else if (ev.type === 'NeedleStateChanged' && ev.to === 'exposed') {
            trackNeedleExposed(run.levelId)
            this.funnel.milestone('needle_exposed')
            this.showToast('叮！金针已在草堆中露出金色反光！', 3.5)
          } else if (ev.type === 'NeedleStateChanged' && ev.to === 'picked') {
            this.funnel.milestone('needle_picked')
          } else if (ev.type === 'RogueGodDrop') {
            const def = ROGUE_WEAPON_BY_ID[ev.weaponId as RogueWeaponId]
            if (def) {
              this.sfx.play('confirm')
              godDrop = def.id
            }
          } else if (ev.type === 'PlasmaCooldown') {
            this.showToast(`超载等离子炮充能中（还需 ${ev.wait} 秒）`, 1.4)
          } else if (ev.type === 'AdWeaponUnlocked') {
            // A-01：到点自动暂停并弹出礼包（LUA/app/Game.lua:1527-1533）
            adWeaponMsg = `已解锁「${ev.name || '广告超级武器'}」，看广告即可本局永久免费领取！`
            adWeaponName = ev.name || ''
          } else if (ev.type === 'MechaTrialEnded') {
            this.syncRunMecha(false)
            // B-04：抖音版没有试玩与内购，不再提示
            if (!TAPTAP_RULES && !this.hasMechaSkin()) {
              this.showToast(IAP_ENABLED
                ? `超载蓝焰 60 秒试玩已结束，商店仅 ${MECHA_SKIN_PRODUCT.priceText} 即可永久解锁！`
                : '超载蓝焰 60 秒试玩已结束，商店里可再次看视频试玩。', 4.2)
            }
          } else if (ev.type === 'StormTrialEnded') {
            this.syncRunStorm(false)
            if (!TAPTAP_RULES && !this.hasStormVacuum()) {
              this.showToast(`飓风吸草器 60 秒试玩已结束，商店仅 ${STORM_VACUUM_PRODUCT.priceText} 即可永久解锁！`, 4.2)
            }
          } else if (ev.type === 'RelicFound') {
            const res = this.relics.unlock(ev.relicId)
            const tag = res?.isNew ? '【新图鉴】' : ''
            this.showToast(`${ev.icon || '🏺'} 发现传家奇物 ${tag}「${ev.name}」+${ev.coins} 金币（${ev.foundCount}/${ev.total}）`, 4.0)
          } else if (ev.type === 'DecoyBlasted') {
            this.showToast(`💥 炸碎生锈废铁「${ev.name}」+${ev.coins} 金币`, 2.6)
          } else if (ev.type === 'TornadoSpawned') {
            this.showToast(ev.reason === 'combo' ? '🔥🌪 余烬联动！掀起移动烈焰龙卷！' : '🔥🌪 暴风蓄满！烈焰龙卷出击！', 2.4)
          } else if (ev.type === 'BossShellBroken') {
            this.showToast('🛡️ 护针硬壳已击碎！快把金针拿回去！', 3.0)
          } else if (ev.type === 'NeedleBlinked') {
            this.showToast(ev.leftBlinks > 0 ? `💨 金针受惊逃跑了！（还会逃 ${ev.leftBlinks} 次，磁力锚定可定身）` : '💨 金针最后一次瞬移后已精疲力竭，快去抓它！', 3.4)
          } else if (ev.type === 'FakeNeedleBroken') {
            this.showToast(`🪞 识破铜色幻影假针！+${ev.coins} 金币`, 2.2)
          } else if (ev.type === 'DualNeedleNext') {
            this.showToast(`🔱 已放回第 ${ev.done}/${ev.total} 根金针！快找下一根！`, 3.2)
          }
        }
        if (godDrop && run.rogue && run.state === 'playing') {
          // 宝箱开出神装：暂停本层，弹框看视频解锁（关闭后 HUD 顶部保留 5 分钟）。
          this.openRogueGodOffer(godDrop)
        }
        if (adWeaponMsg) {
          this.sfx.play('confirm')
          if (!this.openAdWeapon(adWeaponMsg, true)) {
            this.showToast(`广告武器解锁：${adWeaponName}（点右上角按钮${mobile ? '' : '或按 V'}领取）`, 3.5)
          }
        }

        const sfxList = this.world.handleEvents(run, events)
        for (const sName of sfxList) {
          if (sName !== 'flame') this.sfx.play(sName as SfxName)
        }

        if (this.time >= this.nextCountRefresh) {
          this.shownStraws = run.displayRemaining()
          this.nextCountRefresh = this.time + 0.15
        }

        // Adaptive smoothness guard for low-end mobile WebViews
        if (!this.autoLowQuality && this.settings.renderMode !== 'low' && dt > 0.005 && dt < 0.25) {
          this.slowFrameAcc += dt
          this.slowFrameCount++
          if (this.slowFrameCount >= 90) {
            if (this.slowFrameAcc / this.slowFrameCount > 0.032) {
              this.autoLowQuality = true
              this.applySettingsToRuntime()
            }
            this.slowFrameAcc = 0
            this.slowFrameCount = 0
          }
        }

        // Coalesce & defer mid-combat autosaves off heavy fire/mesh-rebuild frames;
        // apply exponential backoff (5s -> 10s -> 20s -> 40s -> 60s) on storage errors
        // so failed writes never amplify into a per-frame RLE/JSON/storage retry storm.
        if (run.wantSave) {
          if (this.wantSaveSince < 0) this.wantSaveSince = this.time
          if (this.time >= this.autoSaveRetryAt) {
            const sinceLast = this.time - this.lastAutoSaveAt
            const waited = this.time - this.wantSaveSince
            const quietFrame = !firingNow && run.grid.dirty.size === 0 && run.plasmaOrbs.length === 0
            if ((sinceLast >= 5.0 && quietFrame) || waited >= 8.5) {
              if (!this.saveCurrent()) {
                this.autoSaveFailCount = Math.min(6, this.autoSaveFailCount + 1)
                const backoffSec = Math.min(60, 5 * Math.pow(2, this.autoSaveFailCount - 1))
                this.autoSaveRetryAt = this.time + backoffSec
              }
            }
          }
        } else {
          this.resetAutoSaveState()
        }
      } catch (err) {
        this.logFrameError('frame effects', err)
      }

      // Check mode transitions (result / timeup). A cleared run must never stay on the
      // playing page: besides the normal edge (prevState !== 'result'), self-heal when the
      // state is already 'result' here (resumed from pause, restored save, or an earlier
      // frame that threw before switching). Clear bookkeeping runs once per session.
      if (run.state === 'result' && !this.rogueCelebrating(run, dt)) {
        if (run.rogue && this.rogueRun) {
          if (this.resultHandledFor !== run) {
            this.resultHandledFor = run
            this.funnel.outcome('complete')
            this.sfx.setFlame(false)
            this.profile.recordNeedle()
            this.profile.recordRogueFloor(this.rogueRun.floor)
            this.announceTitles(this.profile.checkTitles())
            this.saveProfile()
            this.douyinRank?.submitRogueFloor(this.rogueRun.floor)
            trackEndlessStageClear(this.rogueRun.floor, `rogue_f${this.rogueRun.floor}`)
            const { bossReward } = this.rogueRun.onFloorClear(run.playTime, run.eco.balance)
            this.run = null
            this.rogueGodFocus = null
            this.saveRogue()
            this.notice = bossReward ? '👑 Boss 通关奖励：1 次免费升级！' : `第 ${this.rogueRun.floor - 1} 层通关！整备一下再上楼`
          }
          this.changePage('rogue_panel', this.notice)
          return
        }
        const endless = Boolean(this.endlessRun && run.adSource === this.endlessRun)
        if (this.resultHandledFor !== run) {
          this.resultHandledFor = run
          try {
            // Guide.update stops once the needle is placed; record these observed
            // final objectives before returning to the result page.
            if (run.guide && run.needle.state === 'placed') {
              this.funnel.guide(Array.from(run.guide.done).concat(['g_find', 'g_pick', 'g_return']))
            }
            this.funnel.outcome('complete')
            this.sfx.setFlame(false)
            if (endless && this.endlessRun) {
              const clearedBefore = this.endlessRun.cleared
              this.endlessRun.onCleared(run)
              trackEndlessStageClear(this.endlessRun.cleared, run.levelId)
              if (this.endlessRun.cleared > clearedBefore) {
                this.profile.recordNeedle()
                this.announceTitles(this.profile.checkTitles())
              }
              if (this.endlessRun.status === 'complete') this.recordProfileEndless()
              this.saveEndless()
            } else {
              this.recordProfileClear(run)
              trackLevelClear(run.levelId, run.stats.success?.playTime ?? 0)
              this.saveCurrent()
              if (TAPTAP_RULES && run.level.tutorial) this.markTutorialCleared()
            }
          } catch (err) {
            this.logFrameError('level clear', err)
          }
        }
        this.changePage(endless ? 'endless' : 'result', '')
        return
      }
      // Back to playing (e.g. post-clear exploration): a later clear is recorded again.
      if (this.resultHandledFor === run) this.resultHandledFor = null

      if (run.state === 'timeup' && prevState !== 'timeup') {
        this.funnel.outcome('failed')
        this.sfx.setFlame(false)
        trackLevelTimeup(run.levelId)
        if (run.rogue && this.rogueRun) {
          this.saveRogue()
          this.changePage('result', '')
          return
        }
        if (this.endlessRun && run.adSource === this.endlessRun) {
          this.endlessRun.onTimeUp(run)
          this.saveEndless()
          this.changePage('endless', '')
          return
        } else if (run.disaster) {
          this.saveCurrent()
          this.changePage('result', '')
          return
        }
      }
    } else {
      this.sfx.setFlame(false)
    }

    if (run) {
      this.world.draw(run, this.time, firingNow, mobile)
    }

    const guideCard = this.currentGuideCard(dt)
    this.domUi.render(this.buildUiState(dt, guideCard))
  }
}
