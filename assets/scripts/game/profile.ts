// ==================== Local Profile: My Records + Titles ====================
// 233 H5 has no cloud save / leaderboard, so everything here lives in local storage.
// All texts are preset (no player input), so there is nothing to run through a sensitive-word check.
import { HAY_CFG, LOGIC_HZ, SKILL_TREE } from './config'
import { dailyDateKey } from './storm_season'
import type { Economy } from './systems'
import type { GameSession } from './session'

export type TitleRarity = 'common' | 'rare' | 'epic' | 'legend'
export type TitleCategory = 'needle' | 'speed' | 'hay' | 'fire' | 'animal' | 'supply' | 'mode' | 'coin' | 'fun'

export const TITLE_CATEGORIES: { id: TitleCategory; name: string }[] = [
  { id: 'needle', name: '寻针' },
  { id: 'speed', name: '速度' },
  { id: 'hay', name: '清草' },
  { id: 'fire', name: '烈焰' },
  { id: 'animal', name: '动物' },
  { id: 'supply', name: '补给' },
  { id: 'mode', name: '模式' },
  { id: 'coin', name: '金币' },
  { id: 'fun', name: '趣味' },
]

export const RARITY_NAMES: Record<TitleRarity, string> = { common: '普通', rare: '稀有', epic: '史诗', legend: '传说' }
export const RARITY_ORDER: TitleRarity[] = ['legend', 'epic', 'rare', 'common']

export type RecordModeId =
  | 'barn_test' | 'barn_main' | 'barn_boom' | 'treasure_main' | 'treasure_boom' | 'daily_challenge'
  | 'farm_main' | 'farm_boom' | 'escape_field' | 'siege_classic' | 'siege_boom' | 'disaster_v1' | 'straw_monster' | 'endless'

export interface RecordModeDef { id: RecordModeId; name: string; scene: string }

export const RECORD_MODES: RecordModeDef[] = [
  { id: 'barn_test', name: '新手教程', scene: 'tutorial' },
  { id: 'barn_main', name: '经典谷仓', scene: 'barn' },
  { id: 'barn_boom', name: '爆爽谷仓', scene: 'barn' },
  { id: 'treasure_main', name: '奇物寻宝·经典', scene: 'treasure' },
  { id: 'treasure_boom', name: '奇物寻宝·爆爽', scene: 'treasure' },
  { id: 'daily_challenge', name: '每日一针', scene: 'daily' },
  { id: 'farm_main', name: '农村经典', scene: 'farm' },
  { id: 'farm_boom', name: '农村爆爽', scene: 'farm' },
  { id: 'escape_field', name: '脱离草场', scene: 'escape' },
  { id: 'siege_classic', name: '围攻经典', scene: 'siege' },
  { id: 'siege_boom', name: '围攻爆爽', scene: 'siege' },
  { id: 'disaster_v1', name: '分钟救灾', scene: 'disaster' },
  { id: 'straw_monster', name: '草垛成精了', scene: 'straw' },
  { id: 'endless', name: '无尽挑战', scene: 'endless' },
]

const SIX_SCENES = ['barn', 'farm', 'escape', 'siege', 'disaster', 'straw']

export function recordModeOf(levelId: string): RecordModeId | null {
  return RECORD_MODES.some(m => m.id === levelId && m.id !== 'endless') ? (levelId as RecordModeId) : null
}

// Levels where "found the needle with < X% cleared" is a real feat (needle hidden in a large pile).
const EYE_LEVELS = new Set(['barn_main', 'barn_boom', 'farm_main', 'farm_boom', 'siege_classic', 'siege_boom'])
// Levels where clearing every straw before placing the needle counts for 寸草不生.
const FULL_CLEAR_LEVELS = new Set(['barn_main', 'barn_boom', 'farm_main', 'farm_boom', 'straw_monster'])
// Skills whose (non-paid) acquisition unlocks a title.
export const TRACKED_SKILLS = ['T03', 'T04', 'T05', 'F01', 'J02', 'A08']

// Speed targets (seconds), calibrated 2026-12-06 with tools/calibrate-speed.mjs: a simulated player following
// the real rules, 10 seeds per mode, no 金币支援 (boom takes its three 爆爽补给 steps):
//   经典谷仓 33:32–45:14 (median 35:30) · 农村经典 36:05–61:11 (55:27)
//   爆爽谷仓 1:07–5:35 (2:21)          · 农村爆爽 3:17–30:17 (19:32)
// Speed titles only count runs without 金币支援 (unlimited, instant with the ad-free card), so they stay skill-based.
// Escape / endless are not simulated; endless stage limits add up to 42:20. Revisit with real level_clear data.
export const SPEED_TARGETS = {
  tutorial: 3 * 60,
  barnRare: 45 * 60,
  barnLegend: 30 * 60,
  barnBoom: 3 * 60,
  farm: 60 * 60,
  farmBoom: 15 * 60,
  endlessFull: 25 * 60,
  escape: 15 * 60,
  quickReturn: 10,
}

export interface ModeBest {
  clears: number
  bestMs: number | null
  /** Fastest clear without 金币支援; speed titles use this. */
  bestNoAidMs?: number | null
  lastAt: number | null
  bestStages?: number
  /** Fastest total ms from the same ranked endless run that achieved bestStages (> 0). */
  bestStageMs?: number | null
  /** Beijing YYYYMMDD dateKey of the latest ranked daily_challenge best. */
  dailyBestKey?: number | null
  /** Fastest ms for dailyBestKey (> 0). */
  dailyBestMs?: number | null
  maxIntercept?: number
  minFailures?: number | null
  maxInterrupts?: number
}

export interface RecentRun {
  mode: RecordModeId
  ms: number
  at: number
  pb: boolean
  detail: string
}

export interface ProfileCounters {
  needles: number
  hay: number
  fireHay: number
  animalHay: number
  playSec: number
  coins: number
  crates: number
  animals: number
  charges: number
  stampedes: number
  monsterInterrupts: number
  rogueBestFloor?: number
  buffs: Record<string, number>
}

