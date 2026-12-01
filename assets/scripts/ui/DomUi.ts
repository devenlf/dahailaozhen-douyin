import {
  CAMERA_CFG, CHEST_BONUS_TIERS, DISASTER_DATA, ENDLESS_CFG, formatClock, formatMs,
  formatNumber, LEVELS, SCENES, SKILL_TREE, STEP_SEC, TOOLS,
  type SceneCardDef,
} from '../game/config'
import type { EndlessRun, GuideCardView, LeaderboardBoardId, LeaderboardStore } from '../game/modes'
import type { GameSession } from '../game/session'
import { SkillTreeCanvas } from './SkillTreeCanvas'
import { TouchPadCanvas, type SafeInsets } from './TouchPadCanvas'

export type UiPage =
  | 'loading'
  | 'error'
  | 'home'
  | 'scenes'
  | 'playing'
  | 'intro'
  | 'pause'
  | 'shop'
  | 'boost'
  | 'reward'
  | 'endless'
  | 'result'
  | 'confirm'
  | 'leaderboard'
  | 'saves'

export type HomeSubModal = null | 'settings' | 'help' | 'rewards'

export interface GameSettings {
  sound: boolean
  tutorial: boolean
  compactHud: boolean
  invertY: boolean
  sensitivity: number // 1..10
  cameraDistance: number // 0..5.0
  layout: 'auto' | 'pc' | 'mobile'
  renderMode: 'standard' | 'low' | 'compat'
}

export interface UiCallbacks {
  onStartBoom: () => void
  onStartClassicScenes: () => void
  onStartBoomScenes: () => void
  onStartEndless: (fresh: boolean) => void
  onStartTutorial: () => void
  onSelectScene: (sceneId: string, mode: 'classic' | 'boom', fresh: boolean) => void
  onCloseScenes: () => void

  onOpenLeaderboard: () => void
  onOpenSaves: () => void
  onDeleteSave: (slotKey: string) => void

  onFinishIntro: () => void
  onPause: () => void
  onResume: () => void
  onReturnEntrance: () => void
  onAskRestart: (levelId: string, backTo: UiPage) => void
  onConfirmRestart: () => void
  onCancelRestart: () => void
  onBackToHome: () => void

  onOpenShop: () => void
  onCloseShop: () => void
  onBuyOrEquipSkill: (id: string) => void
  onEquipSlot: (toolId: string) => void

  onOpenBonusModal: () => void
  onCloseOverlay: () => void
  onWatchCoinSupport: () => void
  onWatchBoomStep: () => void
  onWatchFirepower: (buffId: string) => void
  onWatchEndlessRevive: () => void
  onWatchDisasterAid: (offerId: string) => void
  onCancelAdWait: () => void

  onEndlessBeginStage: () => void
  onEndlessNextStage: () => void
  onEndlessRetryPractice: () => void
  onEndlessFinish: () => void
  onContinuePostClear: () => void

  onChangeSettings: (patch: Partial<GameSettings>) => void
  onUiClickSfx: () => void
}

export interface WorldProjectedTag {
  key: string
  x: number
  y: number
  text: string
  sub?: string
  tone: 'gold' | 'cream' | 'red' | 'marker' | 'bubble'
}

const STYLE_CSS = `
#hay-ui-root {
  position: fixed;
  top: 0; right: 0; bottom: 0; left: 0;
  width: 100%; height: 100%;
  overflow: hidden;
  pointer-events: none;
  z-index: 20;
  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  color: #f4ebd4;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  box-sizing: border-box;
}
#hay-ui-root *, #hay-ui-root *::before, #hay-ui-root *::after {
  box-sizing: border-box;
}
.hay-bg-cover {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background-color: #23170e;
  background-image: url('./ui/home_barn.jpg');
  background-size: cover;
  background-position: center;
  pointer-events: none;
}
.hay-bg-cover::before {
  content: '';
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background: linear-gradient(90deg, rgba(24,15,8,0.96) 0%, rgba(24,15,8,0.78) 44%, rgba(24,15,8,0.18) 100%);
}
.hay-bg-cover::after {
  content: '';
  position: absolute;
  left: 0; right: 0; bottom: 0; height: 40%;
  background: linear-gradient(0deg, rgba(20,12,6,0.88) 0%, rgba(20,12,6,0) 100%);
}
.hay-bg-dim {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background: rgba(18, 11, 6, 0.76);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
  pointer-events: none;
}
.hay-touch-canvas {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 2;
}
.hay-safe {
  position: absolute;
  top: var(--safe-t, 10px);
  right: var(--safe-r, 50px);
  bottom: var(--safe-b, 22px);
  left: var(--safe-l, 50px);
  overflow: hidden;
  pointer-events: none;
  z-index: 5;
  display: flex;
  flex-direction: column;
}
.hay-interactive {
  pointer-events: auto;
}
.hay-btn {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 6px;
  border: 1px solid rgba(167, 138, 91, 0.88);
  background: rgba(66, 44, 25, 0.92);
  color: #f4ebd4;
  font-size: 14px;
  font-weight: 600;
  padding: 0 12px;
  height: 40px;
  cursor: pointer;
  text-shadow: 0 1px 3px rgba(0,0,0,0.8);
  transition: transform 0.06s ease, filter 0.12s ease, background 0.12s ease;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex-shrink: 0;
}
.hay-btn:hover { background: rgba(92, 62, 34, 0.96); }
.hay-btn:active { transform: scale(0.97); background: rgba(50, 33, 19, 0.98); }
.hay-btn:disabled { opacity: 0.48; cursor: default; transform: none; }
.hay-btn-primary {
  background: linear-gradient(180deg, #edc780 0%, #CFA054 100%);
  border-color: #f6d696;
  color: #35220e;
  font-weight: 700;
  text-shadow: none;
  box-shadow: 0 2px 8px rgba(0,0,0,0.38);
}
.hay-btn-primary:hover { filter: brightness(1.06); background: linear-gradient(180deg, #ffdb9b 0%, #d8ab60 100%); }
.hay-btn-warm {
  background: linear-gradient(180deg, #be8c46 0%, #845a2a 100%);
  border-color: #f6d696;
  color: #fff8e4;
  font-weight: 700;
}
.hay-btn-selected {
  background: rgba(150, 108, 50, 0.96);
  border-color: #f6d696;
  color: #fff8e4;
}
.hay-panel {
  pointer-events: auto;
  background: rgba(44, 28, 16, 0.95);
  border: 1px solid #a78a5b;
  border-radius: 11px;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.65);
  color: #f4ebd4;
}
.hay-glass {
  background: rgba(22, 14, 8, 0.68);
  border: 1px solid rgba(167, 138, 91, 0.62);
  border-radius: 8px;
  text-shadow: 0 1px 4px rgba(0,0,0,0.85);
}
.hay-scroll {
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  pointer-events: auto;
}
.hay-scroll::-webkit-scrollbar { width: 5px; }
.hay-scroll::-webkit-scrollbar-thumb { background: rgba(167,138,91,0.45); border-radius: 3px; }

/* Home Layout */
.hay-home-wrap {
  width: 100%; height: 100%;
  display: flex; flex-direction: column; justify-content: space-between;
  gap: 6px;
}
.hay-home-header {
  display: flex; align-items: center; gap: 8px; flex-shrink: 0;
  min-height: 36px;
}
.hay-home-brand {
  flex: 1; min-width: 0;
  font-size: 12px; font-weight: 600; color: #e8c474;
  letter-spacing: 0.5px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  text-shadow: 0 1px 4px rgba(0,0,0,0.85);
}
.hay-home-body {
  flex: 1; min-height: 0;
  display: flex; align-items: center; justify-content: space-between;
  gap: 16px; position: relative;
}
.hay-home-left {
  width: min(350px, 100%);
  max-height: 100%;
  display: flex; flex-direction: column; justify-content: center;
  gap: 10px;
}
.hay-eyebrow {
  font-size: 10px; font-weight: 700; color: #e8c474; letter-spacing: 1.5px;
  text-shadow: 0 1px 4px rgba(0,0,0,0.9);
}
.hay-hero-title {
  font-size: 56px; line-height: 1.04; font-weight: 900; color: #ffe9b3;
  text-shadow: 0 3px 12px rgba(0,0,0,0.85);
  letter-spacing: 4px;
}
.hay-hero-title span.indent {
  display: inline-block; margin-left: 36px;
}
.hay-hero-sub {
  font-size: 14px; line-height: 1.35; color: #cec0a2;
  text-shadow: 0 1px 4px rgba(0,0,0,0.88);
}
.hay-mode-list {
  display: flex; flex-direction: column; gap: 7px; width: 100%;
}
.hay-mode-row {
  display: flex; align-items: center; gap: 7px; width: 100%;
}
.hay-mode-row > .hay-btn-grow {
  flex: 1; min-width: 0;
}
.hay-scene-note {
  display: flex; flex-direction: column; align-items: flex-end; justify-content: flex-end;
  align-self: flex-end; padding-bottom: 10px; gap: 4px;
  text-align: right; flex-shrink: 0;
  text-shadow: 0 2px 8px rgba(0,0,0,0.9);
}
.hay-home-footer {
  display: flex; align-items: center; gap: 10px; flex-shrink: 0;
  padding-top: 6px;
  border-top: 1px solid rgba(167, 138, 91, 0.36);
}
.hay-home-status {
  flex: 1; min-width: 0; text-align: center;
  font-size: 12px; color: #cec0a2;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* Compact Landscape Adaptation (e.g. 852x393 & 568x320) */
@media (max-height: 450px) {
  .hay-btn { height: 32px; font-size: 12.5px; padding: 0 9px; }
  .hay-home-header { min-height: 32px; gap: 6px; }
  .hay-home-left { gap: 6px; width: min(326px, 100%); }
  .hay-eyebrow { font-size: 9px; }
  .hay-hero-title { font-size: 34px; line-height: 1.02; letter-spacing: 2px; }
  .hay-hero-title span.indent { margin-left: 10px; }
  .hay-hero-sub { font-size: 11.5px; line-height: 1.25; }
  .hay-mode-list { gap: 5px; }
  .hay-mode-row .hay-btn { height: 32px; font-size: 12.5px; }
  .hay-home-footer { padding-top: 4px; }
  .hay-scene-note .note-big { font-size: 18px !important; }
}
@media (max-height: 350px) {
  .hay-eyebrow { display: none; }
  .hay-hero-sub { display: none; }
  .hay-hero-title { font-size: 28px; }
  .hay-mode-row .hay-btn { height: 28px; font-size: 11.5px; }
  .hay-btn { height: 28px; font-size: 11.5px; padding: 0 8px; }
}
@media (max-width: 680px) {
  .hay-scene-note { display: none; }
}

/* Scene Select Grid */
.hay-scenes-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
}
@media (max-width: 660px) {
  .hay-scenes-grid { grid-template-columns: minmax(0, 1fr); }
}
.hay-scene-card {
  background: rgba(46, 33, 21, 0.96);
  border: 1px solid #a78a5b;
  border-radius: 9px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.hay-scene-cover {
  position: relative;
  height: 106px;
  background-size: cover;
  background-position: center;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
@media (max-height: 450px) {
  .hay-scene-cover { height: 74px; }
}
.hay-scene-cover::after {
  content: '';
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background: linear-gradient(180deg, rgba(16,10,5,0.18) 0%, rgba(16,10,5,0.68) 100%);
}
.hay-scene-cover-tag {
  position: relative; z-index: 1;
  font-size: 16px; font-weight: 800; color: #ffe9b3;
  text-shadow: 0 2px 8px rgba(0,0,0,0.95);
  padding: 0 8px; text-align: center;
}

/* HUD */
.hay-hud-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}
.hay-hud-tile {
  pointer-events: auto;
  width: 50px; height: 50px;
  border-radius: 10px;
  background: rgba(22, 14, 8, 0.72);
  border: 1.5px solid rgba(167, 138, 91, 0.85);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 2px; cursor: pointer; position: relative; flex-shrink: 0;
}
.hay-hud-tile:active { transform: scale(0.95); background: rgba(92, 62, 32, 0.88); }
.hay-hud-tile img { width: 22px; height: 22px; object-fit: contain; pointer-events: none; }
.hay-hud-tile span { font-size: 10.5px; font-weight: 700; color: #f4ebd4; line-height: 1; }
.hay-hud-bonus {
  pointer-events: auto;
  min-width: 88px; height: 50px; padding: 0 8px;
  border-radius: 10px;
  border: 2px solid #ffe8aa;
  background: linear-gradient(180deg, #f0c66c 0%, #d99f43 100%);
  color: #311e08;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 2px; cursor: pointer; position: relative; flex-shrink: 0;
  box-shadow: 0 2px 8px rgba(0,0,0,0.4);
}
.hay-hud-bonus:active { transform: scale(0.95); }
@media (max-height: 430px) {
  .hay-hud-tile { width: 44px; height: 44px; border-radius: 8px; }
  .hay-hud-tile img { width: 18px; height: 18px; }
  .hay-hud-tile span { font-size: 10px; }
  .hay-hud-bonus { height: 44px; min-width: 78px; border-radius: 8px; }
}
.hay-dot-green {
  position: absolute; top: 3px; right: 3px;
  width: 8px; height: 8px; border-radius: 50%;
  background: #88d458; box-shadow: 0 0 4px rgba(0,0,0,0.6);
}
.hay-skill-canvas {
  width: 100%; height: 100%; display: block;
  border-radius: 8px; border: 1px solid rgba(167, 138, 91, 0.55);
  touch-action: none; cursor: grab;
}
.hay-skill-canvas:active { cursor: grabbing; }
.hay-wtag {
  position: absolute;
  transform: translate(-50%, -100%);
  pointer-events: none;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
  text-shadow: 0 1px 4px rgba(0,0,0,0.95);
  z-index: 3;
}
.hay-slider {
  pointer-events: auto;
  width: 100%;
  accent-color: #e8c474;
  height: 24px;
  cursor: pointer;
}
`

