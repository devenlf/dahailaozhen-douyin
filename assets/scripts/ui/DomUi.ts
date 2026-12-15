import {
  CAMERA_CFG, CHEST_BONUS_TIERS, DISASTER_DATA, ENDLESS_CFG, formatClock, formatMs,
  formatNumber, LEVELS, SCENES, SIEGE_DATA, SKILL_TREE, STEP_SEC, TOOLS,
  type SceneCardDef,
} from '../game/config'
import type { EndlessRun, GuideCardView } from '../game/modes'
import {
  formatPlaySec, formatStraws, RARITY_NAMES, RARITY_ORDER, RECORD_MODES, TITLE_BY_ID, TITLE_CATEGORIES, TITLE_DEFS,
  type ClearOutcome, type ProfileStore, type TitleCategory, type TitleDef, type TitleRarity,
} from '../game/profile'
import type { RelicStore } from '../game/relics'
import { PLASMA_CANNON_CD, type GameSession } from '../game/session'
import { TapTapDisasterController } from '../game/disaster_taptap'
import { DAILY_MUTATOR_BY_ID, dailyDateKey, dailySpec } from '../game/storm_season'
import {
  ROGUE_BASE_BY_ID, ROGUE_BASES, ROGUE_FIRE_TIERS, ROGUE_FIRE_WEAPON, ROGUE_GOD_MIN_FLOOR, ROGUE_INF_CARDS, ROGUE_INF_FLOOR, ROGUE_MAX_LV,
  ROGUE_REVIVE_LIMIT, ROGUE_SKILL_BY_ID, ROGUE_SKILLS, ROGUE_TICKETS_ON_WEAPONS, ROGUE_WEAPONS, ROGUE_WEAPON_BY_ID, type RogueBuild,
  type RogueRarity, type RogueUpgradeItem, type RogueWeaponId,
} from '../game/rogue_cards'
import { ROGUE_AFFIX_META, type RogueTowerRun } from '../game/rogue_tower'
import { AD_FREE_PRODUCT, MECHA_SKIN_PRODUCT, STORM_VACUUM_PRODUCT, type IapReadyStatus } from '../Iap'
import { trackUiFunnel, type UiFunnelSource } from '../Analytics'
import type { SidebarView } from '../Sidebar'
import type { DouyinRankBoardId, DouyinRankRelation, DouyinRankView } from '../DouyinRank'
import { SkillTreeCanvas } from './SkillTreeCanvas'
import { uiDocument, uiWindow } from './dom-env'
import {
  AD_UNAVAILABLE_REWARD_TIP, AD_UNAVAILABLE_TIP, AGE_TIP, COPYRIGHT_LINE, HEALTH_NOTICE_TEXT, HEALTH_NOTICE_TITLE,
  HOME_EYEBROW, IAP_ENABLED, SHOW_START_NOTICE, TAPTAP_RULES,
} from '../platform'
import { TouchPadCanvas, type SafeInsets } from './TouchPadCanvas'


// 抖音 / 微信小游戏没有 DOM：这里的 document/window 在小游戏里换成 minidom（见 dom-env.ts）。
const document = uiDocument
const window = uiWindow
const getComputedStyle = (el: Element) => uiWindow.getComputedStyle(el)

/** 海草塔构筑的等级签名（各项等级、券数、火种、神装归属）：签名不变，面板价格就不变。 */
function rogueBuildSig(b: RogueBuild): string {
  let s = `${b.fireTier}|${b.freeTickets}|${b.upgradesBought}|${b.weaponOrder.join(',')}|${b.pendingWeapons.join(',')}|`
  for (const w of ROGUE_WEAPONS) s += `${b.weaponLvOf(w.id)}${b.weaponEvoOf(w.id) ? 'e' : ''},`
  for (const d of ROGUE_SKILLS) s += `${b.skills[d.id] ?? 0},`
  for (const d of ROGUE_BASES) s += `${b.bases[d.id] ?? 0},`
  for (const d of ROGUE_INF_CARDS) s += `${b.inf[d.id] ?? 0},`
  return s
}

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
  | 'rogue_panel'
  | 'rogue_drop'
  | 'result'
  | 'confirm'
  | 'leaderboard'
  | 'saves'
  | 'ad_weapon'

export type HomeSubModal = null | 'settings' | 'help' | 'rewards' | 'adfree' | 'mecha' | 'storm' | 'sidebar'

export interface GameSettings {
  sound: boolean
  tutorial: boolean
  compactHud: boolean
  invertY: boolean
  sensitivity: number // 1..10
  cameraDistance: number // 0..5.0
  layout: 'auto' | 'pc' | 'mobile'
  renderMode: 'standard' | 'low' | 'compat'
  mechaSkin?: boolean
  stormVacuum?: boolean
  /** 抖音版：教程通关后永久记住（主页布局不再随重玩教程退回）。 */
  tutorialCleared?: boolean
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
  onEquipTitle: (id: string | null) => void
  onMarkTitlesSeen: (ids?: string[]) => void
  onStartRecordMode: (modeId: string) => void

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
  onFirePlasma?: () => void

  onOpenBonusModal: () => void
  onCloseOverlay: () => void
  onWatchCoinSupport: () => void
  onWatchBoomStep: () => void
  onWatchFirepower: (buffId: string) => void
  onWatchEndlessRevive: () => void
  onWatchDisasterAid: (offerId: string) => void
  onWatchMechaTrial?: () => void
  onWatchStormTrial?: () => void
  /** 抖音版广告武器礼包：打开 / 关闭弹框、看视频领取某一档。 */
  onOpenAdWeapon?: () => void
  onCloseAdWeapon?: () => void
  onWatchAdWeapon?: (offerId: string) => void
  /** 抖音版结算页：回主页并打开某个模式的选场景。 */
  onGuideToMode?: (mode: 'classic' | 'boom') => void
  /** 抖音版无尽失败 / 全通卡：结束这一局并新开一局。 */
  onEndlessRestart?: () => void
  onCancelAdWait: () => void
  onBuyAdFree: () => void
  onBuyMechaSkin?: () => void
  onBuyStormVacuum?: () => void
  onToggleMechaSkin?: (enabled: boolean) => void
  onToggleStormVacuum?: (enabled: boolean) => void
  onRetryIapInit: () => void
  onCloseAdFreeDialog: () => void

  onEndlessBeginStage: () => void
  onEndlessNextStage: () => void
  onEndlessRetryPractice: () => void
  onEndlessFinish: () => void
  onStartRogueTower?: (fresh: boolean) => void
  onSwitchRogueWeapon?: (weaponId: string) => void
  onOpenRoguePanel?: () => void
  onCloseRoguePanel?: () => void
  onBuyRogueUpgrade?: (key: string) => void
  onBuyRogueFireTier?: () => void
  onWatchRogueFireSupply?: () => void
  onWatchRogueGodUnlock?: (weaponId: string) => void
  onWatchRogueFreeUpgrade?: () => void
  onOpenRogueGodOffer?: (weaponId: string) => void
  onCloseRogueGodOffer?: () => void
  onWatchRogueRevive?: () => void
  onFinishRogueRun?: () => void
  onContinuePostClear: () => void