export type CounterKey = Exclude<keyof ProfileCounters, 'buffs'>

export interface ProfileData {
  v: 1
  counters: ProfileCounters
  best: Partial<Record<RecordModeId, ModeBest>>
  recent: RecentRun[]
  titles: Record<string, { at: number; seen: boolean }>
  equipped: string | null
  days: string[]
  flags: Record<string, boolean>
  clearedRuns: string[]
  migrated: boolean
}

export interface TitleDef {
  id: string
  cat: TitleCategory
  name: string
  desc: string
  rarity: TitleRarity
  /** Emoji medal icon shown on the title wall. */
  icon: string
  hidden?: boolean
  hint?: string
  /** [current, target]; unlocked when current >= target. */
  progress: (p: ProfileData) => [number, number]
  /** How to show progress numbers: count (default), straws (万/亿) or none (yes/no). */
  unit?: 'count' | 'straws' | 'none'
}

const cnt = (key: CounterKey, max: number) => (p: ProfileData): [number, number] => [p.counters[key] || 0, max]
const buff = (id: string, max: number) => (p: ProfileData): [number, number] => [p.counters.buffs[id] || 0, max]
const flag = (f: string) => (p: ProfileData): [number, number] => [p.flags[f] ? 1 : 0, 1]
const cleared = (mode: RecordModeId) => (p: ProfileData): [number, number] => [(p.best[mode]?.clears || 0) > 0 ? 1 : 0, 1]
const within = (mode: RecordModeId, sec: number) => (p: ProfileData): [number, number] => {
  const b = mode === 'endless' ? p.best[mode]?.bestMs : p.best[mode]?.bestNoAidMs
  return [b != null && b <= sec * 1000 ? 1 : 0, 1]
}
const scenesCleared = (p: ProfileData) => SIX_SCENES.filter(sc => RECORD_MODES.some(m => m.scene === sc && (p.best[m.id]?.clears || 0) > 0)).length
const modesCleared = (p: ProfileData) => RECORD_MODES.filter(m => (m.id === 'endless' ? (p.best.endless?.bestStages || 0) >= 7 : (p.best[m.id]?.clears || 0) > 0)).length
const ALL_BUFFS = ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07']

const unlockedExcept = (p: ProfileData, skip: string[]) => Object.keys(p.titles).filter(id => !skip.includes(id) && TITLE_IDS.has(id)).length