export class DomUi {
  readonly root: HTMLDivElement
  private readonly bgCover: HTMLDivElement
  private readonly bgDim: HTMLDivElement
  private readonly safeBox: HTMLDivElement
  private readonly probe: HTMLDivElement

  readonly touchPad: TouchPadCanvas
  readonly skillTree: SkillTreeCanvas

  private page: UiPage = 'loading'
  private homeModal: HomeSubModal = null
  private sceneMode: 'classic' | 'boom' = 'classic'
  private scenesPage = 0
  private pauseSubSettings = false
  private lbTab: LeaderboardBoardId = 'classic'
  private pendingDeleteSlot: string | null = null

  private safeInsets: SafeInsets = { top: 10, right: 50, bottom: 22, left: 50 }
  private viewW = 852
  private viewH = 393
  private lastSig = ''
  private lastHudSig = ''
  private hudRefs: {
    walletText?: HTMLElement
    buffBox?: HTMLElement
    modeBox?: HTMLElement
    statusTop?: HTMLElement
    statusStraw?: HTMLElement
    progFill?: HTMLElement
    progPct?: HTMLElement
    goalPill?: HTMLElement
    detPill?: HTMLElement
    noticePill?: HTMLElement
    guideBox?: HTMLElement
    shopDot?: HTMLElement
    bonusBtn?: HTMLButtonElement
    bonusTop?: HTMLElement
    bonusSub?: HTMLElement
    ring?: HTMLElement
    promptBox?: HTMLElement
    staminaWrap?: HTMLElement
    staminaFill?: HTMLElement
    fuelWrap?: HTMLElement
    fuelFill?: HTMLElement
    slotsWrap?: HTMLElement
    tagsLayer?: HTMLElement
    lastBuffHtml?: string
    lastModeHtml?: string
    lastGuideHtml?: string
    lastTagsHtml?: string
    lastDetHtml?: string
  } = {}

  constructor(private readonly cb: UiCallbacks) {
    if (!document.getElementById('hay-ui-style')) {
      const style = document.createElement('style')
      style.id = 'hay-ui-style'
      style.textContent = STYLE_CSS
      document.head.appendChild(style)
    }

    this.probe = document.createElement('div')
    this.probe.style.cssText = 'position:fixed;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);visibility:hidden;pointer-events:none;z-index:-1;'
    document.body.appendChild(this.probe)

    this.root = document.createElement('div')
    this.root.id = 'hay-ui-root'

    this.bgCover = document.createElement('div')
    this.bgCover.className = 'hay-bg-cover'
    this.bgDim = document.createElement('div')
    this.bgDim.className = 'hay-bg-dim'
    this.bgDim.style.display = 'none'

    this.touchPad = new TouchPadCanvas()
    this.skillTree = new SkillTreeCanvas(id => {
      this.cb.onUiClickSfx()
      this.lastSig = ''
      this.skillTree.selectedId = id
    })

    this.safeBox = document.createElement('div')
    this.safeBox.className = 'hay-safe'

    this.root.appendChild(this.bgCover)
    this.root.appendChild(this.bgDim)
    this.root.appendChild(this.touchPad.canvas)
    this.root.appendChild(this.safeBox)
    document.body.appendChild(this.root)

    this.measureViewport()
  }

