import {
  _decorator, Component, Game, ResolutionPolicy, game, screen, sys, view,
} from 'cc'
import {
  boomFirepower, boomSupply, coinSupport, disabledAds, disasterAid, endlessRevive, escapeSupply,
  loadRewardedAds, newAdRewardRequest, persistAdReward,
  type AdPlacement, type AdRewardRequest, type DurableAdState, type RewardedAds,
} from './Ads'
import {
  BOOM_CFG, CAMERA_CFG, ENDLESS_CFG, HAY_CFG, LEVELS, SCENES, SKILL_TREE, TOOLS,
} from './game/config'
import { EndlessRun, LeaderboardStore, type GuideCardView } from './game/modes'
import { GameSession } from './game/session'
import type { PlayerInput } from './game/systems'
import { Sfx, type SfxName } from './Sfx'
import { DomUi, type GameSettings, type UiPage, type WorldProjectedTag } from './ui/DomUi'
import { World } from './World'

const SETTINGS_KEY = 'needle-haystack.v2.settings'
const SAVE_PREFIX = 'needle-haystack.v2.save.'
const ENDLESS_KEY = 'needle-haystack.v2.endless'
const ENDLESS_STAGE_KEY = 'needle-haystack.v2.endless.stage'
const AD_LEDGER_KEY = 'needle-haystack.v2.adledger'

const SAVABLE_LEVELS = [
  'barn_test', 'barn_main', 'barn_boom',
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
}

@_decorator.ccclass('NeedleGame')
export class Boot extends Component {
  private world!: World
  private sfx!: Sfx
  private domUi!: DomUi
  private readonly leaderboard = new LeaderboardStore()

  private ads: RewardedAds = disabledAds
  private activeReward: AdRewardRequest | null = null
  private adLedger: DurableAdState = {}

  private settings: GameSettings = { ...DEFAULT_SETTINGS }
  private readonly saves: Record<string, any> = {}
  private endlessSave: any | null = null

  private run: GameSession | null = null
  private endlessRun: EndlessRun | null = null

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

  private cleanupDomListeners: (() => void) | null = null

  start() {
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

      onFinishIntro: () => {
        if (this.run?.guide) {
          this.run.guide.finishIntro()
          this.saveCurrent()
        }
        this.changePage('playing', '')
      },
      onPause: () => this.pauseGame(),
      onResume: () => this.resumeGame(),
      onReturnEntrance: () => {
        if (!this.run) return
        this.run.player.returnToEntrance()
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

      onOpenBonusModal: () => this.openBonusModal(),
      onCloseOverlay: () => this.changePage(this.overlayReturn, ''),
      onWatchCoinSupport: () => { void this.watchCoinSupport() },
      onWatchBoomStep: () => { void this.watchBoomOrEscapeStep() },
      onWatchFirepower: buffId => { void this.watchFirepower(buffId) },
      onWatchEndlessRevive: () => { void this.watchEndlessRevive() },
      onWatchDisasterAid: offerId => { void this.watchDisasterAid(offerId) },
      onCancelAdWait: () => this.cancelActiveAd(),

      onEndlessBeginStage: () => {
        if (!this.endlessRun) return
        this.endlessRun.begin()
        this.saveEndless()
        this.changePage('playing', '')
      },
      onEndlessNextStage: () => this.advanceEndlessStage(),
      onEndlessRetryPractice: () => this.retryEndlessPractice(),
      onEndlessFinish: () => this.finishEndlessRun(),
      onContinuePostClear: () => {
        if (!this.run) return
        this.run.continueAfterClear()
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
    })

    this.bindDomEvents()
    game.on(Game.EVENT_HIDE, this.onHide, this)
    game.on(Game.EVENT_SHOW, this.onShow, this)

    this.refreshAds()
    void this.loadAssets()
  }

  onDestroy() {
    this.activeReward = null
    this.ads.cancel?.()
    game.off(Game.EVENT_HIDE, this.onHide, this)
    game.off(Game.EVENT_SHOW, this.onShow, this)
    this.cleanupDomListeners?.()
    this.sfx?.stopAll()
    this.world?.dispose()
    this.domUi?.dispose()
  }