export const TITLE_DEFS: TitleDef[] = [
  // 寻针之路
  { id: 'N01', cat: 'needle', icon: '🎣', name: '初次捞针', desc: '第一次把金针放回展示台', rarity: 'common', progress: cnt('needles', 1) },
  { id: 'N02', cat: 'needle', icon: '🔄', name: '针来针往', desc: '累计放回金针 10 次', rarity: 'common', progress: cnt('needles', 10) },
  { id: 'N03', cat: 'needle', icon: '📌', name: '穿针引线', desc: '累计放回金针 30 次', rarity: 'rare', progress: cnt('needles', 30) },
  { id: 'N04', cat: 'needle', icon: '⚔️', name: '针锋相对', desc: '累计放回金针 100 次', rarity: 'epic', progress: cnt('needles', 100) },
  { id: 'N05', cat: 'needle', icon: '🔱', name: '定海神针', desc: '累计放回金针 300 次', rarity: 'legend', progress: cnt('needles', 300) },
  { id: 'N06', cat: 'needle', icon: '🎓', name: '谷仓毕业生', desc: '通关新手教程', rarity: 'common', progress: cleared('barn_test'), unit: 'none' },
  { id: 'N07', cat: 'needle', icon: '🗺️', name: '走遍草海', desc: '仓库、农村、脱离草场、稻草人围攻、分钟救灾、草垛成精了各通关一次', rarity: 'epic', progress: p => [scenesCleared(p), 6] },
  { id: 'N08', cat: 'needle', icon: '🏆', name: '满堂金针', desc: '全部模式通关一次（无尽挑战需七关全通）', rarity: 'legend', progress: p => [modesCleared(p), RECORD_MODES.length] },
  // 速度挑战
  { id: 'V01', cat: 'speed', icon: '⏱️', name: '三分钟上手', desc: '新手教程 3 分钟内通关', rarity: 'common', progress: within('barn_test', SPEED_TARGETS.tutorial), unit: 'none' },
  { id: 'V02', cat: 'speed', icon: '🏃', name: '谷仓快手', desc: '经典谷仓 45 分钟内通关（未用金币支援）', rarity: 'rare', progress: within('barn_main', SPEED_TARGETS.barnRare), unit: 'none' },
  { id: 'V03', cat: 'speed', icon: '⚡', name: '闪电捞针', desc: '经典谷仓 30 分钟内通关（未用金币支援）', rarity: 'legend', progress: within('barn_main', SPEED_TARGETS.barnLegend), unit: 'none' },
  { id: 'V04', cat: 'speed', icon: '💥', name: '爆爽速通', desc: '爆爽谷仓 3 分钟内通关（未用金币支援）', rarity: 'epic', progress: within('barn_boom', SPEED_TARGETS.barnBoom), unit: 'none' },
  { id: 'V05', cat: 'speed', icon: '🌬️', name: '风车追风者', desc: '农村经典 60 分钟内通关（未用金币支援）', rarity: 'rare', progress: within('farm_main', SPEED_TARGETS.farm), unit: 'none' },
  { id: 'V06', cat: 'speed', icon: '🌾', name: '抢收能手', desc: '农村爆爽 15 分钟内通关（未用金币支援）', rarity: 'epic', progress: within('farm_boom', SPEED_TARGETS.farmBoom), unit: 'none' },
  { id: 'V07', cat: 'speed', icon: '🏹', name: '归心似箭', desc: '拿到金针后 10 秒内放回展示台', rarity: 'rare', progress: flag('quick_return'), unit: 'none' },
  { id: 'V08', cat: 'speed', icon: '⏳', name: '分秒必争', desc: '无尽挑战七关总用时 25 分钟内', rarity: 'epic', progress: within('endless', SPEED_TARGETS.endlessFull), unit: 'none' },
  // 清草里程
  { id: 'H01', cat: 'hay', icon: '🌱', name: '拔草学徒', desc: '累计清除 1000 万根草', rarity: 'common', progress: cnt('hay', 1e7), unit: 'straws' },
  { id: 'H02', cat: 'hay', icon: '✂️', name: '除草工', desc: '累计清除 1 亿根草', rarity: 'common', progress: cnt('hay', 1e8), unit: 'straws' },
  { id: 'H03', cat: 'hay', icon: '🚜', name: '人形割草机', desc: '累计清除 10 亿根草', rarity: 'rare', progress: cnt('hay', 1e9), unit: 'straws' },
  { id: 'H04', cat: 'hay', icon: '🏗️', name: '草场推土机', desc: '累计清除 100 亿根草', rarity: 'epic', progress: cnt('hay', 1e10), unit: 'straws' },
  { id: 'H05', cat: 'hay', icon: '🌋', name: '千亿草海终结者', desc: '累计清除 1000 亿根草', rarity: 'legend', progress: cnt('hay', 1e11), unit: 'straws' },
  { id: 'H06', cat: 'hay', icon: '🏜️', name: '寸草不生', desc: '在谷仓、农村或草垛成精了把草清到 100% 再放回金针', rarity: 'rare', progress: flag('full_clear'), unit: 'none' },
  // 烈焰与技能
  { id: 'F01', cat: 'fire', icon: '✨', name: '星星之火', desc: '第一次用火烧掉干草', rarity: 'common', progress: flag('first_fire'), unit: 'none' },
  { id: 'F02', cat: 'fire', icon: '🔧', name: '喷灯匠人', desc: '在关卡中获得喷灯', rarity: 'common', progress: flag('own_T03'), unit: 'none' },
  { id: 'F03', cat: 'fire', icon: '🔥', name: '火焰喷射手', desc: '在关卡中获得火焰喷射器', rarity: 'rare', progress: flag('own_T04'), unit: 'none' },
  { id: 'F04', cat: 'fire', icon: '☄️', name: '焚烧大师', desc: '在关卡中获得焚烧器（付费道具赠送的不算）', rarity: 'epic', progress: flag('own_T05'), unit: 'none' },
  { id: 'F05', cat: 'fire', icon: '♊', name: '双倍麻烦制造者', desc: '获得「双倍麻烦」双持火焰喷射器', rarity: 'epic', progress: flag('own_F01'), unit: 'none' },
  { id: 'F06', cat: 'fire', icon: '🐉', name: '烈焰清道夫', desc: '用火累计烧掉 100 亿根草', rarity: 'epic', progress: cnt('fireHay', 1e10), unit: 'straws' },
  { id: 'F07', cat: 'fire', icon: '🐂', name: '冲锋陷阵', desc: '累计冲锋推草 100 次', rarity: 'common', progress: cnt('charges', 100) },
  { id: 'F08', cat: 'fire', icon: '🚀', name: '草上飞', desc: '获得喷气背包', rarity: 'rare', progress: flag('own_J02'), unit: 'none' },
  { id: 'F09', cat: 'fire', icon: '⚒️', name: '十八般武艺', desc: '单局把技能树全部点满（爆爽、脱离草场、新手教程除外）', rarity: 'legend', progress: flag('tree_max'), unit: 'none' },
  // 动物大炮
  { id: 'A01', cat: 'animal', icon: '🐭', name: '鼠来宝', desc: '第一次用大炮发射机械鼠', rarity: 'common', progress: flag('fired_A01'), unit: 'none' },
  { id: 'A02', cat: 'animal', icon: '🦆', name: '鸭力山大', desc: '第一次用大炮发射破坏鸭', rarity: 'common', progress: flag('fired_A02'), unit: 'none' },
  { id: 'A03', cat: 'animal', icon: '🐴', name: '马到成功', desc: '第一次用大炮发射饿饿马', rarity: 'common', progress: flag('fired_A03'), unit: 'none' },
  { id: 'A04', cat: 'animal', icon: '🦁', name: '动物园园长', desc: '累计发射动物 500 只', rarity: 'rare', progress: cnt('animals', 500) },
  { id: 'A05', cat: 'animal', icon: '🐄', name: '吃草大队长', desc: '动物累计啃掉 10 亿根草', rarity: 'epic', progress: cnt('animalHay', 1e9), unit: 'straws' },
  { id: 'A06', cat: 'animal', icon: '🐾', name: '兽潮指挥官', desc: '触发「兽群奔袭」累计 10 次', rarity: 'epic', progress: cnt('stampedes', 10) },
  { id: 'A07', cat: 'animal', icon: '🔬', name: '基因工程师', desc: '获得「基因工程」', rarity: 'rare', progress: flag('own_A08'), unit: 'none' },
  // 木箱与气泡
  { id: 'B01', cat: 'supply', icon: '📦', name: '开箱新手', desc: '累计砸开 10 个木箱', rarity: 'common', progress: cnt('crates', 10) },
  { id: 'B02', cat: 'supply', icon: '🔨', name: '拆箱狂魔', desc: '累计砸开 300 个木箱', rarity: 'epic', progress: cnt('crates', 300) },
  { id: 'B03', cat: 'supply', icon: '💰', name: '财源滚滚', desc: '拾取「双倍金币」累计 10 次', rarity: 'common', progress: buff('B02', 10) },
  { id: 'B04', cat: 'supply', icon: '📣', name: '鸭群总指挥', desc: '拾取「鸭群出动」累计 10 次', rarity: 'rare', progress: buff('B06', 10) },
  { id: 'B05', cat: 'supply', icon: '💣', name: '爆破专家', desc: '拾取「大炸弹」累计 10 次', rarity: 'rare', progress: buff('B05', 10) },
  { id: 'B06', cat: 'supply', icon: '🌈', name: '七彩收藏家', desc: '7 种气泡全部拾取过', rarity: 'epic', progress: p => [ALL_BUFFS.filter(b => (p.counters.buffs[b] || 0) > 0).length, ALL_BUFFS.length] },
  { id: 'B07', cat: 'supply', icon: '⌛', name: '时间管理大师', desc: '累计拾取 30 个时间沙漏', rarity: 'rare', progress: buff('B07', 30) },
  // 模式专精
  { id: 'M01', cat: 'mode', icon: '🚪', name: '带针越狱', desc: '通关脱离草场', rarity: 'rare', progress: cleared('escape_field'), unit: 'none' },
  { id: 'M02', cat: 'mode', icon: '💨', name: '火海速逃', desc: '脱离草场 15 分钟内撤离', rarity: 'epic', progress: within('escape_field', SPEED_TARGETS.escape), unit: 'none' },
  { id: 'M03', cat: 'mode', icon: '🎃', name: '稻草人克星', desc: '通关稻草人围攻（任一难度）', rarity: 'rare', progress: p => [(p.best.siege_classic?.clears || 0) + (p.best.siege_boom?.clears || 0) > 0 ? 1 : 0, 1], unit: 'none' },
  { id: 'M04', cat: 'mode', icon: '🏰', name: '铁壁守仓', desc: '稻草人围攻一局拦下全部 15 个稻草人', rarity: 'epic', progress: flag('siege_all'), unit: 'none' },
  { id: 'M05', cat: 'mode', icon: '🎆', name: '以火攻火', desc: '通关稻草人围攻·爆爽（火柴开局）', rarity: 'epic', progress: cleared('siege_boom'), unit: 'none' },
  { id: 'M06', cat: 'mode', icon: '🛠️', name: '抢修小能手', desc: '通关分钟救灾挑战', rarity: 'rare', progress: cleared('disaster_v1'), unit: 'none' },
  { id: 'M07', cat: 'mode', icon: '🌊', name: '力挽狂澜', desc: '分钟救灾 8 轮抢修零失误通关', rarity: 'legend', progress: flag('disaster_perfect'), unit: 'none' },
  { id: 'M08', cat: 'mode', icon: '👹', name: '降妖除草', desc: '通关「草垛成精了」', rarity: 'rare', progress: cleared('straw_monster'), unit: 'none' },
  { id: 'M09', cat: 'mode', icon: '✋', name: '断手专家', desc: '打断草垛怪回填累计 10 次', rarity: 'rare', progress: cnt('monsterInterrupts', 10) },
  { id: 'M10', cat: 'mode', icon: '🏇', name: '草垛驯服师', desc: '让草垛怪停止捣乱', rarity: 'epic', progress: flag('monster_stopped'), unit: 'none' },
  { id: 'M11', cat: 'mode', icon: '3️⃣', name: '连闯三关', desc: '无尽挑战闯过第 3 关', rarity: 'common', progress: p => [Math.min(3, p.best.endless?.bestStages || 0), 3] },
  { id: 'M12', cat: 'mode', icon: '7️⃣', name: '七进七出', desc: '无尽挑战七关全通', rarity: 'epic', progress: p => [Math.min(7, p.best.endless?.bestStages || 0), 7] },
  { id: 'M13', cat: 'mode', icon: '❤️', name: '一命通天', desc: '无尽挑战不复活七关全通', rarity: 'legend', progress: flag('endless_norevive'), unit: 'none' },
  // 金币
  { id: 'G01', cat: 'coin', icon: '💵', name: '第一桶金', desc: '单局赚到 1000 金币', rarity: 'common', progress: flag('run_coins_1000'), unit: 'none' },
  { id: 'G02', cat: 'coin', icon: '🏦', name: '金币满仓', desc: '累计赚到 10 万金币', rarity: 'rare', progress: cnt('coins', 1e5) },
  { id: 'G03', cat: 'coin', icon: '💎', name: '草堆里的富翁', desc: '累计赚到 100 万金币', rarity: 'epic', progress: cnt('coins', 1e6) },
  // 趣味与隐藏
  { id: 'X01', cat: 'fun', icon: '👀', name: '慧眼识针', desc: '谷仓、农村或围攻中草清不到 50% 就拿到金针', rarity: 'rare', progress: flag('eye50'), unit: 'none' },
  { id: 'X02', cat: 'fun', icon: '🍀', name: '天选之人', desc: '谷仓、农村或围攻中草清不到 20% 就拿到金针', rarity: 'legend', hidden: true, hint: '运气好到离谱的人才能拿到', progress: flag('eye20'), unit: 'none' },
  { id: 'X03', cat: 'fun', icon: '😱', name: '绝境拿针', desc: '无尽挑战倒计时最后 3 秒内拿到金针', rarity: 'rare', hidden: true, hint: '和倒计时赛跑，差一点就输了', progress: flag('clutch'), unit: 'none' },
  { id: 'X04', cat: 'fun', icon: '🌙', name: '夜猫子', desc: '凌晨 0–5 点通关', rarity: 'rare', hidden: true, hint: '月亮还没下班', progress: flag('night'), unit: 'none' },
  { id: 'X05', cat: 'fun', icon: '🐦', name: '早起的鸟儿', desc: '早上 5–7 点通关', rarity: 'rare', hidden: true, hint: '公鸡还没打鸣', progress: flag('dawn'), unit: 'none' },
  { id: 'X06', cat: 'fun', icon: '📅', name: '草场常客', desc: '累计 7 天来玩', rarity: 'rare', progress: p => [p.days.length, 7] },
  { id: 'X07', cat: 'fun', icon: '🏡', name: '草海老友', desc: '累计 30 天来玩', rarity: 'epic', progress: p => [p.days.length, 30] },
  { id: 'X08', cat: 'fun', icon: '🏅', name: '称号收藏家', desc: '解锁 30 个称号', rarity: 'epic', progress: p => [unlockedExcept(p, ['X08', 'X09']), 30] },
  { id: 'X09', cat: 'fun', icon: '👑', name: '大海捞针本针', desc: '解锁其余全部称号', rarity: 'legend', progress: p => [unlockedExcept(p, ['X09']), TITLE_COUNT_OTHERS] },
]