  measureViewport(): SafeInsets {
    const w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 852)
    const h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 393)
    const cs = window.getComputedStyle(this.probe)
    const envT = parseFloat(cs.paddingTop) || 0
    const envR = parseFloat(cs.paddingRight) || 0
    const envB = parseFloat(cs.paddingBottom) || 0
    const envL = parseFloat(cs.paddingLeft) || 0

    const isLandscape = w >= h
    this.safeInsets = isLandscape
      ? {
          top: Math.ceil(Math.max(envT, 10)),
          right: Math.ceil(Math.max(envR, 50)),
          bottom: Math.ceil(Math.max(envB, 22)),
          left: Math.ceil(Math.max(envL, 50)),
        }
      : {
          top: Math.ceil(Math.max(envT, 62)),
          right: Math.ceil(Math.max(envR, 12)),
          bottom: Math.ceil(Math.max(envB, 36)),
          left: Math.ceil(Math.max(envL, 12)),
        }
    const touchSafe: SafeInsets = isLandscape
      ? {
          top: Math.ceil(Math.max(envT, 8)),
          right: Math.ceil(Math.max(envR, 18)),
          bottom: Math.ceil(Math.max(envB, 14)),
          left: Math.ceil(Math.max(envL, 18)),
        }
      : {
          top: Math.ceil(Math.max(envT, 54)),
          right: Math.ceil(Math.max(envR, 12)),
          bottom: Math.ceil(Math.max(envB, 24)),
          left: Math.ceil(Math.max(envL, 12)),
        }
    this.viewW = w
    this.viewH = h
    this.root.style.setProperty('--safe-t', this.safeInsets.top + 'px')
    this.root.style.setProperty('--safe-r', this.safeInsets.right + 'px')
    this.root.style.setProperty('--safe-b', this.safeInsets.bottom + 'px')
    this.root.style.setProperty('--safe-l', this.safeInsets.left + 'px')
    this.touchPad.setViewport(w, h, touchSafe)
    this.lastSig = ''
    this.lastHudSig = ''
    return this.safeInsets
  }

  syncViewportIfChanged() {
    const w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 852)
    const h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 393)
    if (w !== this.viewW || h !== this.viewH) {
      this.measureViewport()
    }
  }

  get safeRect() {
    return {
      x: this.safeInsets.left,
      y: this.safeInsets.top,
      w: Math.max(100, this.viewW - this.safeInsets.left - this.safeInsets.right),
      h: Math.max(100, this.viewH - this.safeInsets.top - this.safeInsets.bottom),
    }
  }

  setHomeModal(modal: HomeSubModal) {
    this.homeModal = modal
    this.lastSig = ''
  }

  setSceneMode(mode: 'classic' | 'boom') {
    this.sceneMode = mode
    this.scenesPage = 0
    this.lastSig = ''
  }

  invalidate() {
    this.lastSig = ''
    this.lastHudSig = ''
  }

  render(state: {
    page: UiPage
    mobile: boolean
    settings: GameSettings
    notice: string
    adAvailable: boolean
    adWaiting: boolean
    saves: Record<string, any>
    endlessSave: any | null
    endlessRun: EndlessRun | null
    run: GameSession | null
    leaderboard: LeaderboardStore
    shownStraws: number
    guideCard: GuideCardView | null
    worldTags: WorldProjectedTag[]
    dt: number
  }) {
    const { page, mobile, settings, notice, adAvailable, adWaiting, saves, endlessSave, endlessRun, run, leaderboard } = state
    this.syncViewportIfChanged()
    this.page = page

    const showCover = page === 'home' || page === 'scenes' || page === 'loading' || page === 'error' || page === 'leaderboard' || page === 'saves'
    this.bgCover.style.display = showCover ? 'block' : 'none'
    this.bgDim.style.display = !showCover && page !== 'playing' ? 'block' : 'none'
    this.touchPad.setActive(page === 'playing' && mobile && Boolean(run))

    if (page === 'playing' && run) {
      this.renderPlayingHud(state)
      return
    }

    if (page !== 'pause') this.pauseSubSettings = false

    // Non-playing pages: rebuild DOM only when structural signature changes
    const sig = JSON.stringify({
      page,
      homeModal: this.homeModal,
      sceneMode: this.sceneMode,
      scenesPage: this.scenesPage,
      pauseSub: this.pauseSubSettings,
      lbTab: this.lbTab,
      del: this.pendingDeleteSlot,
      mobile,
      settings,
      notice,
      adAvailable,
      adWaiting,
      selSkill: page === 'shop' ? this.skillTree.selectedId : '',
      bal: run?.eco.balance ?? 0,
      eq: run?.eco.equipped ?? '',
      lvls: page === 'shop' && run ? run.eco.levels : null,
      boomStep: run?.boom?.stepCount ?? 0,
      boomCd: Math.ceil(run?.boom?.fireCooldown ?? 0),
      disAid: run?.disaster ? [run.disaster.aidCount, Math.ceil(run.disaster.aidCooldown / 20)] : null,
      endlessStatus: endlessRun?.status ?? '',
      endlessIdx: endlessRun?.index ?? 0,
      savesKeys: Object.keys(saves).length + (endlessSave ? 100 : 0),
    })

    if (sig !== this.lastSig) {
      this.lastSig = sig
      this.hudRefs = {}
      this.safeBox.innerHTML = ''
      switch (page) {
        case 'loading':
          this.buildCenterCard('正在进入谷仓…', '<div style="text-align:center;color:#cec0a2;font-size:14px;">正在准备十亿根干草与 3D 道具模型…</div>', [])
          break
        case 'error':
          this.buildCenterCard('加载遇到问题', `<div style="text-align:center;color:#ec785c;font-size:14px;">${esc(notice || '请刷新页面重试')}</div>`, [])
          break
        case 'home':
          this.buildHome(mobile, settings, saves, endlessSave, notice)
          break
        case 'scenes':
          this.buildScenes(mobile, saves)
          break
        case 'leaderboard':
          this.buildLeaderboard(mobile, leaderboard)
          break
        case 'saves':
          this.buildSaves(mobile, saves, endlessSave)
          break
        case 'intro':
          this.buildIntro(mobile)
          break
        case 'pause':
          if (run) this.buildPause(mobile, settings, run, notice)
          break
        case 'shop':
          if (run) this.buildShop(mobile, run, state.guideCard, adAvailable, adWaiting, notice)
          break
        case 'boost':
          if (run) this.buildBoost(run, adAvailable, adWaiting, notice)
          break
        case 'reward':
          if (run) this.buildReward(run, adAvailable, adWaiting, notice)
          break
        case 'endless':
          if (endlessRun) this.buildEndlessCard(endlessRun, run, adAvailable, adWaiting, notice)
          break
        case 'confirm':
          this.buildConfirm(notice)
          break
        case 'result':
          if (run) this.buildResult(run)
          break
      }
    }

    if (page === 'shop' && run) {
      this.skillTree.render(state.dt)
    }
  }

  // ==================== HomeView (1:1 Maker HomeView.lua) ====================
  private buildHome(
    mobile: boolean,
    settings: GameSettings,
    saves: Record<string, any>,
    endlessSave: any | null,
    notice: string,
  ) {
    const tutSnap = saves.barn_test
    const tutorialCleared = Boolean(tutSnap && (tutSnap.needle?.state === 'placed' || tutSnap.state === 'result'))
    const boomSnap = saves.barn_boom
    const mainSnap = saves.barn_main

    const pctOf = (s: any) => {
      if (!s || !s.grid?.initialTicks) return 0
      return Math.min(100, Math.max(0, ((s.stats?.removedTicks || 0) / s.grid.initialTicks) * 100))
    }
    const isCleared = (s: any) => Boolean(s && (s.needle?.state === 'placed' || s.state === 'result'))

    const boomPct = pctOf(boomSnap)
    const boomText = boomSnap
      ? (isCleared(boomSnap) ? `爆爽 · 继续清理 ${boomPct.toFixed(1)}%` : `继续爆爽 · 已清理 ${boomPct.toFixed(1)}%`)
      : '爆爽模式 · 火焰喷射器开局'

    const classicText = '经典模式 · 选择场景' + (mobile ? '' : '  Space')
    const endlessStage = endlessSave?.index || 1
    const endlessText = endlessSave && endlessSave.status !== 'ended' && endlessSave.status !== 'complete'
      ? `继续无尽 · 第 ${endlessStage}/7 关`
      : '无尽挑战 · 七关连闯风车农场'
    const tutText = tutorialCleared
      ? (mobile ? '重玩新手教程 · 3 分钟上手' : '重玩新手教程 · 3 分钟上手  T')
      : (mobile ? '新手教程 · 3 分钟上手' : '新手教程 · 3 分钟上手  Enter')

    const wrap = document.createElement('div')
    wrap.className = 'hay-home-wrap'

    // Header
    const header = document.createElement('div')
    header.className = 'hay-home-header'
    header.innerHTML = `<div class="hay-home-brand">一根针 · 一场大冒险</div>`
    header.appendChild(this.btn(mobile ? '排行榜' : '排行榜  L', () => this.cb.onOpenLeaderboard()))
    header.appendChild(this.btn('玩法', () => { this.setHomeModal('help') }))
    header.appendChild(this.btn('设置', () => { this.setHomeModal('settings') }))
    wrap.appendChild(header)

    // Body
    const body = document.createElement('div')
    body.className = 'hay-home-body'
    const left = document.createElement('div')
    left.className = 'hay-home-left'
    left.innerHTML = `
      <div>
        <div class="hay-eyebrow">H A Y S T A C K &nbsp; S I M U L A T O R</div>
        <div class="hay-hero-title">大 海<span class="indent">捞 针</span></div>
        <div class="hay-hero-sub">十亿根干草。<br>你只需要，找到一根针。</div>
      </div>
    `

    const modeList = document.createElement('div')
    modeList.className = 'hay-mode-list'

    const makeBoomRow = (isPrimary: boolean) => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      const mainB = this.btn(boomText, () => this.cb.onStartBoom(), isPrimary ? 'primary' : 'warm')
      mainB.classList.add('hay-btn-grow')
      row.appendChild(mainB)
      row.appendChild(this.btn('选场景', () => this.cb.onStartBoomScenes()))
      return row
    }
    const makeClassicRow = () => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      const mainB = this.btn(classicText, () => this.cb.onStartClassicScenes())
      mainB.classList.add('hay-btn-grow')
      row.appendChild(mainB)
      return row
    }
    const makeEndlessRow = () => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      const mainB = this.btn(endlessText, () => this.cb.onStartEndless(false))
      mainB.classList.add('hay-btn-grow')
      row.appendChild(mainB)
      if (endlessSave && endlessSave.status !== 'ended') {
        row.appendChild(this.btn('新开一局', () => this.cb.onStartEndless(true)))
      }
      return row
    }
    const makeTutRow = (isPrimary: boolean) => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      const mainB = this.btn(tutText, () => this.cb.onStartTutorial(), isPrimary ? 'primary' : 'default')
      mainB.classList.add('hay-btn-grow')
      row.appendChild(mainB)
      return row
    }

    if (!tutorialCleared) {
      modeList.appendChild(makeTutRow(true))
      modeList.appendChild(makeBoomRow(false))
      modeList.appendChild(makeClassicRow())
      modeList.appendChild(makeEndlessRow())
    } else {
      modeList.appendChild(makeBoomRow(true))
      modeList.appendChild(makeClassicRow())
      modeList.appendChild(makeEndlessRow())
      modeList.appendChild(makeTutRow(false))
    }

    left.appendChild(modeList)
    body.appendChild(left)

    const note = document.createElement('div')
    note.className = 'hay-scene-note'
    note.innerHTML = `
      <div style="font-size:12px;font-weight:700;color:#e8c474;letter-spacing:2px;">今 日 目 标</div>
      <div class="note-big" style="font-size:24px;font-weight:800;color:#f4ebd4;">从一把干草开始。</div>
      <div style="font-size:13px;color:#cec0a2;">清理 · 升级 · 寻找</div>
    `
    body.appendChild(note)
    wrap.appendChild(body)

    // Footer
    const footer = document.createElement('div')
    footer.className = 'hay-home-footer'
    footer.appendChild(this.btn('游戏进度', () => this.cb.onOpenSaves()))
    const st = document.createElement('div')
    st.className = 'hay-home-status'
    st.textContent = notice || (mainSnap ? `经典仓库已清理 ${pctOf(mainSnap).toFixed(1)}% · 随时暂停接着找` : '随时暂停，下次接着找。')
    footer.appendChild(st)
    footer.appendChild(this.btn('金币支援', () => { this.setHomeModal('rewards') }))
    wrap.appendChild(footer)

    this.safeBox.appendChild(wrap)

    // Home Sub-Modals (Settings / Help / Rewards)
    if (this.homeModal) {
      this.buildHomeSubModal(this.homeModal, mobile, settings, mainSnap ? pctOf(mainSnap) : 0)
    }
  }

  private buildHomeSubModal(kind: NonNullable<HomeSubModal>, mobile: boolean, settings: GameSettings, mainProgress: number) {
    const backdrop = document.createElement('div')
    backdrop.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(16,10,5,0.86);display:flex;align-items:center;justify-content:center;z-index:12;pointer-events:auto;'

    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(540px,100%);max-height:100%;display:flex;flex-direction:column;padding:14px 16px;gap:10px;'

    const titles = { settings: '游戏设置', help: '玩法说明', rewards: '金币支援档位' }
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;'
    head.innerHTML = `<div style="font-size:19px;font-weight:800;color:#e8c474;">${titles[kind]}</div>`
    head.appendChild(this.btn(mobile ? '返回' : '返回  Esc', () => this.setHomeModal(null)))
    card.appendChild(head)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:10px;padding-right:4px;'

    if (kind === 'settings') {
      scroll.appendChild(this.buildSettingsControls(settings, true))
    } else if (kind === 'help') {
      scroll.innerHTML = `
        <div style="font-size:16px;font-weight:700;color:#e8c474;">01 &nbsp;清理干草，收集金币</div>
        <div style="font-size:13px;line-height:1.5;color:#f4ebd4;">按住清理，靠近金币即可收集。木箱砸开后金币当场喷出，强化道具在金光轮转后装进气泡，走近或按拾取即可生效。</div>
        <div style="font-size:16px;font-weight:700;color:#e8c474;">02 &nbsp;升级工具与六大技能分支</div>
        <div style="font-size:13px;line-height:1.5;color:#f4ebd4;">打开商店解锁火柴、打火机、喷灯、火焰喷射器、焚烧器，以及冲锋、延长保修、动物大炮（机械鼠/破坏鸭/饿饿马）、点石成金、电流光环、金属探测器与喷气背包。</div>
        <div style="font-size:16px;font-weight:700;color:#e8c474;">03 &nbsp;找到金针，送回入口展示台</div>
        <div style="font-size:13px;line-height:1.5;color:#f4ebd4;">清出藏在草堆深处的金针，拾取后沿着金色指路光柱带回入口展示台，放稳即通关！</div>
        <div style="font-size:12px;line-height:1.45;color:#cec0a2;border-top:1px solid rgba(167,138,91,0.35);padding-top:8px;">
          ${mobile ? '左侧摇杆移动（推到底冲锋）；右侧拇指区清理、跳跃、拾取、连续清理与发射动物大炮。' : 'WASD 移动（Shift 冲锋） · 鼠标拖动转向 · 左键/F 清理 · Q 动物大炮 · E 拾取 · Tab 商店 · Esc 暂停'}
        </div>
      `
    } else {
      let curIdx = 0
      CHEST_BONUS_TIERS.forEach((t, i) => { if (mainProgress >= t.clearPercent) curIdx = i })
      const intro = document.createElement('div')
      intro.style.cssText = 'font-size:12.5px;color:#cec0a2;'
      intro.textContent = mainProgress > 0 ? `经典仓库当前已清理 ${mainProgress.toFixed(1)}%` : '新的一局从 +10 金币档位开始'
      scroll.appendChild(intro)
      CHEST_BONUS_TIERS.forEach((tier, i) => {
        const row = document.createElement('div')
        const active = i === curIdx
        row.style.cssText = `display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-radius:6px;background:${active ? 'rgba(92,62,32,0.85)' : 'rgba(22,14,8,0.65)'};border:1px solid ${active ? '#e8c474' : 'rgba(167,138,91,0.35)'};`
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:12px;">
            <span style="font-size:18px;font-weight:800;color:#e8c474;min-width:54px;">+${tier.amount}</span>
            <span style="font-size:13px;color:#f4ebd4;">清理进度达到 ${tier.clearPercent}%</span>
          </div>
          <span style="font-size:12px;font-weight:700;color:${active ? '#e8c474' : '#a89678'};">${active ? '当前档位' : i < curIdx ? '已达成' : '待解锁'}</span>
        `
        scroll.appendChild(row)
      })
      const foot = document.createElement('div')
      foot.style.cssText = 'font-size:12px;line-height:1.45;color:#cec0a2;'
      foot.textContent = '局内点击右上角「金币支援」或在商店点击「观看激励视频领金币」，完整观看激励视频后立即到账。经典模式次数不限；无尽模式每关可领一次。'
      scroll.appendChild(foot)
    }

    card.appendChild(scroll)
    backdrop.appendChild(card)
    this.safeBox.appendChild(backdrop)
  }

  private buildSettingsControls(settings: GameSettings, showTutorialToggle: boolean): HTMLElement {
    const box = document.createElement('div')
    box.style.cssText = 'display:flex;flex-direction:column;gap:7px;width:100%;'

    const togglesGrid = document.createElement('div')
    const twoCols = this.viewW >= 460
    togglesGrid.style.cssText = `display:grid;grid-template-columns:${twoCols ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'};gap:6px 12px;`

    const toggleRow = (label: string, on: boolean, toggle: () => void) => {
      const r = document.createElement('div')
      r.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;background:rgba(22,14,8,0.55);padding:4px 8px;border-radius:6px;border:1px solid rgba(167,138,91,0.28);'
      r.innerHTML = `<span style="font-size:12px;color:#f4ebd4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${label}</span>`
      const b = this.btn(on ? '开启' : '关闭', toggle, on ? 'selected' : 'default')
      b.style.height = '26px'
      b.style.padding = '0 8px'
      b.style.fontSize = '11.5px'
      r.appendChild(b)
      return r
    }

    togglesGrid.appendChild(toggleRow('游戏音效', settings.sound, () => this.cb.onChangeSettings({ sound: !settings.sound })))
    if (showTutorialToggle) {
      togglesGrid.appendChild(toggleRow('新手操作提示', settings.tutorial, () => this.cb.onChangeSettings({ tutorial: !settings.tutorial })))
    }
    togglesGrid.appendChild(toggleRow('简洁界面', settings.compactHud, () => this.cb.onChangeSettings({ compactHud: !settings.compactHud })))
    togglesGrid.appendChild(toggleRow('反转垂直视角', settings.invertY, () => this.cb.onChangeSettings({ invertY: !settings.invertY })))
    box.appendChild(togglesGrid)

    // Sliders in 2 columns on wide screens
    const slidersGrid = document.createElement('div')
    slidersGrid.style.cssText = `display:grid;grid-template-columns:${twoCols ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'};gap:6px 14px;`

    const sensBox = document.createElement('div')
    const sensHead = document.createElement('div')
    sensHead.style.cssText = 'display:flex;justify-content:space-between;font-size:12px;'
    const sensVal = document.createElement('span')
    sensVal.style.color = '#e8c474'
    sensVal.textContent = `${settings.sensitivity} / 10`
    sensHead.innerHTML = `<span>视角灵敏度</span>`
    sensHead.appendChild(sensVal)
    sensBox.appendChild(sensHead)
    const sensInput = document.createElement('input')
    sensInput.type = 'range'
    sensInput.className = 'hay-slider'
    sensInput.min = '1'; sensInput.max = '10'; sensInput.step = '1'
    sensInput.value = String(settings.sensitivity)
    sensInput.addEventListener('input', () => {
      const v = Number(sensInput.value)
      sensVal.textContent = `${v} / 10`
      this.cb.onChangeSettings({ sensitivity: v })
    })
    sensBox.appendChild(sensInput)
    slidersGrid.appendChild(sensBox)

    const camBox = document.createElement('div')
    const camHead = document.createElement('div')
    camHead.style.cssText = 'display:flex;justify-content:space-between;font-size:12px;'
    const camVal = document.createElement('span')
    camVal.style.color = '#e8c474'
    camVal.textContent = `${settings.cameraDistance.toFixed(2)} 米`
    camHead.innerHTML = `<span>镜头距离</span>`
    camHead.appendChild(camVal)
    camBox.appendChild(camHead)
    const camInput = document.createElement('input')
    camInput.type = 'range'
    camInput.className = 'hay-slider'
    camInput.min = String(Math.round(CAMERA_CFG.min * 100))
    camInput.max = String(Math.round(CAMERA_CFG.max * 100))
    camInput.step = '5'
    camInput.value = String(Math.round(settings.cameraDistance * 100))
    camInput.addEventListener('input', () => {
      const m = Number(camInput.value) / 100
      camVal.textContent = `${m.toFixed(2)} 米`
      this.cb.onChangeSettings({ cameraDistance: m })
    })
    camBox.appendChild(camInput)
    slidersGrid.appendChild(camBox)
    box.appendChild(slidersGrid)

    // Layout mode buttons
    const layRow = document.createElement('div')
    layRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;'
    layRow.innerHTML = `<span style="font-size:12px;color:#cec0a2;margin-right:auto;">操作方式</span>`
    for (const item of [
      { id: 'auto', name: '自动' },
      { id: 'pc', name: '电脑' },
      { id: 'mobile', name: '手机' },
    ] as const) {
      const lb = this.btn(item.name, () => this.cb.onChangeSettings({ layout: item.id }), settings.layout === item.id ? 'selected' : 'default')
      lb.style.height = '28px'
      lb.style.fontSize = '12px'
      layRow.appendChild(lb)
    }
    box.appendChild(layRow)

    return box
  }

  // ==================== SceneSelectView (6 Scenes, Zero Safe-Area Overflow) ====================
  private buildScenes(mobile: boolean, saves: Record<string, any>) {
    const showAllSix = this.viewW >= 880 && this.viewH >= 520
    const perPage = showAllSix ? 6 : (this.viewW >= 540 || this.viewH >= 560 ? 2 : 1)
    const totalPages = Math.ceil(SCENES.length / perPage)
    if (this.scenesPage >= totalPages) this.scenesPage = 0

    const wrap = document.createElement('div')
    wrap.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;gap:8px;background:rgba(25,18,12,0.90);border-radius:10px;padding:8px 12px;pointer-events:auto;overflow:hidden;'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;'
    head.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:${this.viewH < 430 ? 17 : 21}px;font-weight:800;color:#f4ebd4;line-height:1.15;">选择关卡场景</div>
        <div style="font-size:11.5px;color:#e8c474;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${this.sceneMode === 'boom' ? '爆爽模式 · 火柴开局' : '经典模式 · 徒手起步'} ｜ 六大特色玩法独立存档</div>
      </div>
    `
    const navRight = document.createElement('div')
    navRight.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;'
    if (totalPages > 1) {
      navRight.appendChild(this.btn('◀ 上一页', () => {
        this.scenesPage = (this.scenesPage - 1 + totalPages) % totalPages
        this.lastSig = ''
      }))
      const pgLabel = document.createElement('span')
      pgLabel.style.cssText = 'font-size:12px;font-weight:700;color:#ffe9b3;min-width:38px;text-align:center;'
      pgLabel.textContent = `${this.scenesPage + 1}/${totalPages}`
      navRight.appendChild(pgLabel)
      navRight.appendChild(this.btn('下一页 ▶', () => {
        this.scenesPage = (this.scenesPage + 1) % totalPages
        this.lastSig = ''
      }, 'warm'))
    }
    navRight.appendChild(this.btn(mobile ? '返回' : '返回  Esc', () => this.cb.onCloseScenes()))
    head.appendChild(navRight)
    wrap.appendChild(head)

    const grid = document.createElement('div')
    const cols = showAllSix ? 3 : (perPage === 2 && this.viewW >= 540 ? 2 : 1)
    const rows = Math.ceil(perPage / cols)
    grid.style.cssText = `flex:1;min-height:0;display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${rows},minmax(0,1fr));gap:10px;width:100%;overflow:hidden;`

    const slice = SCENES.slice(this.scenesPage * perPage, (this.scenesPage + 1) * perPage)
    for (const sc of slice) {
      grid.appendChild(this.buildSceneCard(sc, saves, showAllSix || this.viewH < 430))
    }
    wrap.appendChild(grid)
    this.safeBox.appendChild(wrap)
  }

  private buildSceneCard(sc: SceneCardDef, saves: Record<string, any>, compact = false): HTMLElement {
    const levelId = sc[this.sceneMode]
    const snap = saves[levelId]
    const hasSave = Boolean(snap)
    let actionText = '开始找针'
    let statusText = '尚未开始 · 随时可以暂停'

    if (sc.id === 'escape') {
      actionText = !hasSave ? '开始撤离' : snap.state === 'result' ? '查看撤离结果' : '继续撤离'
      if (hasSave) statusText = `零件 ${snap.escape?.count || 0}/64 · 用时 ${formatClock(snap.playTime || 0)}`
    } else if (sc.id === 'disaster') {
      actionText = !hasSave ? '开始挑战' : snap.disaster?.done ? '查看挑战结果' : '继续挑战'
      if (hasSave) statusText = `第 ${snap.disaster?.round || 1}/8 轮 · 用时 ${formatClock(snap.playTime || 0)}`
    } else if (sc.id === 'siege') {
      actionText = !hasSave ? '开始挑战' : snap.state === 'result' ? '查看通关结果' : '继续挑战'
      if (hasSave) statusText = `第 ${snap.siege?.wave || 0}/5 轮 · 用时 ${formatClock(snap.playTime || 0)}`
    } else if (hasSave) {
      const pct = snap.grid?.initialTicks ? ((snap.stats?.removedTicks || 0) / snap.grid.initialTicks) * 100 : 0
      const cleared = snap.needle?.state === 'placed' || snap.state === 'result'
      actionText = cleared ? '继续清理' : '继续找针'
      statusText = `已清理 ${pct.toFixed(1)}% · 用时 ${formatClock(snap.playTime || 0)}`
    }

    const coverBanner = sc.id === 'escape'
      ? '100 亿根 · 烧草撤离'
      : sc.id === 'siege'
      ? '五轮围攻 · 不限时竞速'
      : sc.id === 'disaster'
      ? '60s 抢修倒计时'
      : ''

    const card = document.createElement('div')
    card.className = 'hay-scene-card'

    const cover = document.createElement('div')
    cover.className = 'hay-scene-cover'
    cover.style.height = compact ? '72px' : '98px'
    cover.style.flexShrink = '0'
    cover.style.backgroundImage = `url('${sc.image}')`
    cover.innerHTML = coverBanner ? `<div class="hay-scene-cover-tag" style="font-size:${compact ? 14 : 15.5}px;">${coverBanner}</div>` : ''
    cover.addEventListener('click', () => {
      this.cb.onUiClickSfx()
      this.cb.onSelectScene(sc.id, this.sceneMode, false)
    })
    card.appendChild(cover)

    const body = document.createElement('div')
    body.style.cssText = `padding:${compact ? '7px 10px' : '10px 12px'};display:flex;flex-direction:column;gap:4px;flex:1;min-height:0;justify-content:space-between;`
    body.innerHTML = `
      <div style="min-height:0;overflow:hidden;">
        <div style="font-size:${compact ? 15.5 : 17.5}px;font-weight:800;color:#f4ebd4;line-height:1.2;">${sc.name}</div>
        <div style="font-size:11.5px;font-weight:600;color:#e8c474;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${sc.detail}</div>
        <div style="font-size:11.5px;color:#cec0a2;margin-top:3px;line-height:1.32;display:-webkit-box;-webkit-line-clamp:${compact ? 2 : 3};-webkit-box-orient:vertical;overflow:hidden;">${sc.description}</div>
      </div>
    `
    const bottom = document.createElement('div')
    bottom.style.cssText = 'display:flex;flex-direction:column;gap:4px;flex-shrink:0;'
    bottom.innerHTML = `<div style="font-size:11px;color:#a89678;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${statusText}</div>`

    const actions = document.createElement('div')
    actions.style.cssText = 'display:flex;gap:6px;'
    const playBtn = this.btn(actionText, () => this.cb.onSelectScene(sc.id, this.sceneMode, false), 'primary')
    playBtn.style.flex = '1'
    actions.appendChild(playBtn)
    if (hasSave) {
      actions.appendChild(this.btn('新开一局', () => this.cb.onSelectScene(sc.id, this.sceneMode, true)))
    }
    bottom.appendChild(actions)
    body.appendChild(bottom)
    card.appendChild(body)
    return card
  }

  // ==================== LeaderboardView (4 Tabs, Zero Text Inputs) ====================
  private buildLeaderboard(mobile: boolean, lb: LeaderboardStore) {
    const wrap = document.createElement('div')
    wrap.className = 'hay-panel'
    wrap.style.cssText = 'width:min(680px,100%);height:100%;margin:0 auto;padding:12px 16px;display:flex;flex-direction:column;gap:10px;'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;'
    head.innerHTML = `
      <div>
        <div style="font-size:20px;font-weight:800;color:#e8c474;">本机最佳战绩榜</div>
        <div style="font-size:11.5px;color:#cec0a2;">记录本机最快找针与无尽连闯成绩</div>
      </div>
    `
    head.appendChild(this.btn(mobile ? '返回' : '返回  Esc', () => this.cb.onBackToHome()))
    wrap.appendChild(head)

    const tabs = document.createElement('div')
    tabs.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;'
    const tabDefs: { id: LeaderboardBoardId; name: string }[] = [
      { id: 'classic', name: '经典谷仓' },
      { id: 'endless', name: '无尽挑战' },
      { id: 'siege_classic', name: '围攻经典' },
      { id: 'siege_boom', name: '围攻爆爽' },
    ]
    for (const t of tabDefs) {
      tabs.appendChild(this.btn(t.name, () => { this.lbTab = t.id; this.lastSig = '' }, this.lbTab === t.id ? 'selected' : 'default'))
    }
    wrap.appendChild(tabs)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:6px;'

    const entries = lb.data[this.lbTab] || []
    if (!entries.length) {
      scroll.innerHTML = `<div style="margin:auto;text-align:center;color:#a89678;font-size:13.5px;padding:28px 12px;">暂无该模式通关记录，快去挑战第一根金针吧！</div>`
    } else {
      entries.forEach(e => {
        const row = document.createElement('div')
        row.style.cssText = `display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-radius:6px;background:${e.rank === 1 ? 'rgba(92,62,32,0.85)' : 'rgba(22,14,8,0.62)'};border:1px solid ${e.rank === 1 ? '#e8c474' : 'rgba(167,138,91,0.3)'};`
        row.innerHTML = `
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:15px;font-weight:800;color:${e.rank <= 3 ? '#e8c474' : '#cec0a2'};min-width:26px;">#${e.rank}</span>
            <div>
              <div style="font-size:13.5px;font-weight:700;color:#f4ebd4;">${esc(e.player)} · ${esc(e.detailText)}</div>
              <div style="font-size:11px;color:#a89678;">${esc(e.at)}</div>
            </div>
          </div>
          <span style="font-size:15px;font-weight:800;color:#ffe9b3;">${esc(e.scoreText)}</span>
        `
        scroll.appendChild(row)
      })
    }
    wrap.appendChild(scroll)
    this.safeBox.appendChild(wrap)
  }

  // ==================== SaveView (Progress Management) ====================
  private buildSaves(mobile: boolean, saves: Record<string, any>, endlessSave: any | null) {
    const wrap = document.createElement('div')
    wrap.className = 'hay-panel'
    wrap.style.cssText = 'width:min(680px,100%);height:100%;margin:0 auto;padding:12px 16px;display:flex;flex-direction:column;gap:10px;'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;'
    head.innerHTML = `
      <div>
        <div style="font-size:20px;font-weight:800;color:#e8c474;">游戏进度管理</div>
        <div style="font-size:11.5px;color:#cec0a2;">每种玩法与场景独立自动保存</div>
      </div>
    `
    head.appendChild(this.btn(mobile ? '返回' : '返回  Esc', () => { this.pendingDeleteSlot = null; this.cb.onBackToHome() }))
    wrap.appendChild(head)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:7px;'

    const slots: { key: string; title: string; summary: string; exists: boolean }[] = [
      { key: 'barn_boom', title: '爆爽模式 · 仓库', summary: this.describeSave(saves.barn_boom), exists: Boolean(saves.barn_boom) },
      { key: 'barn_main', title: '经典模式 · 仓库', summary: this.describeSave(saves.barn_main), exists: Boolean(saves.barn_main) },
      { key: 'endless', title: '无尽挑战（七关连闯）', summary: endlessSave ? `第 ${endlessSave.index || 1}/7 关 · 已过 ${endlessSave.cleared || 0} 关` : '无存档', exists: Boolean(endlessSave) },
      { key: 'barn_test', title: '新手教程', summary: this.describeSave(saves.barn_test), exists: Boolean(saves.barn_test) },
      { key: 'farm_main', title: '经典模式 · 农村', summary: this.describeSave(saves.farm_main), exists: Boolean(saves.farm_main) },
      { key: 'farm_boom', title: '爆爽模式 · 农村', summary: this.describeSave(saves.farm_boom), exists: Boolean(saves.farm_boom) },
      { key: 'escape_field', title: '特殊关 · 脱离草场', summary: saves.escape_field ? `零件 ${saves.escape_field.escape?.count || 0}/64 · ${formatClock(saves.escape_field.playTime || 0)}` : '无存档', exists: Boolean(saves.escape_field) },
      { key: 'siege_classic', title: '特殊关 · 稻草人围攻（经典）', summary: this.describeSave(saves.siege_classic), exists: Boolean(saves.siege_classic) },
      { key: 'siege_boom', title: '特殊关 · 稻草人围攻（爆爽）', summary: this.describeSave(saves.siege_boom), exists: Boolean(saves.siege_boom) },
      { key: 'disaster_v1', title: '特殊关 · 分钟救灾挑战', summary: saves.disaster_v1 ? `第 ${saves.disaster_v1.disaster?.round || 1}/8 轮 · ${formatClock(saves.disaster_v1.playTime || 0)}` : '无存档', exists: Boolean(saves.disaster_v1) },
      { key: 'straw_monster', title: '特殊关 · 草垛成精了', summary: this.describeSave(saves.straw_monster), exists: Boolean(saves.straw_monster) },
    ]

    for (const s of slots) {
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;border-radius:6px;background:rgba(22,14,8,0.65);border:1px solid rgba(167,138,91,0.35);'
      row.innerHTML = `
        <div style="min-width:0;flex:1;">
          <div style="font-size:13.5px;font-weight:700;color:#f4ebd4;">${s.title}</div>
          <div style="font-size:11.5px;color:${s.exists ? '#e8c474' : '#a89678'};">${s.summary}</div>
        </div>
      `
      if (s.exists) {
        if (this.pendingDeleteSlot === s.key) {
          const grp = document.createElement('div')
          grp.style.cssText = 'display:flex;gap:6px;'
          grp.appendChild(this.btn('确认清空', () => { this.pendingDeleteSlot = null; this.cb.onDeleteSave(s.key) }, 'warm'))
          grp.appendChild(this.btn('取消', () => { this.pendingDeleteSlot = null; this.lastSig = '' }))
          row.appendChild(grp)
        } else {
          row.appendChild(this.btn('清空进度', () => { this.pendingDeleteSlot = s.key; this.lastSig = '' }))
        }
      }
      scroll.appendChild(row)
    }

    wrap.appendChild(scroll)
    this.safeBox.appendChild(wrap)
  }

  private describeSave(snap: any): string {
    if (!snap) return '无存档'
    const pct = snap.grid?.initialTicks ? ((snap.stats?.removedTicks || 0) / snap.grid.initialTicks) * 100 : 0
    const cleared = snap.needle?.state === 'placed' || snap.state === 'result'
    return `${cleared ? '已找回金针' : `已清理 ${pct.toFixed(1)}%`} · 金币 ${snap.economy?.balance || 0} · 用时 ${formatClock(snap.playTime || 0)}`
  }

  // ==================== Playing HUD (PC + Mobile) ====================
  private renderPlayingHud(state: {
    mobile: boolean
    settings: GameSettings
    notice: string
    adAvailable: boolean
    run: GameSession | null
    endlessRun: EndlessRun | null
    shownStraws: number
    guideCard: GuideCardView | null
    worldTags: WorldProjectedTag[]
    dt: number
  }) {
    const run = state.run!
    const mobile = state.mobile

    // Build HUD skeleton once when entering 'playing'
    if (!this.hudRefs.walletText) {
      this.safeBox.innerHTML = ''
      const wrap = document.createElement('div')
      wrap.style.cssText = 'position:relative;width:100%;height:100%;display:flex;flex-direction:column;justify-content:space-between;pointer-events:none;'

      // World 3D tags layer
      const tagsLayer = document.createElement('div')
      tagsLayer.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;overflow:hidden;pointer-events:none;z-index:1;'
      wrap.appendChild(tagsLayer)

      // Top bar
      const top = document.createElement('div')
      top.className = 'hay-hud-top'
      top.style.position = 'relative'
      top.style.zIndex = '4'

      // Top-left: Wallet + Buffs + Special mode card
      const topLeft = document.createElement('div')
      topLeft.style.cssText = 'display:flex;flex-direction:column;gap:5px;min-width:92px;max-width:30%;'
      const wallet = document.createElement('div')
      wallet.className = 'hay-glass'
      wallet.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:4px 10px;align-self:flex-start;'
      wallet.innerHTML = `<img src="./ui/icon_coin.png" style="width:20px;height:20px;object-fit:contain;" alt=""><span style="font-size:16px;font-weight:800;">0</span>`
      const walletText = wallet.querySelector('span')!
      const buffBox = document.createElement('div')
      buffBox.style.cssText = 'display:flex;flex-direction:column;gap:3px;'
      const modeBox = document.createElement('div')
      modeBox.style.cssText = 'font-size:11.5px;line-height:1.35;'
      topLeft.appendChild(wallet)
      topLeft.appendChild(buffBox)
      topLeft.appendChild(modeBox)

      // Top-center: Unified Status Bar + Goal + Detector + Notice + GuideCard
      const topCenter = document.createElement('div')
      topCenter.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;flex:1;min-width:0;'
      const statusCard = document.createElement('div')
      statusCard.className = 'hay-glass'
      statusCard.style.cssText = 'padding:4px 12px;display:flex;flex-direction:column;align-items:center;gap:2px;max-width:100%;'
      const statusTop = document.createElement('div')
      statusTop.style.cssText = 'font-size:12.5px;font-weight:700;color:#f4ebd4;white-space:nowrap;'
      const statusBot = document.createElement('div')
      statusBot.style.cssText = 'display:flex;align-items:center;gap:7px;font-size:11.5px;flex-wrap:wrap;justify-content:center;'
      const statusStraw = document.createElement('span')
      statusStraw.style.cssText = 'font-size:15px;font-weight:800;color:#ffe9b3;'
      const progTrack = document.createElement('div')
      progTrack.style.cssText = 'width:92px;height:5px;background:rgba(255,240,210,0.22);border-radius:3px;overflow:hidden;'
      const progFill = document.createElement('div')
      progFill.style.cssText = 'height:100%;width:0%;background:#e8c474;border-radius:3px;'
      progTrack.appendChild(progFill)
      const progPct = document.createElement('span')
      progPct.style.cssText = 'color:#cec0a2;font-size:11px;'
      statusBot.appendChild(statusStraw)
      statusBot.appendChild(progTrack)
      statusBot.appendChild(progPct)
      statusCard.appendChild(statusTop)
      statusCard.appendChild(statusBot)

      const goalPill = document.createElement('div')
      goalPill.style.cssText = 'font-size:12.5px;font-weight:700;color:#e8c474;text-align:center;text-shadow:0 1px 4px rgba(0,0,0,0.95);display:none;'
      const detPill = document.createElement('div')
      detPill.className = 'hay-glass'
      detPill.style.cssText = 'padding:2px 10px;font-size:12px;font-weight:700;display:none;'
      const noticePill = document.createElement('div')
      noticePill.style.cssText = 'font-size:12.5px;font-weight:700;color:#ffe49c;text-align:center;text-shadow:0 1px 4px rgba(0,0,0,0.95);display:none;'
      const guideBox = document.createElement('div')
      guideBox.className = 'hay-panel'
      guideBox.style.cssText = 'padding:7px 11px;max-width:min(410px,96%);pointer-events:none;display:none;'

      topCenter.appendChild(statusCard)
      topCenter.appendChild(goalPill)
      topCenter.appendChild(detPill)
      topCenter.appendChild(noticePill)
      topCenter.appendChild(guideBox)

      // Top-right: Shop + Bonus + Menu
      const topRight = document.createElement('div')
      topRight.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;'

      const shopTile = document.createElement('button')
      shopTile.type = 'button'
      shopTile.className = 'hay-hud-tile'
      shopTile.innerHTML = `<img src="./ui/ui_shop.png" alt=""><span>商店</span><i class="hay-dot-green" style="display:none;"></i>`
      shopTile.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onOpenShop() })
      const shopDot = shopTile.querySelector('i') as HTMLElement

      const bonusBtn = document.createElement('button')
      bonusBtn.type = 'button'
      bonusBtn.className = 'hay-hud-bonus'
      bonusBtn.innerHTML = `
        <div style="display:flex;align-items:center;gap:3px;pointer-events:none;">
          <img src="./ui/icon_coin.png" style="width:17px;height:17px;object-fit:contain;" alt="">
          <b style="font-size:12.5px;">+10</b>
        </div>
        <span style="font-size:10.5px;font-weight:800;pointer-events:none;">金币支援</span>
      `
      bonusBtn.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onOpenBonusModal() })
      const bonusTop = bonusBtn.querySelector('b') as HTMLElement
      const bonusSub = bonusBtn.querySelector('span') as HTMLElement

      const menuTile = document.createElement('button')
      menuTile.type = 'button'
      menuTile.className = 'hay-hud-tile'
      menuTile.innerHTML = `<img src="./ui/ui_menu.png" alt=""><span>菜单</span>`
      menuTile.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onPause() })

      if (!run.level.escape) topRight.appendChild(shopTile)
      topRight.appendChild(bonusBtn)
      topRight.appendChild(menuTile)

      top.appendChild(topLeft)
      top.appendChild(topCenter)
      top.appendChild(topRight)
      wrap.appendChild(top)

      // Center Crosshair + Prompt + Stamina/Jetpack Bars
      const center = document.createElement('div')
      center.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center;pointer-events:none;z-index:3;'
      const ring = document.createElement('div')
      ring.style.cssText = 'width:22px;height:22px;border-radius:50%;border:2px solid transparent;display:flex;align-items:center;justify-content:center;'
      ring.innerHTML = `<div style="width:6px;height:6px;border-radius:50%;background:#fffaf0;border:1px solid rgba(0,0,0,0.75);"></div>`
      const promptBox = document.createElement('div')
      promptBox.className = 'hay-glass'
      promptBox.style.cssText = 'margin-top:10px;padding:3px 10px;border-radius:12px;font-size:12.5px;font-weight:700;color:#e8c474;display:none;'
      const staminaWrap = document.createElement('div')
      staminaWrap.style.cssText = 'width:108px;height:6px;background:rgba(0,0,0,0.6);border:1px solid rgba(0,0,0,0.75);border-radius:3px;margin-top:6px;overflow:hidden;display:none;'
      const staminaFill = document.createElement('div')
      staminaFill.style.cssText = 'height:100%;width:100%;background:#a0d274;'
      staminaWrap.appendChild(staminaFill)
      const fuelWrap = document.createElement('div')
      fuelWrap.style.cssText = 'width:108px;height:6px;background:rgba(0,0,0,0.6);border:1px solid rgba(0,0,0,0.75);border-radius:3px;margin-top:4px;overflow:hidden;display:none;'
      const fuelFill = document.createElement('div')
      fuelFill.style.cssText = 'height:100%;width:100%;background:#f69e42;'
      fuelWrap.appendChild(fuelFill)

      center.appendChild(ring)
      center.appendChild(promptBox)
      center.appendChild(staminaWrap)
      center.appendChild(fuelWrap)
      wrap.appendChild(center)

      // Bottom bar: PC Keycaps + Centered Tool Slots
      const bot = document.createElement('div')
      bot.style.cssText = 'display:flex;align-items:flex-end;justify-content:center;position:relative;z-index:4;width:100%;'
      if (!mobile) {
        const pcKeys = document.createElement('div')
        pcKeys.className = 'hay-glass'
        pcKeys.style.cssText = 'position:absolute;left:0;bottom:0;padding:5px 9px;font-size:11px;color:#cec0a2;line-height:1.45;'
        pcKeys.innerHTML = `<div><b style="color:#f4ebd4;">WASD</b> 移动 &nbsp;<b style="color:#f4ebd4;">Shift</b> 冲锋 &nbsp;<b style="color:#f4ebd4;">Q</b> 大炮</div><div><b style="color:#f4ebd4;">左键/F</b> 清理 &nbsp;<b style="color:#f4ebd4;">E</b> 拾取 &nbsp;<b style="color:#f4ebd4;">Tab</b> 商店</div>`
        bot.appendChild(pcKeys)
      }
      const slotsWrap = document.createElement('div')
      slotsWrap.style.cssText = 'display:flex;align-items:center;gap:5px;'
      bot.appendChild(slotsWrap)
      wrap.appendChild(bot)

      this.safeBox.appendChild(wrap)
      this.hudRefs = {
        walletText, buffBox, modeBox, statusTop, statusStraw, progFill, progPct,
        goalPill, detPill, noticePill, guideBox, shopDot, bonusBtn, bonusTop, bonusSub,
        ring, promptBox, staminaWrap, staminaFill, fuelWrap, fuelFill, slotsWrap, tagsLayer,
      }
      this.lastHudSig = ''
    }

    const R = this.hudRefs
    const mul = run.totalCoinMul()
    const walletStr = formatNumber(run.eco.balance) + (mul > 1 ? ` ×${mul}` : '')
    R.walletText!.textContent = walletStr
    R.walletText!.style.color = mul > 1 ? '#e8c474' : '#f4ebd4'

    // Active buffs (only touch DOM when changed)
    const buffEntries = Object.keys(run.crates.buffs).map(id => {
      const def = SKILL_TREE.buffs[id]
      return `${def?.icon || '✨'} ${def?.name || id} ${Math.ceil(run.crates.buffs[id])}s`
    })
    const buffHtml = buffEntries.map(t => `<div class="hay-glass" style="padding:2px 7px;font-size:11px;font-weight:700;color:#e8c474;align-self:flex-start;">${t}</div>`).join('')
    if (buffHtml !== R.lastBuffHtml) {
      R.lastBuffHtml = buffHtml
      R.buffBox!.innerHTML = buffHtml
    }

    // Special mode top-left status (only touch DOM when changed)
    let modeHtml = ''
    if (run.escape) {
      const loc = run.escape.locatorSignal()
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#e8c474;font-weight:700;">零件 ${run.escape.progressText()}${loc ? `<br><span style="color:#cec0a2;font-size:10.5px;">📡 ${loc.label} ${loc.dist.toFixed(1)}m</span>` : ''}</div>`
    } else if (run.siege) {
      const hint = run.siege.needleHint()
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b>围攻 ${run.siege.wave}/5 轮</b> · 拦截 ${run.siege.intercepted}${hint ? `<br><span style="color:#e8c474;">搜索区：${hint.direction} ${hint.distance.toFixed(0)}m</span>` : ''}</div>`
    } else if (run.disaster) {
      const ds = run.disaster
      const rCfg = DISASTER_DATA.rounds[ds.round - 1]
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b style="color:#e8c474;">第 ${ds.round}/8 轮 · ${Math.ceil(ds.secondsLeftInRound())}s</b><br><span>${rCfg.name}</span></div>`
    } else if (run.monster) {
      const mg = run.monster.guide()
      const mBody = typeof mg.body === 'string' ? mg.body : (mobile ? mg.body.mobile : mg.body.pc)
      modeHtml = `
        <div class="hay-glass" style="padding:6px 10px;color:#f4ebd4;max-width:260px;">
          <div style="font-size:10.5px;font-weight:700;color:#e8c474;">${esc(mg.badge || '草垛成精了')}</div>
          <div style="font-size:13px;font-weight:800;color:#ffe9b3;margin-top:2px;">${esc(mg.title)}</div>
          <div style="font-size:11px;color:#cec0a2;margin-top:2px;line-height:1.3;">${esc(mBody)}</div>
          ${mg.progress !== undefined ? `<div style="height:4px;background:rgba(255,240,210,0.18);border-radius:2px;margin-top:4px;overflow:hidden;"><div style="height:100%;width:${Math.round(Math.min(1, Math.max(0, mg.progress)) * 100)}%;background:#e8c474;"></div></div>` : ''}
        </div>
      `
    }
    if (modeHtml !== R.lastModeHtml) {
      R.lastModeHtml = modeHtml
      R.modeBox!.innerHTML = modeHtml
    }

    // Status bar top line (clock or Endless countdown)
    const tl = run.timeLeft()
    if (tl !== null && state.endlessRun) {
      const sec = Math.ceil(tl)
      const col = sec <= ENDLESS_CFG.criticalSec ? '#ec785c' : sec <= ENDLESS_CFG.lowTimeSec ? '#f6a842' : '#ffe9b3'
      const timersLeft = run.crates.list.filter(c => c.timer).length
      R.statusTop!.innerHTML = `<span style="color:#e8c474;">第 ${state.endlessRun.index}/7 关</span> &nbsp;<b style="font-size:15px;color:${col};">${formatClock(sec)}</b>${timersLeft > 0 ? ` &nbsp;<span style="color:#9ad0ff;font-size:11px;">⏳×${timersLeft}</span>` : ''}`
    } else if (run.disaster) {
      R.statusTop!.innerHTML = `<span style="color:#e8c474;">总倒计时</span> &nbsp;<b style="font-size:14px;">${formatClock(run.disaster.totalSecondsLeft())}</b>`
    } else {
      R.statusTop!.textContent = `用时 ${formatClock(run.playTime)}`
    }

    // Straw count & percent
    R.statusStraw!.style.display = state.settings.compactHud ? 'none' : 'inline'
    R.statusStraw!.textContent = `剩余 ${formatNumber(state.shownStraws)}`
    const pct = run.clearedPercent()
    R.progFill!.style.width = `${Math.min(100, pct).toFixed(2)}%`
    R.progPct!.textContent = `已清 ${Math.min(99.99, pct).toFixed(2)}%`

    // Goal / Tip banner
    let goal = ''
    if (run.escape) goal = run.escape.objective()
    else if (run.disaster) goal = run.disaster.guideText()
    else if (run.siege && run.countdown && run.countdown.elapsed <= run.siege.messageUntil) goal = run.siege.message
    else if (run.needle.state === 'picked') {
      const dist = Math.hypot(run.stand.x - run.player.x, run.stand.z - run.player.z)
      goal = `已拿到金针 · 送回入口展示台（${dist.toFixed(1)}m）`
    } else if (run.needle.state === 'exposed') {
      goal = '金针已露出反光 · 靠近拾取！'
    } else if (run.tutorial && !run.monster) {
      goal = run.tutorial.update(mobile) || ''
    }
    R.goalPill!.style.display = goal ? 'block' : 'none'
    R.goalPill!.textContent = goal

    // M03 Detector
    if (run.detector) {
      const dots = [1, 2, 3, 4].map(i => `<span style="color:${i <= run.detector!.band ? '#96e072' : '#5c5244'};">●</span>`).join(' ')
      const detHtml = `📡 探测器 ${dots} &nbsp;<span style="color:#e8c474;">${run.detector.dist.toFixed(1)}m</span>`
      R.detPill!.style.display = 'block'
      if (detHtml !== R.lastDetHtml) {
        R.lastDetHtml = detHtml
        R.detPill!.innerHTML = detHtml
      }
    } else {
      R.detPill!.style.display = 'none'
    }

    // Notice
    R.noticePill!.style.display = state.notice ? 'block' : 'none'
    R.noticePill!.textContent = state.notice

    // GuideCard (Tutorial only; StrawMonster renders in topLeft modeBox so center view stays unobstructed)
    const gc = state.guideCard
    if (gc) {
      const bodyStr = typeof gc.body === 'string' ? gc.body : (mobile ? gc.body.mobile : gc.body.pc)
      const badge = gc.badge || `新手引导 ${gc.index}/${gc.total}`
      R.guideBox!.style.display = 'block'
      const guideHtml = `
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:#e8c474;font-weight:700;">
          <span>${esc(badge)}</span>
          ${gc.progressText ? `<span>${esc(gc.progressText)}</span>` : ''}
        </div>
        <div style="font-size:13.5px;font-weight:800;color:#ffe9b3;margin-top:2px;">${esc(gc.title)}</div>
        <div style="font-size:11.5px;color:#cec0a2;margin-top:2px;line-height:1.35;">${esc(bodyStr)}</div>
        ${gc.progress !== undefined ? `<div style="height:4px;background:rgba(255,240,210,0.18);border-radius:2px;margin-top:5px;overflow:hidden;"><div style="height:100%;width:${Math.round(Math.min(1, Math.max(0, gc.progress)) * 100)}%;background:#e8c474;"></div></div>` : ''}
      `
      if (guideHtml !== R.lastGuideHtml) {
        R.lastGuideHtml = guideHtml
        R.guideBox!.innerHTML = guideHtml
      }
    } else {
      R.guideBox!.style.display = 'none'
    }

    // Shop green dot (any affordable upgrade)
    const anyBuyable = SKILL_TREE.nodes.some(n => run.eco.canBuy(n.id))
    R.shopDot!.style.display = anyBuyable ? 'block' : 'none'

    // Top-right Bonus / Supply button
    if (run.level.tutorial) {
      R.bonusBtn!.style.display = 'none'
    } else if (run.escape) {
      const sv = run.escape.supplyView()
      R.bonusBtn!.style.display = sv.complete ? 'none' : 'flex'
      R.bonusTop!.textContent = `${sv.count}/3`
      R.bonusSub!.textContent = '火具补给'
    } else if (run.boom && !run.boom.complete()) {
      R.bonusBtn!.style.display = 'flex'
      R.bonusTop!.textContent = `${run.boom.stepCount}/3`
      R.bonusSub!.textContent = '爆爽补给'
    } else if (run.boom && run.boom.complete()) {
      R.bonusBtn!.style.display = 'flex'
      const cd = Math.ceil(run.boom.fireCooldown)
      R.bonusTop!.textContent = cd > 0 ? `${cd}s` : '+30s'
      R.bonusSub!.textContent = '火力补给'
    } else if (run.disaster) {
      const av = run.disaster.aidView()
      R.bonusBtn!.style.display = av.left > 0 ? 'flex' : 'none'
      R.bonusTop!.textContent = av.cooldownSec > 0 ? `${av.cooldownSec}s` : `${av.left}/3`
      R.bonusSub!.textContent = '救灾支援'
    } else {
      const bv: any = run.bonusView()
      R.bonusBtn!.style.display = bv.status === 'closed' ? 'none' : 'flex'
      R.bonusTop!.textContent = bv.status === 'claimed' ? '已领' : `+${bv.amount}`
      R.bonusSub!.textContent = '金币支援'
    }

    // Crosshair & Interaction Prompt
    const ik = run.interactionKind()
    const hasAim = Boolean(ik || run.aim)
    R.ring!.style.borderColor = ik ? '#ffe082' : hasAim ? 'rgba(232,196,116,0.65)' : 'transparent'

    let promptStr = ''
    if (run.disaster && run.disaster.focus) {
      const f = run.disaster.focus
      const req = run.disaster.requirement(f.id)
      if (req) promptStr = `${f.name} · ${req}`
      else {
        const pctHold = f.hold > 0 ? Math.min(100, Math.round((run.disaster.hold / (f.hold * 20)) * 100)) : 0
        promptStr = `${mobile ? '按住操作' : '[E] 按住'} ${f.name}${pctHold > 0 ? ` (${pctHold}%)` : ''}`
      }
    } else if (ik === 'place_needle') promptStr = mobile ? '点击「放针」放上展示台' : '[E] 将金针放上展示台'
    else if (ik === 'pick_needle') promptStr = mobile ? '点击「拿针」拾取金针' : '[E] 拾取金针'
    else if (ik === 'pickup' && run.aimPickup) {
      const b = SKILL_TREE.buffs[run.aimPickup.buff]
      promptStr = `${mobile ? '拾取' : '[E] 拾取'} ${b?.name || '强化'}`
    } else if (ik === 'crate') promptStr = mobile ? '点击砸开补给箱' : '[E / 左键] 砸开补给箱'

    R.promptBox!.style.display = promptStr ? 'block' : 'none'
    R.promptBox!.textContent = promptStr

    // Stamina & Jetpack bars
    const p = run.player
    const showStam = p.staminaMax > 0 && p.stamina < p.staminaMax - 0.02
    R.staminaWrap!.style.display = showStam ? 'block' : 'none'
    if (showStam) {
      R.staminaFill!.style.width = `${Math.round((p.stamina / p.staminaMax) * 100)}%`
      R.staminaFill!.style.background = p.exhausted ? '#ec785c' : '#a0d274'
    }
    const showFuel = p.jetFuelMax > 0 && p.jetFuel < p.jetFuelMax - 0.02
    R.fuelWrap!.style.display = showFuel ? 'block' : 'none'
    if (showFuel) {
      R.fuelFill!.style.width = `${Math.round((p.jetFuel / p.jetFuelMax) * 100)}%`
    }

    // Bottom Tool Slots (rebuild only when owned/equipped changes)
    const nextLocked = !run.level.escape ? TOOLS.find(t => !run.eco.owned(t.id)) : undefined
    const visibleTools = TOOLS.filter(t => run.eco.owned(t.id) || t === nextLocked)
    const slotSig = `${mobile}:${run.eco.equipped}:${visibleTools.map(t => `${t.id}:${run.eco.owned(t.id)}`).join(',')}`
    if (slotSig !== this.lastHudSig) {
      this.lastHudSig = slotSig
      R.slotsWrap!.innerHTML = ''
      visibleTools.forEach((tool, idx) => {
        const owned = run.eco.owned(tool.id)
        const selected = run.eco.equipped === tool.id
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'hay-interactive'
        const sz = mobile ? 44 : 50
        btn.style.cssText = `width:${sz}px;height:${sz}px;border-radius:7px;background:${selected ? 'rgba(150,108,50,0.92)' : 'rgba(22,14,8,0.72)'};border:${selected ? '2px solid #ffe49c' : '1px solid rgba(167,138,91,0.65)'};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:2px;cursor:pointer;position:relative;`
        const cost = !owned ? run.eco.nextCost(tool.id) : null
        btn.innerHTML = `
          ${!mobile ? `<span style="position:absolute;top:2px;left:4px;font-size:9px;color:#cec0a2;">${idx + 1}</span>` : ''}
          <img src="./ui/${tool.icon}" style="width:${mobile ? 22 : 25}px;height:${mobile ? 22 : 25}px;object-fit:contain;opacity:${owned ? 1 : 0.45};pointer-events:none;" alt="">
          <span style="font-size:9.5px;font-weight:700;color:${owned ? '#f4ebd4' : '#e8c474'};white-space:nowrap;">${owned ? tool.name.replace('火焰喷射器', '喷火器') : `${cost || ''}币`}</span>
        `
        btn.addEventListener('click', () => {
          this.cb.onUiClickSfx()
          if (owned) this.cb.onEquipSlot(tool.id)
          else this.cb.onOpenShop()
        })
        R.slotsWrap!.appendChild(btn)
      })
    }

    // World 3D projected tags (clamped inside safeBox; skip DOM rebuild when unchanged)
    const sr = this.safeRect
    const tagsHtml = state.worldTags.map(tag => {
      const lx = Math.max(46, Math.min(sr.w - 46, tag.x - sr.x))
      const ly = Math.max(48, Math.min(sr.h - 52, tag.y - sr.y))
      const bg = tag.tone === 'red' ? 'rgba(140,28,16,0.85)' : tag.tone === 'marker' ? 'rgba(196,142,54,0.92)' : 'rgba(22,14,8,0.74)'
      const col = tag.tone === 'marker' ? '#2c1908' : tag.tone === 'gold' || tag.tone === 'bubble' ? '#ffe49c' : tag.tone === 'red' ? '#ffd4c8' : '#f4ebd4'
      const border = tag.tone === 'marker' ? '#fff0c2' : 'rgba(232,196,116,0.55)'
      return `<div class="hay-wtag" style="left:${Math.round(lx)}px;top:${Math.round(ly)}px;background:${bg};color:${col};border:1px solid ${border};">${esc(tag.text)}${tag.sub ? `<div style="font-size:10px;font-weight:500;color:#cec0a2;">${esc(tag.sub)}</div>` : ''}</div>`
    }).join('')
    if (tagsHtml !== R.lastTagsHtml) {
      R.lastTagsHtml = tagsHtml
      R.tagsLayer!.innerHTML = tagsHtml
    }

    // Mobile TouchPad render
    if (mobile) {
      const interactLabel =
        ik === 'place_needle' ? '放针' :
        ik === 'pick_needle' ? '拿针' :
        ik === 'crate' ? '砸箱' :
        ik === 'disaster' ? '操作' :
        ik === 'pickup' ? '拾取' : null
      const cn = run.cannonReady()
        ? {
            charges: run.cannon.charges,
            max: SKILL_TREE.cannon.charges,
            frac: run.cannon.timer / SKILL_TREE.cannon.recharge,
            wait: Math.max(1, Math.ceil(SKILL_TREE.cannon.recharge - run.cannon.timer)),
            free: run.crates.hasBuff('B04'),
          }
        : null
      this.touchPad.render(state.dt, {
        toolId: run.eco.equipped,
        isFireTool: run.toolDef().fire,
        interactLabel,
        sprint: run.player.charging,
        focus: gc?.focus,
        cannon: cn,
      })
    }
  }

  // ==================== SkillTree Shop View ====================
  private buildShop(
    mobile: boolean,
    run: GameSession,
    guideCard: GuideCardView | null,
    adAvailable: boolean,
    adWaiting: boolean,
    notice: string,
  ) {
    const states = this.skillTree.buildStates(run)
    if (guideCard?.shopTarget && states[guideCard.shopTarget]) {
      this.skillTree.selectedId = guideCard.shopTarget
      this.skillTree.ensureVisible(guideCard.shopTarget)
    }

    const wrap = document.createElement('div')
    wrap.className = 'hay-panel'
    wrap.style.cssText = 'width:100%;height:100%;padding:8px 12px;display:flex;flex-direction:column;gap:6px;'

    // Top bar
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;'
    head.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        <span style="font-size:18px;font-weight:800;color:#e8c474;white-space:nowrap;">技能与工具商店</span>
        <span class="hay-glass" style="display:inline-flex;align-items:center;gap:5px;padding:2px 9px;font-size:14px;font-weight:800;color:#ffe9b3;">
          <img src="./ui/icon_coin.png" style="width:16px;height:16px;" alt="">${formatNumber(run.eco.balance)}
        </span>
      </div>
    `
    const headRight = document.createElement('div')
    headRight.style.cssText = 'display:flex;align-items:center;gap:6px;'
    const bv: any = run.bonusView()
    if (!run.level.tutorial && bv.status === 'ready' && adAvailable && !adWaiting) {
      headRight.appendChild(this.btn(`观看激励视频领 +${bv.amount} 金币`, () => this.cb.onWatchCoinSupport(), 'warm'))
    }
    headRight.appendChild(this.btn(mobile ? '返回' : '返回  Tab', () => this.cb.onCloseShop()))
    head.appendChild(headRight)
    wrap.appendChild(head)

    if (guideCard?.shopText || notice) {
      const tip = document.createElement('div')
      tip.style.cssText = 'font-size:12px;font-weight:700;color:#ffe49c;background:rgba(92,62,32,0.75);padding:3px 10px;border-radius:6px;flex-shrink:0;'
      tip.textContent = notice || guideCard?.shopText || ''
      wrap.appendChild(tip)
    }

    // Canvas container
    const canvasWrap = document.createElement('div')
    canvasWrap.style.cssText = 'flex:1;min-height:90px;width:100%;position:relative;overflow:hidden;'
    canvasWrap.appendChild(this.skillTree.canvas)
    wrap.appendChild(canvasWrap)

    // Selected Node Detail Footer
    const selNode = SKILL_TREE.nodes.find(n => n.id === this.skillTree.selectedId) || SKILL_TREE.nodes[0]
    const selState = states[selNode.id]
    const detail = document.createElement('div')
    detail.className = 'hay-glass'
    detail.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:6px 10px;flex-shrink:0;'
    const lvTag = selState && selState.maxLevel > 1 ? ` · 等级 ${selState.level}/${selState.maxLevel}` : ''
    detail.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:14px;font-weight:800;color:#ffe9b3;">${selNode.icon} ${selNode.name}<span style="font-size:12px;color:#e8c474;">${lvTag}</span> &nbsp;<span style="font-size:11.5px;color:#96be68;">${selNode.effect}</span></div>
        <div style="font-size:11.5px;color:#cec0a2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${selNode.desc}</div>
      </div>
    `
    const actWrap = document.createElement('div')
    actWrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;'

    if (adWaiting) {
      actWrap.appendChild(this.btn('正在播放激励视频…', () => {}, 'default', true))
      actWrap.appendChild(this.btn('取消等待', () => this.cb.onCancelAdWait()))
    } else if (selState) {
      if (selState.state === 'owned') {
        if (selNode.kind === 'tool' && run.eco.equipped !== selNode.id) {
          actWrap.appendChild(this.btn('装备工具', () => this.cb.onEquipSlot(selNode.id), 'primary'))
        } else {
          actWrap.appendChild(this.btn(selState.tag || '已拥有', () => {}, 'default', true))
        }
      } else if (selState.state === 'buyable') {
        actWrap.appendChild(this.btn(`购买 (${selState.price} 金币)`, () => this.cb.onBuyOrEquipSkill(selNode.id), 'primary'))
      } else if (selState.state === 'insufficient') {
        if (!run.level.tutorial && bv.status === 'ready' && adAvailable) {
          actWrap.appendChild(this.btn(`观看激励视频领 +${bv.amount} 金币`, () => this.cb.onWatchCoinSupport(), 'warm'))
        }
        actWrap.appendChild(this.btn(`还差 ${(selState.price || 0) - run.eco.balance} 金币`, () => {}, 'default', true))
      } else {
        const preName = selNode.prereq ? SKILL_TREE.nodes.find(x => x.id === selNode.prereq)?.name : ''
        actWrap.appendChild(this.btn(preName ? `需先解锁「${preName}」` : '暂不可解锁', () => {}, 'default', true))
      }
    }
    detail.appendChild(actWrap)
    wrap.appendChild(detail)

    this.safeBox.appendChild(wrap)
    this.skillTree.render(0)
  }

  // ==================== Intro / Pause / Boost / Reward / Endless / Result ====================
  private buildIntro(mobile: boolean) {
    const html = `
      <div style="display:flex;flex-direction:column;gap:7px;font-size:13px;color:#f4ebd4;line-height:1.45;">
        <div><b style="color:#e8c474;">1. 拨开草垛：</b>${mobile ? '左下摇杆走近草垛，按住右下「清理」拨草领金币' : 'WASD 走近草垛，按住左键或 F 拨草领金币'}</div>
        <div><b style="color:#e8c474;">2. 商店升级：</b>打开右上「商店」解锁火柴、打火机与机械鼠大炮</div>
        <div><b style="color:#e8c474;">3. 开箱拾取：</b>砸开木箱，等金光轮转变成气泡后拾取强力道具</div>
        <div><b style="color:#e8c474;">4. 寻针归位：</b>找出草底反光的金针，送回入口红丝绒展示台！</div>
      </div>
    `
    this.buildCenterCard('欢迎来到新手教程 · 300万根小草垛', html, [
      this.btn('开始上手', () => this.cb.onFinishIntro(), 'primary'),
    ])
  }

  private buildPause(mobile: boolean, settings: GameSettings, run: GameSession, notice: string) {
    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(520px,100%);max-height:100%;margin:auto;padding:12px 16px;display:flex;flex-direction:column;gap:8px;overflow:hidden;'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;'
    head.innerHTML = `<div style="font-size:19px;font-weight:800;color:#e8c474;">${this.pauseSubSettings ? '游戏设置' : '游戏已暂停'}</div>`
    if (this.pauseSubSettings) {
      head.appendChild(this.btn('返回暂停菜单', () => { this.pauseSubSettings = false; this.lastSig = '' }))
    } else {
      head.appendChild(this.btn(mobile ? '继续游戏' : '继续游戏  Esc', () => this.cb.onResume(), 'primary'))
    }
    card.appendChild(head)

    if (notice) {
      const nt = document.createElement('div')
      nt.style.cssText = 'font-size:12px;color:#ffe49c;text-align:center;'
      nt.textContent = notice
      card.appendChild(nt)
    }

    if (this.pauseSubSettings) {
      card.appendChild(this.buildSettingsControls(settings, !run.level.tutorial))
      this.safeBox.appendChild(card)
      return
    }

    const twoCols = this.viewW >= 440
    const grid = document.createElement('div')
    grid.style.cssText = `display:grid;grid-template-columns:${twoCols ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'};gap:7px;`

    const cellBtn = (label: string, fn: () => void, tone: 'default' | 'primary' | 'warm' = 'default') => {
      const b = this.btn(label, fn, tone)
      b.style.width = '100%'
      return b
    }

    if (!run.level.escape) grid.appendChild(cellBtn('技能与工具商店', () => this.cb.onOpenShop(), 'warm'))
    if (!run.level.tutorial) {
      grid.appendChild(cellBtn(run.boom ? '爆爽补给 / 火力补给' : run.disaster ? '救灾支援' : '金币支援', () => this.cb.onOpenBonusModal(), 'warm'))
    }
    grid.appendChild(cellBtn('游戏设置', () => { this.pauseSubSettings = true; this.lastSig = '' }))
    grid.appendChild(cellBtn('返回安全点（防卡住）', () => this.cb.onReturnEntrance()))
    grid.appendChild(cellBtn('重新开始本关', () => this.cb.onAskRestart(run.levelId, 'pause')))
    grid.appendChild(cellBtn('保存并返回主页', () => this.cb.onBackToHome()))

    card.appendChild(grid)
    this.safeBox.appendChild(card)
  }

  private buildBoost(run: GameSession, adAvailable: boolean, adWaiting: boolean, notice: string) {
    const view: any = run.boostView()
    if (!view) return
    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(520px,100%);max-height:100%;margin:auto;padding:14px 16px;display:flex;flex-direction:column;gap:9px;'

    const isFirepower = view.kind === 'firepower'
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;'
    head.innerHTML = `<div style="font-size:19px;font-weight:800;color:#e8c474;">${isFirepower ? '限时狂暴火力补给' : view.escape ? '脱离草场 · 火具补给' : '爆爽模式 · 三步超级补给'}</div>`
    if (!adWaiting) head.appendChild(this.btn('返回游戏', () => this.cb.onCloseOverlay()))
    card.appendChild(head)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'display:flex;flex-direction:column;gap:7px;flex:1;min-height:0;'

    if (isFirepower) {
      const sub = document.createElement('div')
      sub.style.cssText = 'font-size:12.5px;color:#cec0a2;'
      sub.textContent = view.cooldown > 0 ? `冷却恢复中：还需游玩 ${view.cooldown} 秒` : `观看激励视频可任选一项狂暴火力（持续 ${view.duration} 秒）：`
      scroll.appendChild(sub)
      for (const off of view.offers) {
        const row = document.createElement('div')
        row.className = 'hay-glass'
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;'
        row.innerHTML = `<div><div style="font-size:14px;font-weight:800;color:#ffe9b3;">${off.name} (+${view.duration}秒)</div><div style="font-size:12px;color:#cec0a2;">${off.desc}</div></div>`
        if (adAvailable && view.cooldown <= 0 && !adWaiting) {
          row.appendChild(this.btn('观看激励视频领取', () => this.cb.onWatchFirepower(off.id), 'primary'))
        }
        scroll.appendChild(row)
      }
    } else {
      for (const st of view.steps) {
        const row = document.createElement('div')
        const isNext = st.state === 'next'
        const isDone = st.state === 'done'
        row.style.cssText = `padding:8px 12px;border-radius:7px;background:${isNext ? 'rgba(92,62,32,0.88)' : 'rgba(22,14,8,0.65)'};border:1px solid ${isNext ? '#e8c474' : isDone ? '#96be68' : 'rgba(167,138,91,0.35)'};`
        row.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:14px;font-weight:800;color:${isDone ? '#aae082' : '#ffe9b3'};">第 ${st.index} 步 · ${st.name}</span>
            <span style="font-size:11.5px;font-weight:700;color:${isDone ? '#aae082' : isNext ? '#e8c474' : '#a89678'};">${isDone ? '✓ 已解锁' : isNext ? '当前可领' : '待解锁'}</span>
          </div>
          <div style="font-size:12px;color:#cec0a2;margin-top:3px;">${st.desc}</div>
        `
        scroll.appendChild(row)
      }
    }

    if (notice || !adAvailable) {
      const tip = document.createElement('div')
      tip.style.cssText = 'font-size:12px;color:#e8c474;text-align:center;'
      tip.textContent = notice || (!adAvailable ? '提示：当前网页环境未检测到 233 乐园激励视频服务，直接点击「返回游戏」即可正常游玩。' : '')
      scroll.appendChild(tip)
    }

    card.appendChild(scroll)

    const foot = document.createElement('div')
    foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-shrink:0;'
    if (adWaiting) {
      foot.appendChild(this.btn('正在播放激励视频…', () => {}, 'default', true))
      foot.appendChild(this.btn('取消等待', () => this.cb.onCancelAdWait()))
    } else {
      if (!isFirepower && view.next && adAvailable) {
        const b = this.btn(`观看激励视频解锁「${view.next.name}」`, () => this.cb.onWatchBoomStep(), 'primary')
        b.style.flex = '1'
        foot.appendChild(b)
      }
      const go = this.btn(view.escape ? '继续撤离' : '开始爆爽清草', () => this.cb.onCloseOverlay(), !adAvailable || view.complete ? 'primary' : 'default')
      if (!adAvailable || view.complete) go.style.flex = '1'
      foot.appendChild(go)
    }
    card.appendChild(foot)
    this.safeBox.appendChild(card)
  }

  private buildReward(run: GameSession, adAvailable: boolean, adWaiting: boolean, notice: string) {
    const bv: any = run.bonusView()
    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(500px,100%);max-height:100%;margin:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px;'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;'
    head.innerHTML = `<div style="font-size:19px;font-weight:800;color:#e8c474;">${bv.disaster ? '分钟救灾 · 紧急支援' : '金币支援补给'}</div>`
    if (!adWaiting) head.appendChild(this.btn('关闭', () => this.cb.onCloseOverlay()))
    card.appendChild(head)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;'

    if (bv.disaster) {
      const sub = document.createElement('div')
      sub.style.cssText = 'font-size:12.5px;color:#cec0a2;'
      sub.textContent = bv.cooldownSec > 0 ? `支援冷却中（剩余 ${bv.cooldownSec} 秒） · 本局剩余 ${bv.left} 次` : `本局还可呼叫 ${bv.left}/3 次激励视频紧急支援：`
      scroll.appendChild(sub)
      for (const off of bv.offers) {
        const row = document.createElement('div')
        row.className = 'hay-glass'
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;'
        row.innerHTML = `<div><div style="font-size:14px;font-weight:800;color:#ffe9b3;">${off.name}</div><div style="font-size:11.5px;color:#cec0a2;">${off.desc}</div></div>`
        if (adAvailable && bv.status === 'ready' && !adWaiting) {
          row.appendChild(this.btn('观看激励视频领取', () => this.cb.onWatchDisasterAid(off.id), 'primary'))
        }
        scroll.appendChild(row)
      }
    } else {
      scroll.innerHTML = `
        <div class="hay-glass" style="padding:12px;text-align:center;">
          <div style="font-size:13px;color:#cec0a2;">${bv.endless ? `无尽挑战第 ${bv.index} 关专属支援（每关限领 1 次）` : `当前清理进度 ${run.clearedPercent().toFixed(2)}% 对应支援档位`}</div>
          <div style="font-size:30px;font-weight:900;color:#ffe9b3;margin:6px 0;">+${bv.amount} 金币</div>
          <div style="font-size:12px;color:#a89678;">${bv.status === 'claimed' ? '本关支援已领取' : bv.next ? `清理满 ${bv.next.clearPercent}% 后升至 +${bv.next.amount} 金币` : '已达最高支援档位'}</div>
        </div>
      `
    }

    if (notice || !adAvailable) {
      const tip = document.createElement('div')
      tip.style.cssText = 'font-size:12px;color:#e8c474;text-align:center;'
      tip.textContent = notice || (!adAvailable ? '需在 233 乐园 App 内观看激励视频领取奖励；当前可直接清草收集金币。' : '')
      scroll.appendChild(tip)
    }

    card.appendChild(scroll)

    if (!bv.disaster) {
      const foot = document.createElement('div')
      foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;'
      if (adWaiting) {
        foot.appendChild(this.btn('正在播放激励视频…', () => {}, 'default', true))
        foot.appendChild(this.btn('取消等待', () => this.cb.onCancelAdWait()))
      } else if (bv.status === 'ready' && adAvailable) {
        const b = this.btn(`观看激励视频领 +${bv.amount} 金币`, () => this.cb.onWatchCoinSupport(), 'primary')
        b.style.flex = '1'
        foot.appendChild(b)
      } else {
        const b = this.btn('返回游戏', () => this.cb.onCloseOverlay(), 'primary')
        b.style.flex = '1'
        foot.appendChild(b)
      }
      card.appendChild(foot)
    }

    this.safeBox.appendChild(card)
  }

  private buildEndlessCard(endlessRun: EndlessRun, run: GameSession | null, adAvailable: boolean, adWaiting: boolean, notice: string) {
    const v = endlessRun.view(run)
    let title = `无尽挑战 · 第 ${v.index}/${v.count} 关`
    let body = ''
    const btns: HTMLButtonElement[] = []

    if (v.status === 'intro') {
      title = `第 ${v.index}/${v.count} 关 · ${v.venue}`
      body = `
        <div style="display:flex;justify-content:space-around;text-align:center;padding:8px;background:rgba(22,14,8,0.65);border-radius:8px;">
          <div><div style="font-size:11px;color:#cec0a2;">本关干草</div><div style="font-size:18px;font-weight:800;color:#ffe9b3;">${v.straw}</div></div>
          <div><div style="font-size:11px;color:#cec0a2;">限时</div><div style="font-size:18px;font-weight:800;color:#e8c474;">${v.timeText}</div></div>
          <div><div style="font-size:11px;color:#cec0a2;">蓝色计时箱</div><div style="font-size:18px;font-weight:800;color:#9ad0ff;">${v.timers} 个 (+${v.hourglassSec}s)</div></div>
        </div>
        <div style="font-size:13px;color:#f4ebd4;line-height:1.45;margin-top:6px;">${esc(v.tip)}</div>
        ${v.recommendDetector ? `<div style="font-size:12px;color:#e8c474;margin-top:4px;">💡 推荐先在商店解锁「金属探测器」，找针效率大幅提升！</div>` : ''}
      `
      btns.push(this.btn('开始本关计时', () => this.cb.onEndlessBeginStage(), 'primary'))
      btns.push(this.btn('保存并回主页', () => this.cb.onBackToHome()))
    } else if (v.status === 'break') {
      title = `第 ${v.index} 关通关！`
      body = `
        <div style="font-size:13.5px;color:#f4ebd4;line-height:1.6;">
          <div>本关用时：<b style="color:#ffe9b3;">${v.bonus?.used || '00:00'}</b> &nbsp;｜&nbsp; 剩余时间奖励：<b style="color:#e8c474;">+${v.bonus?.timeCoins || 0} 金币</b></div>
          ${v.next ? `<div style="margin-top:6px;color:#cec0a2;">下一关：第 ${v.next.index} 关 · ${v.next.venue}（${v.next.straw} 根干草，限时 ${v.next.timeText}）</div>` : ''}
        </div>
      `
      btns.push(this.btn('进入下一关', () => this.cb.onEndlessNextStage(), 'primary'))
      btns.push(this.btn('保存并回主页', () => this.cb.onBackToHome()))
    } else if (v.status === 'failed') {
      title = `时间到！止步第 ${v.index} 关`
      body = `
        <div style="font-size:13px;color:#cec0a2;line-height:1.5;">
          已连闯通关 <b style="color:#ffe9b3;">${v.cleared}</b> 关 · 累计清草 ${formatNumber(v.straws)} 根
          ${notice ? `<div style="color:#e8c474;margin-top:4px;">${esc(notice)}</div>` : ''}
        </div>
      `
      if (adWaiting) {
        btns.push(this.btn('正在播放激励视频…', () => {}, 'default', true))
        btns.push(this.btn('取消等待', () => this.cb.onCancelAdWait()))
      } else {
        if (v.canRevive && adAvailable) {
          btns.push(this.btn(`观看激励视频续时 +${v.reviveSec} 秒`, () => this.cb.onWatchEndlessRevive(), 'primary'))
        }
        btns.push(this.btn('从本关练习重试', () => this.cb.onEndlessRetryPractice(), !v.canRevive || !adAvailable ? 'primary' : 'default'))
        btns.push(this.btn('结算并返回主页', () => this.cb.onEndlessFinish()))
      }
    } else {
      title = '恭喜全通无尽七关！'
      body = `
        <div style="text-align:center;font-size:14px;color:#f4ebd4;line-height:1.6;">
          <div style="font-size:24px;font-weight:900;color:#ffe9b3;">7 / 7 关全部通关！</div>
          <div>总找针用时：<b style="color:#e8c474;">${formatMs(v.totalMs)}</b></div>
          <div>累计清理干草：<b style="color:#96be68;">${formatNumber(v.straws)} 根</b></div>
        </div>
      `
      btns.push(this.btn('返回主页', () => this.cb.onBackToHome(), 'primary'))
    }

    this.buildCenterCard(title, body, btns)
  }

  private buildConfirm(notice: string) {
    this.buildCenterCard(
      '确认重新开始？',
      `<div style="text-align:center;font-size:13.5px;color:#cec0a2;">重新开始将覆盖当前关卡的已有进度，生成全新的草堆与金针位置。${notice ? `<br><span style="color:#e8c474;">${esc(notice)}</span>` : ''}</div>`,
      [
        this.btn('确认新开一局', () => this.cb.onConfirmRestart(), 'primary'),
        this.btn('取消', () => this.cb.onCancelRestart()),
      ],
    )
  }

  private buildResult(run: GameSession) {
    let title = '找到金针了！'
    let body = ''
    const btns: HTMLButtonElement[] = []

    if (run.disaster && run.disaster.result) {
      const dr = run.disaster.result
      title = dr.win ? `救灾挑战成功 · ${'★'.repeat(dr.stars)}` : '救灾挑战超时'
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.6;color:#f4ebd4;">
          <div>用时：<b style="color:#ffe9b3;">${formatClock(dr.ticks / 20)}</b> &nbsp;｜&nbsp; 超时轮次：<b>${dr.failures}</b></div>
          <div>封仓状态：<b style="color:${dr.sealed ? '#96be68' : '#ec785c'};">${dr.sealed ? '已封仓' : '未封仓'}</b> &nbsp;｜&nbsp; 金针状态：<b style="color:${dr.recovered ? '#96be68' : '#ec785c'};">${dr.recovered ? '已归位' : '未归位'}</b></div>
        </div>
      `
    } else if (run.escape) {
      const gotNeedle = run.needle.state === 'placed' || run.needle.state === 'picked'
      title = gotNeedle ? '携针完美撤离草场！' : '成功脱离草场！'
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.6;color:#f4ebd4;">
          <div>撤离用时：<b style="color:#ffe9b3;">${formatClock(run.playTime)}</b> &nbsp;｜&nbsp; 路线：<b style="color:#e8c474;">${run.escape.routeName()}</b></div>
          <div>收集零件：<b>${run.escape.count}/64</b> &nbsp;｜&nbsp; 最高火具：<b>${run.escape.highestName()}</b></div>
        </div>
      `
    } else if (run.siege) {
      const searchSec = run.stats.success?.searchTime ?? run.playTime
      title = '稻草人围攻 · 寻针成功！'
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.6;color:#f4ebd4;">
          <div>找针用时：<b style="color:#ffe9b3;font-size:18px;">${formatMs(searchSec * 1000)}</b></div>
          <div>拦截稻草人：<b style="color:#96be68;">${run.siege.intercepted} 只</b> &nbsp;｜&nbsp; 撞入移针：<b>${run.siege.moves} 次</b></div>
        </div>
      `
    } else {
      const suc = run.stats.success
      const tSec = suc?.playTime ?? run.playTime
      title = run.level.tutorial ? '新手教程通关！' : '金针已归位 · 挑战完成！'
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.65;color:#f4ebd4;">
          <div>通关用时：<b style="color:#ffe9b3;font-size:18px;">${formatMs(tSec * 1000)}</b></div>
          <div>已清理干草：<b style="color:#e8c474;">${(suc?.clearedPercent ?? run.clearedPercent()).toFixed(2)}%</b> &nbsp;｜&nbsp; 累计金币：<b>${formatNumber(suc?.earned ?? run.eco.earned)}</b></div>
        </div>
      `
    }

    if (!run.level.escape && !run.level.tutorial) {
      btns.push(this.btn('继续清理草堆', () => this.cb.onContinuePostClear(), 'primary'))
    }
    btns.push(this.btn('再玩一局', () => this.cb.onAskRestart(run.levelId, 'home'), run.level.escape ? 'primary' : 'default'))
    btns.push(this.btn('返回主页', () => this.cb.onBackToHome(), run.level.tutorial ? 'primary' : 'default'))

    this.buildCenterCard(title, body, btns)
  }

  // ==================== Helpers ====================
  private buildCenterCard(title: string, bodyHtml: string, buttons: HTMLButtonElement[]) {
    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(480px,100%);max-height:100%;margin:auto;padding:16px 18px;display:flex;flex-direction:column;gap:12px;'
    card.innerHTML = `<div style="font-size:20px;font-weight:800;color:#e8c474;text-align:center;">${esc(title)}</div>`
    const content = document.createElement('div')
    content.className = 'hay-scroll'
    content.style.cssText = 'flex:1;min-height:0;'
    content.innerHTML = bodyHtml
    card.appendChild(content)

    if (buttons.length) {
      const row = document.createElement('div')
      row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;flex-shrink:0;'
      buttons.forEach(b => {
        b.style.flex = '1'
        b.style.minWidth = '110px'
        row.appendChild(b)
      })
      card.appendChild(row)
    }
    this.safeBox.appendChild(card)
  }

  private btn(
    label: string,
    onClick: () => void,
    tone: 'default' | 'primary' | 'warm' | 'selected' = 'default',
    disabled = false,
  ): HTMLButtonElement {
    const b = document.createElement('button')
    b.type = 'button'
    b.className =
      'hay-btn' +
      (tone === 'primary' ? ' hay-btn-primary' : tone === 'warm' ? ' hay-btn-warm' : tone === 'selected' ? ' hay-btn-selected' : '')
    b.textContent = label
    b.disabled = disabled
    b.addEventListener('click', e => {
      e.stopPropagation()
      if (disabled) return
      this.cb.onUiClickSfx()
      onClick()
    })
    return b
  }

  dispose() {
    this.root.remove()
    this.probe.remove()
  }
}

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