  private fitScreen() {
    const dpr = Math.max(1, screen.devicePixelRatio || 1)
    const targetDpr = this.isMobileLayout() ? Math.min(1.35, dpr) : Math.min(1.75, dpr)
    const scale = Math.min(1, targetDpr / dpr)
    if (typeof (screen as any).resolutionScale === 'number' && Math.abs((screen as any).resolutionScale - scale) > 0.02) {
      ;(screen as any).resolutionScale = scale
    }
    const { width, height } = screen.windowSize
    const policy = width * 540 >= height * 960 ? ResolutionPolicy.FIXED_HEIGHT : ResolutionPolicy.FIXED_WIDTH
    view.setDesignResolutionSize(960, 540, policy)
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

  private applySettingsToRuntime() {
    if (this.world) this.world.cameraDist = this.settings.cameraDistance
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
  }

  private persistSettings() {
    try {
      sys.localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
    } catch {
      // ignore storage quota errors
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
    this.domUi.render(this.buildUiState(0, null))
    try {
      await Promise.all([this.world.load(), this.sfx.load()])
      if (!this.isValid) return
      this.world.setMenuPose()
      this.changePage('home', '')
    } catch (err) {
      console.error(err)
      if (!this.isValid) return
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
    this.domUi?.touchPad.resetTouches()
    this.sfx?.setFlame(false)
  }

  private changePage(next: UiPage, notice = this.notice) {
    this.page = next
    this.notice = notice
    this.clearInputs()
    this.domUi.invalidate()
    this.domUi.render(this.buildUiState(0, this.currentGuideCard(0)))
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
    this.endlessRun = null
    const existing = !fresh ? this.saves[levelId] : null
    let session: GameSession
    let restored = false
    try {
      if (existing) {
        session = GameSession.fromSnapshot(existing)
        restored = true
      } else {
        session = new GameSession({
          levelId,
          seed: freshSeed(),
          ranked: !fresh ? false : true,
        })
      }
    } catch {
      session = new GameSession({ levelId, seed: freshSeed(), ranked: true })
      restored = false
    }

    if (session.tutorial) session.tutorial.enabled = this.settings.tutorial
    this.run = session
    this.shouts.length = 0
    this.toastText = ''
    this.world.reset()
    this.shownStraws = session.displayRemaining()
    this.nextCountRefresh = 0
    this.saveCurrent()

    if (session.guide?.needsIntro()) {
      this.changePage('intro', '')
      return
    }
    if (session.state === 'result') {
      this.changePage('result', '')
      return
    }
    if (!restored && session.boom && !session.boom.complete()) {
      this.overlayReturn = 'playing'
      this.changePage('boost', '')
      return
    }
    this.changePage('playing', '')
  }

  // ==================== Endless 7-Stage Flow ====================
  private startEndless(fresh: boolean) {
    if (!fresh && this.endlessSave && this.endlessSave.status !== 'ended' && this.endlessSave.status !== 'complete') {
      try {
        const er = EndlessRun.restore(this.endlessSave)
        let stSession: GameSession | null = null
        const rawStage = sys.localStorage.getItem(ENDLESS_STAGE_KEY)
        if (rawStage) {
          const parsedStage = JSON.parse(rawStage)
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
        this.world.reset()
        this.shownStraws = stSession.displayRemaining()
        this.nextCountRefresh = 0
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
    this.shouts.length = 0
    this.toastText = ''
    this.world.reset()
    this.shownStraws = stSession.displayRemaining()
    this.nextCountRefresh = 0
    this.saveEndless()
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
    this.world.reset()
    this.shownStraws = nextSession.displayRemaining()
    this.nextCountRefresh = 0
    this.saveEndless()
    this.changePage('endless', '')
  }

  private retryEndlessPractice() {
    if (!this.endlessRun) return
    const carry = this.endlessRun.retryStage()
    const retrySession = new GameSession({
      levelId: this.endlessRun.levelId(),
      seed: this.endlessRun.levelSeed(),
      carry,
      ranked: false,
    })
    retrySession.adSource = this.endlessRun
    this.run = retrySession
    this.world.reset()
    this.shownStraws = retrySession.displayRemaining()
    this.nextCountRefresh = 0
    this.saveEndless()
    this.changePage('endless', '')
  }

  private finishEndlessRun() {
    if (this.endlessRun) {
      if (this.endlessRun.ranks() && this.endlessRun.cleared > 0) {
        const r = this.endlessRun.result()
        this.leaderboard.recordEndless(r.cleared, r.ms)
      }
      this.endlessRun.finish()
    }
    this.clearEndlessStorage()
    this.endlessRun = null
    this.run = null
    this.world.reset()
    this.world.setMenuPose()
    this.changePage('home', '')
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
      const eSnap = this.endlessRun.snapshot()
      const sSnap = this.run.snapshot()
      this.endlessSave = eSnap
      sys.localStorage.setItem(ENDLESS_KEY, JSON.stringify(eSnap))
      sys.localStorage.setItem(ENDLESS_STAGE_KEY, JSON.stringify(sSnap))
      this.run.wantSave = false
      return true
    } catch {
      return false
    }
  }

  private saveCurrent(): boolean {
    if (!this.run) return false
    if (this.endlessRun && this.run.adSource === this.endlessRun) {
      return this.saveEndless()
    }
    try {
      const snap = this.run.snapshot()
      this.saves[this.run.levelId] = snap
      sys.localStorage.setItem(SAVE_PREFIX + this.run.levelId, JSON.stringify(snap))
      this.run.wantSave = false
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
    if (this.endlessRun && this.endlessRun.status === 'complete') {
      this.clearEndlessStorage()
    } else {
      this.saveCurrent()
    }
    this.endlessRun = null
    this.run = null
    this.shouts.length = 0
    this.world.reset()
    this.world.setMenuPose()
    this.changePage('home', '')
  }

  private openShop() {
    if (!this.run || this.run.level.escape) return
    if (this.page === 'playing' || this.page === 'pause') {
      this.overlayReturn = this.page
    }
    this.run.state = 'shop'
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
      this.notice = ''
      this.domUi.invalidate()
    } else {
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
      this.changePage('boost', '')
    } else {
      this.changePage('reward', '')
    }
  }

  // ==================== 233 IAA Rewarded Video Flows (All 6 Placements) ====================
  private cancelActiveAd() {
    if (!this.activeReward) return
    this.activeReward = null
    this.ads.cancel?.()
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
    if (!run || this.activeReward || run.level.tutorial || !this.ads.available(placement)) return
    if (!this.saveCurrent()) {
      this.notice = '当前无法保存进度，暂不能领取激励奖励。'
      this.domUi.invalidate()
      return
    }

    let request: AdRewardRequest
    try {
      request = newAdRewardRequest(placement, quantity)
    } catch {
      this.notice = '激励视频暂时不可用，请稍后再试。'
      this.domUi.invalidate()
      return
    }

    this.activeReward = request
    this.sfx.stopAll()
    this.clearInputs()
    this.notice = ''
    this.domUi.invalidate()

    const outcome = await this.ads.show(request.rewardCode)
    if (this.activeReward !== request || this.run !== run) return
    this.activeReward = null

    if (outcome === 'completed') {
      try {
        let grantedNow = false
        const updatedLedger = persistAdReward(
          this.adLedger,
          request,
          () => {
            if (!applyToSession(run)) {
              throw Error('Reward precondition failed')
            }
            grantedNow = true
            if (!this.saveCurrent()) {
              throw Error('Reward save failed')
            }
          },
          nextLedger => {
            sys.localStorage.setItem(AD_LEDGER_KEY, JSON.stringify(nextLedger))
          },
        )
        this.adLedger = updatedLedger
        if (grantedNow) {
          this.sfx.play('confirm')
          this.showToast(successMsg, 3.5)
          this.notice = successMsg
          if (afterSuccessPage) {
            if (run.state === 'shop' && afterSuccessPage === 'playing') run.state = 'playing'
            this.changePage(afterSuccessPage, '')
            return
          }
        }
      } catch {
        this.notice = '奖励保存失败，本次奖励未发放。'
      }
    } else {
      this.notice = outcome === 'dismissed' ? '激励视频未完整观看，未发放奖励。' : '激励视频暂时不可用，请稍后再试。'
    }
    this.domUi.invalidate()
  }

  private async watchCoinSupport() {
    if (!this.run) return
    if (this.endlessRun && this.run.adSource === this.endlessRun) {
      const bv = this.endlessRun.bonusView()
      if (bv.status !== 'ready') return
      await this.runRewardedAdFlow(
        coinSupport,
        bv.amount,
        target => this.endlessRun!.claimAdCoins(target) > 0,
        `金币支援 +${bv.amount} 金币已到账！`,
      )
      return
    }
    const bv = this.run.chestBonus.view(this.run.clearedPercent())
    if (bv.status !== 'ready') return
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
      if (sv.complete || !sv.next) return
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
      if (bv.complete || !bv.next) return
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
    if (!this.run?.boom || !this.run.boom.complete() || this.run.boom.fireCooldown > 0) return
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
    if (!this.endlessRun || !this.run || !this.endlessRun.canRevive()) return
    await this.runRewardedAdFlow(
      endlessRevive,
      ENDLESS_CFG.reviveSec,
      target => this.endlessRun!.revive(target),
      `已续时 +${ENDLESS_CFG.reviveSec} 秒，继续冲关！`,
      'playing',
    )
  }

  private async watchDisasterAid(offerId: string) {
    if (!this.run?.disaster) return
    const av = this.run.disaster.aidView()
    if (av.status !== 'ready') return
    const stepNum = Math.min(3, this.run.disaster.aidCount + 1)
    await this.runRewardedAdFlow(
      disasterAid,
      stepNum,
      target => Boolean(target.disaster?.applyAid(offerId)),
      '紧急救灾支援已生效！',
      'playing',
    )
  }

  // ==================== App Visibility & DOM Input ====================
  private onHide() {
    this.hidden = true
    this.sfx?.stopAll()
    this.clearInputs()
    if (this.page === 'playing' && this.run) {
      this.pauseGame()
    } else {
      this.saveCurrent()
    }
  }

  private onShow() {
    this.hidden = false
    this.domUi?.measureViewport()
    this.domUi?.invalidate()
  }

  private isDomInteractiveTarget(target: EventTarget | null): boolean {
    let node = target as Node | null
    if (node && node.nodeType === 3) node = node.parentElement
    const el = node as Element | null
    if (!el || typeof el.closest !== 'function') return false
    return Boolean(el.closest('button, input, a, .hay-interactive, .hay-panel, .hay-skill-canvas, .hay-scene-cover, .hay-scroll'))
  }

  private toTouchPadPoint(clientX: number, clientY: number): [number, number] {
    this.domUi.syncViewportIfChanged()
    const rect = this.domUi.touchPad.canvas.getBoundingClientRect()
    if (rect.width > 0 && rect.height > 0) {
      return [clientX - rect.left, clientY - rect.top]
    }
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

      if (code === 'Tab' && this.run && (this.page === 'playing' || this.page === 'shop')) {
        e.preventDefault()
        if (firstPress && !this.activeReward) {
          if (this.page === 'playing') this.openShop()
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
        } else if (this.page === 'boost' || this.page === 'reward') {
          this.changePage(this.overlayReturn, '')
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
      } else if (code === 'KeyF') {
        this.pcAutoFire = !this.pcAutoFire
        if (this.pcAutoFire) this.pressedFire = true
      } else if (code === 'KeyB') {
        this.openBonusModal()
      } else if (code >= 'Digit1' && code <= 'Digit6') {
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
      if (this.isDomInteractiveTarget(e.target)) return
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
      if (!this.isDomInteractiveTarget(e.target)) {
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
      if (this.isDomInteractiveTarget(e.target)) return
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
      if (this.isDomInteractiveTarget(e.target)) return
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
    }
  }

  // ==================== Per-Frame Update ====================
  private currentGuideCard(dt: number): GuideCardView | null {
    if (!this.run?.guide) return null
    return this.run.guide.update(dt)
  }

  private recordWinLeaderboard(run: GameSession) {
    if (!run.stats.success) return
    const pct = `${run.stats.success.clearedPercent.toFixed(1)}% 清草`
    if (run.levelId === 'barn_main') {
      this.leaderboard.recordTime('classic', Math.round(run.stats.success.playTime * 1000), pct)
    } else if (run.levelId === 'siege_classic') {
      const sec = run.stats.success.searchTime ?? run.stats.success.playTime
      this.leaderboard.recordTime('siege_classic', Math.round(sec * 1000), `拦截 ${run.siege?.intercepted || 0} 只`)
    } else if (run.levelId === 'siege_boom') {
      const sec = run.stats.success.searchTime ?? run.stats.success.playTime
      this.leaderboard.recordTime('siege_boom', Math.round(sec * 1000), `拦截 ${run.siege?.intercepted || 0} 只`)
    }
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

    return {
      page: this.page,
      mobile,
      settings: this.settings,
      notice: effectiveNotice,
      adAvailable: this.ads.available(coinSupport),
      adWaiting: Boolean(this.activeReward),
      saves: this.saves,
      endlessSave: this.endlessSave,
      endlessRun: this.endlessRun,
      run: this.run,
      leaderboard: this.leaderboard,
      shownStraws: this.shownStraws,
      guideCard,
      worldTags: this.page === 'playing' && this.run ? this.buildWorldTags(this.run, guideCard) : [],
      dt,
    }
  }

  update(dt: number) {
    if (this.hidden || !this.world || !this.domUi) return
    this.time += dt

    // Decay floating shouts
    for (let i = this.shouts.length - 1; i >= 0; i--) {
      this.shouts[i].age += dt
      if (this.shouts[i].age >= 1.15) this.shouts.splice(i, 1)
    }

    const run = this.run
    const mobile = this.isMobileLayout()
    let firingNow = false

    if (this.page === 'playing' && run) {
      const sensScale = 0.22 * (0.4 + this.settings.sensitivity * 0.12)
      const invY = this.settings.invertY ? -1 : 1

      const padPress = mobile ? this.domUi.touchPad.consumePresses() : null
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
      const firePressed = this.pressedFire || Boolean(padPress?.fire)
      const jumpPressed = this.pressedJump || Boolean(padPress?.jump)
      const jumpHeld = this.keys.has('Space') || (mobile && this.domUi.touchPad.jumpHeld())
      const interactPressed = this.pressedInteract || Boolean(padPress?.interact)
      const interactHeld = this.keys.has('KeyE') || (mobile && this.domUi.touchPad.interactHeld())
      const cannonPressed = this.pressedCannon || Boolean(padPress?.cannon)
      const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || (mobile && Math.hypot(padMove.x, padMove.z) > 0.88)

      this.pressedFire = false
      this.pressedJump = false
      this.pressedInteract = false
      this.pressedCannon = false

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
        pickRadius: mobile ? 0.24 : 0.14,
      }

      const prevState = run.state
      run.frame(dt, pInput)

      const tDef = run.toolDef()
      firingNow = Boolean(tDef.fire && tDef.cadence === null && fireHeld && run.tools.switchTimer <= 0)
      this.sfx.setFlame(firingNow)

      // Dispatch world visual & audio events
      const events = run.popEvents()
      for (const ev of events) {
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
          this.showToast('叮！金针已在草堆中露出金色反光！', 3.5)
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

      if (run.wantSave) {
        this.saveCurrent()
      }

      // Check mode transitions (result / timeup)
      if (run.state === 'result' && prevState !== 'result') {
        this.sfx.setFlame(false)
        if (this.endlessRun && run.adSource === this.endlessRun) {
          this.endlessRun.onCleared(run)
          if (this.endlessRun.status === 'complete' && this.endlessRun.ranks()) {
            const r = this.endlessRun.result()
            this.leaderboard.recordEndless(r.cleared, r.ms)
          }
          this.saveEndless()
          this.changePage('endless', '')
          return
        } else {
          this.recordWinLeaderboard(run)
          this.saveCurrent()
          this.changePage('result', '')
          return
        }
      }

      if (run.state === 'timeup' && prevState !== 'timeup') {
        this.sfx.setFlame(false)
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