const TITLE_IDS = new Set(TITLE_DEFS.map(d => d.id))
const TITLE_COUNT_OTHERS = TITLE_DEFS.length - 1
export const TITLE_BY_ID: Record<string, TitleDef> = Object.fromEntries(TITLE_DEFS.map(d => [d.id, d]))

export const PROFILE_KEY = 'needle-haystack.v2.profile'
export const LEGACY_LEADERBOARD_KEY = 'needle-haystack.v2.leaderboard'
const MAX_RECENT = 20
const MAX_CLEARED_RUNS = 80
const MAX_DAYS = 500

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function emptyCounters(): ProfileCounters {
  return {
    needles: 0, hay: 0, fireHay: 0, animalHay: 0, playSec: 0, coins: 0, crates: 0,
    animals: 0, charges: 0, stampedes: 0, monsterInterrupts: 0, rogueBestFloor: 0, buffs: {},
  }
}

export function emptyProfile(): ProfileData {
  return {
    v: 1, counters: emptyCounters(), best: {}, recent: [], titles: {}, equipped: null,
    days: [], flags: {}, clearedRuns: [], migrated: false,
  }
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d)

function normalize(raw: any): ProfileData {
  const p = emptyProfile()
  if (!raw || typeof raw !== 'object') return p
  const c = raw.counters || {}
  for (const k of Object.keys(p.counters) as (keyof ProfileCounters)[]) {
    if (k === 'buffs') continue
    p.counters[k] = Math.max(0, num(c[k]))
  }
  if (c.buffs && typeof c.buffs === 'object') {
    for (const [k, v] of Object.entries(c.buffs)) p.counters.buffs[k] = Math.max(0, num(v))
  }
  if (raw.best && typeof raw.best === 'object') {
    for (const m of RECORD_MODES) {
      const b = raw.best[m.id]
      if (!b || typeof b !== 'object') continue
      p.best[m.id] = {
        clears: Math.max(0, num(b.clears)),
        bestMs: typeof b.bestMs === 'number' && isFinite(b.bestMs) && b.bestMs > 0 ? b.bestMs : null,
        ...(typeof b.bestNoAidMs === 'number' && isFinite(b.bestNoAidMs) && b.bestNoAidMs > 0 ? { bestNoAidMs: b.bestNoAidMs } : {}),
        lastAt: typeof b.lastAt === 'number' && isFinite(b.lastAt) ? b.lastAt : null,
        ...(b.bestStages !== undefined ? { bestStages: Math.min(7, Math.max(0, Math.floor(num(b.bestStages)))) } : {}),
        ...(typeof b.bestStageMs === 'number' && isFinite(b.bestStageMs) && b.bestStageMs > 0 ? { bestStageMs: b.bestStageMs } : {}),
        ...(typeof b.dailyBestKey === 'number' && isFinite(b.dailyBestKey) && b.dailyBestKey > 0 ? { dailyBestKey: Math.floor(b.dailyBestKey) } : {}),
        ...(typeof b.dailyBestMs === 'number' && isFinite(b.dailyBestMs) && b.dailyBestMs > 0 ? { dailyBestMs: b.dailyBestMs } : {}),
        ...(b.maxIntercept !== undefined ? { maxIntercept: num(b.maxIntercept) } : {}),
        ...(b.minFailures !== undefined ? { minFailures: typeof b.minFailures === 'number' ? b.minFailures : null } : {}),
        ...(b.maxInterrupts !== undefined ? { maxInterrupts: num(b.maxInterrupts) } : {}),
      }
    }
  }
  if (Array.isArray(raw.recent)) {
    p.recent = raw.recent
      .filter((r: any) => r && RECORD_MODES.some(m => m.id === r.mode) && typeof r.ms === 'number')
      .slice(0, MAX_RECENT)
      .map((r: any) => ({ mode: r.mode, ms: r.ms, at: num(r.at), pb: Boolean(r.pb), detail: String(r.detail || '') }))
  }
  if (raw.titles && typeof raw.titles === 'object') {
    for (const [id, t] of Object.entries<any>(raw.titles)) {
      if (TITLE_IDS.has(id) && t) p.titles[id] = { at: num(t.at), seen: Boolean(t.seen) }
    }
  }
  p.equipped = typeof raw.equipped === 'string' && p.titles[raw.equipped] ? raw.equipped : null
  if (Array.isArray(raw.days)) p.days = raw.days.filter((d: any) => typeof d === 'string').slice(-MAX_DAYS)
  if (raw.flags && typeof raw.flags === 'object') {
    for (const [k, v] of Object.entries(raw.flags)) if (v) p.flags[k] = true
  }
  if (Array.isArray(raw.clearedRuns)) p.clearedRuns = raw.clearedRuns.filter((r: any) => typeof r === 'string').slice(-MAX_CLEARED_RUNS)
  p.migrated = Boolean(raw.migrated)
  return p
}