  onChangeSettings: (patch: Partial<GameSettings>) => void
  /** 抖音侧边栏礼包：去侧边栏 / 领奖（其他平台不传）。 */
  onSidebarGo?: () => void
  onSidebarClaim?: () => void
  /** 抖音原生排行榜：打开指定榜单的全服榜或好友榜。 */
  onOpenDouyinRank?: (boardId: DouyinRankBoardId, relation: DouyinRankRelation) => void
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
.hay-bg-cover.hay-bg-splash::before {
  background: rgba(24,15,8,0.35);
}
.hay-splash-shade {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  background: linear-gradient(0deg, rgba(10,6,3,0.92) 0%, rgba(10,6,3,0) 42%), radial-gradient(ellipse at 50% 40%, rgba(26,16,8,0.25) 0%, rgba(26,16,8,0.62) 55%, rgba(12,7,3,0.9) 100%);
  pointer-events: none;
}
.hay-splash {
  position: absolute;
  top: 0; right: 0; bottom: 0; left: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  pointer-events: none;
}
.hay-splash-gap { flex: 1 1 0; min-height: 0; }
.hay-splash-age {
  position: absolute;
  left: 2px; top: 6px;
  display: flex;
  align-items: center;
}
.hay-splash-age-badge {
  width: 34px; height: 34px;
  line-height: 34px;
  border-radius: 7px;
  background: linear-gradient(180deg, #4cc26a 0%, #23874a 100%);
  border: 1.5px solid rgba(255,255,255,0.85);
  box-shadow: 0 2px 8px rgba(0,0,0,0.55);
  color: #ffffff;
  font-size: 16px;
  font-weight: 900;
  text-align: center;
}
.hay-splash-age-text {
  margin-left: 7px;
  font-size: 11px;
  color: rgba(244,235,212,0.85);
  letter-spacing: 1px;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9);
}
.hay-splash-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 14px 70px 6px;
  background: radial-gradient(ellipse at 50% 45%, rgba(240,180,80,0.2) 0%, rgba(240,180,80,0) 70%);
}
.hay-splash-eyebrow {
  font-size: 14px;
  letter-spacing: 10px;
  padding-left: 10px;
  color: #f6d696;
  text-shadow: 0 1px 3px rgba(0,0,0,0.9);
}
.hay-splash-title {
  margin-top: 2px;
  font-size: 50px;
  line-height: 1.12;
  font-weight: 900;
  letter-spacing: 12px;
  padding-left: 12px;
  color: #fbe3a6;
  text-shadow: 0 3px 0 #5b3912;
}
.hay-splash-tagline {
  margin-top: 6px;
  font-size: 13px;
  letter-spacing: 3px;
  padding-left: 3px;
  color: #e9d8b3;
  text-shadow: 0 1px 3px rgba(0,0,0,0.9);
}
.hay-splash-bar {
  margin-top: 18px;
  width: 260px;
  height: 8px;
  padding: 1px;
  border-radius: 6px;
  background: rgba(16,10,5,0.78);
  border: 1px solid rgba(232,196,116,0.55);
  box-shadow: 0 2px 10px rgba(0,0,0,0.6);
  overflow: hidden;
}
.hay-splash-fill {
  width: 4%;
  height: 100%;
  border-radius: 4px;
  background: linear-gradient(90deg, #b06a1c 0%, #e8b45a 60%, #fff0c4 100%);
}
.hay-splash-status {
  margin-top: 8px;
  font-size: 12px;
  letter-spacing: 1px;
  color: #d9c7a0;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9);
}
.hay-splash-pct { color: #f6d696; font-weight: 700; }
.hay-splash-notice {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-bottom: 2px;
}
.hay-splash-notice-head {
  display: flex;
  align-items: center;
  margin-bottom: 4px;
}
.hay-splash-rule {
  width: 64px;
  height: 1px;
  background: linear-gradient(90deg, rgba(232,196,116,0) 0%, rgba(232,196,116,0.85) 100%);
}
.hay-splash-rule-r {
  background: linear-gradient(90deg, rgba(232,196,116,0.85) 0%, rgba(232,196,116,0) 100%);
}
.hay-splash-notice-title {
  margin: 0 12px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 4px;
  padding-left: 4px;
  color: #f0cf86;
  text-shadow: 0 1px 2px rgba(0,0,0,0.9);
}
.hay-splash-notice-line {
  font-size: 12px;
  line-height: 1.7;
  letter-spacing: 1px;
  color: rgba(255,246,226,0.94);
  text-shadow: 0 1px 2px rgba(0,0,0,0.95);
}
.hay-splash-copyright {
  margin-top: 4px;
  font-size: 10.5px;
  letter-spacing: 0.5px;
  color: rgba(214,194,154,0.78);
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
/* 无尽海草塔（肉鸽）入口：紫红渐变 + 金边 + 呼吸光晕，和首页金棕色按钮拉开区分 */
.hay-btn.hay-btn-rogue {
  background: linear-gradient(180deg, #c16bff 0%, #7a2ee0 52%, #4d17a8 100%);
  border: 1.5px solid #ffd36a;
  color: #ffffff;
  font-weight: 800;
  text-shadow: 0 1px 3px rgba(38, 0, 74, 0.9);
  box-shadow: 0 0 10px rgba(186, 104, 255, 0.75), inset 0 1px 0 rgba(255, 255, 255, 0.35);
  animation: hayRogueGlow 1.8s ease-in-out infinite;
}
.hay-btn.hay-btn-rogue:hover { filter: brightness(1.1); background: linear-gradient(180deg, #cd82ff 0%, #8638ec 52%, #5a1cbc 100%); }
.hay-btn.hay-btn-rogue:active { background: linear-gradient(180deg, #a650f0 0%, #6624c4 52%, #40128e 100%); }
@keyframes hayRogueGlow {
  0%, 100% { box-shadow: 0 0 6px rgba(186, 104, 255, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.35); }
  50% { box-shadow: 0 0 16px rgba(214, 140, 255, 0.95), inset 0 1px 0 rgba(255, 255, 255, 0.35); }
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
  .hay-home-brand { display: none; }
  .hay-home-header { justify-content: flex-end; gap: 4px; }
  .hay-home-header .hay-btn { padding: 0 7px; font-size: 11.5px; }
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

/* My Records + Title Wall */
.hay-red-dot {
  position: absolute; top: 3px; right: 3px; width: 8px; height: 8px; border-radius: 50%;
  background: #ec4a3a; box-shadow: 0 0 0 1.5px rgba(40,22,10,0.9); pointer-events: none;
}
.hay-btn.hay-btn-mini { height: 28px; font-size: 12px; padding: 0 10px; }
.hay-rec-chip {
  pointer-events: auto; font-size: 12.5px; color: #cec0a2; white-space: nowrap;
  background: rgba(22,14,8,0.62); border: 1px solid rgba(167,138,91,0.35); border-radius: 14px; padding: 3px 10px;
}
.hay-rec-chip b { color: #ffe9b3; }
.hay-rec-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); grid-gap: 6px; }
.hay-rec-card {
  border-radius: 8px; padding: 7px 9px; min-height: 66px;
  background: rgba(22,14,8,0.62); border: 1px solid rgba(167,138,91,0.3);
  display: flex; flex-direction: column; align-items: flex-start;
}
.hay-rec-card.done { border-color: rgba(232,196,116,0.6); }
.hay-rec-card .rc-name { font-size: 13px; font-weight: 800; color: #e8c474; }
.hay-rec-card .rc-main { font-size: 15px; font-weight: 800; color: #ffe9b3; margin-top: 1px; }
.hay-rec-card .rc-sub { font-size: 11px; color: #a89678; line-height: 1.35; }
.hay-rec-card .hay-btn { margin-top: 5px; }
.hay-rec-h { font-size: 13px; font-weight: 800; color: #e8c474; margin-top: 2px; }
.hay-rec-row {
  display: flex; align-items: center; gap: 8px; padding: 5px 10px; border-radius: 6px;
  background: rgba(22,14,8,0.5); font-size: 12px; color: #cec0a2;
}
.hay-rec-row .rr-at { color: #a89678; flex-shrink: 0; width: 78px; }
.hay-rec-row .rr-mode { color: #f4ebd4; font-weight: 700; flex-shrink: 0; }
.hay-rec-row .rr-detail { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hay-rec-row .rr-pb { color: #24170a; background: #96be68; border-radius: 8px; padding: 0 6px; font-size: 10.5px; font-weight: 800; flex-shrink: 0; }
.hay-rec-row .rr-time { color: #ffe9b3; font-weight: 800; flex-shrink: 0; }
.hay-rar-pill { font-size: 11.5px; font-weight: 700; border: 1px solid; border-radius: 10px; padding: 1px 8px; }
.hay-cat-row { display: flex; flex-wrap: wrap; gap: 5px; flex-shrink: 0; }
.hay-plaque-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); grid-gap: 8px; padding: 7px 6px 6px 0; }
.hay-plaque {
  position: relative; pointer-events: auto; cursor: pointer;
  border-radius: 10px; padding: 9px 4px 7px;
  background: rgba(22,14,8,0.55); border: 1px solid rgba(120,104,80,0.28);
  display: flex; flex-direction: column; align-items: center; text-align: center;
}
.hay-plaque .pq-medal {
  width: 44px; height: 44px; border-radius: 50%; border: 2px solid;
  display: flex; align-items: center; justify-content: center;
}
.hay-plaque .pq-icon { font-size: 23px; line-height: 1; }
.hay-plaque .pq-name { margin-top: 5px; font-size: 12px; font-weight: 800; line-height: 1.25; }
.hay-plaque.on { background: rgba(70,46,22,0.78); border-color: rgba(232,196,116,0.5); }
.hay-plaque.on.rar-common .pq-medal, .hay-medal-big.on.rar-common { border-color: #e2c68c; background: radial-gradient(circle at 35% 30%, rgba(255,236,180,0.55), rgba(126,90,42,0.92)); box-shadow: 0 0 8px rgba(226,198,140,0.5); }
.hay-plaque.on.rar-rare .pq-medal, .hay-medal-big.on.rar-rare { border-color: #6ec9e0; background: radial-gradient(circle at 35% 30%, rgba(190,240,255,0.55), rgba(26,84,104,0.92)); box-shadow: 0 0 9px rgba(110,201,224,0.6); }
.hay-plaque.on.rar-epic .pq-medal, .hay-medal-big.on.rar-epic { border-color: #c99cf2; background: radial-gradient(circle at 35% 30%, rgba(236,210,255,0.55), rgba(76,36,112,0.92)); box-shadow: 0 0 10px rgba(201,156,242,0.65); }
.hay-plaque.on.rar-legend .pq-medal, .hay-medal-big.on.rar-legend { border-color: #ff9a4a; background: radial-gradient(circle at 35% 30%, rgba(255,226,160,0.65), rgba(140,52,10,0.95)); animation: hayLegendGlow 2.4s ease-in-out infinite; }
.hay-plaque.on.rar-common .pq-name { color: #e2c68c; }
.hay-plaque.on.rar-rare .pq-name { color: #6ec9e0; }
.hay-plaque.on.rar-epic .pq-name { color: #c99cf2; }
.hay-plaque.on.rar-legend .pq-name { color: #ffb070; }
.hay-plaque.locked .pq-medal, .hay-medal-big.locked { border-color: #5a5247; background: #2b2620; box-shadow: none; }
.hay-plaque.locked .pq-icon, .hay-medal-big.locked span { filter: grayscale(1) brightness(0.8); opacity: 0.7; }
.hay-plaque.locked .pq-name { color: #7f7669; }
.hay-plaque.equipped { box-shadow: 0 0 0 2px #96be68 inset; }
.hay-plaque .pq-eq {
  position: absolute; top: 4px; left: 4px; font-size: 9.5px; font-weight: 800;
  color: #1d1408; background: #96be68; border-radius: 6px; padding: 0 4px;
}
.hay-medal-big {
  width: 72px; height: 72px; border-radius: 50%; border: 3px solid; margin: 2px auto 0;
  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.hay-medal-big span { font-size: 38px; line-height: 1; }
.hay-pq-bar { height: 4px; border-radius: 2px; background: rgba(255,255,255,0.12); margin-top: 4px; overflow: hidden; }
.hay-pq-bar > i { display: block; height: 100%; background: #e8c474; }
.hay-pq-new {
  position: absolute; top: -6px; right: -4px; background: #e6492f; color: #fff;
  font-size: 9.5px; font-weight: 800; border-radius: 7px; padding: 1px 5px;
}
.hay-title-big { font-size: 24px; font-weight: 800; letter-spacing: 1px; }
.hay-title-big.glow, .hay-title-glow { text-shadow: 0 0 10px rgba(255,140,60,0.75), 0 2px 8px rgba(0,0,0,0.9); }
@keyframes hayLegendGlow {
  0%, 100% { box-shadow: 0 0 4px rgba(255,138,60,0.35); }
  50% { box-shadow: 0 0 14px rgba(255,150,70,0.8); }
}
.hay-title-toast {
  position: absolute; left: 50%; z-index: 40; pointer-events: none;
  padding: 7px 16px; border-radius: 18px; white-space: nowrap;
  background: rgba(24,14,6,0.93); border: 1.5px solid #e8c474;
  color: #f4ebd4; font-size: 13.5px; font-weight: 700;
  box-shadow: 0 6px 20px rgba(0,0,0,0.55);
  transform: translateX(-50%);
  animation: hayToastIn 0.35s ease-out, hayToastOut 0.4s ease-in 2.8s forwards;
}
@keyframes hayToastIn { from { opacity: 0; transform: translate(-50%, -10px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes hayToastOut { to { opacity: 0; transform: translate(-50%, -8px); } }
/* 海草塔升级入口与升级面板 */
.hay-charge { padding: 4px 8px; min-width: 118px; align-self: flex-start; }
.hay-rogue-up { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11px; color: #cec0a2; cursor: pointer; font-family: inherit; text-align: left; }
.hay-rogue-up b { color: #ffd76a; font-size: 12.5px; }
.hay-rogue-up.ready { border-color: #ffd76a; animation: hayChargeFlash 1.6s ease-in-out infinite; }
@keyframes hayChargeFlash {
  0% { box-shadow: 0 0 0 rgba(255, 215, 106, 0); }
  50% { box-shadow: 0 0 14px rgba(255, 215, 106, 0.85); }
  100% { box-shadow: 0 0 0 rgba(255, 215, 106, 0); }
}
/* 整备面板「进入第 N 层 / 继续挑战」：亮橙大按钮 + 呼吸光晕，一眼能看到下一步 */
.hay-btn.hay-btn-go {
  height: 46px; min-width: 150px; padding: 0 20px; border-radius: 10px;
  font-size: 17px; font-weight: 900; letter-spacing: 1px; color: #3a1500;
  background: linear-gradient(180deg, #ffe07a 0%, #ffab2e 55%, #ff7a1a 100%);
  border: 2px solid #fff1b8; text-shadow: 0 1px 0 rgba(255, 240, 200, 0.6);
  animation: hayGoPulse 1.5s ease-in-out infinite;
}
.hay-btn.hay-btn-go:hover { filter: brightness(1.08); background: linear-gradient(180deg, #ffe890 0%, #ffb846 55%, #ff8a30 100%); }
.hay-btn.hay-btn-go:disabled { animation: none; }
@keyframes hayGoPulse {
  0%, 100% { box-shadow: 0 0 0 rgba(255, 170, 60, 0), 0 3px 10px rgba(0, 0, 0, 0.45); transform: scale(1); }
  50% { box-shadow: 0 0 22px rgba(255, 170, 60, 0.95), 0 3px 10px rgba(0, 0, 0, 0.45); transform: scale(1.05); }
}
@media (max-height: 430px) {
  .hay-btn.hay-btn-go { height: 40px; min-width: 128px; font-size: 15.5px; padding: 0 14px; }
}
.hay-rp-tabs { display: flex; gap: 8px; flex-shrink: 0; }
.hay-rp-tab { flex: 1; position: relative; height: 42px; border-radius: 10px; font-family: inherit; font-size: 16px; font-weight: 900; cursor: pointer; pointer-events: auto;
  color: #cec0a2; background: rgba(22, 14, 8, 0.72); border: 1.5px solid rgba(167, 138, 91, 0.55); }
.hay-rp-tab.on { color: #2a1708; background: linear-gradient(180deg, #ffe49c 0%, #e8b45a 100%); border-color: #ffe49c; }
.hay-rp-dot { position: absolute; top: 6px; right: 10px; width: 9px; height: 9px; border-radius: 50%; background: #ff5a3c; box-shadow: 0 0 6px #ff5a3c; }
.hay-rp-list { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding-right: 3px; }
.hay-rp-row { display: flex; align-items: center; gap: 12px; text-align: left; flex-shrink: 0; min-height: 62px; padding: 8px 12px; border-radius: 10px;
  background: rgba(22, 14, 8, 0.78); border: 1.5px solid rgba(167, 138, 91, 0.5); }
.hay-rp-row .hay-btn { flex-shrink: 0; min-width: 128px; height: 40px; font-size: 14.5px; }
.hay-rp-row.off .hay-rp-name, .hay-rp-row.off .hay-rp-desc { color: #8a7a62; }
.hay-rp-icon { width: 38px; height: 38px; flex-shrink: 0; object-fit: contain; font-size: 30px; line-height: 38px; text-align: center; }
.hay-rp-icon.off { filter: grayscale(1); opacity: 0.5; }
.hay-rp-name { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 900; color: #ffe9b3; white-space: nowrap; overflow: hidden; }
.hay-rp-name > span { overflow: hidden; text-overflow: ellipsis; }
.hay-rp-lv { font-size: 12.5px; color: #96be68; flex-shrink: 0; }
.hay-rp-pips { display: inline-flex; gap: 3px; flex-shrink: 0; }
.hay-rp-pips i { display: inline-block; width: 12px; height: 6px; border-radius: 2px; background: rgba(255, 255, 255, 0.16); }
.hay-rp-pips i.on { background: #96be68; }
.hay-rp-desc { margin-top: 3px; font-size: 13px; color: #f4ebd4; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (max-height: 430px) {
  .hay-rp-tab { height: 36px; font-size: 15px; }
  .hay-rp-row { min-height: 52px; padding: 6px 10px; gap: 10px; }
  .hay-rp-row .hay-btn { min-width: 112px; height: 34px; font-size: 13px; }
  .hay-rp-icon { width: 32px; height: 32px; font-size: 26px; line-height: 32px; }
  .hay-rp-name { font-size: 14.5px; }
  .hay-rp-desc { font-size: 12px; }
}
/* 呼吸按钮（看视频解锁 / HUD 顶部神装入口） */
.hay-breath { animation: hayBreath 1.3s ease-in-out infinite; }
@keyframes hayBreath {
  0%, 100% { transform: scale(1); box-shadow: 0 0 0 rgba(255, 200, 90, 0); }
  50% { transform: scale(1.06); box-shadow: 0 0 18px rgba(255, 200, 90, 0.95); }
}
.hay-hud-offer { border-color: #ffb040; background: rgba(120, 70, 16, 0.9); }
.hay-hud-offer span { color: #ffe49c; }
/* 宝箱开出神装弹框：旋转光芒 + 光晕 + 神装弹出 */
.hay-drop-card { border: 2px solid #ffb040; box-shadow: 0 0 40px rgba(255, 176, 64, 0.45), 0 10px 32px rgba(0, 0, 0, 0.65); animation: hayDropIn 0.35s ease-out; }
@keyframes hayDropIn { from { transform: scale(0.8); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.hay-drop-close { position: absolute; top: 8px; right: 8px; width: 34px; height: 34px; border-radius: 50%; border: 1.5px solid rgba(167, 138, 91, 0.8);
  background: rgba(22, 14, 8, 0.8); color: #f4ebd4; font-size: 16px; cursor: pointer; pointer-events: auto; font-family: inherit; }
.hay-drop-stage { position: relative; display: flex; align-items: center; justify-content: center; }
.hay-drop-rays { position: absolute; top: -18%; right: -18%; bottom: -18%; left: -18%; border-radius: 50%;
  background: repeating-conic-gradient(rgba(255, 215, 106, 0.5) 0deg 10deg, rgba(255, 215, 106, 0) 10deg 30deg);
  -webkit-mask: radial-gradient(circle, #000 30%, transparent 70%); mask: radial-gradient(circle, #000 30%, transparent 70%);
  animation: hayRaysSpin 6s linear infinite; }
@keyframes hayRaysSpin { to { transform: rotate(360deg); } }
.hay-drop-glow { position: absolute; top: 12%; right: 12%; bottom: 12%; left: 12%; border-radius: 50%; background: radial-gradient(circle, rgba(255, 228, 156, 0.95) 0%, rgba(255, 176, 64, 0.45) 45%, rgba(255, 176, 64, 0) 72%);
  animation: hayBreath 1.6s ease-in-out infinite; }
.hay-drop-item { position: relative; filter: drop-shadow(0 0 10px rgba(255, 220, 120, 0.9)); animation: hayDropPop 0.6s cubic-bezier(0.2, 1.6, 0.4, 1); }
@keyframes hayDropPop { from { transform: scale(0.2) rotate(-25deg); opacity: 0; } to { transform: scale(1) rotate(0); opacity: 1; } }
/* 3 选 1 卡片：入场依次弹入；选中卡上浮高亮后消失，其余卡下沉淡出 */
.hay-pick-card { animation: hayCardIn 0.38s cubic-bezier(0.2, 0.9, 0.3, 1.25) both; }
.hay-pick-card.pick-d1 { animation-delay: 0.07s; }
.hay-pick-card.pick-d2 { animation-delay: 0.14s; }
.hay-pick-card.is-picked { animation: hayCardPicked 0.42s ease-out forwards; pointer-events: none; }
.hay-pick-card.is-dismissed { animation: hayCardOut 0.32s ease-in forwards; pointer-events: none; }
@keyframes hayCardIn { from { opacity: 0; transform: translateY(18px) scale(0.92); } to { opacity: 1; transform: none; } }
@keyframes hayCardPicked {
  0% { transform: scale(1); }
  35% { transform: scale(1.06); box-shadow: 0 0 24px rgba(255, 215, 106, 0.8); }
  100% { opacity: 0; transform: translateY(-26px) scale(0.9); }
}
@keyframes hayCardOut { to { opacity: 0; transform: translateY(14px) scale(0.9); } }
@media (prefers-reduced-motion: reduce) {
  .hay-pick-card, .hay-pick-card.is-picked, .hay-pick-card.is-dismissed { animation-duration: 0.01s; animation-delay: 0s; }
}
@media (max-height: 450px) {
  .hay-rec-title { font-size: 16px !important; }
  .hay-rec-chip { font-size: 11px; padding: 2px 7px; }
  .hay-rec-grid { grid-template-columns: repeat(auto-fill, minmax(122px, 1fr)); grid-gap: 5px; }
  .hay-rec-card .rc-name { font-size: 12px; }
  .hay-rec-card .rc-main { font-size: 13.5px; }
  .hay-rec-row { padding: 4px 8px; font-size: 11.5px; gap: 6px; }
  .hay-rec-row .rr-at { width: 70px; }
  .hay-plaque-grid { grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); grid-gap: 6px; }
  .hay-rar-pill { font-size: 10.5px; padding: 0 6px; }
  .hay-cat-row { gap: 4px; }
  .hay-cat-row .hay-btn.hay-btn-mini { height: 25px; padding: 0 7px; font-size: 11px; }
  .hay-plaque { padding: 7px 3px 6px; }
  .hay-plaque .pq-medal { width: 38px; height: 38px; }
  .hay-plaque .pq-icon { font-size: 20px; }
  .hay-plaque .pq-name { font-size: 11px; margin-top: 4px; }
  .hay-medal-big { width: 58px; height: 58px; }
  .hay-medal-big span { font-size: 30px; }
  .hay-title-big { font-size: 20px; }
  .hay-rec-card { min-height: 58px; padding: 6px 8px; }
  .hay-btn.hay-btn-mini { height: 26px; font-size: 11.5px; padding: 0 8px; }
  .hay-title-toast { font-size: 12.5px; padding: 6px 14px; }
}
`

// CSS.supports('gap') also succeeds for browsers that support only Grid gaps.
export function supportsFlexGap(): boolean {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;left:-10000px;top:-10000px;display:flex;flex-direction:column;row-gap:1px;'
  for (let i = 0; i < 2; i++) {
    const item = document.createElement('div')
    item.style.cssText = 'height:1px;flex:0 0 1px;'
    probe.appendChild(item)
  }
  document.body.appendChild(probe)
  const supported = probe.scrollHeight === 3
  probe.remove()
  return supported
}

export class LegacyFlexGapLayout {
  private restores: (() => void)[] = []

  private setStyle(element: HTMLElement, name: string, value: string) {
    const original = element.style.getPropertyValue(name)
    const priority = element.style.getPropertyPriority(name)
    this.restores.push(() => {
      if (original) element.style.setProperty(name, original, priority)
      else element.style.removeProperty(name)
    })
    element.style.setProperty(name, value)
  }

  reset() {
    for (let i = this.restores.length - 1; i >= 0; i--) this.restores[i]()
    this.restores = []
  }

  refresh(root: HTMLElement) {
    this.reset()
    // Work from the inner containers out so their natural sizes include the fallback.
    const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].reverse()
    for (const element of elements) {
      const css = getComputedStyle(element)
      if (css.display !== 'flex' && css.display !== 'inline-flex') continue
      const rowGap = parseFloat(css.rowGap) || 0
      const columnGap = parseFloat(css.columnGap) || 0
      if (!rowGap && !columnGap) continue
      const children = Array.from(element.children).filter((child): child is HTMLElement => {
        if (!(child instanceof HTMLElement)) return false
        const style = getComputedStyle(child)
        return style.display !== 'none' && style.position !== 'absolute' && style.position !== 'fixed'
      })
      if (children.length < 2) continue
      const margins = children.map(child => {
        const style = getComputedStyle(child)
        return { left: parseFloat(style.marginLeft) || 0, top: parseFloat(style.marginTop) || 0 }
      })
      this.setStyle(element, 'row-gap', '0px')
      this.setStyle(element, 'column-gap', '0px')
      if (css.flexWrap !== 'nowrap') {
        // An inner flex box absorbs leading margins, preserving the outer panel's
        // bounds/background and giving wrapped/reversed lines the same available space.
        const inner = document.createElement('div')
        inner.dataset.legacyGapWrap = '1'
        inner.style.cssText = `display:flex;box-sizing:border-box;min-width:0;min-height:0;width:calc(100% + ${columnGap}px);margin-left:-${columnGap}px;margin-top:-${rowGap}px;`
        if (element.style.height && element.style.height !== 'auto') {
          const contentHeight = element.clientHeight - (parseFloat(css.paddingTop) || 0) - (parseFloat(css.paddingBottom) || 0)
          inner.style.height = `${contentHeight + rowGap}px`
        }
        inner.style.flexDirection = css.flexDirection
        inner.style.flexWrap = css.flexWrap
        inner.style.justifyContent = css.justifyContent
        inner.style.alignItems = css.alignItems
        inner.style.alignContent = css.alignContent
        while (element.firstChild) inner.appendChild(element.firstChild)
        element.appendChild(inner)
        this.restores.push(() => {
          if (inner.parentNode !== element) return
          while (inner.firstChild) element.insertBefore(inner.firstChild, inner)
          inner.remove()
        })
        this.setStyle(element, 'display', css.display === 'inline-flex' ? 'inline-block' : 'flow-root')
        children.forEach((child, i) => {
          if (columnGap) this.setStyle(child, 'margin-left', `${margins[i].left + columnGap}px`)
          if (rowGap) this.setStyle(child, 'margin-top', `${margins[i].top + rowGap}px`)
        })
      } else {
        const column = css.flexDirection.indexOf('column') === 0
        const reverse = css.flexDirection.indexOf('reverse') >= 0
        const start = column ? (reverse ? 'bottom' : 'top') : ((css.direction === 'rtl') !== reverse ? 'right' : 'left')
        const gap = column ? rowGap : columnGap
        children.sort((a, b) => (parseInt(getComputedStyle(a).order, 10) || 0) - (parseInt(getComputedStyle(b).order, 10) || 0))
        children.slice(1).forEach(child => {
          const property = `margin-${start}`
          const previous = parseFloat(getComputedStyle(child).getPropertyValue(property)) || 0
          this.setStyle(child, property, `${previous + gap}px`)
        })
      }
    }
  }
}

export class DomUi {
  readonly root: HTMLDivElement
  private readonly bgCover: HTMLDivElement
  private readonly bgDim: HTMLDivElement
  private readonly splashShade: HTMLDivElement
  private splashTimer: any = null
  private splashT0 = 0
  private readonly safeBox: HTMLDivElement
  private readonly probe: HTMLDivElement

  readonly touchPad: TouchPadCanvas
  readonly skillTree: SkillTreeCanvas

  private page: UiPage = 'loading'
  private homeModal: HomeSubModal = null
  private sceneMode: 'classic' | 'boom' = 'classic'
  private scenesPage = 0
  private pauseSubSettings = false
  private recTab: 'records' | 'rank' | 'titles' | 'relics' = 'records'
  private titleCat: TitleCategory | 'all' = 'all'
  private titleDetail: string | null = null
  /** Titles that were new when the wall was opened; keep their NEW badge for this visit. */
  private readonly freshTitles = new Set<string>()
  private profile: ProfileStore | null = null
  private relics: RelicStore | null = null
  private titleToasts: HTMLElement[] = []
  private pendingDeleteSlot: string | null = null
  private iapRecovery: 'none' | 'saving' | 'unresolved' = 'none'
  private mechaOwnedCached = false
  private stormOwnedCached = false
  private readonly legacyFlexGaps: LegacyFlexGapLayout | null
  private lastGapLayout = ''
  private funnelPage: UiPage | null = null
  private iapEntrySeen = false
  private sidebarView: SidebarView | null = null
  private douyinRankView: DouyinRankView | null = null

  private safeInsets: SafeInsets = { top: 10, right: 50, bottom: 22, left: 50 }
  private viewW = 852
  private viewH = 393
  private lastSig = ''
  private lastHudSig = ''
  private hudRefs: {
    walletText?: HTMLElement
    rogueUpBtn?: HTMLButtonElement
    lastRogueUpKey?: string
    rogueOfferBtn?: HTMLButtonElement
    lastRogueOfferKey?: string
    adWeaponBtn?: HTMLButtonElement
    lastAdWeaponPre?: string
    lastAdWeaponKey?: string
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
    plasmaPill?: HTMLButtonElement
    plasmaLabel?: HTMLElement
    plasmaBar?: HTMLElement
    pcKeysBox?: HTMLElement
    tagsLayer?: HTMLElement
    lastBuffHtml?: string
    lastModeHtml?: string
    lastGuideHtml?: string
    lastTagsHtml?: string
    lastDetHtml?: string
    lastPcKeysMecha?: boolean
    lastPlasmaText?: string
    lastPlasmaShow?: boolean
    lastPlasmaPct?: number
    lastWalletStr?: string
    lastWalletMul?: boolean
    lastStatusTop?: string
    lastCompact?: boolean
    lastStrawStr?: string
    lastProgStr?: string
    lastGoalStr?: string
    lastDetShow?: boolean
    lastNoticeStr?: string
    lastGuideShow?: boolean
    lastShopBuyKey?: string
    lastShopDotShow?: boolean
    lastBonusShow?: string
    lastBonusTop?: string
    lastBonusSub?: string
    lastRingCol?: string
    lastRingSize?: number
    lastPromptStr?: string
    lastStamShow?: boolean
    lastStamW?: number
    lastStamExh?: boolean
    lastFuelShow?: boolean
    lastFuelW?: number
    lastSlotPreKey?: string
    lastMobile?: boolean
  } = {}

  constructor(private readonly cb: UiCallbacks, opts?: { forceLegacyFlexGaps?: boolean }) {
    this.legacyFlexGaps = opts?.forceLegacyFlexGaps || !supportsFlexGap() ? new LegacyFlexGapLayout() : null
    if (!document.getElementById('hay-ui-style')) {
      const style = document.createElement('style')
      style.id = 'hay-ui-style'
      style.textContent = STYLE_CSS + (IAP_ENABLED ? '' : '\n[data-iap-entry] { display: none !important; }\n')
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
    this.splashShade = document.createElement('div')
    this.splashShade.className = 'hay-splash-shade'
    this.splashShade.style.display = 'none'

    this.touchPad = new TouchPadCanvas()
    this.skillTree = new SkillTreeCanvas(id => {
      this.cb.onUiClickSfx()
      this.lastSig = ''
      this.skillTree.selectedId = id
    })

    this.safeBox = document.createElement('div')
    this.safeBox.className = 'hay-safe'

    this.root.appendChild(this.bgCover)
    this.root.appendChild(this.splashShade)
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
    this.lastGapLayout = ''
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

  private isIapModal(modal: HomeSubModal): boolean {
    return modal === 'adfree' || modal === 'mecha' || modal === 'storm'
  }

  setHomeModal(modal: HomeSubModal) {
    if (this.homeModal === modal) return
    const wasIap = this.isIapModal(this.homeModal)
    const nextIap = this.isIapModal(modal)
    if (wasIap && !nextIap) {
      trackUiFunnel('iap_dialog_close', 'home')
      this.cb.onCloseAdFreeDialog()
    }
    if (!wasIap && nextIap) {
      trackUiFunnel('iap_dialog_view', 'home')
    }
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
    adFreeOwned: boolean
    mechaOwned?: boolean
    mechaEnabled?: boolean
    stormOwned?: boolean
    stormEnabled?: boolean
    iapStatus: IapReadyStatus
    iapPending: boolean
    iapNotice: string
    iapRecovery: 'none' | 'saving' | 'unresolved'
    saves: Record<string, any>
    endlessSave: any | null
    endlessRun: EndlessRun | null
    rogueSave?: any | null
    rogueRun?: RogueTowerRun | null
    rogueWallet?: number
    rogueGodFocus?: string | null
    rogueAdAvailable?: boolean
    run: GameSession | null
    profile: ProfileStore
    relics?: RelicStore | null
    clearInfo?: (ClearOutcome & { runId: string }) | null
    shownStraws: number
    guideCard: GuideCardView | null
    worldTags: WorldProjectedTag[]
    dt: number
    sidebar?: SidebarView | null
    douyinRank?: DouyinRankView | null
  }) {
    this.sidebarView = state.sidebar ?? null
    this.douyinRankView = state.douyinRank ?? null
    const {
      page, mobile, settings, notice, adAvailable, adWaiting,
      adFreeOwned, iapStatus, iapPending, iapNotice,
      saves, endlessSave, endlessRun, rogueSave, rogueRun, run, profile,
    } = state
    const mechaOwned = Boolean(state.mechaOwned)
    const mechaEnabled = state.mechaEnabled ?? (settings.mechaSkin ?? true)
    const stormOwned = Boolean(state.stormOwned)
    const stormEnabled = state.stormEnabled ?? (settings.stormVacuum ?? true)
    this.mechaOwnedCached = mechaOwned
    this.stormOwnedCached = stormOwned
    this.profile = profile || null
    this.relics = state.relics || null
    if (page !== 'leaderboard') {
      this.titleDetail = null
      if (this.freshTitles.size) this.freshTitles.clear()
    }
    this.syncViewportIfChanged()
    this.page = page
    this.iapRecovery = state.iapRecovery
    if (this.funnelPage !== page) {
      if (this.funnelPage === 'home' && this.isIapModal(this.homeModal)) trackUiFunnel('iap_dialog_close', 'home')
      this.funnelPage = page
      this.iapEntrySeen = false
      if (page === 'home' || page === 'scenes') trackUiFunnel('mode_menu_view', page)
      if (page === 'home' && this.isIapModal(this.homeModal)) trackUiFunnel('iap_dialog_view', 'home')
    }

    const showCover = page === 'home' || page === 'scenes' || page === 'loading' || page === 'error' || page === 'leaderboard' || page === 'saves'
    this.bgCover.style.display = showCover ? 'block' : 'none'
    this.bgDim.style.display = !showCover && page !== 'playing' ? 'block' : 'none'
    this.splashShade.style.display = page === 'loading' && SHOW_START_NOTICE ? 'block' : 'none'
    this.bgCover.classList.toggle('hay-bg-splash', page === 'loading' && SHOW_START_NOTICE)
    if (page !== 'loading' && this.splashTimer) {
      clearInterval(this.splashTimer)
      this.splashTimer = null
    }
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
      recTab: this.recTab,
      titleCat: this.titleCat,
      titleDetail: this.titleDetail,
      profVer: page === 'playing' || !profile ? 0 : profile.version,
      clearRun: page === 'result' ? state.clearInfo?.runId ?? '' : '',
      del: this.pendingDeleteSlot,
      mobile,
      settings,
      notice,
      adAvailable,
      adWaiting,
      adFreeOwned,
      mechaOwned,
      mechaEnabled,
      stormOwned,
      stormEnabled,
      relicCount: this.relics?.count() ?? 0,
      iapStatus,
      iapPending,
      iapNotice,
      iapRecovery: this.iapRecovery,
      sidebar: this.sidebarView,
      douyinRank: page === 'home' || page === 'leaderboard' ? this.douyinRankView : null,
      selSkill: page === 'shop' ? this.skillTree.selectedId : '',
      bal: run?.eco.balance ?? 0,
      eq: run?.eco.equipped ?? '',
      mechaAct: run ? [run.isMechaActive(), run.mechaTrialUsed, run.mechaTrialSec > 0] : null,
      stormAct: run ? [run.isStormActive(), run.stormTrialUsed, run.stormTrialSec > 0] : null,
      lvls: page === 'shop' && run ? run.eco.levels : null,
      boomStep: run?.boom?.stepCount ?? 0,
      boomCd: Math.ceil(run?.boom?.fireCooldown ?? 0),
      disAid: run?.disaster ? [run.disaster.aidCount, Math.ceil(run.disaster.aidCooldown / 20), run.disaster instanceof TapTapDisasterController && run.disaster.hay.live > 0] : null,
      adw: page === 'ad_weapon' && run ? run.adWeaponView().offers.map(o => o.state) : null,
      endlessStatus: endlessRun?.status ?? '',
      endlessIdx: endlessRun?.index ?? 0,
      rogueSig: rogueRun
        ? [
            rogueRun.floor,
            state.rogueWallet ?? rogueRun.coins,
            rogueRun.revivesUsed,
            rogueRun.build.snapshot(),
            state.rogueGodFocus ?? '',
            Boolean(state.rogueAdAvailable),
            this.rogueTab,
          ]
        : null,
      savesKeys: Object.keys(saves).length + (endlessSave ? 100 : 0) + (rogueSave ? 1000 : 0),
    })

    if (sig !== this.lastSig) {
      this.lastSig = sig
      this.legacyFlexGaps?.reset()
      this.hudRefs = {}
      this.safeBox.innerHTML = ''
      switch (page) {
        case 'loading':
          if (SHOW_START_NOTICE) this.buildSplash()
          else this.buildCenterCard('正在进入谷仓…', '<div style="text-align:center;color:#cec0a2;font-size:14px;">正在准备十亿根干草与 3D 道具模型…</div>', [])
          break
        case 'error':
          this.buildCenterCard('加载遇到问题', `<div style="text-align:center;color:#ec785c;font-size:14px;">${esc(notice || '请刷新页面重试')}</div>`, [])
          break
        case 'home':
          this.buildHome(mobile, settings, saves, endlessSave, rogueSave, notice, adFreeOwned, mechaOwned, mechaEnabled, stormOwned, stormEnabled, iapStatus, iapPending, iapNotice)
          break
        case 'scenes':
          this.buildScenes(mobile, saves)
          break
        case 'leaderboard':
          if (profile) this.buildRecordsPage(mobile, profile)
          break
        case 'saves':
          this.buildSaves(mobile, saves, endlessSave, rogueSave)
          break
        case 'intro':
          this.buildIntro(mobile)
          break
        case 'pause':
          if (run) this.buildPause(mobile, settings, run, notice, mechaOwned, stormOwned)
          break
        case 'shop':
          if (run) this.buildShop(mobile, run, state.guideCard, adAvailable, adWaiting, adFreeOwned, mechaOwned, mechaEnabled, stormOwned, stormEnabled, iapPending, notice)
          break
        case 'boost':
          if (run) this.buildBoost(run, adAvailable, adWaiting, adFreeOwned, iapPending, notice)
          break
        case 'reward':
          if (run) this.buildReward(run, adAvailable, adWaiting, adFreeOwned, iapPending, notice)
          break
        case 'ad_weapon':
          if (run) this.buildAdWeapon(mobile, run, adAvailable, adWaiting, notice)
          break
        case 'endless':
          if (endlessRun) this.buildEndlessCard(endlessRun, run, adAvailable, adWaiting, adFreeOwned, iapPending, notice)
          break
        case 'rogue_panel':
          if (rogueRun) {
            this.buildRoguePanel(rogueRun, run && run.rogue ? run : null, state.rogueWallet ?? rogueRun.coins,
              Boolean(state.rogueAdAvailable), adWaiting, adFreeOwned, notice)
          }
          break
        case 'rogue_drop':
          if (rogueRun) {
            this.buildRogueDropModal(rogueRun, (state.rogueGodFocus as RogueWeaponId | null) ?? null,
              Boolean(state.rogueAdAvailable), adWaiting, adFreeOwned, notice)
          }
          break
        case 'confirm':
          this.buildConfirm(notice)
          break
        case 'result':
          if (run) this.buildResult(run, state.clearInfo ?? null, rogueRun ?? null, adAvailable, adWaiting, adFreeOwned)
          break
      }
      this.syncLegacyFlexGaps(sig)
      if (!this.iapEntrySeen && this.safeBox.querySelector('[data-iap-entry]')) {
        this.iapEntrySeen = true
        trackUiFunnel('iap_entry_view', this.funnelSource())
      }
    }
    if (page === 'rogue_drop' && rogueRun && state.rogueGodFocus) {
      this.updateRogueDropTimer(rogueRun.build, state.rogueGodFocus as RogueWeaponId)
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
    rogueSave: any | null,
    notice: string,
    adFreeOwned: boolean,
    mechaOwned: boolean,
    mechaEnabled: boolean,
    stormOwned: boolean,
    stormEnabled: boolean,
    iapStatus: IapReadyStatus,
    iapPending: boolean,
    iapNotice: string,
  ) {
    const tutSnap = saves.barn_test
    // 抖音版：以设置里的持久标记为准（LUA/app/Game.lua:1788），重玩教程不会让主页退回「未通关」布局
    const tutorialCleared = (TAPTAP_RULES && settings.tutorialCleared === true) ||
      Boolean(tutSnap && (tutSnap.needle?.state === 'placed' || tutSnap.state === 'result'))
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
    const compactTop = this.viewW < 720
    const stormEntry = this.btn(
      stormOwned
        ? (compactTop ? '飓风 ✓' : '飓风神器 ✓')
        : (compactTop ? `飓风 ${STORM_VACUUM_PRODUCT.priceText}` : `飓风吸草 ${STORM_VACUUM_PRODUCT.priceText}`),
      () => {
        trackUiFunnel('iap_entry_click', 'home')
        this.setHomeModal('storm')
        if (!stormOwned && this.iapRecovery !== 'none') this.cb.onBuyStormVacuum?.()
      },
      stormOwned ? 'selected' : 'warm',
      !stormOwned && iapPending && this.iapRecovery !== 'none',
    )
    stormEntry.dataset.iapEntry = 'true'
    header.appendChild(stormEntry)
    const mechaEntry = this.btn(
      mechaOwned
        ? (compactTop ? '蓝焰 ✓' : '超载蓝焰 ✓')
        : (compactTop ? `蓝焰 ${MECHA_SKIN_PRODUCT.priceText}` : `超载蓝焰 ${MECHA_SKIN_PRODUCT.priceText}`),
      () => {
        trackUiFunnel('iap_entry_click', 'home')
        this.setHomeModal('mecha')
        if (!mechaOwned && this.iapRecovery !== 'none') this.cb.onBuyMechaSkin?.()
      },
      mechaOwned ? 'selected' : 'warm',
      !mechaOwned && iapPending && this.iapRecovery !== 'none',
    )
    mechaEntry.dataset.iapEntry = 'true'
    if (IAP_ENABLED) header.appendChild(mechaEntry)
    const adFreeEntry = this.btn(
      adFreeOwned ? (compactTop ? '免广 ✓' : '已免广告 ✓') : this.adFreeActionLabel('home'),
      () => {
        trackUiFunnel('iap_entry_click', 'home')
        this.setHomeModal('adfree')
        if (!adFreeOwned && this.iapRecovery !== 'none') this.cb.onBuyAdFree()
      },
      adFreeOwned ? 'selected' : 'primary',
      !adFreeOwned && iapPending && this.iapRecovery !== 'none',
    )
    adFreeEntry.dataset.iapEntry = 'true'
    if (IAP_ENABLED) header.appendChild(adFreeEntry)
    const recordsBtn = this.btn(mobile ? '成绩' : '成绩  L', () => {
      this.showRecordsTab('records')
      this.cb.onOpenLeaderboard()
    })
    if ((this.profile?.unseenCount() || 0) > 0) this.addDot(recordsBtn)
    const sb = this.sidebarView
    if (sb?.supported) {
      const giftBtn = this.btn('🎁 侧边栏礼包', () => this.setHomeModal('sidebar'), sb.fromSidebar && !sb.claimedToday ? 'primary' : 'warm')
      if (sb.fromSidebar && !sb.claimedToday) this.addDot(giftBtn)
      header.appendChild(giftBtn)
    }
    if (this.douyinRankView?.supported) {
      header.appendChild(this.btn('🏆 排行', () => {
        this.showRecordsTab('rank')
        this.cb.onOpenLeaderboard()
      }, 'warm'))
    }
    header.appendChild(recordsBtn)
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
        <div class="hay-eyebrow">${HOME_EYEBROW}</div>
        <div class="hay-hero-title">大 海<span class="indent">捞 针</span></div>
        <div class="hay-hero-sub">十亿根干草。<br>你只需要，找到一根针。</div>
      </div>
    `

    const modeList = document.createElement('div')
    modeList.className = 'hay-mode-list'

    const makeBoomRow = (isPrimary: boolean) => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      if (TAPTAP_RULES) {
        // A-10：主按钮直接打开爆爽的场景选择（LUA/app/HomeView.lua:349，Game.lua:553）
        const boomB = this.btn('爆爽模式 · 选择场景', () => this.cb.onStartBoomScenes(), isPrimary ? 'primary' : 'warm')
        boomB.classList.add('hay-btn-grow')
        row.appendChild(boomB)
        return row
      }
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
    const makeRogueRow = () => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      // A-15：没有存档但打过时显示最高层（LUA/app/HomeView.lua:379-381）
      const bestFloor = TAPTAP_RULES ? Math.floor(this.profile?.data.counters.rogueBestFloor || 0) : 0
      const label = rogueSave
        ? `🏰 继续无尽海草塔 · 第 ${rogueSave.floor || 1} 层`
        : bestFloor > 0
        ? `🏰 无尽海草塔 · 最高第 ${bestFloor} 层`
        : '🏰 无尽海草塔 · 肉鸽无限闯关'
      const mainB = this.btn(label, () => this.cb.onStartRogueTower?.(false), 'warm')
      mainB.classList.add('hay-btn-grow', 'hay-btn-rogue')
      row.appendChild(mainB)
      if (rogueSave) {
        row.appendChild(this.btn('新开', () => this.cb.onStartRogueTower?.(true)))
      }
      return row
    }
    const makeBottomPairRow = () => {
      const row = document.createElement('div')
      row.className = 'hay-mode-row'
      const eBtn = this.btn(endlessSave && endlessSave.status !== 'ended' ? `七关无尽 · 第${endlessSave.index || 1}关` : '七关无尽挑战', () => this.cb.onStartEndless(false))
      eBtn.classList.add('hay-btn-grow')
      row.appendChild(eBtn)
      row.appendChild(this.btn(tutorialCleared ? '重玩教程' : '新手教程', () => this.cb.onStartTutorial()))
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

    // 无尽海草塔入口放在爆爽模式之前
    if (!tutorialCleared) {
      modeList.appendChild(makeTutRow(true))
      modeList.appendChild(makeRogueRow())
      modeList.appendChild(makeBoomRow(false))
      const classicRow = makeClassicRow()
      if (TAPTAP_RULES) {
        // A-09：教程没通关也显示无尽挑战（LUA/app/HomeView.lua:106、:315-337 经典之后）。
        // 手机横屏放不下第五行，和经典模式并排。
        const eBtn = this.btn(endlessSave && endlessSave.status !== 'ended' && endlessSave.status !== 'complete'
          ? `继续无尽 · 第${endlessSave.index || 1}关` : '无尽挑战', () => this.cb.onStartEndless(false))
        classicRow.appendChild(eBtn)
      }
      modeList.appendChild(classicRow)
    } else {
      modeList.appendChild(makeRogueRow())
      modeList.appendChild(makeBoomRow(true))
      modeList.appendChild(makeClassicRow())
      modeList.appendChild(makeBottomPairRow())
    }

    left.appendChild(modeList)
    body.appendChild(left)

    const note = document.createElement('div')
    note.className = 'hay-scene-note'
    const eqTitle = this.profile?.equippedTitle() || null
    if (eqTitle && this.profile) {
      const col = RARITY_COLORS[eqTitle.rarity]
      note.innerHTML = `
        <div style="font-size:12px;font-weight:700;color:#e8c474;letter-spacing:2px;">我 的 称 号</div>
        <div class="note-big${eqTitle.rarity === 'legend' ? ' hay-title-glow' : ''}" style="font-size:24px;font-weight:800;color:${col};">${esc(eqTitle.icon)}「${esc(eqTitle.name)}」</div>
        <div style="font-size:13px;color:#cec0a2;">${RARITY_NAMES[eqTitle.rarity]} · 称号 ${this.profile.unlockedCount()}/${TITLE_DEFS.length} ›</div>
      `
      note.classList.add('hay-interactive')
      note.style.cursor = 'pointer'
      note.addEventListener('click', e => {
        e.stopPropagation()
        this.cb.onUiClickSfx()
        this.showRecordsTab('titles')
        this.cb.onOpenLeaderboard()
      })
    } else {
      note.innerHTML = `
        <div style="font-size:12px;font-weight:700;color:#e8c474;letter-spacing:2px;">今 日 目 标</div>
        <div class="note-big" style="font-size:24px;font-weight:800;color:#f4ebd4;">从一把干草开始。</div>
        <div style="font-size:13px;color:#cec0a2;">清理 · 升级 · 寻找</div>
      `
    }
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

    // Home Sub-Modals (Settings / Help / Rewards / AdFree / Mecha / Storm)
    if (this.homeModal) {
      this.buildHomeSubModal(
        this.homeModal,
        mobile,
        settings,
        mainSnap ? pctOf(mainSnap) : 0,
        adFreeOwned,
        mechaOwned,
        mechaEnabled,
        stormOwned,
        stormEnabled,
        iapStatus,
        iapPending,
        iapNotice || notice,
      )
    }
  }

  private buildHomeSubModal(
    kind: NonNullable<HomeSubModal>,
    mobile: boolean,
    settings: GameSettings,
    mainProgress: number,
    adFreeOwned: boolean,
    mechaOwned: boolean,
    mechaEnabled: boolean,
    stormOwned: boolean,
    stormEnabled: boolean,
    iapStatus: IapReadyStatus,
    iapPending: boolean,
    iapNotice: string,
  ) {
    const backdrop = document.createElement('div')
    backdrop.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(16,10,5,0.86);display:flex;align-items:center;justify-content:center;z-index:12;pointer-events:auto;'

    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(540px,100%);max-height:100%;display:flex;flex-direction:column;padding:14px 16px;gap:10px;'

    const titles: Record<NonNullable<HomeSubModal>, string> = {
      settings: '游戏设置',
      help: '玩法说明',
      rewards: '金币支援档位',
      adfree: AD_FREE_PRODUCT.productName,
      mecha: MECHA_SKIN_PRODUCT.productName,
      storm: STORM_VACUUM_PRODUCT.productName,
      sidebar: '首页侧边栏入口奖励',
    }
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;'
    head.innerHTML = `<div style="font-size:19px;font-weight:800;color:${kind === 'mecha' ? '#7cebff' : kind === 'storm' ? '#6ff5df' : '#e8c474'};">${titles[kind]}</div>`
    head.appendChild(this.btn(mobile ? '返回' : '返回  Esc', () => this.setHomeModal(null)))
    card.appendChild(head)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:10px;padding-right:4px;'

    if (kind === 'settings') {
      scroll.appendChild(this.buildSettingsControls(settings, true, mechaOwned, stormOwned))
    } else if (kind === 'sidebar') {
      const sb = this.sidebarView || { supported: false, fromSidebar: false, claimedToday: false, reward: 0 }
      const hero = document.createElement('div')
      hero.className = 'hay-glass'
      hero.style.cssText = 'padding:10px 12px;'
      hero.innerHTML = `
        <div style="font-size:16px;font-weight:800;color:#ffe9b3;">每日奖励：开局金币 +${sb.reward}</div>
        <div style="font-size:12px;color:#cec0a2;margin-top:4px;">领取后，下一次进入任意关卡自动到账。每天可领 1 次。</div>
      `
      scroll.appendChild(hero)
      const steps = document.createElement('div')
      steps.className = 'hay-glass'
      steps.style.cssText = 'padding:10px 12px;font-size:13px;line-height:1.75;color:#f4ebd4;'
      steps.innerHTML = `
        <div>① 点击下方「去首页侧边栏」按钮</div>
        <div>② 在侧边栏里点击「大海捞针：清草计划」</div>
        <div>③ 回到游戏，点击「立即领奖」</div>
      `
      scroll.appendChild(steps)
      const act = document.createElement('div')
      act.style.cssText = 'display:flex;justify-content:center;'
      if (sb.claimedToday) {
        act.appendChild(this.btn('今日已领取 · 明天再来', () => {}, 'default', true))
      } else if (sb.fromSidebar) {
        act.appendChild(this.btn(`立即领奖（+${sb.reward} 金币）`, () => this.cb.onSidebarClaim?.(), 'primary'))
      } else {
        act.appendChild(this.btn('去首页侧边栏', () => this.cb.onSidebarGo?.(), 'primary'))
      }
      scroll.appendChild(act)
    } else if (kind === 'adfree') {
      const hero = document.createElement('div')
      hero.className = 'hay-glass'
      hero.style.cssText = 'padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;'
      hero.innerHTML = `
        <div style="min-width:0;flex:1;">
          <div style="font-size:16px;font-weight:800;color:#ffe9b3;">${AD_FREE_PRODUCT.productName}</div>
          <div style="font-size:12px;color:#cec0a2;margin-top:3px;">${AD_FREE_PRODUCT.description}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div style="font-size:24px;font-weight:900;color:#e8c474;line-height:1;">${AD_FREE_PRODUCT.priceText}</div>
          <div style="font-size:11px;color:${adFreeOwned ? '#96be68' : '#cec0a2'};margin-top:3px;">${adFreeOwned ? '已永久开通' : '一次买断 · 永久有效'}</div>
        </div>
      `
      scroll.appendChild(hero)

      const perks = document.createElement('div')
      perks.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;font-size:12px;color:#f4ebd4;'
      const giftCell = document.createElement('div')
      giftCell.style.cssText = 'grid-column:1 / -1;padding:7px 10px;border-radius:6px;background:linear-gradient(90deg, rgba(16,54,82,0.88) 0%, rgba(18,64,62,0.88) 50%, rgba(44,30,14,0.88) 100%);border:1px solid #58dcff;color:#dff8ff;font-weight:700;'
      giftCell.textContent = `🎁 买即免费赠送两把超级武器：「${MECHA_SKIN_PRODUCT.productName}」+「${STORM_VACUUM_PRODUCT.productName}」（合计价值 ¥3.8）`
      perks.appendChild(giftCell)
      for (const item of [
        '✓ 商店与局内金币支援免看直领',
        '✓ 爆爽模式三步补给免看解锁',
        '✓ 30 秒狂暴火力免看激活',
        '✓ 脱离草场火具补给免看直领',
        '✓ 无尽挑战倒计时续时免看复活',
        '✓ 分钟救灾紧急支援免看直领',
      ]) {
        const cell = document.createElement('div')
        cell.style.cssText = 'padding:6px 8px;border-radius:6px;background:rgba(22,14,8,0.62);border:1px solid rgba(167,138,91,0.3);'
        cell.textContent = item
        perks.appendChild(cell)
      }
      scroll.appendChild(perks)

      const envHint =
        iapNotice ||
        (adFreeOwned
          ? '永久免广告特权及赠送的两把超级武器（「超载蓝焰」+「飓风吸草器」）均已在本设备生效，进入任意模式即可免看广告直领奖励。'
          : iapStatus === 'unavailable'
          ? '提示：当前非 233 乐园 App 环境，暂不支持拉起支付；请在 233 乐园 App 内打开游戏购买。'
          : iapStatus === 'login_failed'
          ? '提示：233 账号登录暂未就绪，点击「重试连接」或「立即开通」可重新尝试。'
          : '说明：支付由 233 乐园官方通道完成，购买后永久生效并保存在本设备存档中。')
      const tip = document.createElement('div')
      tip.style.cssText = `font-size:12px;line-height:1.45;color:${adFreeOwned ? '#aae082' : '#e8c474'};`
      tip.textContent = envHint
      scroll.appendChild(tip)

      const storageHint = document.createElement('div')
      storageHint.style.cssText = 'font-size:12px;line-height:1.45;color:#cec0a2;'
      storageHint.textContent = '权益保存在当前设备。清除游戏数据或更换设备后无法恢复。'
      scroll.appendChild(storageHint)

      const foot = document.createElement('div')
      foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;flex-shrink:0;'
      if (adFreeOwned) {
        const ownedBtn = this.btn('✓ 已开通永久免广告卡', () => {}, 'selected', true)
        ownedBtn.style.flex = '1'
        foot.appendChild(ownedBtn)
        foot.appendChild(
          this.btn(
            mechaEnabled ? '⚡ 蓝焰：开' : '蓝焰：关',
            () => this.cb.onToggleMechaSkin?.(!mechaEnabled),
            mechaEnabled ? 'primary' : 'default',
          ),
        )
        foot.appendChild(
          this.btn(
            stormEnabled ? '🌪 飓风：开' : '飓风：关',
            () => this.cb.onToggleStormVacuum?.(!stormEnabled),
            stormEnabled ? 'primary' : 'default',
          ),
        )
      } else {
        if (!iapPending && this.iapRecovery === 'none' && (iapStatus === 'login_failed' || iapStatus === 'unavailable')) {
          foot.appendChild(this.btn('重试连接', () => this.cb.onRetryIapInit()))
        }
        const buyBtn = this.adFreeActionButton(iapPending, 'primary', 'checkout')
        buyBtn.style.flex = '1'
        foot.appendChild(buyBtn)
      }
      card.appendChild(scroll)
      card.appendChild(foot)
      backdrop.appendChild(card)
      this.safeBox.appendChild(backdrop)
      return
    } else if (kind === 'storm') {
      const hero = document.createElement('div')
      hero.className = 'hay-glass'
      hero.style.cssText = 'padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-color:rgba(82,235,212,0.68);background:linear-gradient(135deg, rgba(12,52,58,0.84) 0%, rgba(22,14,8,0.78) 100%);'
      hero.innerHTML = `
        <img src="./ui/icon_vacuum.png" style="width:52px;height:52px;object-fit:contain;flex-shrink:0;" alt="">
        <div style="min-width:0;flex:1;">
          <div style="font-size:16px;font-weight:800;color:#6ff5df;">🌪 ${STORM_VACUUM_PRODUCT.productName}</div>
          <div style="font-size:12px;color:#d6f0ec;margin-top:3px;">${STORM_VACUUM_PRODUCT.description}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div style="font-size:24px;font-weight:900;color:#6ff5df;line-height:1;">${STORM_VACUUM_PRODUCT.priceText}</div>
          <div style="font-size:11px;color:${stormOwned ? '#96be68' : '#e8c474'};margin-top:3px;">${stormOwned ? (adFreeOwned ? '免广告卡已赠' : '已永久解锁') : `买 ${AD_FREE_PRODUCT.priceText} 免广告免费送`}</div>
        </div>
      `
      scroll.appendChild(hero)

      const perks = document.createElement('div')
      perks.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;font-size:12px;color:#f4ebd4;'
      for (const item of [
        '🌪 145 U/s 暴风气旋 · 射程 7 米高速卷草',
        '💰 9 米强力负压：金币与强化气泡自动飞来',
        '🔥 附带「烈焰龙卷 Lv1」：蓄满/卷余烬掀火龙卷',
        '🎯 非教程/撤离关开局直接配发，随时切换使用',
      ]) {
        const cell = document.createElement('div')
        cell.style.cssText = 'padding:6px 8px;border-radius:6px;background:rgba(12,38,44,0.65);border:1px solid rgba(82,235,212,0.35);'
        cell.textContent = item
        perks.appendChild(cell)
      }
      if (!adFreeOwned) {
        const bundleCell = document.createElement('div')
        bundleCell.style.cssText = 'grid-column:1 / -1;padding:6px 10px;border-radius:6px;background:rgba(92,62,32,0.72);border:1px solid #e8c474;color:#ffe9b3;font-weight:700;'
        bundleCell.textContent = `💡 超值推荐：开通 ${AD_FREE_PRODUCT.priceText}「${AD_FREE_PRODUCT.productName}」免费送超载蓝焰 + 飓风吸草器两把神器，还能永久免看全部广告！`
        perks.appendChild(bundleCell)
      }
      scroll.appendChild(perks)

      const envHint =
        iapNotice ||
        (stormOwned
          ? (stormEnabled ? '「飓风吸草器 · 烈焰龙卷」当前已启用，进入关卡开局即可挥舞暴风气旋！' : '已拥有「飓风吸草器」，当前已关闭开局自动配发，可随时重新开启。')
          : iapStatus === 'unavailable'
          ? '提示：当前非 233 乐园 App 环境，暂不支持拉起支付；请在 233 乐园 App 内打开游戏购买（局内商店也可免费试玩 60 秒）。'
          : iapStatus === 'login_failed'
          ? '提示：233 账号登录暂未就绪，点击「重试连接」或购买按钮可重新尝试。'
          : '说明：支付由 233 乐园官方通道完成，解锁后永久生效并保存在本设备存档中。')
      const tip = document.createElement('div')
      tip.style.cssText = `font-size:12px;line-height:1.45;color:${stormOwned ? '#aae082' : '#6ff5df'};`
      tip.textContent = envHint
      scroll.appendChild(tip)

      const storageHint = document.createElement('div')
      storageHint.style.cssText = 'font-size:12px;line-height:1.45;color:#cec0a2;'
      storageHint.textContent = '权益保存在当前设备。清除游戏数据或更换设备后无法恢复。'
      scroll.appendChild(storageHint)

      const foot = document.createElement('div')
      foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;flex-shrink:0;'
      if (stormOwned) {
        const toggleBtn = this.btn(
          stormEnabled ? '✓ 已启用开局配发（点击关闭）' : '已关闭开局配发（点击启用）',
          () => this.cb.onToggleStormVacuum?.(!stormEnabled),
          stormEnabled ? 'selected' : 'primary',
        )
        toggleBtn.style.flex = '1'
        foot.appendChild(toggleBtn)
        if (!adFreeOwned) {
          foot.appendChild(this.adFreeActionButton(iapPending, 'warm', 'shortcut'))
        }
      } else {
        if (!iapPending && this.iapRecovery === 'none' && (iapStatus === 'login_failed' || iapStatus === 'unavailable')) {
          foot.appendChild(this.btn('重试连接', () => this.cb.onRetryIapInit()))
        }
        const buyStormBtn = this.stormActionButton(iapPending, 'primary', 'checkout')
        buyStormBtn.style.flex = '1'
        foot.appendChild(buyStormBtn)
        if (!adFreeOwned && this.iapRecovery === 'none') {
          const bundleBtn = this.btn(
            iapPending ? '正在处理 233 支付…' : `${AD_FREE_PRODUCT.priceText} 免广告（送双神器）`,
            () => {
              trackUiFunnel('iap_entry_click', 'home')
              this.cb.onBuyAdFree()
            },
            'warm',
            iapPending,
          )
          bundleBtn.dataset.iapEntry = 'true'
          bundleBtn.style.flex = '1'
          foot.appendChild(bundleBtn)
        }
      }
      card.appendChild(scroll)
      card.appendChild(foot)
      backdrop.appendChild(card)
      this.safeBox.appendChild(backdrop)
      return
    } else if (kind === 'mecha') {
      const hero = document.createElement('div')
      hero.className = 'hay-glass'
      hero.style.cssText = 'padding:10px 12px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-color:rgba(88,220,255,0.68);background:linear-gradient(135deg, rgba(14,42,64,0.82) 0%, rgba(22,14,8,0.78) 100%);'
      hero.innerHTML = `
        <img src="./ui/icon_incinerator_blue.png" style="width:52px;height:52px;object-fit:contain;flex-shrink:0;" alt="">
        <div style="min-width:0;flex:1;">
          <div style="font-size:16px;font-weight:800;color:#8cf0ff;">⚡ ${MECHA_SKIN_PRODUCT.productName}</div>
          <div style="font-size:12px;color:#d6e9f0;margin-top:3px;">${MECHA_SKIN_PRODUCT.description}</div>
        </div>
        <div style="text-align:right;flex-shrink:0;">
          <div style="font-size:24px;font-weight:900;color:#7cebff;line-height:1;">${MECHA_SKIN_PRODUCT.priceText}</div>
          <div style="font-size:11px;color:${mechaOwned ? '#96be68' : '#e8c474'};margin-top:3px;">${mechaOwned ? (adFreeOwned ? '免广告卡已赠' : '已永久解锁') : `买 ${AD_FREE_PRODUCT.priceText} 免广告免费送`}</div>
        </div>
      `
      scroll.appendChild(hero)

      const perks = document.createElement('div')
      perks.style.cssText = 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;font-size:12px;color:#f4ebd4;'
      for (const item of [
        '❄️ 1024px 珍珠钛白枪身 + 通透发光冰蓝罐',
        '💥 专属技能：超载等离子炮（10s 冷却大范围爆破）',
        '🚀 清草速率 +20% · 范围 +15% · 射程 +10%',
        '🎯 非教程/撤离关开局直接装备焚烧器',
      ]) {
        const cell = document.createElement('div')
        cell.style.cssText = 'padding:6px 8px;border-radius:6px;background:rgba(14,32,48,0.65);border:1px solid rgba(88,220,255,0.35);'
        cell.textContent = item
        perks.appendChild(cell)
      }
      if (!adFreeOwned) {
        const bundleCell = document.createElement('div')
        bundleCell.style.cssText = 'grid-column:1 / -1;padding:6px 10px;border-radius:6px;background:rgba(92,62,32,0.72);border:1px solid #e8c474;color:#ffe9b3;font-weight:700;'
        bundleCell.textContent = `💡 超值推荐：开通 ${AD_FREE_PRODUCT.priceText}「${AD_FREE_PRODUCT.productName}」免费送超载蓝焰 + 飓风吸草器两把神器，还能永久免看全部广告！`
        perks.appendChild(bundleCell)
      }
      scroll.appendChild(perks)

      const envHint =
        iapNotice ||
        (mechaOwned
          ? (mechaEnabled ? '「超载蓝焰 · 焚烧器」当前已启用，进入关卡即可体验高温电光蓝焰！' : '已拥有「超载蓝焰」，当前已切回原版焚烧器外观，可随时重新启用。')
          : iapStatus === 'unavailable'
          ? '提示：当前非 233 乐园 App 环境，暂不支持拉起支付；请在 233 乐园 App 内打开游戏购买（局内商店也可免费试玩 60 秒）。'
          : iapStatus === 'login_failed'
          ? '提示：233 账号登录暂未就绪，点击「重试连接」或购买按钮可重新尝试。'
          : '说明：支付由 233 乐园官方通道完成，解锁后永久生效并可随时切换回原版外观。')
      const tip = document.createElement('div')
      tip.style.cssText = `font-size:12px;line-height:1.45;color:${mechaOwned ? '#aae082' : '#8cf0ff'};`
      tip.textContent = envHint
      scroll.appendChild(tip)

      const storageHint = document.createElement('div')
      storageHint.style.cssText = 'font-size:12px;line-height:1.45;color:#cec0a2;'
      storageHint.textContent = '权益保存在当前设备。清除游戏数据或更换设备后无法恢复。'
      scroll.appendChild(storageHint)

      const foot = document.createElement('div')
      foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;flex-shrink:0;'
      if (mechaOwned) {
        const toggleBtn = this.btn(
          mechaEnabled ? '✓ 已启用超载蓝焰（点击切回原版）' : '当前原版外观（点击启用超载蓝焰）',
          () => this.cb.onToggleMechaSkin?.(!mechaEnabled),
          mechaEnabled ? 'selected' : 'primary',
        )
        toggleBtn.style.flex = '1'
        foot.appendChild(toggleBtn)
        if (!adFreeOwned) {
          foot.appendChild(this.adFreeActionButton(iapPending, 'warm', 'shortcut'))
        }
      } else {
        if (!iapPending && this.iapRecovery === 'none' && (iapStatus === 'login_failed' || iapStatus === 'unavailable')) {
          foot.appendChild(this.btn('重试连接', () => this.cb.onRetryIapInit()))
        }
        const buyMechaBtn = this.mechaActionButton(iapPending, 'primary', 'checkout')
        buyMechaBtn.style.flex = '1'
        foot.appendChild(buyMechaBtn)
        if (!adFreeOwned && this.iapRecovery === 'none') {
          const bundleBtn = this.btn(
            iapPending ? '正在处理 233 支付…' : `${AD_FREE_PRODUCT.priceText} 免广告（送双神器）`,
            () => {
              trackUiFunnel('iap_entry_click', 'home')
              this.cb.onBuyAdFree()
            },
            'warm',
            iapPending,
          )
          bundleBtn.dataset.iapEntry = 'true'
          bundleBtn.style.flex = '1'
          foot.appendChild(bundleBtn)
        }
      }
      card.appendChild(scroll)
      card.appendChild(foot)
      backdrop.appendChild(card)
      this.safeBox.appendChild(backdrop)
      return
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

  private buildSettingsControls(settings: GameSettings, showTutorialToggle: boolean, mechaOwned = false, stormOwned = false): HTMLElement {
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
    if (mechaOwned) {
      const mechaOn = settings.mechaSkin ?? true
      togglesGrid.appendChild(toggleRow('超载蓝焰外观', mechaOn, () => this.cb.onToggleMechaSkin?.(!mechaOn)))
    }
    if (stormOwned) {
      const stormOn = settings.stormVacuum ?? true
      togglesGrid.appendChild(toggleRow('飓风吸草器开局特权', stormOn, () => this.cb.onToggleStormVacuum?.(!stormOn)))
    }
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

    // Layout & render quality buttons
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

    const qualRow = document.createElement('div')
    qualRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;'
    qualRow.innerHTML = `<span style="font-size:12px;color:#cec0a2;margin-right:auto;">画质与流畅度</span>`
    for (const item of [
      { id: 'standard', name: '高清标准' },
      { id: 'low', name: '流畅省电' },
    ] as const) {
      const active = (settings.renderMode === 'low' ? 'low' : 'standard') === item.id
      const qb = this.btn(item.name, () => this.cb.onChangeSettings({ renderMode: item.id }), active ? 'selected' : 'default')
      qb.style.height = '28px'
      qb.style.fontSize = '12px'
      qualRow.appendChild(qb)
    }
    box.appendChild(qualRow)

    return box
  }

  // ==================== SceneSelectView (8 Scenes, Zero Safe-Area Overflow) ====================
  private buildScenes(mobile: boolean, saves: Record<string, any>) {
    const showFour = this.viewW >= 880 && this.viewH >= 520
    const perPage = showFour ? 4 : (this.viewW >= 540 || this.viewH >= 560 ? 2 : 1)
    const totalPages = Math.ceil(SCENES.length / perPage)
    if (this.scenesPage >= totalPages) this.scenesPage = 0

    const wrap = document.createElement('div')
    wrap.style.cssText = 'width:100%;height:100%;display:flex;flex-direction:column;gap:8px;background:rgba(25,18,12,0.90);border-radius:10px;padding:8px 12px;pointer-events:auto;overflow:hidden;'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;'
    head.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:${this.viewH < 430 ? 17 : 21}px;font-weight:800;color:#f4ebd4;line-height:1.15;">选择关卡场景</div>
        <div style="font-size:11.5px;color:#e8c474;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${this.sceneMode === 'boom' ? '爆爽模式 · 火柴开局' : '经典模式 · 徒手起步'} ｜ 八大特色玩法独立存档</div>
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
    const cols = showFour ? 2 : (perPage === 2 && this.viewW >= 540 ? 2 : 1)
    const rows = Math.ceil(perPage / cols)
    grid.style.cssText = `flex:1;min-height:0;display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));grid-template-rows:repeat(${rows},minmax(0,1fr));gap:10px;width:100%;overflow:hidden;`

    const slice = SCENES.slice(this.scenesPage * perPage, (this.scenesPage + 1) * perPage)
    for (const sc of slice) {
      grid.appendChild(this.buildSceneCard(sc, saves, showFour || this.viewH < 430))
    }
    wrap.appendChild(grid)
    this.safeBox.appendChild(wrap)
  }

  private buildSceneCard(sc: SceneCardDef, saves: Record<string, any>, compact = false): HTMLElement {
    const levelId = sc[this.sceneMode]
    const rawSnap = saves[levelId]
    const today = sc.id === 'daily' ? dailyDateKey() : 0
    const snap = sc.id === 'daily' && rawSnap && rawSnap.daily?.dateKey !== today ? null : rawSnap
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
    } else if (sc.id === 'treasure') {
      actionText = !hasSave ? '开始寻宝' : snap.state === 'result' ? '查看寻宝结果' : '继续寻宝'
      if (hasSave) {
        const pct = snap.grid?.initialTicks ? ((snap.stats?.removedTicks || 0) / snap.grid.initialTicks) * 100 : 0
        const found = snap.treasure?.foundCount || 0
        const total = snap.treasure?.curios?.length || 8
        statusText = `奇物 ${found}/${total} · 已清 ${pct.toFixed(1)}% · 用时 ${formatClock(snap.playTime || 0)}`
      }
    } else if (sc.id === 'daily') {
      const sp = dailySpec(today)
      actionText = !hasSave ? '挑战今日同图' : snap.state === 'result' ? '查看今日成绩' : '继续今日挑战'
      if (hasSave) {
        const pct = snap.grid?.initialTicks ? ((snap.stats?.removedTicks || 0) / snap.grid.initialTicks) * 100 : 0
        statusText = `【${sp.mutator.name}】已清 ${pct.toFixed(1)}% · 用时 ${formatClock(snap.playTime || 0)}`
      } else {
        statusText = `今日词缀【${sp.mutator.name}】${sp.mutator.desc}`
      }
    } else if (hasSave) {
      const pct = snap.grid?.initialTicks ? ((snap.stats?.removedTicks || 0) / snap.grid.initialTicks) * 100 : 0
      const cleared = snap.needle?.state === 'placed' || snap.state === 'result'
      actionText = cleared ? '继续清理' : '继续找针'
      statusText = `已清理 ${pct.toFixed(1)}% · 用时 ${formatClock(snap.playTime || 0)}`
    }
    if (TAPTAP_RULES && hasSave) {
      // A-17：状态行照搬 LUA/game/scenes.lua:63-100（进度 · 存档用时，不写「用时」）
      const pct = snap.grid?.initialTicks ? Math.min(100, ((snap.stats?.removedTicks || 0) / snap.grid.initialTicks) * 100) : 0
      const time = formatClock(snap.playTime || 0)
      if (sc.id === 'escape') statusText = `零件 ${snap.escape?.count || 0}/64 · ${time}`
      else if (sc.id === 'disaster') statusText = `第${snap.disaster?.round || 1}轮 · ${snap.needle?.state === 'placed' ? '针已回收' : '寻找针'} · ${time}`
      else if (sc.id === 'siege') statusText = `第${snap.siege?.wave || 0}/5轮 · 找针用时${formatClock((snap.countdown?.elapsed || 0) / 20)} · ${time}`
      else if (sc.id === 'treasure') statusText = `奇物 ${snap.treasure?.foundCount || 0}/${snap.treasure?.curios?.length || 0} · ${pct.toFixed(1)}% · ${time}`
      else if (sc.id === 'daily') statusText = `${dailySpec(today).mutator.name} · ${pct.toFixed(1)}% · ${time}`
      else statusText = `已清理 ${pct.toFixed(1)}% · ${time}`
    } else if (TAPTAP_RULES && sc.id === 'daily') {
      const sp = dailySpec(today)
      statusText = `今日词缀：【${sp.mutator.name}】${sp.mutator.desc}`
    }

    const coverBanner = sc.id === 'treasure'
      ? '50 亿根 · 8 件传家奇物'
      : sc.id === 'daily'
      ? `今日词缀 · ${dailySpec(today).mutator.name}`
      : sc.id === 'escape'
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

  // ==================== My Records + Title Wall (replaces the old local leaderboard) ====================
  /** Opens the records page on a tab; the caller switches the page. */
  showRecordsTab(tab: 'records' | 'rank' | 'titles' | 'relics') {
    if (tab === 'titles') this.openTitleWall()
    else {
      this.recTab = tab
      this.titleDetail = null
      this.lastSig = ''
    }
  }

  private openTitleWall() {
    this.recTab = 'titles'
    this.titleDetail = null
    const p = this.profile
    if (p) {
      for (const [id, t] of Object.entries(p.data.titles)) if (!t.seen) this.freshTitles.add(id)
      if (p.unseenCount() > 0) this.cb.onMarkTitlesSeen()
    }
    this.lastSig = ''
  }

  private addDot(b: HTMLElement) {
    b.style.position = 'relative'
    const dot = document.createElement('span')
    dot.className = 'hay-red-dot'
    b.appendChild(dot)
  }

  private buildRecordsPage(mobile: boolean, profile: ProfileStore) {
    const wrap = document.createElement('div')
    wrap.className = 'hay-panel'
    const tight = this.viewH < 360
    wrap.style.cssText = `width:min(800px,100%);height:100%;margin:0 auto;padding:${tight ? '7px 10px' : '10px 14px'};display:flex;flex-direction:column;gap:${tight ? 5 : 8}px;`

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:8px;flex-shrink:0;'
    const title = document.createElement('div')
    title.className = 'hay-rec-title'
    title.style.cssText = 'flex:1;min-width:0;font-size:19px;font-weight:800;color:#e8c474;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'
    const rankSupported = Boolean(this.douyinRankView?.supported)
    title.textContent = rankSupported ? '成绩 · 排行 · 称号' : '成绩 · 称号 · 奇物馆'
    head.appendChild(title)
    head.appendChild(this.btn('我的成绩', () => this.showRecordsTab('records'), this.recTab === 'records' ? 'selected' : 'default'))
    if (rankSupported) {
      head.appendChild(this.btn('🏆 排行榜', () => this.showRecordsTab('rank'), this.recTab === 'rank' ? 'selected' : 'default'))
    }
    const wallBtn = this.btn('称号墙', () => this.openTitleWall(), this.recTab === 'titles' ? 'selected' : 'default')
    if (this.recTab !== 'titles' && profile.unseenCount() > 0) this.addDot(wallBtn)
    head.appendChild(wallBtn)
    const rCount = this.relics ? this.relics.count() : 0
    head.appendChild(this.btn(`奇物馆 ${rCount}/24`, () => this.showRecordsTab('relics'), this.recTab === 'relics' ? 'selected' : 'default'))
    head.appendChild(this.btn(mobile ? '返回' : '返回  Esc', () => this.cb.onBackToHome()))
    wrap.appendChild(head)

    if (this.recTab === 'titles') this.buildTitleWall(wrap, profile)
    else if (this.recTab === 'relics') this.buildRelicsTab(wrap)
    else if (this.recTab === 'rank' && this.douyinRankView?.supported) this.buildDouyinRankTab(wrap, this.douyinRankView)
    else this.buildRecordsTab(wrap, profile)
    this.safeBox.appendChild(wrap)
    if (this.recTab === 'titles' && this.titleDetail) this.buildTitleDetail(profile, this.titleDetail)
  }

  private buildDouyinRankTab(wrap: HTMLElement, rankView: DouyinRankView) {
    const headInfo = document.createElement('div')
    headInfo.className = 'hay-glass'
    headInfo.style.cssText = 'padding:8px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;flex-wrap:wrap;'
    const badgeColor = rankView.badgeTone === 'ok' ? '#96be68' : rankView.badgeTone === 'error' ? '#ff8e80' : '#e8c474'
    headInfo.innerHTML = `
      <div>
        <div style="font-size:15px;font-weight:800;color:#ffe9b3;">🏆 抖音全服榜 &amp; 好友榜</div>
        <div style="font-size:11.5px;color:#cec0a2;">通关或打破纪录自动同步至抖音原生榜单；点击下方卡片直接查看全服总榜或抖音好友排行。</div>
      </div>
      <div style="font-size:11.5px;font-weight:700;color:${badgeColor};">${esc(rankView.badgeText)}</div>
    `
    wrap.appendChild(headInfo)

    const bannerText = rankView.statusText || (
      rankView.readiness === 'devtools'
        ? `当前为抖音开发者工具模拟器（SDK ${rankView.env.sdkVersion || '未知'}），自定义分区（zoneId）受模拟器限制可能返回 errNo=21102，六榜独立分区请以抖音真机扫码预览为准。`
        : rankView.readiness === 'sdk_too_old'
          ? `当前抖音基础库版本（${rankView.env.sdkVersion || '未知'}）低于 3.5.0，暂不支持多榜独立分区，请更新抖音后查看。`
          : ''
    )
    if (bannerText) {
      const isErr = rankView.readiness === 'error' || Boolean(rankView.lastError)
      const tip = document.createElement('div')
      tip.style.cssText = isErr
        ? 'padding:6px 10px;border-radius:6px;background:rgba(204,68,56,0.22);border:1px solid rgba(255,142,128,0.55);color:#ffd6d1;font-size:12px;flex-shrink:0;'
        : 'padding:6px 10px;border-radius:6px;background:rgba(196,138,44,0.18);border:1px solid rgba(232,196,116,0.45);color:#ffe9b3;font-size:12px;flex-shrink:0;'
      tip.textContent = bannerText
      wrap.appendChild(tip)
    }

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding-right:4px;'

    const grid = document.createElement('div')
    grid.className = 'hay-rec-grid'
    for (const item of rankView.boards) {
      const card = document.createElement('div')
      card.className = 'hay-rec-card' + (item.myValue ? ' done' : '')
      const badge = item.myValue
        ? (item.synced ? '<span style="color:#96be68;">已同步</span>' : '<span style="color:#e8c474;">打开时自动同步</span>')
        : '<span style="color:#8f7f66;">尚未上榜</span>'
      card.innerHTML =
        `<div class="rc-name">${esc(item.board.icon)} ${esc(item.board.name)}</div>` +
        `<div class="rc-main">${item.myValue ? `我的纪录：${esc(item.myValue)}` : '暂无纪录'}</div>` +
        `<div class="rc-sub">${esc(item.board.desc)} · ${badge}</div>`
      const actions = document.createElement('div')
      actions.style.cssText = 'display:flex;gap:6px;margin-top:4px;'
      const allBtn = this.btn('全服榜', () => this.cb.onOpenDouyinRank?.(item.board.id, 'all'), 'primary')
      allBtn.classList.add('hay-btn-mini')
      allBtn.style.flex = '1'
      const friendBtn = this.btn('好友榜', () => this.cb.onOpenDouyinRank?.(item.board.id, 'friend'), 'warm')
      friendBtn.classList.add('hay-btn-mini')
      friendBtn.style.flex = '1'
      actions.appendChild(allBtn)
      actions.appendChild(friendBtn)
      card.appendChild(actions)
      grid.appendChild(card)
    }
    scroll.appendChild(grid)

    const note = document.createElement('div')
    note.style.cssText = 'text-align:center;color:#8f7f66;font-size:11px;padding:2px 0 4px;'
    note.textContent = '全服榜与好友榜数据由抖音平台托管；「我的成绩」与 70 个「称号墙」仍完整保留在本机。'
    scroll.appendChild(note)
    wrap.appendChild(scroll)
  }

  private buildRelicsTab(wrap: HTMLElement) {
    const sum = this.relics?.summary()
    const headInfo = document.createElement('div')
    headInfo.className = 'hay-glass'
    headInfo.style.cssText = 'padding:8px 12px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-shrink:0;flex-wrap:wrap;'
    headInfo.innerHTML = `
      <div>
        <div style="font-size:15px;font-weight:800;color:#e5a4ff;">🏺 谷仓奇物馆 · 已点亮 ${sum ? `${sum.count}/${sum.total}` : '0/24'}</div>
        <div style="font-size:11.5px;color:#cec0a2;">前往「奇物寻宝仓」用声呐挖掘奇物盲盒，永久点亮 24 件传家奇物与荒诞故事！</div>
      </div>
      <div style="font-size:12.5px;font-weight:700;color:#ffe9b3;">${esc(sum?.title || '尚未发现传家奇物')}</div>
    `
    wrap.appendChild(headInfo)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding-right:4px;'
    for (const grp of sum?.groups || []) {
      const gh = document.createElement('div')
      gh.style.cssText = 'font-size:13.5px;font-weight:800;color:#e8c474;margin-top:2px;'
      gh.textContent = `■ ${grp.name}（${grp.got}/${grp.total}）`
      scroll.appendChild(gh)
      const grid = document.createElement('div')
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:6px;'
      for (const it of grp.items) {
        const card = document.createElement('div')
        card.style.cssText = `padding:8px 10px;border-radius:6px;background:${it.unlocked ? 'rgba(66,38,88,0.48)' : 'rgba(22,14,8,0.62)'};border:1px solid ${it.unlocked ? 'rgba(212,126,255,0.62)' : 'rgba(167,138,91,0.28)'};display:flex;flex-direction:column;gap:3px;`
        card.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="font-size:13px;font-weight:800;color:${it.unlocked ? '#f4ebd4' : '#8f7f66'};">${it.unlocked ? `${esc(it.icon)} ${esc(it.name)}` : '🔒 ？？？'}</span>
            <span style="font-size:11px;font-weight:700;color:${it.unlocked ? '#96be68' : '#8f7f66'};">${it.unlocked ? (it.count > 1 ? `已获 ×${it.count}` : '已点亮') : '待发掘'}</span>
          </div>
          <div style="font-size:11.5px;color:${it.unlocked ? '#cec0a2' : '#7b6c55'};line-height:1.38;">${esc(it.unlocked ? it.story : '在「奇物寻宝仓」草海深处挖掘奇物盲盒即可解锁。')}</div>
        `
        grid.appendChild(card)
      }
      scroll.appendChild(grid)
    }
    wrap.appendChild(scroll)
  }

  private buildRecordsTab(wrap: HTMLElement, profile: ProfileStore) {
    const d = profile.data, c = d.counters
    const eq = profile.equippedTitle()

    const sum = document.createElement('div')
    sum.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex-shrink:0;'
    const chip = (html: string, onClick?: () => void) => {
      const el = document.createElement('div')
      el.className = 'hay-rec-chip'
      el.innerHTML = html
      if (onClick) {
        el.style.cursor = 'pointer'
        el.addEventListener('click', e => {
          e.stopPropagation()
          this.cb.onUiClickSfx()
          onClick()
        })
      }
      sum.appendChild(el)
    }
    chip(eq
      ? `<span style="color:${RARITY_COLORS[eq.rarity]};font-weight:800;">${esc(eq.icon)}「${esc(eq.name)}」</span>`
      : '<span style="color:#a89678;">未佩戴称号 ›</span>', () => this.openTitleWall())
    chip(`找到金针 <b>${formatNumber(c.needles)}</b> 次`)
    chip(`清草 <b>${esc(formatStraws(c.hay))}</b> 根`)
    chip(`游玩 <b>${esc(formatPlaySec(c.playSec))}</b>`)
    chip(`称号 <b>${profile.unlockedCount()}/${TITLE_DEFS.length}</b> ›`, () => this.openTitleWall())
    wrap.appendChild(sum)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding-right:4px;'

    const grid = document.createElement('div')
    grid.className = 'hay-rec-grid'
    for (const m of RECORD_MODES) {
      const b = d.best[m.id]
      const done = m.id === 'endless' ? (b?.bestStages || 0) > 0 : (b?.clears || 0) > 0
      const card = document.createElement('div')
      card.className = 'hay-rec-card' + (done ? ' done' : '')
      let html = `<div class="rc-name">${esc(m.name)}</div>`
      if (done && b) {
        if (m.id === 'endless') {
          html += `<div class="rc-main">最远 ${Math.min(7, b.bestStages || 0)} 关</div>`
          html += `<div class="rc-sub">${b.clears ? `七关全通 ${b.clears} 次` : '还未七关全通'}</div>`
          if (b.bestMs) html += `<div class="rc-sub">全通最快 ${esc(formatMs(b.bestMs))}</div>`
        } else {
          html += `<div class="rc-main">${b.bestMs ? `最快 ${esc(formatMs(b.bestMs))}` : '已通关'}</div>`
          html += `<div class="rc-sub">通关 ${b.clears} 次${b.lastAt ? ` · ${esc(shortDate(b.lastAt))}` : ''}</div>`
          let extra = ''
          if (b.maxIntercept !== undefined) extra = `最多拦截 ${b.maxIntercept} 只`
          else if (b.minFailures !== undefined && b.minFailures !== null) extra = b.minFailures === 0 ? '零失误通关' : `最少超时 ${b.minFailures} 轮`
          else if (b.maxInterrupts !== undefined) extra = `最多打断 ${b.maxInterrupts} 次`
          if (extra) html += `<div class="rc-sub">${esc(extra)}</div>`
        }
      } else {
        html += '<div class="rc-sub">未通关</div>'
      }
      card.innerHTML = html
      if (!done) {
        const go = this.btn('去挑战', () => this.cb.onStartRecordMode(m.id))
        go.classList.add('hay-btn-mini')
        card.appendChild(go)
      }
      grid.appendChild(card)
    }
    // Append 无尽海草塔 high-floor card to Records grid
    {
      const bestF = c.rogueBestFloor || 0
      const rc = document.createElement('div')
      rc.className = `hay-rec-card${bestF > 0 ? ' done' : ''}`
      rc.innerHTML = `<div class="rc-name">🏰 无尽海草塔</div>` + (bestF > 0 ? `<div class="rc-main">最高第 ${bestF} 层</div><div class="rc-sub">肉鸽无限闯关</div>` : `<div class="rc-sub">尚未登塔</div>`)
      if (bestF === 0) {
        const go = this.btn('去挑战', () => this.cb.onStartRogueTower?.(false))
        go.classList.add('hay-btn-mini')
        rc.appendChild(go)
      }
      grid.appendChild(rc)
    }
    scroll.appendChild(grid)

    const recTitle = document.createElement('div')
    recTitle.className = 'hay-rec-h'
    recTitle.textContent = '最近战绩'
    scroll.appendChild(recTitle)
    if (!d.recent.length) {
      const empty = document.createElement('div')
      empty.style.cssText = 'text-align:center;color:#a89678;font-size:13px;padding:10px 12px;'
      empty.textContent = '还没有通关记录，快去找第一根金针吧！'
      scroll.appendChild(empty)
    } else {
      for (const r of d.recent) {
        const row = document.createElement('div')
        row.className = 'hay-rec-row'
        const name = RECORD_MODES.find(m => m.id === r.mode)?.name || r.mode
        row.innerHTML =
          `<span class="rr-at">${esc(stampText(r.at))}</span>` +
          `<span class="rr-mode">${esc(name)}</span>` +
          `<span class="rr-detail">${esc(r.detail)}</span>` +
          (r.pb ? '<span class="rr-pb">新纪录</span>' : '') +
          `<span class="rr-time">${esc(formatMs(r.ms))}</span>`
        scroll.appendChild(row)
      }
    }
    const note = document.createElement('div')
    note.style.cssText = 'text-align:center;color:#8f7f66;font-size:11px;padding:2px 0 4px;'
    note.textContent = this.douyinRankView?.supported
      ? '本地成绩与称号保存在本机；已支持同步至抖音「排行榜」（全服榜 / 好友榜）。'
      : '成绩和称号只保存在本机，清除游戏数据或更换设备后不会保留。'
    scroll.appendChild(note)
    wrap.appendChild(scroll)
  }

  private buildTitleWall(wrap: HTMLElement, profile: ProfileStore) {
    const sum = document.createElement('div')
    sum.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;flex-shrink:0;'
    let sumHtml = `<span style="font-size:14px;font-weight:800;color:#f4ebd4;margin-right:2px;">已解锁 ${profile.unlockedCount()}/${TITLE_DEFS.length}</span>`
    for (const r of RARITY_ORDER) {
      const all = TITLE_DEFS.filter(t => t.rarity === r)
      const got = all.filter(t => profile.isUnlocked(t.id)).length
      sumHtml += `<span class="hay-rar-pill" style="color:${RARITY_COLORS[r]};border-color:${RARITY_COLORS[r]};">${RARITY_NAMES[r]} ${got}/${all.length}</span>`
    }
    sum.innerHTML = sumHtml
    wrap.appendChild(sum)

    const cats = document.createElement('div')
    cats.className = 'hay-cat-row'
    const catBtn = (id: TitleCategory | 'all', name: string) => {
      const b = this.btn(name, () => {
        this.titleCat = id
        this.lastSig = ''
      }, this.titleCat === id ? 'selected' : 'default')
      b.classList.add('hay-btn-mini')
      cats.appendChild(b)
    }
    catBtn('all', '全部')
    for (const c of TITLE_CATEGORIES) catBtn(c.id, c.name)
    wrap.appendChild(cats)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'flex:1;min-height:0;'
    const grid = document.createElement('div')
    grid.className = 'hay-plaque-grid'
    for (const t of TITLE_DEFS) {
      if (this.titleCat !== 'all' && t.cat !== this.titleCat) continue
      grid.appendChild(this.titlePlaque(t, profile))
    }
    scroll.appendChild(grid)
    wrap.appendChild(scroll)
  }

  private progressText(t: TitleDef, cur: number, max: number): string {
    return t.unit === 'straws'
      ? `${formatStraws(Math.min(cur, max))} / ${formatStraws(max)}`
      : `${formatNumber(Math.min(cur, max))} / ${formatNumber(max)}`
  }

  /** Title card: medal icon + name. Unlocked = rarity colours, locked = grey; details on tap. */
  private titlePlaque(t: TitleDef, profile: ProfileStore): HTMLElement {
    const unlocked = profile.isUnlocked(t.id)
    const secret = Boolean(t.hidden) && !unlocked
    const equipped = profile.data.equipped === t.id
    const el = document.createElement('div')
    el.className = `hay-plaque rar-${t.rarity}${unlocked ? ' on' : ' locked'}${equipped ? ' equipped' : ''}`
    el.innerHTML =
      `<div class="pq-medal"><span class="pq-icon">${secret ? '❓' : esc(t.icon)}</span></div>` +
      `<div class="pq-name">${secret ? '？？？' : esc(t.name)}</div>` +
      (equipped ? '<span class="pq-eq">佩戴中</span>' : '') +
      (this.freshTitles.has(t.id) ? '<span class="hay-pq-new">NEW</span>' : '')
    el.addEventListener('click', e => {
      e.stopPropagation()
      this.cb.onUiClickSfx()
      this.titleDetail = t.id
      this.lastSig = ''
    })
    return el
  }

  private buildTitleDetail(profile: ProfileStore, id: string) {
    const t = TITLE_BY_ID[id]
    if (!t) return
    const unlocked = profile.isUnlocked(id)
    const secret = Boolean(t.hidden) && !unlocked
    const color = RARITY_COLORS[t.rarity]
    const close = () => {
      this.titleDetail = null
      this.lastSig = ''
    }
    const backdrop = document.createElement('div')
    backdrop.style.cssText = 'position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(16,10,5,0.82);display:flex;align-items:center;justify-content:center;z-index:12;pointer-events:auto;'
    backdrop.addEventListener('click', close)
    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = `width:min(380px,100%);max-height:100%;overflow-y:auto;padding:12px 16px;display:flex;flex-direction:column;gap:8px;text-align:center;border-color:${unlocked ? color : '#6b604f'};`
    card.addEventListener('click', e => e.stopPropagation())
    const catName = TITLE_CATEGORIES.find(c => c.id === t.cat)?.name || ''
    let html = `<div class="hay-medal-big rar-${t.rarity}${unlocked ? ' on' : ' locked'}"><span>${secret ? '❓' : esc(t.icon)}</span></div>`
    html += `<div class="hay-title-big${t.rarity === 'legend' && unlocked ? ' glow' : ''}" style="color:${unlocked ? color : '#9d8f78'};">「${secret ? '？？？' : esc(t.name)}」</div>`
    html += `<div style="font-size:11.5px;color:#a89678;">${RARITY_NAMES[t.rarity]}称号 · ${esc(catName)} · ${unlocked ? '已解锁' : '未解锁'}</div>`
    html += `<div style="font-size:13.5px;color:#f4ebd4;line-height:1.5;">${esc(secret ? (t.hint || '达成特殊条件后揭晓') : t.desc)}</div>`
    if (unlocked) {
      html += `<div style="font-size:12px;color:#96be68;">解锁于 ${esc(stampText(profile.data.titles[id].at))}</div>`
    } else if (!secret) {
      const [cur, max] = profile.titleProgress(t)
      html += t.unit !== 'none' && max > 1
        ? `<div class="hay-pq-bar" style="width:70%;margin:2px auto 0;"><i style="width:${Math.min(100, (cur / max) * 100).toFixed(1)}%"></i></div><div style="font-size:12px;color:#cec0a2;">当前进度 ${esc(this.progressText(t, cur, max))}</div>`
        : '<div style="font-size:12px;color:#a89678;">达成条件后自动解锁</div>'
    }
    const content = document.createElement('div')
    content.style.cssText = 'display:flex;flex-direction:column;gap:5px;'
    content.innerHTML = html
    card.appendChild(content)
    const row = document.createElement('div')
    row.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;'
    if (unlocked) {
      const equipped = profile.data.equipped === id
      row.appendChild(this.btn(equipped ? '取消佩戴' : '佩戴这个称号', () => {
        this.cb.onEquipTitle(equipped ? null : id)
        close()
      }, equipped ? 'default' : 'primary'))
    }
    row.appendChild(this.btn('关闭', close))
    card.appendChild(row)
    backdrop.appendChild(card)
    this.safeBox.appendChild(backdrop)
  }

  /** Small banner that never blocks input; several unlocks stack and fade on their own. */
  pushTitleToast(name: string, rarity: TitleRarity, suffix = '', icon = '') {
    const color = RARITY_COLORS[rarity]
    const el = document.createElement('div')
    el.className = 'hay-title-toast'
    el.style.borderColor = color
    el.innerHTML = `<span style="color:#cec0a2;font-weight:600;">获得称号</span> ${icon ? `<span>${esc(icon)}</span>` : ''}<span style="color:${color};font-weight:800;">「${esc(name)}」</span>${suffix ? ` <span style="color:#f4ebd4;">${esc(suffix)}</span>` : ` <span style="font-size:11px;color:${color};">${RARITY_NAMES[rarity]}</span>`}`
    const live = this.titleToasts.filter(x => x.isConnected)
    // Above the bottom tool bar: clear of the top status/goal/guide cards and of the crosshair prompt.
    el.style.bottom = `${this.safeInsets.bottom + 68 + live.length * 38}px`
    this.root.appendChild(el)
    this.titleToasts = [...live, el]
    window.setTimeout(() => {
      el.remove()
      this.titleToasts = this.titleToasts.filter(x => x !== el)
    }, 3300)
  }

  // ==================== SaveView (Progress Management) ====================
  private buildSaves(mobile: boolean, saves: Record<string, any>, endlessSave: any | null, rogueSave: any | null = null) {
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
      { key: '__rogue__', title: '🏰 无尽海草塔（肉鸽无限闯关）', summary: rogueSave ? `第 ${rogueSave.floor || 1} 层 · 已通 ${rogueSave.clearedFloors || 0} 层 · ${rogueSave.build?.weaponId ? (ROGUE_WEAPON_BY_ID[rogueSave.build.weaponId as keyof typeof ROGUE_WEAPON_BY_ID]?.name || '武器') : '火柴起步'}` : '无存档', exists: Boolean(rogueSave) },
      { key: 'barn_boom', title: '爆爽模式 · 仓库', summary: this.describeSave(saves.barn_boom), exists: Boolean(saves.barn_boom) },
      { key: 'barn_main', title: '经典模式 · 仓库', summary: this.describeSave(saves.barn_main), exists: Boolean(saves.barn_main) },
      { key: 'endless', title: '无尽挑战（七关连闯）', summary: endlessSave ? `第 ${endlessSave.index || 1}/7 关 · 已过 ${endlessSave.cleared || 0} 关` : '无存档', exists: Boolean(endlessSave) },
      { key: 'barn_test', title: '新手教程', summary: this.describeSave(saves.barn_test), exists: Boolean(saves.barn_test) },
      { key: 'treasure_main', title: '奇物寻宝仓 · 经典', summary: this.describeSave(saves.treasure_main), exists: Boolean(saves.treasure_main) },
      { key: 'treasure_boom', title: '奇物寻宝仓 · 爆爽', summary: this.describeSave(saves.treasure_boom), exists: Boolean(saves.treasure_boom) },
      { key: 'daily_challenge', title: '每日一针', summary: this.describeSave(saves.daily_challenge), exists: Boolean(saves.daily_challenge) },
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

    // Build HUD skeleton once when entering 'playing' (or when mobile/PC layout flips)
    if (!this.hudRefs.walletText || this.hudRefs.lastMobile !== mobile) {
      this.legacyFlexGaps?.reset()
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
      // 海草塔：升级面板入口（金币够升级 / 有免费升级 / 有待解锁神装时发光）
      let rogueUpBtn: HTMLButtonElement | undefined
      if (run.rogue) {
        rogueUpBtn = document.createElement('button')
        rogueUpBtn.type = 'button'
        rogueUpBtn.className = 'hay-glass hay-interactive hay-charge hay-rogue-up'
        rogueUpBtn.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onOpenRoguePanel?.() })
        topLeft.appendChild(rogueUpBtn)
      }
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

      // 海草塔：关掉神装弹框后，顶部留一个呼吸按钮（5 分钟倒计时），点开再看视频解锁。
      let rogueOfferBtn: HTMLButtonElement | undefined
      if (run.rogue) {
        rogueOfferBtn = document.createElement('button')
        rogueOfferBtn.type = 'button'
        rogueOfferBtn.className = 'hay-hud-tile hay-breath hay-hud-offer'
        rogueOfferBtn.style.display = 'none'
        rogueOfferBtn.addEventListener('click', () => {
          this.cb.onUiClickSfx()
          const id = rogueOfferBtn!.dataset.weapon
          if (id) this.cb.onOpenRogueGodOffer?.(id)
        })
        topRight.appendChild(rogueOfferBtn)
      }
      // 抖音版广告武器礼包入口：到点才出现，全领完自动收起（LUA/app/Hud.lua:197-213、:1453-1472）
      let adWeaponBtn: HTMLButtonElement | undefined
      if (TAPTAP_RULES && run.adWeaponView().enabled) {
        adWeaponBtn = document.createElement('button')
        adWeaponBtn.type = 'button'
        adWeaponBtn.className = 'hay-hud-tile hay-breath'
        adWeaponBtn.style.display = 'none'
        adWeaponBtn.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onOpenAdWeapon?.() })
        topRight.appendChild(adWeaponBtn)
      }
      if (!run.level.escape && !run.rogue) topRight.appendChild(shopTile)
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

      // Bottom bar: PC Keycaps + Centered Tool Slots + Plasma Cannon Skill Badge
      const bot = document.createElement('div')
      bot.style.cssText = 'display:flex;align-items:flex-end;justify-content:center;gap:8px;position:relative;z-index:4;width:100%;'
      let pcKeysBox: HTMLElement | undefined
      if (!mobile) {
        pcKeysBox = document.createElement('div')
        pcKeysBox.className = 'hay-glass'
        pcKeysBox.style.cssText = 'position:absolute;left:0;bottom:0;padding:5px 9px;font-size:11px;color:#cec0a2;line-height:1.45;'
        pcKeysBox.innerHTML = `<div><b style="color:#f4ebd4;">WASD</b> 移动 &nbsp;<b style="color:#f4ebd4;">Shift</b> 冲锋 &nbsp;<b style="color:#f4ebd4;">Q</b> 大炮</div><div><b style="color:#f4ebd4;">左键/F</b> 清理 &nbsp;<b style="color:#f4ebd4;">E</b> 拾取 &nbsp;<b style="color:#f4ebd4;">Tab</b> 商店</div>`
        bot.appendChild(pcKeysBox)
      }
      const slotsWrap = document.createElement('div')
      slotsWrap.style.cssText = 'display:flex;align-items:center;gap:5px;'
      bot.appendChild(slotsWrap)

      const plasmaPill = document.createElement('button')
      plasmaPill.type = 'button'
      plasmaPill.className = 'hay-interactive'
      plasmaPill.style.cssText = 'position:absolute;right:0;bottom:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:3px;height:50px;min-width:112px;padding:4px 12px;border-radius:8px;background:rgba(14,48,82,0.92);border:1.5px solid #6ae6ff;color:#dffaff;cursor:pointer;overflow:hidden;box-shadow:0 2px 10px rgba(32,180,255,0.32);'
      plasmaPill.innerHTML = `
        <span style="font-size:11.5px;font-weight:800;white-space:nowrap;z-index:1;">⚡ [R] 等离子炮</span>
        <div style="width:100%;height:4px;background:rgba(0,0,0,0.45);border-radius:2px;overflow:hidden;z-index:1;">
          <div style="height:100%;width:100%;background:linear-gradient(90deg,#38b6ff,#9ef6ff);"></div>
        </div>
      `
      plasmaPill.addEventListener('click', () => {
        this.cb.onUiClickSfx()
        this.cb.onFirePlasma?.()
      })
      const plasmaLabel = plasmaPill.querySelector('span') as HTMLElement
      const plasmaBar = plasmaPill.querySelector('div > div') as HTMLElement
      if (!mobile) bot.appendChild(plasmaPill)

      wrap.appendChild(bot)

      this.safeBox.appendChild(wrap)
      this.hudRefs = {
        walletText, rogueUpBtn, rogueOfferBtn, adWeaponBtn, buffBox, modeBox, statusTop, statusStraw, progFill, progPct,
        goalPill, detPill, noticePill, guideBox, shopDot, bonusBtn, bonusTop, bonusSub,
        ring, promptBox, staminaWrap, staminaFill, fuelWrap, fuelFill, slotsWrap,
        plasmaPill, plasmaLabel, plasmaBar, pcKeysBox, tagsLayer,
        lastMobile: mobile,
      }
      this.lastHudSig = ''
      this.lastGapLayout = ''
    }

    const R = this.hudRefs
    const mul = run.totalCoinMul()
    const walletStr = formatNumber(run.eco.balance) + (mul > 1 ? ` ×${mul}` : '')
    if (walletStr !== R.lastWalletStr) {
      R.lastWalletStr = walletStr
      R.walletText!.textContent = walletStr
    }
    if (run.rogue && R.rogueUpBtn) this.updateRogueUpButton(R, run)
    if (run.rogue && R.rogueOfferBtn) this.updateRogueOfferButton(R, run)
    // 礼包状态只取决于 60 / 180 秒两个时刻和 T06 / T07 是否已拥有：先比这个廉价签名，变了才重算视图
    const awPre = R.adWeaponBtn
      ? `${run.playTime >= 60 ? 1 : 0}${run.playTime >= 180 ? 1 : 0}${run.eco.owned('T06') ? 1 : 0}${run.eco.owned('T07') ? 1 : 0}${mobile ? 1 : 0}`
      : ''
    if (R.adWeaponBtn && awPre !== R.lastAdWeaponPre) {
      R.lastAdWeaponPre = awPre
      const aw = run.adWeaponView()
      const ro = aw.readyCount > 0 ? aw.readyOffer : null
      const awKey = ro ? `${ro.id}:${aw.readyCount}:${mobile ? 1 : 0}` : ''
      if (awKey !== R.lastAdWeaponKey) {
        R.lastAdWeaponKey = awKey
        R.adWeaponBtn.style.display = ro ? 'flex' : 'none'
        if (ro) {
          const isSuper = ro.toolId === 'T07'
          R.adWeaponBtn.style.width = 'auto'
          R.adWeaponBtn.style.padding = '0 8px'
          R.adWeaponBtn.style.borderColor = isSuper ? '#7edaff' : '#8eece0'
          R.adWeaponBtn.style.background = isSuper ? 'rgba(28,108,168,0.95)' : 'rgba(34,128,134,0.95)'
          R.adWeaponBtn.innerHTML = `<img src="./ui/${isSuper ? 'icon_incinerator_blue.png' : 'icon_vacuum.png'}" alt=""><span>${isSuper ? '超级武器' : '免费领'} · ${esc(ro.shortName)}${mobile ? '' : ' V'}</span>`
        }
      }
    }
    const mulOn = mul > 1
    if (mulOn !== R.lastWalletMul) {
      R.lastWalletMul = mulOn
      R.walletText!.style.color = mulOn ? '#e8c474' : '#f4ebd4'
    }

    // Active buffs (only touch DOM when changed)
    const mechaTrialPill =
      run.mechaTrialSec > 0
        ? `<div class="hay-glass" style="padding:2px 8px;font-size:11px;font-weight:800;color:#8cf0ff;border-color:#58dcff;align-self:flex-start;">⚡ 超载蓝焰试玩 ${Math.ceil(run.mechaTrialSec)}s</div>`
        : ''
    const stormTrialPill =
      run.stormTrialSec > 0
        ? `<div class="hay-glass" style="padding:2px 8px;font-size:11px;font-weight:800;color:#6ff5df;border-color:#52ebd4;align-self:flex-start;">🌪 飓风吸草试玩 ${Math.ceil(run.stormTrialSec)}s</div>`
        : ''
    const buffKeys = Object.keys(run.crates.buffs)
    let buffHtml = mechaTrialPill + stormTrialPill
    for (let i = 0; i < buffKeys.length; i++) {
      const id = buffKeys[i]
      const def = SKILL_TREE.buffs[id]
      buffHtml += `<div class="hay-glass" style="padding:2px 7px;font-size:11px;font-weight:700;color:#e8c474;align-self:flex-start;">${def?.icon || '✨'} ${def?.name || id} ${Math.ceil(run.crates.buffs[id])}s</div>`
    }
    if (buffHtml !== R.lastBuffHtml) {
      R.lastBuffHtml = buffHtml
      R.buffBox!.innerHTML = buffHtml
    }

    // Special mode top-left status (only touch DOM when changed)
    let modeHtml = ''
    if (run.escape && TAPTAP_RULES) {
      // 抖音版定位器：信号格 + 文案，颜色随信号格（照 LUA/app/Hud.lua:1526-1533），不显示精确米数。
      const det = run.escape.detector
      const band = det ? Math.max(1, Math.min(4, Math.floor(det.band))) : 0
      const detCol = ['#beb4a0', '#e6d278', '#ffaa50', '#ff6e50'][band - 1]
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#e8c474;font-weight:700;">零件 ${esc(run.escape.progressText())}${det ? `<br><span style="color:${detCol};font-size:11px;">📡 ${'●'.repeat(band)}${'○'.repeat(4 - band)}&nbsp;&nbsp;${esc(det.text)}</span>` : ''}</div>`
    } else if (run.escape) {
      const loc = run.escape.locatorSignal()
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#e8c474;font-weight:700;">零件 ${run.escape.progressText()}${loc ? `<br><span style="color:#cec0a2;font-size:10.5px;">📡 ${loc.label} ${loc.dist.toFixed(1)}m</span>` : ''}</div>`
    } else if (run.siege) {
      const hint = run.siege.needleHint()
      const aimId = run.aim?.runnerId
      const target = aimId !== undefined ? run.siege.runners.find(r => r.id === aimId && r.state !== 'merged' && r.left > 0) : undefined
      const targetHtml = target
        ? `<br><span style="color:#ffb27a;">破坏 ${Math.floor((target.removed / SIEGE_DATA.bodyTicks) * 100)}% / 65%${target.slow > 0 ? ' · 已减速' : ''}</span>`
        : ''
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b>围攻 ${run.siege.wave}/5 轮</b> · 拦截 ${run.siege.intercepted}${targetHtml}${hint ? `<br><span style="color:#e8c474;">搜索区：${hint.direction} ${hint.distance.toFixed(0)}m</span>` : ''}</div>`
    } else if (run.disaster) {
      const ds = run.disaster
      const rCfg = DISASTER_DATA.rounds[ds.round - 1]
      if (ds instanceof TapTapDisasterController) {
        // 抖音版：TapTap 任务卡（LUA app/DisasterView.lua:157-172）—— 本轮目标、超时后果、金币、灾草特性提示。
        const c = ds.cardView(run.aim, mobile)
        modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;max-width:260px;"><b style="color:#e8c474;">第 ${ds.round}/8 轮 · ${Math.ceil(ds.secondsLeftInRound())}s</b> ${esc(c.title)}<div style="font-size:10.5px;color:#cec0a2;line-height:1.3;">${esc(c.detail)}<br>${esc(c.reward)}</div><div style="font-size:10.5px;color:#ffe49c;line-height:1.3;">${esc(c.hint)}</div></div>`
      } else
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b style="color:#e8c474;">第 ${ds.round}/8 轮 · ${Math.ceil(ds.secondsLeftInRound())}s</b><br><span>${rCfg.name}</span></div>`
      } else if (run.rogue) {
      const sp = run.rogue.spec
      const st = run.rogue.build.computeStats()
      const affixStr = sp.affixes.length ? sp.affixes.map(a => `${ROGUE_AFFIX_META[a].icon}${ROGUE_AFFIX_META[a].name}`).join(' ') : '基础清草层'
      const bossBar = run.rogue.bossShellHp > 0
        ? `<div style="color:#ffb040;font-size:10.5px;font-weight:700;">🛡️ 护针硬壳：${Math.ceil(run.rogue.bossShellHp)}/${sp.bossShellMax}</div>`
        : ''
      const dualStr = sp.needlesRequired > 1 ? ` · 金针 ${run.rogue.needlesReturned}/${sp.needlesRequired}` : ''
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b style="color:#ffb040;">🏰 海草塔 第${sp.floor}层${sp.isBoss ? ' [Boss]' : ''}${dualStr}</b><br><span style="color:#ffe49c;font-size:10.5px;">${run.rogue.build.usesStarterTool() ? esc(`${ROGUE_FIRE_TIERS[Math.min(3, run.rogue.build.fireTier) - 1].name}（火种）`) : `${st.weaponDef.icon} ${esc(st.weaponEvo ? st.weaponDef.evoName : `${st.weaponDef.name} Lv${st.weaponLv}`)}`}</span><br><span style="color:#cec0a2;font-size:10px;">${affixStr}</span>${bossBar}</div>`
    } else if (run.treasure) {
      const hasSonar = run.eco.level('M04') > 0
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b style="color:#e5a4ff;">🏺 奇物寻宝 ${run.treasure.progressText()}</b><br><span style="color:#cec0a2;font-size:10.5px;">${hasSonar ? '🛰 声呐滤波已开启 · 已过滤废铁' : '提示：商店可解锁「声呐滤波」过滤废铁'}</span></div>`
    } else if (run.daily) {
      const mut = DAILY_MUTATOR_BY_ID[run.daily.mutatorId]
      modeHtml = `<div class="hay-glass" style="padding:4px 8px;color:#f4ebd4;"><b style="color:#e8c474;">📅 每日一针 · ${esc(mut?.name || '今日挑战')}</b><br><span style="color:#cec0a2;font-size:10.5px;">${esc(mut?.desc || '')}</span></div>`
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

    // Status bar top line (clock or Endless / Rogue Tower countdown — update DOM only once per second / change)
    const tl = run.timeLeft()
    if (tl !== null && run.rogue) {
      const sec = Math.ceil(tl)
      const col = sec <= 15 ? '#ec785c' : sec <= 30 ? '#f6a842' : '#ffe9b3'
      const topHtml = `<span style="color:#ffb040;">海草塔 F${run.rogue.spec.floor}</span> &nbsp;<b style="font-size:15px;color:${col};">${formatClock(sec)}</b>`
      if (topHtml !== R.lastStatusTop) {
        R.lastStatusTop = topHtml
        R.statusTop!.innerHTML = topHtml
      }
    } else if (tl !== null && state.endlessRun) {
      const sec = Math.ceil(tl)
      const col = sec <= ENDLESS_CFG.criticalSec ? '#ec785c' : sec <= ENDLESS_CFG.lowTimeSec ? '#f6a842' : '#ffe9b3'
      let timersLeft = 0
      for (let i = 0; i < run.crates.list.length; i++) if (run.crates.list[i].timer) timersLeft++
      const topHtml = `<span style="color:#e8c474;">第 ${state.endlessRun.index}/7 关</span> &nbsp;<b style="font-size:15px;color:${col};">${formatClock(sec)}</b>${timersLeft > 0 ? ` &nbsp;<span style="color:#9ad0ff;font-size:11px;">⏳×${timersLeft}</span>` : ''}`
      if (topHtml !== R.lastStatusTop) {
        R.lastStatusTop = topHtml
        R.statusTop!.innerHTML = topHtml
      }
    } else if (run.disaster) {
      const topHtml = `<span style="color:#e8c474;">总倒计时</span> &nbsp;<b style="font-size:14px;">${formatClock(run.disaster.totalSecondsLeft())}</b>`
      if (topHtml !== R.lastStatusTop) {
        R.lastStatusTop = topHtml
        R.statusTop!.innerHTML = topHtml
      }
    } else {
      const topTxt = `用时 ${formatClock(run.playTime)}`
      if (topTxt !== R.lastStatusTop) {
        R.lastStatusTop = topTxt
        R.statusTop!.textContent = topTxt
      }
    }

    // Straw count & percent (dirty-checked)
    // A-55：抖音版照 TapTap 实际 HUD（Hud.lua:1343-1351）：围攻收起草量；稻草怪标「地面草量」（只算地面草）
    const hideStraw = state.settings.compactHud || (TAPTAP_RULES && Boolean(run.siege))
    if (hideStraw !== R.lastCompact) {
      R.lastCompact = hideStraw
      R.statusStraw!.style.display = hideStraw ? 'none' : 'inline'
    }
    if (!hideStraw) {
      const strawTxt = `${TAPTAP_RULES && run.monster ? '地面草量' : '剩余'} ${formatNumber(state.shownStraws)}`
      if (strawTxt !== R.lastStrawStr) {
        R.lastStrawStr = strawTxt
        R.statusStraw!.textContent = strawTxt
      }
    }
    const pct = run.clearedPercent()
    // Never round leftovers up to 100.00%, but do show 100% once the hay is truly gone (Maker views).
    const pctStr = (run.grid.remaining > 0 ? Math.min(99.99, pct) : 100).toFixed(2)
    if (pctStr !== R.lastProgStr) {
      R.lastProgStr = pctStr
      R.progFill!.style.width = `${Math.min(100, pct).toFixed(2)}%`
      R.progPct!.textContent = `已清 ${pctStr}%`
    }

    // Goal / Tip banner
    let goal = ''
    const needleGoal = run.needleGoal()
    if (run.disaster) goal = run.disaster.guideText()
    else if (run.siege && run.countdown && run.countdown.elapsed <= run.siege.messageUntil) goal = run.siege.message
    else if (needleGoal) goal = needleGoal.text
    else if (run.tutorial && !run.monster && !(TAPTAP_RULES && (run.siege || run.escape))) {
      // A-14：抖音版提示按帧时长计时（tutorial.lua:83）；围攻 / 脱离草场不出新手提示（Game.lua:1896）
      goal = run.tutorial.update(mobile, state.dt) || ''
    }
    if (goal !== R.lastGoalStr) {
      const wasVisible = Boolean(R.lastGoalStr)
      const nowVisible = Boolean(goal)
      R.lastGoalStr = goal
      if (wasVisible !== nowVisible) R.goalPill!.style.display = nowVisible ? 'block' : 'none'
      if (nowVisible) R.goalPill!.textContent = goal
    }

    // M03 Detector
    const detOn = Boolean(run.detector)
    if (detOn !== R.lastDetShow) {
      R.lastDetShow = detOn
      R.detPill!.style.display = detOn ? 'block' : 'none'
    }
    if (run.detector) {
      const b = run.detector.band
      const lit =
        run.detector.kind === 'curio'
          ? '#e5a4ff'
          : run.detector.kind === 'needle' && run.detector.filtered
          ? '#ff9d5c'
          : '#96e072'
      const d1 = b >= 1 ? lit : '#5c5244'
      const d2 = b >= 2 ? lit : '#5c5244'
      const d3 = b >= 3 ? lit : '#5c5244'
      const d4 = b >= 4 ? lit : '#5c5244'
      const tag = run.detector.label || '探测器'
      // A-19 / A-49：抖音版装了 M04 时整行显示声呐文字（方位 + 米数，Hud.lua:1525-1531）
      const detHtml = TAPTAP_RULES && run.detector.text
        ? `📡 <span style="color:${d1};">●</span> <span style="color:${d2};">●</span> <span style="color:${d3};">●</span> <span style="color:${d4};">●</span> &nbsp;<span style="color:${lit};font-weight:700;">${esc(run.detector.text)}</span>`
        : `📡 <span style="color:${lit};font-weight:700;">${esc(tag)}</span> <span style="color:${d1};">●</span> <span style="color:${d2};">●</span> <span style="color:${d3};">●</span> <span style="color:${d4};">●</span> &nbsp;<span style="color:#e8c474;">${run.detector.dist.toFixed(1)}m</span>`
      if (detHtml !== R.lastDetHtml) {
        R.lastDetHtml = detHtml
        R.detPill!.innerHTML = detHtml
      }
    }

    // Notice
    if (state.notice !== R.lastNoticeStr) {
      R.lastNoticeStr = state.notice
      R.noticePill!.style.display = state.notice ? 'block' : 'none'
      if (state.notice) R.noticePill!.textContent = state.notice
    }

    // GuideCard (Tutorial only)
    const gc = state.guideCard
    const gcShow = Boolean(gc)
    if (gcShow !== R.lastGuideShow) {
      R.lastGuideShow = gcShow
      R.guideBox!.style.display = gcShow ? 'block' : 'none'
    }
    if (gc) {
      const bodyStr = typeof gc.body === 'string' ? gc.body : (mobile ? gc.body.mobile : gc.body.pc)
      const badge = gc.badge || `新手引导 ${gc.index}/${gc.total}`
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
    }

    // Shop green dot (recompute only when wallet balance or purchase count changes)
    const shopBuyKey = `${run.eco.balance}:${run.eco.purchases}:${run.disaster ? run.disaster.round : 0}`
    if (shopBuyKey !== R.lastShopBuyKey) {
      R.lastShopBuyKey = shopBuyKey
      const anyBuyable = run.rogue ? false : SKILL_TREE.nodes.some(n => run.eco.canBuy(n.id))
      if (anyBuyable !== R.lastShopDotShow) {
        R.lastShopDotShow = anyBuyable
        R.shopDot!.style.display = anyBuyable ? 'block' : 'none'
      }
    }

    // Top-right Bonus / Supply button (dirty-checked)
    let bDisp = 'none', bTop = '', bSub = ''
    if (!run.level.tutorial) {
      if (run.escape) {
        const sv = run.escape.supplyView()
        bDisp = sv.complete ? 'none' : 'flex'
        bTop = `${sv.count}/3`
        bSub = '火具补给'
      } else if (run.boom && !run.boom.complete()) {
        bDisp = 'flex'
        bTop = `${run.boom.stepCount}/3`
        bSub = '爆爽补给'
      } else if (run.boom && run.boom.complete()) {
        bDisp = 'flex'
        const cd = Math.ceil(run.boom.fireCooldown)
        bTop = cd > 0 ? `${cd}s` : '+30s'
        bSub = '火力补给'
      } else if (run.disaster) {
        const av = run.disaster.aidView()
        bDisp = av.left > 0 ? 'flex' : 'none'
        bTop = av.cooldownSec > 0 ? `${av.cooldownSec}s` : `${av.left}/3`
        bSub = '救灾支援'
      } else {
        const bv: any = run.bonusView()
        bDisp = bv.status === 'closed' ? 'none' : 'flex'
        bTop = bv.status === 'claimed' ? '已领' : `+${bv.amount}`
        bSub = '金币支援'
      }
    }
    if (bDisp !== R.lastBonusShow) { R.lastBonusShow = bDisp; R.bonusBtn!.style.display = bDisp }
    if (bDisp !== 'none') {
      if (bTop !== R.lastBonusTop) { R.lastBonusTop = bTop; R.bonusTop!.textContent = bTop }
      if (bSub !== R.lastBonusSub) { R.lastBonusSub = bSub; R.bonusSub!.textContent = bSub }
    }

    // Crosshair & Interaction Prompt
    const ik = run.interactionKind()
    const hasAim = Boolean(ik || run.aim)
    // A-19 / A-30：抖音版 M04 声呐、脱离草场「近距锁定」时准星换成绿色锁定环（Hud.lua:1482-1485）
    const lockRing = !TAPTAP_RULES ? 0 : run.escape ? run.escape.detector?.ring || 0 : run.detector?.ring || 0
    const ringCol = lockRing ? 'rgb(158,246,157)' : ik ? '#ffe082' : hasAim ? 'rgba(232,196,116,0.65)' : 'transparent'
    if (ringCol !== R.lastRingCol) {
      R.lastRingCol = ringCol
      R.ring!.style.borderColor = ringCol
    }
    const ringSize = lockRing || 22
    if (ringSize !== (R.lastRingSize ?? 22)) {
      R.lastRingSize = ringSize
      R.ring!.style.width = `${ringSize}px`
      R.ring!.style.height = `${ringSize}px`
    }

    let promptStr = ''
    if (run.disaster && run.disaster.focus) {
      const f = run.disaster.focus
      const req = run.disaster.requirement(f.id)
      if (req) promptStr = `${f.name} · ${req}`
      else {
        const pctHold = f.hold > 0 ? Math.min(100, Math.round((run.disaster.hold / (f.hold * 20)) * 100)) : 0
        promptStr = `${mobile ? '按住操作' : '[E] 按住'} ${f.name}${pctHold > 0 ? ` (${pctHold}%)` : ''}`
        if (run.disaster instanceof TapTapDisasterController && f.late) promptStr = '补修 · ' + promptStr // LUA DisasterView.lua:178
      }
    } else if (ik === 'place_needle') promptStr = mobile ? '点击「放针」放上展示台' : '[E] 将金针放上展示台'
    else if (ik === 'pick_needle') promptStr = mobile ? '点击「拿针」拾取金针' : '[E] 拾取金针'
    else if (ik === 'pickup' && run.aimPickup) {
      const b = SKILL_TREE.buffs[run.aimPickup.buff]
      promptStr = `${mobile ? '拾取' : '[E] 拾取'} ${b?.name || '强化'}`
    } else if (ik === 'curio') promptStr = mobile ? '点击「拾宝」收集传家奇物' : '[E / 左键] 拾取传家奇物'
    else if (ik === 'decoy') promptStr = mobile ? '点击「引爆」清理生锈废铁' : '[E / 左键] 引爆清理生锈废铁'
    else if (ik === 'crate') promptStr = mobile ? '点击砸开补给箱' : '[E / 左键] 砸开补给箱'

    if (promptStr !== R.lastPromptStr) {
      const wasP = Boolean(R.lastPromptStr), nowP = Boolean(promptStr)
      R.lastPromptStr = promptStr
      if (wasP !== nowP) R.promptBox!.style.display = nowP ? 'block' : 'none'
      if (nowP) R.promptBox!.textContent = promptStr
    }

    // Stamina & Jetpack bars
    const p = run.player
    const showStam = p.staminaMax > 0 && p.stamina < p.staminaMax - 0.02
    if (showStam !== R.lastStamShow) {
      R.lastStamShow = showStam
      R.staminaWrap!.style.display = showStam ? 'block' : 'none'
    }
    if (showStam) {
      const sw = Math.round((p.stamina / p.staminaMax) * 100)
      if (sw !== R.lastStamW) { R.lastStamW = sw; R.staminaFill!.style.width = `${sw}%` }
      if (p.exhausted !== R.lastStamExh) {
        R.lastStamExh = p.exhausted
        R.staminaFill!.style.background = p.exhausted ? '#ec785c' : '#a0d274'
      }
    }
    const showFuel = p.jetFuelMax > 0 && p.jetFuel < p.jetFuelMax - 0.02
    if (showFuel !== R.lastFuelShow) {
      R.lastFuelShow = showFuel
      R.fuelWrap!.style.display = showFuel ? 'block' : 'none'
    }
    if (showFuel) {
      const fw = Math.round((p.jetFuel / p.jetFuelMax) * 100)
      if (fw !== R.lastFuelW) { R.lastFuelW = fw; R.fuelFill!.style.width = `${fw}%` }
    }

    // Bottom Tool Slots (fast pre-check avoids per-frame array filter/map allocations)
    const mechaOn = run.isMechaActive()
    const stormOn = run.isStormActive()
    const rogueKey = run.rogue ? `${run.rogue.build.weaponId}:${JSON.stringify(run.rogue.build.weapons)}:${run.rogue.build.skillIds().length}:${run.rogue.build.baseIds().length}:${run.rogue.build.fireTier}` : ''
    const slotPreKey = `${mobile ? 1 : 0}:${run.eco.equipped}:${mechaOn ? 1 : 0}:${stormOn ? 1 : 0}:${run.eco.purchases}:${run.mechaTempGrant ? 1 : 0}:${run.stormTempGrantT06 ? 1 : 0}:${rogueKey}`
    if (slotPreKey !== R.lastSlotPreKey) {
      R.lastSlotPreKey = slotPreKey
      if (run.rogue) {
        const st = run.rogue.build.computeStats()
        const w = st.weaponDef
        const slotSig = `rogue:${mobile}:${rogueKey}`
        if (slotSig !== this.lastHudSig) {
          this.lastHudSig = slotSig
          R.slotsWrap!.innerHTML = ''
          const build = run.rogue.build
          const owned = build.weaponIds()
          if (build.usesStarterTool()) {
            // 火种阶段：手持火柴 / 打火机 / 喷灯，点开升级面板看 1 次视频直接领喷火神器。
            const tier = ROGUE_FIRE_TIERS[Math.min(3, build.fireTier) - 1]
            const pill = document.createElement('button')
            pill.type = 'button'
            pill.className = 'hay-interactive'
            pill.style.cssText = `height:${mobile ? 40 : 46}px;padding:0 12px;border-radius:8px;background:rgba(36,22,12,0.88);border:1.5px solid #ffb040;color:#ffe9b3;display:flex;align-items:center;gap:8px;cursor:pointer;`
            pill.innerHTML = `<img src="./ui/${tier.icon}" style="width:24px;height:24px;object-fit:contain;" alt=""><div style="text-align:left;line-height:1.15;"><div style="font-size:12px;font-weight:800;color:#ffe9b3;">${esc(tier.name)}</div><div style="font-size:10px;color:#ffb040;">点我领喷火神器</div></div>`
            pill.addEventListener('click', () => { this.cb.onUiClickSfx(); this.rogueTab = 'god'; this.cb.onOpenRoguePanel?.() })
            R.slotsWrap!.appendChild(pill)
          } else if (owned.length <= 1) {
            const pill = document.createElement('button')
            pill.type = 'button'
            pill.className = 'hay-interactive'
            pill.style.cssText = `height:${mobile ? 40 : 46}px;padding:0 12px;border-radius:8px;background:rgba(36,22,12,0.88);border:1.5px solid ${st.weaponEvo ? '#ffb040' : '#7cebff'};color:#ffe9b3;display:flex;align-items:center;gap:8px;cursor:pointer;`
            const iconHtml = w.imgIcon ? `<img src="./ui/${w.imgIcon}" style="width:24px;height:24px;object-fit:contain;" alt="">` : `<span style="font-size:20px;">${w.icon}</span>`
            pill.innerHTML = `${iconHtml}<div style="text-align:left;line-height:1.15;"><div style="font-size:12px;font-weight:800;color:${st.weaponEvo ? '#ffb040' : '#ffe9b3'};">${esc(st.weaponEvo ? w.evoName : `${w.name} Lv${st.weaponLv}`)}</div><div style="font-size:10px;color:#cec0a2;">技能 ${build.skillIds().length} · 属性 ${build.baseIds().length} · 点我升级</div></div>`
            pill.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onOpenRoguePanel?.() })
            R.slotsWrap!.appendChild(pill)
          } else {
            // Weapon bar: every owned weapon, tap to switch (held one opens the build summary).
            const sz = mobile ? (owned.length >= 6 ? 40 : 44) : 50
            owned.forEach((wid, idx) => {
              const def = ROGUE_WEAPON_BY_ID[wid]
              const held = wid === build.activeWeapon
              const evo = build.weaponEvoOf(wid)
              const btn = document.createElement('button')
              btn.type = 'button'
              btn.className = 'hay-interactive'
              const bg = held ? (evo ? 'rgba(120,70,16,0.94)' : 'rgba(150,108,50,0.92)') : 'rgba(22,14,8,0.72)'
              const border = held ? `2px solid ${evo ? '#ffb040' : '#ffe49c'}` : `1px solid ${evo ? 'rgba(255,176,64,0.8)' : 'rgba(167,138,91,0.65)'}`
              btn.style.cssText = `width:${sz}px;height:${sz}px;border-radius:7px;background:${bg};border:${border};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:2px;cursor:pointer;position:relative;`
              const icon = def.imgIcon
                ? `<img src="./ui/${def.imgIcon}" style="width:${mobile ? 21 : 25}px;height:${mobile ? 21 : 25}px;object-fit:contain;pointer-events:none;" alt="">`
                : `<span style="font-size:${mobile ? 18 : 21}px;line-height:1;pointer-events:none;">${def.icon}</span>`
              btn.innerHTML = `
                ${!mobile ? `<span style="position:absolute;top:2px;left:4px;font-size:9px;color:#cec0a2;">${idx + 1}</span>` : ''}
                ${icon}
                <span style="font-size:9.5px;font-weight:700;color:${evo ? '#ffb040' : held ? '#ffe9b3' : '#f4ebd4'};white-space:nowrap;">${evo ? '超武' : `Lv${build.weaponLvOf(wid)}`}</span>
              `
              btn.addEventListener('click', () => {
                this.cb.onUiClickSfx()
                if (held) this.cb.onOpenRoguePanel?.()
                else this.cb.onSwitchRogueWeapon?.(wid)
              })
              R.slotsWrap!.appendChild(btn)
            })
          }
        }
      } else {
      const nextLocked = !run.level.escape ? TOOLS.find(t => !run.eco.owned(t.id) && !t.adOnly) : undefined
      const visibleTools = TOOLS.filter(t => run.eco.owned(t.id) || t === nextLocked)
      const slotSig = `${mobile}:${run.eco.equipped}:${mechaOn}:${stormOn}:${visibleTools.map(t => `${t.id}:${run.eco.owned(t.id)}`).join(',')}`
      if (slotSig !== this.lastHudSig) {
        this.lastHudSig = slotSig
        R.slotsWrap!.innerHTML = ''
        visibleTools.forEach((tool, idx) => {
          const owned = run.eco.owned(tool.id)
          const selected = run.eco.equipped === tool.id
          const isMechaSlot = (tool.id === 'T05' && mechaOn) || tool.id === 'T07'
          const isStormSlot = tool.id === 'T06' && owned
          const btn = document.createElement('button')
          btn.type = 'button'
          btn.className = 'hay-interactive'
          const sz = mobile ? (visibleTools.length >= 7 ? 40 : 44) : 50
          const bg = isMechaSlot
            ? (selected ? 'rgba(16,66,96,0.94)' : 'rgba(12,32,48,0.82)')
            : isStormSlot
            ? (selected ? 'rgba(14,82,78,0.94)' : 'rgba(12,40,42,0.82)')
            : (selected ? 'rgba(150,108,50,0.92)' : 'rgba(22,14,8,0.72)')
          const border = isMechaSlot
            ? (selected ? '2px solid #7cebff' : '1px solid rgba(88,220,255,0.75)')
            : isStormSlot
            ? (selected ? '2px solid #6ff5df' : '1px solid rgba(82,235,212,0.75)')
            : (selected ? '2px solid #ffe49c' : '1px solid rgba(167,138,91,0.65)')
          btn.style.cssText = `width:${sz}px;height:${sz}px;border-radius:7px;background:${bg};border:${border};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;padding:2px;cursor:pointer;position:relative;`
          const cost = !owned ? run.eco.nextCost(tool.id) : null
          const slotLabel = owned
            ? (isMechaSlot ? '超载蓝焰' : tool.name.replace('火焰喷射器', '喷火器').replace('飓风吸草器', '吸草器'))
            : `${cost || ''}币`
          const slotIcon = isMechaSlot ? 'icon_incinerator_blue.png' : tool.icon
          const labelCol = owned ? (isMechaSlot ? '#8cf0ff' : isStormSlot ? '#6ff5df' : '#f4ebd4') : '#e8c474'
          const hotkeyNum = TOOLS.indexOf(tool) + 1
          btn.innerHTML = `
            ${!mobile ? `<span style="position:absolute;top:2px;left:4px;font-size:9px;color:${isMechaSlot ? '#8cf0ff' : isStormSlot ? '#6ff5df' : '#cec0a2'};">${hotkeyNum}</span>` : ''}
            <img src="./ui/${slotIcon}" style="width:${mobile ? 21 : 25}px;height:${mobile ? 21 : 25}px;object-fit:contain;opacity:${owned ? 1 : 0.45};pointer-events:none;" alt="">
            <span style="font-size:9.5px;font-weight:700;color:${labelCol};white-space:nowrap;">${slotLabel}</span>
          `
          btn.addEventListener('click', () => {
            this.cb.onUiClickSfx()
            if (owned) this.cb.onEquipSlot(tool.id)
            else this.cb.onOpenShop()
          })
          R.slotsWrap!.appendChild(btn)
        })
      }
      }
    }

    // PC Plasma Cannon badge & key hint
    const plasmaAvail = run.plasmaAvailable()
    if (!mobile && R.pcKeysBox && R.lastPcKeysMecha !== plasmaAvail) {
      R.lastPcKeysMecha = plasmaAvail
      R.pcKeysBox.innerHTML = plasmaAvail
        ? `<div><b style="color:#f4ebd4;">WASD</b> 移动 &nbsp;<b style="color:#f4ebd4;">Shift</b> 冲锋 &nbsp;<b style="color:#8cf0ff;">R/右键</b> 等离子</div><div><b style="color:#f4ebd4;">左键/F</b> 清理 &nbsp;<b style="color:#f4ebd4;">Q</b> 大炮 &nbsp;<b style="color:#f4ebd4;">E</b> 拾取 &nbsp;<b style="color:#f4ebd4;">Tab</b> 商店</div>`
        : `<div><b style="color:#f4ebd4;">WASD</b> 移动 &nbsp;<b style="color:#f4ebd4;">Shift</b> 冲锋 &nbsp;<b style="color:#f4ebd4;">Q</b> 大炮</div><div><b style="color:#f4ebd4;">左键/F</b> 清理 &nbsp;<b style="color:#f4ebd4;">E</b> 拾取 &nbsp;<b style="color:#f4ebd4;">Tab</b> 商店</div>`
    }
    if (!mobile && R.plasmaPill) {
      if (plasmaAvail !== R.lastPlasmaShow) {
        R.lastPlasmaShow = plasmaAvail
        R.plasmaPill.style.display = plasmaAvail ? 'flex' : 'none'
      }
      if (plasmaAvail) {
        const ready = run.plasmaCooldown <= 0
        const wait = Math.max(1, Math.ceil(run.plasmaCooldown))
        const txt = ready ? '⚡ [R] 等离子炮 · 就绪' : `⚡ [R] 等离子炮 · ${wait}s`
        if (txt !== R.lastPlasmaText) {
          R.lastPlasmaText = txt
          R.plasmaLabel!.textContent = txt
          R.plasmaPill.style.borderColor = ready ? '#7cebff' : 'rgba(92,158,196,0.58)'
          R.plasmaPill.style.background = ready ? 'rgba(16,66,112,0.94)' : 'rgba(14,28,44,0.84)'
          R.plasmaLabel!.style.color = ready ? '#dffaff' : '#9cc8dc'
        }
        const pctP = ready ? 100 : Math.round(Math.max(0, Math.min(1, 1 - run.plasmaCooldown / PLASMA_CANNON_CD)) * 100)
        if (pctP !== R.lastPlasmaPct) {
          R.lastPlasmaPct = pctP
          R.plasmaBar!.style.width = `${pctP}%`
        }
      }
    }

    // World 3D projected tags (fast empty path + skip DOM rebuild when unchanged)
    const tagsHtml = state.worldTags.length === 0 ? '' : (() => {
      const sr = this.safeRect
      return state.worldTags.map(tag => {
        const lx = Math.max(46, Math.min(sr.w - 46, tag.x - sr.x))
        const ly = Math.max(48, Math.min(sr.h - 52, tag.y - sr.y))
        const bg = tag.tone === 'red' ? 'rgba(140,28,16,0.85)' : tag.tone === 'marker' ? 'rgba(196,142,54,0.92)' : 'rgba(22,14,8,0.74)'
        const col = tag.tone === 'marker' ? '#2c1908' : tag.tone === 'gold' || tag.tone === 'bubble' ? '#ffe49c' : tag.tone === 'red' ? '#ffd4c8' : '#f4ebd4'
        const border = tag.tone === 'marker' ? '#fff0c2' : 'rgba(232,196,116,0.55)'
        return `<div class="hay-wtag" style="left:${Math.round(lx)}px;top:${Math.round(ly)}px;background:${bg};color:${col};border:1px solid ${border};">${esc(tag.text)}${tag.sub ? `<div style="font-size:10px;font-weight:500;color:#cec0a2;">${esc(tag.sub)}</div>` : ''}</div>`
      }).join('')
    })()
    if (tagsHtml !== R.lastTagsHtml) {
      R.lastTagsHtml = tagsHtml
      R.tagsLayer!.innerHTML = tagsHtml
    }

    // Mobile TouchPad render
    if (mobile) {
      const interactLabel =
        ik === 'place_needle' ? '放针' :
        ik === 'pick_needle' ? '拿针' :
        ik === 'curio' ? '拾宝' :
        ik === 'decoy' ? '引爆' :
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
      const pl = run.plasmaAvailable()
        ? {
            ready: run.plasmaCooldown <= 0,
            wait: Math.max(1, Math.ceil(run.plasmaCooldown)),
            frac: 1 - run.plasmaCooldown / PLASMA_CANNON_CD,
          }
        : null
      const tDef = run.toolDef()
      this.touchPad.render(state.dt, {
        toolId: run.eco.equipped,
        isFireTool: tDef.fire,
        isBlueFlame: Boolean(tDef.mechaSkin),
        interactLabel,
        sprint: run.player.charging,
        focus: gc?.focus,
        cannon: cn,
        plasma: pl,
      })
    }
    if (this.legacyFlexGaps) {
      const visibility = `${R.lastGoalStr ? 1 : 0},${R.lastDetShow ? 1 : 0},${R.lastNoticeStr ? 1 : 0},${R.lastGuideShow ? 1 : 0},${R.lastBonusShow || 'none'},${R.lastStamShow ? 1 : 0},${R.lastFuelShow ? 1 : 0},${R.lastPlasmaShow ? 1 : 0},${R.promptBox!.style.display}`
      this.syncLegacyFlexGaps(`hud:${mobile}:${this.lastHudSig}:${buffHtml}:${modeHtml}:${visibility}:${state.settings.compactHud}${R.lastAdWeaponKey ? `:${R.lastAdWeaponKey}` : ''}`)
    }
  }

  // ==================== SkillTree Shop View ====================
  private buildShop(
    mobile: boolean,
    run: GameSession,
    guideCard: GuideCardView | null,
    adAvailable: boolean,
    adWaiting: boolean,
    adFreeOwned: boolean,
    mechaOwned: boolean,
    mechaEnabled: boolean,
    stormOwned: boolean,
    stormEnabled: boolean,
    iapPending: boolean,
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
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;flex-wrap:wrap;'
    head.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;min-width:0;">
        <span style="font-size:18px;font-weight:800;color:#e8c474;white-space:nowrap;">技能与工具商店</span>
        <span class="hay-glass" style="display:inline-flex;align-items:center;gap:5px;padding:2px 9px;font-size:14px;font-weight:800;color:#ffe9b3;">
          <img src="./ui/icon_coin.png" style="width:16px;height:16px;" alt="">${formatNumber(run.eco.balance)}
        </span>
      </div>
    `
    const compactShop = mobile || this.viewW < 920
    const shopMini = (b: HTMLButtonElement) => {
      if (compactShop) {
        b.style.height = '28px'
        b.style.padding = '0 7px'
        b.style.fontSize = '11.5px'
      }
      return b
    }
    const headRight = document.createElement('div')
    headRight.style.cssText = `display:flex;align-items:center;justify-content:flex-end;gap:${compactShop ? 4 : 6}px;flex-wrap:wrap;min-width:0;`
    const bv: any = run.bonusView()
    if (!run.level.tutorial && bv.status === 'ready' && adAvailable && !adWaiting && !iapPending) {
      headRight.appendChild(
        shopMini(
          this.btn(
            compactShop
              ? (adFreeOwned ? `免广+${bv.amount}币` : `领+${bv.amount}币`)
              : (adFreeOwned ? `免广告领 +${bv.amount} 金币` : `激励视频领 +${bv.amount} 金币`),
            () => this.cb.onWatchCoinSupport(),
            'warm',
          ),
        ),
      )
    }
    if (run.supportsStorm() && !adWaiting) {
      if (stormOwned) {
        headRight.appendChild(
          shopMini(
            this.btn(
              stormEnabled ? '🌪 飓风: 开' : '飓风: 关',
              () => this.cb.onToggleStormVacuum?.(!stormEnabled),
              stormEnabled ? 'selected' : 'default',
            ),
          ),
        )
      } else {
        // 抖音版没有 60 秒试玩（改为到点弹出的广告武器礼包，A-01）
        if (!TAPTAP_RULES && !run.stormTrialUsed && run.stormTrialSec <= 0 && !(run.eco.owned('T06') && run.eco.owned('W01')) && adAvailable && !iapPending) {
          headRight.appendChild(
            shopMini(this.btn(compactShop ? '🌪试玩60s' : '🌪 试玩飓风 60s', () => this.cb.onWatchStormTrial?.(), 'warm')),
          )
        }
        if (this.iapRecovery === 'none') {
          const sb = shopMini(this.stormActionButton(iapPending, 'warm', 'shortcut'))
          if (compactShop && !iapPending) sb.textContent = `🌪${STORM_VACUUM_PRODUCT.priceText}`
          headRight.appendChild(sb)
        }
      }
    }
    if (run.supportsMecha() && !adWaiting) {
      if (mechaOwned) {
        headRight.appendChild(
          shopMini(
            this.btn(
              mechaEnabled ? (compactShop ? '⚡ 蓝焰: 开' : '⚡ 超载蓝焰: 开') : (compactShop ? '蓝焰: 关' : '超载蓝焰: 关'),
              () => this.cb.onToggleMechaSkin?.(!mechaEnabled),
              mechaEnabled ? 'selected' : 'default',
            ),
          ),
        )
      } else {
        if (!TAPTAP_RULES && !run.mechaTrialUsed && run.mechaTrialSec <= 0 && adAvailable && !iapPending) {
          headRight.appendChild(
            shopMini(this.btn(compactShop ? '⚡试玩60s' : '⚡ 试玩蓝焰 60s', () => this.cb.onWatchMechaTrial?.(), 'warm')),
          )
        }
        if (this.iapRecovery === 'none') {
          const mb = shopMini(this.mechaActionButton(iapPending, 'warm', 'shortcut'))
          if (compactShop && !iapPending) mb.textContent = `⚡${MECHA_SKIN_PRODUCT.priceText}`
          headRight.appendChild(mb)
        }
      }
    }
    if (!run.level.tutorial && !adFreeOwned && !adWaiting) {
      const af = shopMini(this.adFreeActionButton(iapPending, 'primary'))
      if (compactShop && !iapPending && this.iapRecovery === 'none') af.textContent = `免广${AD_FREE_PRODUCT.priceText}`
      headRight.appendChild(af)
    }
    headRight.appendChild(shopMini(this.btn(mobile ? '返回' : '返回  Tab', () => this.cb.onCloseShop())))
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
    const isMechaSel = selNode.id === 'T05' && run.isMechaActive()
    const selTitle = isMechaSel ? `⚡ ${MECHA_SKIN_PRODUCT.productName}` : `${selNode.icon} ${selNode.name}`
    const selEff = isMechaSel ? '速率 +20% · 范围 +15% · 射程 +10%' : selNode.effect
    const selDesc = isMechaSel ? '钛白冰蓝等离子涂装已激活，喷射高温白芯电光蓝焰横扫草堆！' : selNode.desc
    detail.innerHTML = `
      <div style="min-width:0;flex:1;">
        <div style="font-size:14px;font-weight:800;color:${isMechaSel ? '#8cf0ff' : '#ffe9b3'};">${selTitle}<span style="font-size:12px;color:#e8c474;">${lvTag}</span> &nbsp;<span style="font-size:11.5px;color:${isMechaSel ? '#7cebff' : '#96be68'};">${selEff}</span></div>
        <div style="font-size:11.5px;color:#cec0a2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${selDesc}</div>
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
        if (!run.level.tutorial && bv.status === 'ready' && adAvailable && !iapPending) {
          actWrap.appendChild(
            this.btn(
              adFreeOwned ? `免广告领 +${bv.amount} 金币` : `观看激励视频领 +${bv.amount} 金币`,
              () => this.cb.onWatchCoinSupport(),
              'warm',
            ),
          )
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

  private buildPause(mobile: boolean, settings: GameSettings, run: GameSession, notice: string, mechaOwned = false, stormOwned = false) {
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
      const scroll = document.createElement('div')
      scroll.className = 'hay-scroll'
      scroll.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;padding-right:4px;'
      scroll.appendChild(this.buildSettingsControls(settings, !run.level.tutorial, mechaOwned, stormOwned))
      card.appendChild(scroll)
      this.safeBox.appendChild(card)
      return
    }

    if (run.rogue) {
      const b = run.rogue.build
      const st = b.computeStats()
      const buildBox = document.createElement('div')
      buildBox.className = 'hay-glass hay-scroll'
      buildBox.style.cssText = 'padding:8px 10px;max-height:140px;font-size:11.5px;color:#f4ebd4;display:flex;flex-direction:column;gap:4px;'
      const skillsTxt = b.skillIds().map(id => `${ROGUE_SKILL_BY_ID[id].icon}${ROGUE_SKILL_BY_ID[id].name} Lv${b.skillLv(id)}`).join(' · ') || '暂无'
      const basesTxt = b.baseIds().map(id => `${ROGUE_BASE_BY_ID[id].icon}${ROGUE_BASE_BY_ID[id].name} Lv${b.baseLv(id)}`).join(' · ') || '暂无'
      const heldTxt = b.usesStarterTool()
        ? `${ROGUE_FIRE_TIERS[Math.min(3, b.fireTier) - 1].name}（火种）`
        : `${st.weaponDef.icon} ${st.weaponEvo ? st.weaponDef.evoName : `${st.weaponDef.name} Lv${st.weaponLv}/${ROGUE_MAX_LV}`}`
      buildBox.innerHTML = `
        <div style="color:#ffb040;font-weight:800;">🏰 第 ${run.rogue.spec.floor} 层当前构筑 · ${esc(heldTxt)}</div>
        ${b.weaponIds().length > 1 ? `<div><b style="color:#ffb040;">武器栏 (${b.weaponIds().length}/${ROGUE_WEAPONS.length})：</b>${esc(b.weaponIds().map(id => `${ROGUE_WEAPON_BY_ID[id].icon}${b.weaponEvoOf(id) ? ROGUE_WEAPON_BY_ID[id].evoName : `${ROGUE_WEAPON_BY_ID[id].name} Lv${b.weaponLvOf(id)}`}${id === b.activeWeapon ? '（手持）' : ''}`).join(' · '))}</div>` : ''}
        <div><b style="color:#d47eff;">技能：</b>${esc(skillsTxt)}</div>
        <div><b style="color:#7cebff;">属性：</b>${esc(basesTxt)}</div>
      `
      card.appendChild(buildBox)
    }

    const twoCols = this.viewW >= 440
    const grid = document.createElement('div')
    grid.style.cssText = `display:grid;grid-template-columns:${twoCols ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)'};gap:7px;`

    const cellBtn = (label: string, fn: () => void, tone: 'default' | 'primary' | 'warm' = 'default') => {
      const b = this.btn(label, fn, tone)
      b.style.width = '100%'
      return b
    }

    if (!run.level.escape && !run.rogue) grid.appendChild(cellBtn('技能与工具商店', () => this.cb.onOpenShop(), 'warm'))
    if (!run.level.tutorial && !run.rogue) {
      grid.appendChild(cellBtn(run.boom ? '爆爽补给 / 火力补给' : run.disaster ? '救灾支援' : '金币支援', () => this.cb.onOpenBonusModal(), 'warm'))
    }
    grid.appendChild(cellBtn('游戏设置', () => { this.pauseSubSettings = true; this.lastSig = '' }))
    grid.appendChild(cellBtn('返回安全点（防卡住）', () => this.cb.onReturnEntrance()))
    if (run.rogue) {
      grid.appendChild(cellBtn('升级面板', () => this.cb.onOpenRoguePanel?.(), 'warm'))
      grid.appendChild(cellBtn('放弃本局海草塔', () => this.cb.onFinishRogueRun?.()))
    } else {
      grid.appendChild(cellBtn('重新开始本关', () => this.cb.onAskRestart(run.levelId, 'pause')))
    }
    grid.appendChild(cellBtn('保存并返回主页', () => this.cb.onBackToHome()))

    card.appendChild(grid)
    this.safeBox.appendChild(card)
  }

  private buildBoost(
    run: GameSession,
    adAvailable: boolean,
    adWaiting: boolean,
    adFreeOwned: boolean,
    iapPending: boolean,
    notice: string,
  ) {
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
      sub.textContent =
        view.cooldown > 0
          ? `冷却恢复中：还需游玩 ${view.cooldown} 秒`
          : adFreeOwned
          ? `永久免广告特权已生效，可任选一项狂暴火力（持续 ${view.duration} 秒）：`
          : `观看激励视频可任选一项狂暴火力（持续 ${view.duration} 秒）：`
      scroll.appendChild(sub)
      for (const off of view.offers) {
        const row = document.createElement('div')
        row.className = 'hay-glass'
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;'
        row.innerHTML = `<div><div style="font-size:14px;font-weight:800;color:#ffe9b3;">${off.name} (+${view.duration}秒)</div><div style="font-size:12px;color:#cec0a2;">${off.desc}</div></div>`
        if (adAvailable && view.cooldown <= 0 && !adWaiting && !iapPending) {
          row.appendChild(this.btn(adFreeOwned ? '免广告直接领' : '观看激励视频领取', () => this.cb.onWatchFirepower(off.id), 'primary'))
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

    if (notice || (!adAvailable && !adFreeOwned)) {
      const tip = document.createElement('div')
      tip.style.cssText = 'font-size:12px;color:#e8c474;text-align:center;'
      tip.textContent = notice || (!adAvailable ? AD_UNAVAILABLE_TIP : '')
      scroll.appendChild(tip)
    }

    card.appendChild(scroll)

    const foot = document.createElement('div')
    foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;flex-shrink:0;'
    if (adWaiting) {
      foot.appendChild(this.btn('正在播放激励视频…', () => {}, 'default', true))
      foot.appendChild(this.btn('取消等待', () => this.cb.onCancelAdWait()))
    } else {
      if (!isFirepower && view.next && adAvailable && !iapPending) {
        const b = this.btn(
          adFreeOwned ? `免广告解锁「${view.next.name}」` : `观看激励视频解锁「${view.next.name}」`,
          () => this.cb.onWatchBoomStep(),
          'primary',
        )
        b.style.flex = '1'
        foot.appendChild(b)
      }
      if (!adFreeOwned) {
        foot.appendChild(this.adFreeActionButton(iapPending))
      }
      const go = this.btn(view.escape ? '继续撤离' : '开始爆爽清草', () => this.cb.onCloseOverlay(), !adAvailable || view.complete ? 'primary' : 'default')
      if (!adAvailable || view.complete) go.style.flex = '1'
      foot.appendChild(go)
    }
    card.appendChild(foot)
    this.safeBox.appendChild(card)
  }

  private buildReward(
    run: GameSession,
    adAvailable: boolean,
    adWaiting: boolean,
    adFreeOwned: boolean,
    iapPending: boolean,
    notice: string,
  ) {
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
      sub.textContent =
        bv.cooldownSec > 0
          ? `支援冷却中（剩余 ${bv.cooldownSec} 秒） · 本局剩余 ${bv.left} 次`
          : adFreeOwned
          ? `永久免广告已生效 · 本局还可直接呼叫 ${bv.left}/3 次紧急支援：`
          : `本局还可呼叫 ${bv.left}/3 次激励视频紧急支援：`
      scroll.appendChild(sub)
      // 抖音版（TapTap 规则）：每项最多 2 次，灾草清运没有灾草时不能选（LUA app/RewardView.lua:56-64）。
      const ttAid = run.disaster instanceof TapTapDisasterController
      if (ttAid) sub.textContent = `${sub.textContent} 每局共3次，每项最多2次，间隔30秒；广告未完成不扣次数。`
      for (const off of bv.offers) {
        const row = document.createElement('div')
        row.className = 'hay-glass'
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;'
        row.innerHTML = `<div><div style="font-size:14px;font-weight:800;color:#ffe9b3;">${off.name}${ttAid ? ` <span style="font-size:11px;color:#a89678;">剩余 ${off.remaining} 次</span>` : ''}</div><div style="font-size:11.5px;color:#cec0a2;">${off.desc}</div></div>`
        if (ttAid && off.reason) {
          row.appendChild(this.btn(off.reason, () => {}, 'default', true))
        } else if (adAvailable && bv.status === 'ready' && !adWaiting && !iapPending) {
          row.appendChild(this.btn(adFreeOwned ? '免广告直接领' : '观看激励视频领取', () => this.cb.onWatchDisasterAid(off.id), 'primary'))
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

    if (notice || (!adAvailable && !adFreeOwned)) {
      const tip = document.createElement('div')
      tip.style.cssText = 'font-size:12px;color:#e8c474;text-align:center;'
      tip.textContent = notice || (!adAvailable ? AD_UNAVAILABLE_REWARD_TIP : '')
      scroll.appendChild(tip)
    }

    card.appendChild(scroll)

    const foot = document.createElement('div')
    foot.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;flex-shrink:0;'
    if (adWaiting) {
      foot.appendChild(this.btn('正在播放激励视频…', () => {}, 'default', true))
      foot.appendChild(this.btn('取消等待', () => this.cb.onCancelAdWait()))
    } else {
      if (!bv.disaster) {
        if (bv.status === 'ready' && adAvailable && !iapPending) {
          const b = this.btn(
            adFreeOwned ? `免广告领 +${bv.amount} 金币` : `观看激励视频领 +${bv.amount} 金币`,
            () => this.cb.onWatchCoinSupport(),
            'primary',
          )
          b.style.flex = '1'
          foot.appendChild(b)
        } else {
          const b = this.btn('返回游戏', () => this.cb.onCloseOverlay(), 'primary')
          b.style.flex = '1'
          foot.appendChild(b)
        }
      }
      if (!adFreeOwned) {
        foot.appendChild(this.adFreeActionButton(iapPending))
      }
    }
    if (foot.childElementCount > 0) card.appendChild(foot)

    this.safeBox.appendChild(card)
  }

  /** 抖音版广告武器礼包弹框（移植 LUA/app/AdWeaponView.lua）：两档礼包，到点看视频领取，本局永久生效。 */
  private buildAdWeapon(mobile: boolean, run: GameSession, adAvailable: boolean, adWaiting: boolean, notice: string) {
    const v = run.adWeaponView()
    const card = document.createElement('div')
    card.className = 'hay-panel'
    card.style.cssText = 'width:min(560px,100%);max-height:100%;margin:auto;padding:14px 16px;display:flex;flex-direction:column;gap:9px;border-color:rgba(120,198,240,0.86);'

    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;'
    head.innerHTML = '<div style="font-size:19px;font-weight:800;color:#e8c474;">广告超级武器礼包</div>'
    head.appendChild(this.btn(adWaiting ? '取消等待' : mobile ? '回到游戏' : '回到游戏  Esc', () => this.cb.onCloseAdWeapon?.()))
    card.appendChild(head)

    const scroll = document.createElement('div')
    scroll.className = 'hay-scroll'
    scroll.style.cssText = 'display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;'
    const lead = document.createElement('div')
    lead.style.cssText = 'font-size:12.5px;color:#cec0a2;'
    lead.textContent = '本局看广告即可永久解锁以下武器（存档保留，随时切换）：'
    scroll.appendChild(lead)

    const fmtWait = (sec: number) => {
      const s = Math.max(0, Math.floor(sec + 0.5))
      const m = Math.floor(s / 60)
      const pad = (n: number) => (n < 10 ? '0' + n : String(n))
      return m > 0 ? `${pad(m)}:${pad(s % 60)} 后解锁` : `${s % 60} 秒后解锁`
    }
    const icons: Record<string, string> = { T06: 'icon_vacuum.png', T07: 'icon_incinerator_blue.png' }
    for (const o of v.offers) {
      const blue = o.toolId === 'T07'
      const ready = o.state === 'ready'
      const row = document.createElement('div')
      row.className = 'hay-glass'
      const border = ready ? (blue ? '#70d6ff' : '#e8c474') : o.state === 'owned' ? '#96be68' : 'rgba(167,138,91,0.35)'
      row.style.cssText = `display:flex;align-items:center;gap:10px;padding:8px 12px;border-color:${border};${ready && blue ? 'background:rgba(24,54,82,0.84);' : ''}`
      row.innerHTML = `
        <img src="./ui/${icons[o.toolId] || 'icon_vacuum.png'}" style="width:44px;height:44px;object-fit:contain;flex-shrink:0;" alt="">
        <div style="flex:1;min-width:0;">
          <div style="font-size:11px;font-weight:700;color:${blue ? '#7edcff' : '#e8c474'};">${esc(o.badge)}</div>
          <div style="font-size:15px;font-weight:800;color:${o.state === 'locked' ? '#a89678' : '#ffe9b3'};">${esc(o.name)}</div>
          <div style="font-size:11.5px;color:#cec0a2;line-height:1.35;">${esc(o.desc)}</div>
        </div>
      `
      const label = adWaiting ? '广告播放中…'
        : o.state === 'owned' ? '已永久解锁'
        : ready ? (adAvailable ? '看广告领取' : '视频暂不可用')
        : fmtWait(o.waitSec)
      const b = this.btn(label, () => this.cb.onWatchAdWeapon?.(o.id), ready ? (blue ? 'primary' : 'warm') : 'default',
        adWaiting || !ready || !adAvailable)
      b.style.flexShrink = '0'
      row.appendChild(b)
      scroll.appendChild(row)
    }

    // 提示文字照搬 AdWeaponView.lua:148-158
    const tip = document.createElement('div')
    tip.style.cssText = 'font-size:12px;color:#e8c474;text-align:center;'
    tip.textContent = notice || (adWaiting
      ? '广告播放中，看完自动装备并永久生效。若回到游戏未响应可点「取消等待」。'
      : !adAvailable && v.readyCount > 0
      ? AD_UNAVAILABLE_TIP
      : v.status === 'complete'
      ? `两款广告超级武器均已解锁！可在底部工具栏随时切换，装备超载蓝焰后按 R（或手机「蓝焰炮」键）释放超载等离子炮。`
      : v.readyCount > 0
      ? '点击「看广告领取」立即解锁并装备，本局永久有效（暂停不计时，不消耗金币）。'
      : '继续清草游玩即可按时长自动解锁对应武器礼包。')
    scroll.appendChild(tip)
    card.appendChild(scroll)
    this.safeBox.appendChild(card)
  }

  private buildEndlessCard(
    endlessRun: EndlessRun,
    run: GameSession | null,
    adAvailable: boolean,
    adWaiting: boolean,
    adFreeOwned: boolean,
    iapPending: boolean,
    notice: string,
  ) {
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
      // A-13：介绍卡、关间卡都有「商店」（LUA/app/EndlessCard.lua:22-25、:49-53）
      if (TAPTAP_RULES) btns.push(this.btn('商店', () => this.cb.onOpenShop()))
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
      if (TAPTAP_RULES) btns.push(this.btn('商店', () => this.cb.onOpenShop()))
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
        if (v.canRevive && adAvailable && !iapPending) {
          btns.push(
            this.btn(
              adFreeOwned ? `免广告续时 +${v.reviveSec} 秒` : `观看激励视频续时 +${v.reviveSec} 秒`,
              () => this.cb.onWatchEndlessRevive(),
              'primary',
            ),
          )
        }
        if ((v.canRevive || this.iapRecovery !== 'none') && !adFreeOwned) {
          btns.push(this.adFreeActionButton(iapPending))
        }
        btns.push(this.btn('从本关练习重试', () => this.cb.onEndlessRetryPractice(), !v.canRevive || !adAvailable ? 'primary' : 'default'))
        // A-13：失败卡有「重新开始」（LUA/app/EndlessCard.lua:63）
        if (TAPTAP_RULES) btns.push(this.btn('重新开始', () => this.cb.onEndlessRestart?.()))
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
      if (TAPTAP_RULES) {
        // A-13：全通卡「继续清理」「再来一局」（LUA/app/EndlessCard.lua:45-48）
        btns.push(this.btn('继续清理', () => this.cb.onContinuePostClear(), 'primary'))
        btns.push(this.btn('再来一局', () => this.cb.onEndlessRestart?.()))
      }
      btns.push(this.btn('返回主页', () => this.cb.onBackToHome(), TAPTAP_RULES ? 'default' : 'primary'))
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

  /** 海草塔升级面板的当前分页（属性 / 神器）。 */
  private rogueTab: 'attr' | 'god' = 'god'
  /** HUD「升级」入口缓存：构筑签名 + 层数不变时沿用上次算出的最低价 / 能否用券。 */
  private rogueUpPriceSig = ''
  private rogueUpCheapest: number | null = null
  private rogueUpTicket = false
  /** 神装弹框倒计时文字（每秒原地更新，不重建弹框，呼吸动画不中断）。 */
  private rogueDropTimer: HTMLElement | null = null

  /**
   * 海草塔升级面板：顶部两个分页「属性」「神器」，都是一列列表。
   * 没解锁的也显示，按钮置灰；解锁后每项只有一个升级按钮。
   * 层间是进入下一层前的整备页，局内从 HUD「升级」打开（本层暂停）。
   */
  private buildRoguePanel(
    rogueRun: RogueTowerRun,
    floorRun: GameSession | null,
    wallet: number,
    adAvailable: boolean,
    adWaiting: boolean,
    adFreeOwned: boolean,
    notice: string,
  ) {
    const b = rogueRun.build
    const floor = rogueRun.floor
    const inFloor = Boolean(floorRun)
    const compact = this.viewH < 430
    const cheapest = b.cheapestUpgradePrice(floor)
    const tickets = b.freeTickets
    const videoOff = adWaiting || (!adFreeOwned && !adAvailable)
    const video = (text: string) => adFreeOwned ? `✓ 免广告${text}` : `📺 看视频${text}`

    const wrap = document.createElement('div')
    wrap.className = 'hay-panel'
    wrap.style.cssText = `width:100%;height:100%;padding:${compact ? '8px 12px' : '12px 18px'};display:flex;flex-direction:column;gap:${compact ? 7 : 10}px;overflow:hidden;`

    // ---- 顶部：标题 · 金币 · 继续 ----
    const head = document.createElement('div')
    head.style.cssText = 'display:flex;align-items:center;gap:10px;flex-shrink:0;'
    const title = inFloor ? `第 ${floor} 层 · 升级（已暂停）` : rogueRun.clearedFloors === 0 && floor <= 1 ? '无尽海草塔 · 开局整备' : `第 ${floor} 层整备`
    const titleBox = document.createElement('div')
    titleBox.style.cssText = 'min-width:0;flex:1;'
    titleBox.innerHTML = `
      <div style="font-size:${compact ? 17 : 20}px;font-weight:900;color:#ffe9b3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">🏰 ${esc(title)}</div>
      <div style="font-size:${compact ? 12 : 13}px;color:#cec0a2;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
        💰 <b style="color:#ffe49c;font-size:${compact ? 14 : 16}px;">${formatNumber(wallet)}</b> 金币${tickets > 0 ? ` · <b style="color:#ffd76a;">免费升级 ×${tickets}</b>` : cheapest !== null ? ` · 升级 <b style="color:#ffd76a;">${formatNumber(cheapest)}</b> 起` : ''}
      </div>`
    head.appendChild(titleBox)
    if (b.canClaimAdFreeUpgrade(floor)) {
      head.appendChild(this.btn(video(this.viewW < 660 ? '免费升级' : '免费升一级'), () => this.cb.onWatchRogueFreeUpgrade?.(), 'default', videoOff))
    }
    // A-16：抖音版去掉「▶」，用文字箭头（真机上 ▶ 会画成蓝底播放图标，像「看视频」）——LUA/app/RogueTowerView.lua:312-313
    const goText = TAPTAP_RULES
      ? (inFloor ? '继续挑战 →' : `进入第 ${floor} 层 →`)
      : (inFloor ? '▶ 继续挑战' : `▶ 进入第 ${floor} 层`)
    const go = this.btn(goText, () => this.cb.onCloseRoguePanel?.(), 'primary', adWaiting)
    go.classList.add('hay-btn-go')
    head.appendChild(go)
    if (!inFloor) head.appendChild(this.btn('返回', () => this.cb.onBackToHome(), 'default', adWaiting))
    wrap.appendChild(head)

    // ---- 两个分页 ----
    const tabs = document.createElement('div')
    tabs.className = 'hay-rp-tabs'
    const godAlert = Boolean(b.nextFireTier()) || b.pendingWeapons.length > 0
    const tab = (id: 'attr' | 'god', label: string, alert: boolean) => {
      const t = document.createElement('button')
      t.type = 'button'
      t.className = `hay-rp-tab${this.rogueTab === id ? ' on' : ''}`
      t.innerHTML = `${label}${alert ? '<i class="hay-rp-dot"></i>' : ''}`
      t.addEventListener('click', () => { this.cb.onUiClickSfx(); this.rogueTab = id; this.lastSig = '' })
      return t
    }
    tabs.appendChild(tab('attr', '📈 属性', false))
    tabs.appendChild(tab('god', '🗡️ 神器', godAlert))
    wrap.appendChild(tabs)

    // ---- 列表 ----
    const list = document.createElement('div')
    list.className = 'hay-scroll hay-rp-list'
    const rarityCol: Record<RogueRarity, string> = { common: '#96be68', rare: '#58c4ff', epic: '#d47eff', legend: '#ffb040' }
    const iconHtml = (img: string | undefined, emoji: string, off: boolean) => img
      ? `<img src="./ui/${img}" class="hay-rp-icon${off ? ' off' : ''}" alt="">`
      : `<div class="hay-rp-icon${off ? ' off' : ''}">${emoji}</div>`
    const pips = (lv: number) => Array.from({ length: ROGUE_MAX_LV }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')
    const row = (opts: {
      icon: string; name: string; lvHtml: string; desc: string; col: string; off: boolean
      button: HTMLButtonElement
    }) => {
      const r = document.createElement('div')
      r.className = `hay-rp-row${opts.off ? ' off' : ''}`
      r.style.borderColor = opts.off ? 'rgba(167,138,91,0.35)' : opts.col
      const info = document.createElement('div')
      info.style.cssText = 'min-width:0;flex:1;display:flex;align-items:center;gap:12px;'
      info.innerHTML = `${opts.icon}<div style="min-width:0;flex:1;">
        <div class="hay-rp-name"><span>${esc(opts.name)}</span>${opts.lvHtml}</div>
        <div class="hay-rp-desc">${esc(opts.desc)}</div>
      </div>`
      r.appendChild(info)
      r.appendChild(opts.button)
      return r
    }
    const upgradeButton = (it: RogueUpgradeItem) => {
      if (it.maxed) return this.btn(it.kind === 'weapon_evo' ? '已进化' : '已满级', () => {}, 'default', true)
      if (it.locked) return this.btn(it.locked, () => {}, 'default', true)
      if (tickets > 0 && it.ticketOk) return this.btn('🎁 免费升级', () => this.cb.onBuyRogueUpgrade?.(it.key), 'warm', adWaiting)
      const verb = it.kind === 'weapon_evo' ? '进化' : it.fromLv === 0 ? '学习' : '升级'
      return this.btn(`${verb} 💰${formatNumber(it.price)}`, () => this.cb.onBuyRogueUpgrade?.(it.key), 'primary', adWaiting || wallet < it.price)
    }

    if (this.rogueTab === 'attr') {
      for (const it of b.attributePanel(floor)) {
        const off = Boolean(it.locked)
        const lvHtml = it.kind === 'infinite'
          ? `<b class="hay-rp-lv">+${it.fromLv}</b>`
          : `<b class="hay-rp-lv">Lv${it.fromLv}/${ROGUE_MAX_LV}</b><span class="hay-rp-pips">${pips(it.fromLv)}</span>`
        list.appendChild(row({
          icon: iconHtml(it.imgIcon, it.icon, off), name: it.name, lvHtml, desc: it.desc,
          col: rarityCol[it.rarity] || '#e8c474', off, button: upgradeButton(it),
        }))
      }
    } else {
      // 能操作的排在前面：手持 > 已解锁 > 喷火神器补给 / 宝箱已开出 > 未获得
      const rank = (g: { def: { id: RogueWeaponId }; status: string }) =>
        g.status === 'owned' ? (b.activeWeapon === g.def.id ? 0 : 1)
          : g.def.id === ROGUE_FIRE_WEAPON && b.nextFireTier() ? 2 : g.status === 'pending' ? 2 : 3
      const gods = b.godPanel().map((g, i) => ({ g, i })).sort((x, y) => rank(x.g) - rank(y.g) || x.i - y.i).map(x => x.g)
      for (const g of gods) {
        const w = g.def
        if (g.status === 'owned' && g.item) {
          const lv = b.weaponLvOf(w.id)
          const evo = b.weaponEvoOf(w.id)
          const lvHtml = evo ? '<b class="hay-rp-lv" style="color:#ffb040;">超武</b>'
            : `<b class="hay-rp-lv">Lv${lv}/${ROGUE_MAX_LV}</b><span class="hay-rp-pips">${pips(lv)}</span>`
          list.appendChild(row({
            icon: iconHtml(w.imgIcon, w.icon, false), name: evo ? w.evoName : w.name, lvHtml,
            desc: g.item.maxed ? w.evoDesc : g.item.desc, col: '#ffb040', off: false, button: upgradeButton(g.item),
          }))
        } else if (w.id === ROGUE_FIRE_WEAPON && b.nextFireTier()) {
          // 喷火神器：看 1 次视频直接领；视频不可用时可先用金币买打火机 / 喷灯过渡
          const next = b.nextFireTier()!
          const holding = ROGUE_FIRE_TIERS[Math.min(3, b.fireTier) - 1].name
          const coinOnly = videoOff && !adWaiting && next.coinCost !== undefined
          const btn = coinOnly
            ? this.btn(`💰${next.coinCost} 买${next.name}`, () => this.cb.onBuyRogueFireTier?.(), 'primary', wallet < (next.coinCost || 0))
            : this.btn(video('领喷火神器'), () => this.cb.onWatchRogueFireSupply?.(), 'warm', videoOff)
          if (!videoOff) btn.classList.add('hay-breath')
          list.appendChild(row({
            icon: iconHtml(w.imgIcon, w.icon, false), name: w.name,
            lvHtml: `<b class="hay-rp-lv" style="color:#ffb040;">${adFreeOwned ? '免广告直接领' : '看 1 次视频直接领'}</b>`,
            desc: coinOnly ? `视频暂不可用，可先用金币买${next.name}过渡 · 现在手持${holding}` : `${holding}直接换成喷火神器 · ${w.summary}`,
            col: '#ffb040', off: false, button: btn,
          }))
        } else if (g.status === 'pending') {
          const btn = this.btn(video('解锁'), () => this.cb.onWatchRogueGodUnlock?.(w.id), 'warm', videoOff)
          if (!videoOff) btn.classList.add('hay-breath')
          list.appendChild(row({
            icon: iconHtml(w.imgIcon, w.icon, false), name: w.name,
            lvHtml: '<b class="hay-rp-lv" style="color:#ffb040;">宝箱已开出</b>',
            desc: `5 分钟内看视频永久解锁 · ${w.summary}`, col: '#ffb040', off: false, button: btn,
          }))
        } else {
          list.appendChild(row({
            icon: iconHtml(w.imgIcon, w.icon, true), name: w.name, lvHtml: '<b class="hay-rp-lv" style="color:#8a7a62;">未获得</b>',
            desc: w.summary, col: '', off: true, button: this.btn('宝箱掉落', () => {}, 'default', true),
          }))
        }
      }
    }
    wrap.appendChild(list)

    // ---- 底部提示（只有一行）----
    const foot = document.createElement('div')
    foot.style.cssText = 'display:flex;align-items:center;gap:8px;flex-shrink:0;min-height:20px;'
    const hint = document.createElement('div')
    hint.style.cssText = `font-size:${compact ? 12 : 13}px;color:#cec0a2;min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;`
    hint.textContent = notice || (this.rogueTab === 'god'
      ? tickets > 0 && !ROGUE_TICKETS_ON_WEAPONS ? '免费升级只能用在属性页，神器升级与进化需要金币' : `第 ${ROGUE_GOD_MIN_FLOOR} 层起宝箱有机会开出神装，看视频即可永久解锁`
      : '每一项单独计价，等级越高升级越贵')
    foot.appendChild(hint)
    if (adWaiting) foot.appendChild(this.btn('取消视频', () => this.cb.onCancelAdWait()))
    wrap.appendChild(foot)

    this.safeBox.appendChild(wrap)
  }

  /** 宝箱开出神装弹框：光效 + 神装 + 一个呼吸的「看视频解锁」按钮；关闭后变成 HUD 顶部按钮（5 分钟）。 */
  private buildRogueDropModal(
    rogueRun: RogueTowerRun, focus: RogueWeaponId | null, adAvailable: boolean, adWaiting: boolean, adFreeOwned: boolean, notice: string,
  ) {
    this.rogueDropTimer = null
    const b = rogueRun.build
    if (!focus || b.pendingWeapons.indexOf(focus) < 0) return
    const w = ROGUE_WEAPON_BY_ID[focus]
    const compact = this.viewH < 430
    const videoOff = adWaiting || (!adFreeOwned && !adAvailable)

    const card = document.createElement('div')
    card.className = 'hay-panel hay-drop-card'
    card.style.cssText = `width:min(440px,94%);max-height:100%;margin:auto;padding:${compact ? '10px 16px 14px' : '16px 20px 20px'};display:flex;flex-direction:column;align-items:center;gap:${compact ? 5 : 8}px;position:relative;text-align:center;`
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'hay-drop-close'
    close.textContent = '✕'
    close.disabled = adWaiting
    close.addEventListener('click', () => { this.cb.onUiClickSfx(); this.cb.onCloseRogueGodOffer?.() })
    card.appendChild(close)

    const stage = compact ? 92 : 132
    const icon = w.imgIcon
      ? `<img src="./ui/${w.imgIcon}" class="hay-drop-item" style="width:${Math.round(stage * 0.58)}px;height:${Math.round(stage * 0.58)}px;object-fit:contain;" alt="">`
      : `<div class="hay-drop-item" style="font-size:${Math.round(stage * 0.45)}px;line-height:1;">${w.icon}</div>`
    const body = document.createElement('div')
    body.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:4px;width:100%;'
    body.innerHTML = `
      <div style="font-size:${compact ? 15 : 17}px;font-weight:900;color:#ffd76a;">🎁 宝箱开出神装！</div>
      <div class="hay-drop-stage" style="width:${stage}px;height:${stage}px;">
        <div class="hay-drop-rays"></div><div class="hay-drop-glow"></div>${icon}
      </div>
      <div style="font-size:${compact ? 20 : 24}px;font-weight:900;color:#ffe9b3;">${esc(w.name)}</div>
      <div style="font-size:${compact ? 12 : 13}px;color:#f4ebd4;line-height:1.4;max-width:360px;">${esc(w.summary)}</div>
      <div style="font-size:12px;color:#cec0a2;">超武进化：${esc(w.evoName)} · <span class="hay-drop-timer" style="color:#ffb040;font-weight:800;"></span></div>`
    card.appendChild(body)
    this.rogueDropTimer = body.querySelector('.hay-drop-timer') as HTMLElement
    this.updateRogueDropTimer(b, focus)

    const go = this.btn(
      adWaiting ? '正在播放激励视频…' : adFreeOwned ? '✓ 免广告永久解锁' : adAvailable ? '📺 看视频永久解锁' : '视频暂不可用',
      () => this.cb.onWatchRogueGodUnlock?.(focus), 'warm', videoOff,
    )
    go.style.cssText += `width:100%;height:${compact ? 42 : 50}px;font-size:${compact ? 16 : 18}px;margin-top:4px;`
    if (!videoOff) go.classList.add('hay-breath')
    card.appendChild(go)
    if (adWaiting) {
      const cancel = this.btn('取消等待', () => this.cb.onCancelAdWait())
      card.appendChild(cancel)
    } else if (notice) {
      const n = document.createElement('div')
      n.style.cssText = 'font-size:12px;color:#ec9a6c;'
      n.textContent = notice
      card.appendChild(n)
    }
    this.safeBox.appendChild(card)
  }

  private updateRogueDropTimer(build: RogueBuild, focus: RogueWeaponId) {
    if (!this.rogueDropTimer) return
    const left = Math.ceil(build.pendingLeftMs(focus) / 1000)
    const txt = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} 后消失`
    if (this.rogueDropTimer.textContent !== txt) this.rogueDropTimer.textContent = txt
  }

  /** HUD「升级」入口：显示最便宜一项的价格，能升级 / 有免费升级 / 有待解锁神装时发光。 */
  private updateRogueUpButton(R: { rogueUpBtn?: HTMLButtonElement; lastRogueUpKey?: string }, run: GameSession) {
    const rogue = run.rogue
    if (!rogue || !R.rogueUpBtn) return
    const b = rogue.build
    const floor = rogue.spec.floor
    const balance = Math.floor(run.eco.balance)
    // 最便宜一项 / 能否用券要遍历整张面板，只在等级、券数或层数变化时重算，不每帧算。
    const sig = `${rogueBuildSig(b)}@${floor}`
    if (sig !== this.rogueUpPriceSig) {
      this.rogueUpPriceSig = sig
      this.rogueUpCheapest = b.cheapestUpgradePrice(floor)
      this.rogueUpTicket = b.canUseTicket(floor)
    }
    const cheapest = this.rogueUpCheapest, ticket = this.rogueUpTicket
    const supply = b.nextFireTier()
    const key = `${balance}:${supply?.tier ?? 0}:${sig}`
    if (key === R.lastRogueUpKey) return
    R.lastRogueUpKey = key
    // 与 b.hasAffordableUpgrade(floor, balance) 等价：有能用的券，或最便宜一项买得起
    const ready = ticket || (cheapest !== null && balance >= cheapest)
    const right = ticket ? `<span style="color:#ffd76a;">免费 ×${b.freeTickets}</span>`
      : cheapest !== null ? `<span>💰${formatNumber(cheapest)}</span>` : '<span>已满级</span>'
    R.rogueUpBtn.innerHTML = `<b>⬆️ 升级</b>${right}`
    R.rogueUpBtn.classList.toggle('ready', ready || Boolean(supply && rogue.spec.floor <= 1))
  }

  /** HUD 顶部：关掉弹框后还没解锁的神装（呼吸按钮 + 倒计时，5 分钟后消失）。 */
  private updateRogueOfferButton(R: { rogueOfferBtn?: HTMLButtonElement; lastRogueOfferKey?: string }, run: GameSession) {
    const btn = R.rogueOfferBtn
    if (!btn || !run.rogue) return
    const b = run.rogue.build
    const id = b.pendingWeapons.find(x => b.pendingLeftMs(x) > 0)
    const left = id ? Math.ceil(b.pendingLeftMs(id) / 1000) : 0
    const key = id ? `${id}:${left}` : ''
    if (key === R.lastRogueOfferKey) return
    R.lastRogueOfferKey = key
    if (!id) {
      btn.style.display = 'none'
      return
    }
    const w = ROGUE_WEAPON_BY_ID[id]
    btn.style.display = 'flex'
    btn.dataset.weapon = id
    const icon = w.imgIcon ? `<img src="./ui/${w.imgIcon}" alt="">` : `<b style="font-size:20px;line-height:1;">${w.icon}</b>`
    btn.innerHTML = `${icon}<span>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span>`
  }

  private buildResult(
    run: GameSession,
    info: (ClearOutcome & { runId: string }) | null,
    rogueRun: RogueTowerRun | null = null,
    adAvailable = false,
    adWaiting = false,
    adFreeOwned = false,
  ) {
    let title = '找到金针了！'
    let body = ''
    const btns: HTMLButtonElement[] = []

    if (run.rogue && rogueRun) {
      const b = rogueRun.build
      const st = b.computeStats()
      const revivesLeft = rogueRun.revivesLeft()
      const canRevive = revivesLeft > 0 && (adFreeOwned || adAvailable) // 每局最多 5 次，每次 +1 分钟
      title = `🏰 无尽海草塔 · 止步第 ${rogueRun.floor} 层`
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.65;color:#f4ebd4;">
          <div style="font-size:20px;font-weight:900;color:#ffe9b3;">已通关 ${rogueRun.clearedFloors} 层</div>
          <div>手持：<b style="color:#ffb040;">${b.usesStarterTool() ? esc(`${ROGUE_FIRE_TIERS[Math.min(3, b.fireTier) - 1].name}（火种）`) : `${st.weaponDef.icon} ${esc(st.weaponEvo ? st.weaponDef.evoName : `${st.weaponDef.name} Lv${st.weaponLv}`)}`}</b> &nbsp;｜&nbsp; 神装 <b>${b.weaponIds().length}/${ROGUE_WEAPONS.length}</b></div>
          <div>技能：<b>${b.skillIds().length} 项</b> &nbsp;｜&nbsp; 属性：<b>${b.baseIds().length} 项</b></div>
        </div>
      `
      if (adWaiting) {
        btns.push(this.btn('正在播放激励视频…', () => {}, 'default', true))
        btns.push(this.btn('取消等待', () => this.cb.onCancelAdWait()))
      } else {
        if (canRevive) {
          btns.push(
            this.btn(`${adFreeOwned ? '免广告续时 +1 分钟' : '📺 看广告续时 +1 分钟'}（本局剩 ${revivesLeft}/${ROGUE_REVIVE_LIMIT} 次）`, () => this.cb.onWatchRogueRevive?.(), 'primary'),
          )
        }
        btns.push(this.btn('重新开塔', () => this.cb.onStartRogueTower?.(true), canRevive ? 'default' : 'primary'))
        btns.push(this.btn('结算返回主页', () => this.cb.onFinishRogueRun?.()))
      }
      this.buildCenterCard(title, body, btns)
      return
    }

    if (run.disaster && run.disaster.result) {
      const dr = run.disaster.result
      title = dr.win ? `救灾挑战成功 · ${'★'.repeat(dr.stars)}` : '救灾挑战超时'
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.6;color:#f4ebd4;">
          <div>用时：<b style="color:#ffe9b3;">${formatClock(dr.ticks / 20)}</b> &nbsp;｜&nbsp; 超时轮次：<b>${dr.failures}</b></div>
          <div>封仓状态：<b style="color:${dr.sealed ? '#96be68' : '#ec785c'};">${dr.sealed ? '已封仓' : '未封仓'}</b> &nbsp;｜&nbsp; 金针状态：<b style="color:${dr.recovered ? '#96be68' : '#ec785c'};">${dr.recovered ? '已归位' : '未归位'}</b></div>
          ${run.disaster instanceof TapTapDisasterController && 'aidCount' in dr
            ? `<div style="color:#cec0a2;font-size:12.5px;">${dr.aidCount > 0 ? `支援挑战 · ${dr.aidCount}次支援` : '无支援挑战'} &nbsp;｜&nbsp; 本局金币收入 ${run.eco.earned} · 灾草不产金币</div>`
            : ''}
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
    } else if (TAPTAP_RULES) {
      // A-12：统计照搬 LUA/app/Hud.lua:1662-1677（用时、清理比例、金币总收入含购买次数、最高工具、发射动物、开箱）
      const suc = run.stats.success
      const tSec = suc?.playTime ?? run.playTime
      const owned = TOOLS.filter(t => run.eco.owned(t.id))
      const bestTool = (owned[owned.length - 1] || TOOLS[0]).name
      const tut = Boolean(run.level.tutorial)
      title = tut ? '新手教程完成！' : run.level.boom ? '爆爽通关！' : '找到针了！'
      const row = (k: string, v: string) => `<div><span style="color:#cec0a2;">${k}</span>　<b style="color:#ffe9b3;">${v}</b></div>`
      body = `
        <div style="text-align:center;font-size:13.5px;line-height:1.65;color:#f4ebd4;">
          ${row('用时', formatMs(tSec * 1000))}
          ${row('清理比例', `${(suc?.clearedPercent ?? run.clearedPercent()).toFixed(1)}%`)}
          ${row('金币总收入', `${formatNumber(suc?.earned ?? run.eco.earned)}（购买 ${suc?.purchases ?? run.eco.purchases} 次）`)}
          ${tut ? '' : row('最高工具', `${esc(bestTool)}　发射动物 ${run.stats.animalsFired || 0}　开箱 ${run.stats.cratesOpened || 0}${run.treasure ? `　寻获奇物 ${esc(run.treasure.progressText())}` : ''}`)}
          ${tut ? '<div style="font-size:12px;color:#e8c474;margin-top:4px;">清草、买工具、开箱子、放大炮、送针，你都会了。接下来去十亿根干草里找针：爆爽玩法火柴开局，看广告直接上火焰喷射器；经典玩法从徒手开始一步步升级，计入「我的成绩」。</div>' : ''}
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

    if (info && info.recorded && info.runId === run.runId) {
      let extra = ''
      if (info.pb) {
        extra += info.prevBestMs !== null
          ? `<div style="color:#96be68;font-weight:800;">新纪录！比之前最快快了 ${esc(formatMs(Math.max(0, info.prevBestMs - info.ms)))}</div>`
          : '<div style="color:#96be68;font-weight:700;">首次通关，已记入「我的成绩」</div>'
      }
      if (info.titles.length) {
        const names = info.titles
          .map(id => TITLE_BY_ID[id])
          .filter(Boolean)
          .map(t => `<b style="color:${RARITY_COLORS[t.rarity]};">${esc(t.icon)}「${esc(t.name)}」</b>`)
          .join(' ')
        extra += `<div style="color:#f4ebd4;">解锁称号：${names}</div>`
      }
      if (extra) body += `<div style="text-align:center;font-size:13px;line-height:1.6;margin-top:6px;">${extra}</div>`
    }

    if (TAPTAP_RULES && !run.disaster && !run.escape && !run.siege) {
      // A-12：按钮与顺序照搬 LUA/app/Hud.lua:784-800、:1664-1677（排行榜按 B-05 不做）
      if (run.level.tutorial) {
        btns.push(this.btn('爆爽玩法 · 火焰喷射器开局', () => this.cb.onGuideToMode?.('boom'), 'primary'))
        btns.push(this.btn('经典玩法 · 十亿根干草', () => this.cb.onGuideToMode?.('classic'), 'warm'))
        btns.push(this.btn('继续清理', () => this.cb.onContinuePostClear()))
        btns.push(this.btn('重玩教程', () => this.cb.onStartTutorial()))
      } else {
        btns.push(this.btn('继续清理', () => this.cb.onContinuePostClear(), 'primary'))
        btns.push(this.btn('再来一局', () => this.cb.onAskRestart(run.levelId, 'home')))
        if (run.level.boom) btns.push(this.btn('去经典模式', () => this.cb.onGuideToMode?.('classic')))
      }
      btns.push(this.btn('返回菜单', () => this.cb.onBackToHome()))
      this.buildCenterCard(title, body, btns)
      return
    }
    if (!run.level.escape && !run.level.tutorial) {
      btns.push(this.btn('继续清理草堆', () => this.cb.onContinuePostClear(), 'primary'))
    }
    btns.push(this.btn('再玩一局', () => this.cb.onAskRestart(run.levelId, 'home'), run.level.escape ? 'primary' : 'default'))
    btns.push(this.btn('返回主页', () => this.cb.onBackToHome(), run.level.tutorial ? 'primary' : 'default'))

    this.buildCenterCard(title, body, btns)
  }

  // ==================== Helpers ====================
  /** 抖音开始画面：游戏名 + 加载进度 + 《健康游戏忠告》+ 软著登记号 + 适龄提示。 */
  private buildSplash() {
    const wrap = document.createElement('div')
    wrap.className = 'hay-splash'
    wrap.innerHTML = splashHtml()
    this.safeBox.appendChild(wrap)
    const fill = wrap.querySelector('.hay-splash-fill') as HTMLElement | null
    const pct = wrap.querySelector('.hay-splash-pct') as HTMLElement | null
    if (!this.splashT0) this.splashT0 = Date.now()
    const tick = () => {
      // 没有真实进度回调：按时间平滑逼近 96%，加载完成后直接进首页
      const p = Math.min(0.96, 1 - Math.exp(-(Date.now() - this.splashT0) / 1100))
      const v = Math.max(4, Math.round(p * 100))
      if (fill) fill.style.width = v + '%'
      if (pct) pct.textContent = v + '%'
    }
    tick()
    if (this.splashTimer) clearInterval(this.splashTimer)
    this.splashTimer = setInterval(tick, 80)
  }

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

  private adFreeActionLabel(kind: 'home' | 'checkout' | 'shortcut' = 'shortcut', pending = false): string {
    if (this.iapRecovery === 'saving') return '重试保存权益'
    if (this.iapRecovery === 'unresolved') return '查看待确认订单'
    if (pending) return '正在处理 233 支付…'
    if (kind === 'home') return this.viewW < 720 ? `免广 ${AD_FREE_PRODUCT.priceText}` : `免广告 ${AD_FREE_PRODUCT.priceText}`
    if (kind === 'checkout') return `${AD_FREE_PRODUCT.priceText} 立即开通永久免广告（送蓝焰+飓风）`
    return this.mechaOwnedCached && this.stormOwnedCached
      ? `${AD_FREE_PRODUCT.priceText} 永久免广告`
      : `${AD_FREE_PRODUCT.priceText} 免广告(送双神器)`
  }

  private adFreeActionButton(
    pending: boolean,
    tone: 'default' | 'primary' | 'warm' | 'selected' = 'warm',
    kind: 'checkout' | 'shortcut' = 'shortcut',
  ): HTMLButtonElement {
    const button = this.btn(this.adFreeActionLabel(kind, pending), () => {
      trackUiFunnel('iap_entry_click', this.funnelSource())
      this.cb.onBuyAdFree()
    }, tone, pending)
    button.dataset.iapEntry = 'true'
    return button
  }

  private mechaActionLabel(kind: 'checkout' | 'shortcut' = 'shortcut', pending = false): string {
    if (this.iapRecovery === 'saving') return '重试保存权益'
    if (this.iapRecovery === 'unresolved') return '查看待确认订单'
    if (pending) return '正在处理 233 支付…'
    if (kind === 'checkout') return `${MECHA_SKIN_PRODUCT.priceText} 单独解锁超载蓝焰`
    return `${MECHA_SKIN_PRODUCT.priceText} 超载蓝焰`
  }

  private mechaActionButton(
    pending: boolean,
    tone: 'default' | 'primary' | 'warm' | 'selected' = 'warm',
    kind: 'checkout' | 'shortcut' = 'shortcut',
  ): HTMLButtonElement {
    const button = this.btn(this.mechaActionLabel(kind, pending), () => {
      trackUiFunnel('iap_entry_click', this.funnelSource())
      this.cb.onBuyMechaSkin?.()
    }, tone, pending)
    button.dataset.iapEntry = 'true'
    return button
  }

  private stormActionLabel(kind: 'checkout' | 'shortcut' = 'shortcut', pending = false): string {
    if (this.iapRecovery === 'saving') return '重试保存权益'
    if (this.iapRecovery === 'unresolved') return '查看待确认订单'
    if (pending) return '正在处理 233 支付…'
    if (kind === 'checkout') return `${STORM_VACUUM_PRODUCT.priceText} 单独解锁飓风吸草器`
    return `${STORM_VACUUM_PRODUCT.priceText} 飓风神器`
  }

  private stormActionButton(
    pending: boolean,
    tone: 'default' | 'primary' | 'warm' | 'selected' = 'warm',
    kind: 'checkout' | 'shortcut' = 'shortcut',
  ): HTMLButtonElement {
    const button = this.btn(this.stormActionLabel(kind, pending), () => {
      trackUiFunnel('iap_entry_click', this.funnelSource())
      this.cb.onBuyStormVacuum?.()
    }, tone, pending)
    button.dataset.iapEntry = 'true'
    return button
  }

  private funnelSource(): UiFunnelSource {
    return ['home', 'scenes', 'shop', 'boost', 'reward', 'endless', 'pause', 'result'].indexOf(this.page) >= 0
      ? this.page as UiFunnelSource : 'other'
  }

  private syncLegacyFlexGaps(signature: string) {
    if (!this.legacyFlexGaps || signature === this.lastGapLayout) return
    this.lastGapLayout = signature
    this.legacyFlexGaps.refresh(this.safeBox)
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
    this.legacyFlexGaps?.reset()
    this.root.remove()
    this.probe.remove()
  }
}

const RARITY_COLORS: Record<TitleRarity, string> = {
  common: '#e2c68c',
  rare: '#6ec9e0',
  epic: '#c99cf2',
  legend: '#ff9a4a',
}

/** 抖音开始画面内容（全屏）：居中游戏名与进度条，底部《健康游戏忠告》全文，左上角适龄提示。 */
function splashHtml(): string {
  const parts = HEALTH_NOTICE_TEXT.split('。').filter(Boolean).map(t => t + '。')
  const half = Math.ceil(parts.length / 2)
  const lines = [parts.slice(0, half).join(''), parts.slice(half).join('')].filter(Boolean)
  const age = (AGE_TIP.split(/[：:]/).pop() || '').trim()
  return `
    <div class="hay-splash-age">
      <div class="hay-splash-age-badge">${esc(age)}</div>
      <div class="hay-splash-age-text">适龄提示</div>
    </div>
    <div class="hay-splash-gap"></div>
    <div class="hay-splash-brand">
      <div class="hay-splash-eyebrow">清草计划</div>
      <div class="hay-splash-title">大海捞针</div>
      <div class="hay-splash-tagline">十亿根干草，只藏了一根针</div>
      <div class="hay-splash-bar"><div class="hay-splash-fill"></div></div>
      <div class="hay-splash-status">正在进入谷仓 <span class="hay-splash-pct">4%</span></div>
    </div>
    <div class="hay-splash-gap"></div>
    <div class="hay-splash-notice">
      <div class="hay-splash-notice-head">
        <div class="hay-splash-rule"></div>
        <div class="hay-splash-notice-title">${esc(HEALTH_NOTICE_TITLE)}</div>
        <div class="hay-splash-rule hay-splash-rule-r"></div>
      </div>
      ${lines.map(l => `<div class="hay-splash-notice-line">${esc(l)}</div>`).join('')}
      <div class="hay-splash-copyright">${esc(COPYRIGHT_LINE)}</div>
    </div>
  `
}

function shortDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function stampText(ms: number): string {
  if (!ms) return '--'
  const d = new Date(ms)
  const pad = (v: number) => (v < 10 ? '0' + v : String(v))
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