export function dayKey(d: Date): string {
  const pad = (v: number) => (v < 10 ? '0' + v : String(v))
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export interface ClearInput {
  mode: RecordModeId
  runId: string
  ms: number
  at: number
  hour: number
  needle: boolean
  clearedPct: number
  quickReturnSec?: number | null
  intercepted?: number
  failures?: number | null
  interrupts?: number
  /** 金币支援 was used in this run (ad reward / ad-free card coins). */
  aided?: boolean
  /** 每日一针关卡所属的北京时间日期 YYYYMMDD（用于按关卡日期保存当日最快）。 */
  dailyDateKey?: number
}

export interface ClearOutcome {
  recorded: boolean
  mode: RecordModeId
  ms: number
  pb: boolean
  prevBestMs: number | null
  titles: string[]
}

export class ProfileStore {
  data: ProfileData
  dirty = false
  /** Bumps on every mutation so callers can skip title checks when nothing changed. */
  version = 0
  private checkedVersion = -1

  constructor(private readonly storage: StorageLike | null) {
    this.data = this.load()
  }

  load(): ProfileData {
    try {
      const raw = this.storage?.getItem(PROFILE_KEY)
      return raw ? normalize(JSON.parse(raw)) : emptyProfile()
    } catch {
      return emptyProfile()
    }
  }

  save(): boolean {
    if (!this.storage) return false
    try {
      this.storage.setItem(PROFILE_KEY, JSON.stringify(this.data))
      this.dirty = false
      return true
    } catch {
      return false
    }
  }

  private touch() {
    this.dirty = true
    this.version++
  }

  add(key: CounterKey, n: number) {
    if (!(n > 0) || !isFinite(n)) return
    this.data.counters[key] += n
    this.touch()
  }

  addBuff(id: string) {
    this.data.counters.buffs[id] = (this.data.counters.buffs[id] || 0) + 1
    this.touch()
  }

  flag(name: string): boolean {
    if (this.data.flags[name]) return false
    this.data.flags[name] = true
    this.touch()
    return true
  }

  markDay(d = new Date()) {
    const k = dayKey(d)
    if (this.data.days.includes(k)) return
    this.data.days.push(k)
    if (this.data.days.length > MAX_DAYS) this.data.days.splice(0, this.data.days.length - MAX_DAYS)
    this.touch()
  }

  private ensureBest(mode: RecordModeId): ModeBest {
    let b = this.data.best[mode]
    if (!b) {
      b = { clears: 0, bestMs: null, lastAt: null }
      this.data.best[mode] = b
    }
    return b
  }

  private pushRecent(r: RecentRun) {
    this.data.recent.unshift(r)
    if (this.data.recent.length > MAX_RECENT) this.data.recent.length = MAX_RECENT
  }

  private rememberRun(key: string): boolean {
    if (this.data.clearedRuns.includes(key)) return false
    this.data.clearedRuns.push(key)
    if (this.data.clearedRuns.length > MAX_CLEARED_RUNS) this.data.clearedRuns.splice(0, this.data.clearedRuns.length - MAX_CLEARED_RUNS)
    return true
  }

  /** One finished (won) level. The same run is only counted once, even if its cleared save is reopened. */
  recordClear(c: ClearInput): ClearOutcome {
    if (c.mode === 'endless' || !(c.ms >= 0) || !isFinite(c.ms) || !this.rememberRun(c.runId)) {
      return { recorded: false, mode: c.mode, ms: c.ms, pb: false, prevBestMs: this.data.best[c.mode]?.bestMs ?? null, titles: [] }
    }
    const b = this.ensureBest(c.mode)
    const prevBestMs = b.bestMs
    const pb = c.ms > 0 && (prevBestMs === null || c.ms < prevBestMs)
    b.clears += 1
    b.lastAt = c.at
    if (pb) b.bestMs = c.ms
    if (c.mode === 'daily_challenge' && isFinite(c.ms) && c.ms > 0) {
      const dk = typeof c.dailyDateKey === 'number' && isFinite(c.dailyDateKey) && c.dailyDateKey > 0
        ? Math.floor(c.dailyDateKey)
        : dailyDateKey(c.at)
      const prevDk = typeof b.dailyBestKey === 'number' ? b.dailyBestKey : 0
      if (dk > prevDk) {
        b.dailyBestKey = dk
        b.dailyBestMs = c.ms
      } else if (dk === prevDk && (!(typeof b.dailyBestMs === 'number' && b.dailyBestMs > 0) || c.ms < b.dailyBestMs)) {
        b.dailyBestMs = c.ms
      }
    }
    if (!c.aided && c.ms > 0 && (b.bestNoAidMs == null || c.ms < b.bestNoAidMs)) b.bestNoAidMs = c.ms
    if (c.intercepted !== undefined) b.maxIntercept = Math.max(b.maxIntercept || 0, c.intercepted)
    if (c.failures !== undefined && c.failures !== null) b.minFailures = b.minFailures == null ? c.failures : Math.min(b.minFailures, c.failures)
    if (c.interrupts !== undefined) b.maxInterrupts = Math.max(b.maxInterrupts || 0, c.interrupts)

    if (c.needle) this.data.counters.needles += 1
    if (c.clearedPct >= 99.995 && FULL_CLEAR_LEVELS.has(c.mode) && c.needle) this.data.flags.full_clear = true
    if (c.quickReturnSec != null && c.quickReturnSec >= 0 && c.quickReturnSec <= SPEED_TARGETS.quickReturn) this.data.flags.quick_return = true
    if (c.hour >= 0 && c.hour < 5) this.data.flags.night = true
    else if (c.hour >= 5 && c.hour < 7) this.data.flags.dawn = true
    if ((c.intercepted || 0) >= 15) this.data.flags.siege_all = true
    if (c.mode === 'disaster_v1' && c.failures === 0) this.data.flags.disaster_perfect = true

    let detail = `清草 ${Math.min(100, c.clearedPct).toFixed(1)}%`
    if (c.intercepted !== undefined) detail = `拦截 ${c.intercepted} 只`
    else if (c.failures !== undefined && c.failures !== null) detail = c.failures ? `超时 ${c.failures} 轮` : '零失误'
    else if (c.interrupts !== undefined) detail = `打断 ${c.interrupts} 次`
    else if (c.mode === 'escape_field') detail = c.needle ? '携针撤离' : '成功撤离'
    this.pushRecent({ mode: c.mode, ms: c.ms, at: c.at, pb, detail })
    this.touch()
    return { recorded: true, mode: c.mode, ms: c.ms, pb, prevBestMs, titles: this.checkTitles(c.at) }
  }

  /** Each endless / rogue floor returns a needle. */
  recordNeedle() {
    this.data.counters.needles += 1
    this.touch()
  }

  /** Tracks highest cleared floor in 无尽海草塔. */
  recordRogueFloor(clearedFloor: number) {
    const prev = this.data.counters.rogueBestFloor || 0
    if (clearedFloor > prev) {
      this.data.counters.rogueBestFloor = clearedFloor
      this.touch()
      return true
    }
    return false
  }

  /** Endless run result; recorded once per (run, stage count). */
  recordEndless(runId: string, stages: number, ms: number, revived: boolean, ranked: boolean, at = Date.now()): ClearOutcome {
    const prevFull = this.data.best.endless?.bestMs ?? null
    const validStages = typeof stages === 'number' && Number.isFinite(stages) && Number.isInteger(stages) && stages >= 1 && stages <= 7
    const validMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0
    if (!ranked || !validStages || !validMs || !this.rememberRun(`${runId}:${stages}`)) {
      return { recorded: false, mode: 'endless', ms, pb: false, prevBestMs: prevFull, titles: [] }
    }
    const safeAt = typeof at === 'number' && Number.isFinite(at) ? at : Date.now()
    const b = this.ensureBest('endless')
    const prevStages = b.bestStages || 0
    let pb = stages > prevStages
    if (stages > prevStages) {
      b.bestStages = stages
      b.bestStageMs = ms
    } else if (stages === prevStages && (!(typeof b.bestStageMs === 'number' && b.bestStageMs > 0) || ms < b.bestStageMs)) {
      b.bestStageMs = ms
      pb = true
    }
    b.lastAt = safeAt
    if (stages >= 7) {
      b.clears += 1
      if (b.bestMs === null || ms < b.bestMs) {
        pb = true
        b.bestMs = ms
      }
      if (!revived) this.data.flags.endless_norevive = true
    }
    this.pushRecent({ mode: 'endless', ms, at: safeAt, pb, detail: stages >= 7 ? (revived ? '七关全通' : '七关全通 · 未复活') : `闯过 ${stages} 关` })
    this.touch()
    return { recorded: true, mode: 'endless', ms, pb, prevBestMs: prevFull, titles: this.checkTitles(safeAt) }
  }

  titleProgress(def: TitleDef): [number, number] {
    try {
      const [c, m] = def.progress(this.data)
      return [Math.max(0, num(c)), Math.max(1, num(m, 1))]
    } catch {
      return [0, 1]
    }
  }

  isUnlocked(id: string): boolean {
    return Boolean(this.data.titles[id])
  }

  /** Unlocks every satisfied title; returns the new ones (meta titles included). */
  checkTitles(now = Date.now()): string[] {
    const out: string[] = []
    for (let pass = 0; pass < 3; pass++) {
      let changed = false
      for (const d of TITLE_DEFS) {
        if (this.data.titles[d.id]) continue
        const [c, m] = this.titleProgress(d)
        if (c >= m) {
          this.data.titles[d.id] = { at: now, seen: false }
          out.push(d.id)
          changed = true
        }
      }
      if (!changed) break
    }
    if (out.length) this.touch()
    this.checkedVersion = this.version
    return out
  }

  /** Cheap per-frame variant: only re-evaluates after a mutation. */
  checkTitlesIfChanged(now = Date.now()): string[] {
    if (this.version === this.checkedVersion) return []
    return this.checkTitles(now)
  }

  unlockedCount(): number {
    return Object.keys(this.data.titles).length
  }

  unseenCount(): number {
    let n = 0
    for (const t of Object.values(this.data.titles)) if (!t.seen) n++
    return n
  }

  markSeen(ids?: string[]) {
    let changed = false
    for (const [id, t] of Object.entries(this.data.titles)) {
      if (!t.seen && (!ids || ids.includes(id))) {
        t.seen = true
        changed = true
      }
    }
    if (changed) this.touch()
  }

  equip(id: string | null): boolean {
    if (id !== null && !this.data.titles[id]) return false
    if (this.data.equipped === id) return true
    this.data.equipped = id
    this.touch()
    return true
  }

  equippedTitle(): TitleDef | null {
    return this.data.equipped ? TITLE_BY_ID[this.data.equipped] || null : null
  }

  /**
   * One-time import of the old local leaderboard (top 10 per board) and of already-cleared level saves,
   * so existing players keep their bests and get the titles those records prove.
   */
  migrate(legacyLeaderboard: any, saves: Record<string, any>, now = Date.now()): string[] {
    if (this.data.migrated) return []
    this.data.migrated = true
    const lb = legacyLeaderboard && typeof legacyLeaderboard === 'object' ? legacyLeaderboard : {}
    const timeBoards: [string, RecordModeId][] = [['classic', 'barn_main'], ['siege_classic', 'siege_classic'], ['siege_boom', 'siege_boom']]
    for (const [key, mode] of timeBoards) {
      const list = (Array.isArray(lb[key]) ? lb[key] : []).filter((e: any) => e && typeof e.ms === 'number' && e.ms > 0)
      if (!list.length) continue
      const b = this.ensureBest(mode)
      b.clears = Math.max(b.clears, list.length)
      const fastest = Math.min(...list.map((e: any) => e.ms))
      if (b.bestMs === null || fastest < b.bestMs) b.bestMs = fastest
      this.data.counters.needles += list.length
    }
    const endless = (Array.isArray(lb.endless) ? lb.endless : []).filter((e: any) => e && typeof e.stages === 'number' && e.stages > 0)
    if (endless.length) {
      const b = this.ensureBest('endless')
      const topStages = Math.max(b.bestStages || 0, ...endless.map((e: any) => Math.min(7, Math.floor(e.stages))))
      b.bestStages = topStages
      const sameTop = endless.filter((e: any) => Math.min(7, Math.floor(e.stages)) === topStages && typeof e.ms === 'number' && isFinite(e.ms) && e.ms > 0)
      if (sameTop.length) {
        const fastestTop = Math.min(...sameTop.map((e: any) => e.ms))
        if (!(typeof b.bestStageMs === 'number' && b.bestStageMs > 0) || fastestTop < b.bestStageMs) b.bestStageMs = fastestTop
      }
      const full = endless.filter((e: any) => e.stages >= 7 && typeof e.ms === 'number' && isFinite(e.ms) && e.ms > 0)
      if (full.length) {
        b.clears = Math.max(b.clears, full.length)
        const fastest = Math.min(...full.map((e: any) => e.ms))
        if (b.bestMs === null || fastest < b.bestMs) b.bestMs = fastest
      }
      for (const e of endless) this.data.counters.needles += Math.min(7, e.stages)
    }
    for (const m of RECORD_MODES) {
      if (m.id === 'endless') continue
      const snap = saves?.[m.id]
      const suc = snap?.stats?.success
      if (!suc || !(snap.needle?.state === 'placed' || snap.state === 'result')) continue
      const sec = m.scene === 'siege' ? num(suc.searchTime, num(suc.playTime)) : num(suc.playTime)
      if (!(sec > 0)) continue
      const b = this.ensureBest(m.id)
      if (b.clears === 0) {
        b.clears = 1
        this.data.counters.needles += 1
      }
      const ms = Math.round(sec * 1000)
      if (b.bestMs === null || ms < b.bestMs) b.bestMs = ms
      // Old leaderboard rows cannot tell whether 金币支援 was used; level saves can.
      if (!((snap.chestBonus?.count || 0) > 0) && (b.bestNoAidMs == null || ms < b.bestNoAidMs)) b.bestNoAidMs = ms
      if (typeof snap.runId === 'string') this.rememberRun(snap.runId)
    }
    this.touch()
    return this.checkTitles(now)
  }
}

export function treeMaxed(eco: Economy): boolean {
  for (const n of SKILL_TREE.nodes) {
    if (n.scene) continue
    if (eco.level(n.id) < (n.levels || 1)) return false
  }
  return true
}

/**
 * Feeds one GameSession's progress into the profile. Stats are saved with the run, so the tracker
 * keeps a baseline per session object and only adds what grew since (no double counting on restore).
 */
export class RunTracker {
  private run: GameSession | null = null
  private base = { removed: 0, fire: 0, animal: 0, fired: 0, crates: 0, play: 0, earned: 0 }
  private owned = new Set<string>()
  /** Monster interrupts in the current session (for the per-run best). */
  interrupts = 0

  constructor(private readonly profile: ProfileStore) {}

  private attach(run: GameSession | null) {
    this.run = run
    this.interrupts = 0
    this.owned.clear()
    if (!run) return
    const s = run.stats
    this.base = {
      removed: s.removedTicks, fire: s.fireTicks || 0, animal: s.animalTicks || 0, fired: s.animalsFired,
      crates: s.cratesOpened, play: run.playTime, earned: run.eco.earned,
    }
    for (const id of TRACKED_SKILLS) if (run.eco.level(id) > 0) this.owned.add(id)
  }

  /** Call every frame with the active session (or null). Returns newly unlocked title ids. */
  tick(run: GameSession | null, now = Date.now()): string[] {
    if (run !== this.run) this.attach(run)
    if (!run) return this.profile.checkTitlesIfChanged(now)
    const p = this.profile, s = run.stats, b = this.base
    const per = HAY_CFG.strawPerTick
    const removed = s.removedTicks - b.removed
    if (removed > 0) p.add('hay', removed * per)
    const fire = (s.fireTicks || 0) - b.fire
    if (fire > 0) {
      p.add('fireHay', fire * per)
      p.flag('first_fire')
    }
    const animal = (s.animalTicks || 0) - b.animal
    if (animal > 0) p.add('animalHay', animal * per)
    const fired = s.animalsFired - b.fired
    if (fired > 0) p.add('animals', fired)
    const crates = s.cratesOpened - b.crates
    if (crates > 0) p.add('crates', crates)
    const play = run.playTime - b.play
    if (play > 0) p.add('playSec', play)
    const earned = run.eco.earned - b.earned
    if (earned > 0) p.add('coins', earned)
    this.base = {
      removed: s.removedTicks, fire: s.fireTicks || 0, animal: s.animalTicks || 0, fired: s.animalsFired,
      crates: s.cratesOpened, play: run.playTime, earned: run.eco.earned,
    }

    for (const id of TRACKED_SKILLS) {
      if (this.owned.has(id) || run.eco.level(id) <= 0) continue
      this.owned.add(id)
      // The paid 超载蓝焰 grants the incinerator; that never counts as earning it.
      if (id === 'T05' && (run.mechaTempGrant || run.isMechaActive())) continue
      p.flag('own_' + id)
    }
    if (!p.data.flags.tree_max && !run.boom && !run.escape && !run.level.tutorial && treeMaxed(run.eco)) p.flag('tree_max')
    if (run.eco.earned >= 1000) p.flag('run_coins_1000')
    return p.checkTitlesIfChanged(now)
  }

  /** Call with the events popped from the session this frame. */
  onEvents(run: GameSession, events: any[]) {
    const p = this.profile
    for (const ev of events) {
      switch (ev?.type) {
        case 'BuffPicked':
          if (typeof ev.id === 'string') p.addBuff(ev.id)
          break
        case 'CannonFired':
          if (ev.item) break
          if (ev.stampede) p.add('stampedes', 1)
          if (typeof ev.best === 'string') p.flag('fired_' + ev.best)
          break
        case 'ChargeStart':
          p.add('charges', 1)
          break
        case 'MonsterInterrupted':
          p.add('monsterInterrupts', 1)
          this.interrupts++
          break
        case 'MonsterStopped':
          p.flag('monster_stopped')
          break
        case 'NeedleStateChanged':
          if (ev.to !== 'picked') break
          if (EYE_LEVELS.has(run.levelId)) {
            const pct = run.clearedPercent()
            if (pct < 50) p.flag('eye50')
            if (pct < 20) p.flag('eye20')
          }
          if (/^E0\d$/.test(run.levelId) && run.countdown && !run.countdown.unlimited && run.countdown.left / LOGIC_HZ <= 3) {
            p.flag('clutch')
          }
          break
      }
    }
  }
}

/** 1.2 万 / 3.4 亿 style for straw counts. */
export function formatStraws(n: number): string {
  const v = Math.max(0, n)
  const trim = (x: number) => (x >= 100 ? Math.floor(x).toString() : x.toFixed(1).replace(/\.0$/, ''))
  if (v >= 1e8) return trim(v / 1e8) + ' 亿'
  if (v >= 1e4) return trim(v / 1e4) + ' 万'
  return String(Math.floor(v))
}

export function formatPlaySec(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  if (s >= 3600) return (s / 3600).toFixed(1).replace(/\.0$/, '') + ' 小时'
  if (s >= 60) return Math.floor(s / 60) + ' 分钟'
  return s + ' 秒'
}
