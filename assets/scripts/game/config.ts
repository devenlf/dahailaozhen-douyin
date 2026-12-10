import { BARN_BOXES, GRAND_BARN_BOXES, type Aabb6 } from '../data/collisions'
import { TAPTAP_RULES } from '../platform'

export type { Aabb6 }
export type Point3 = [number, number, number]

export interface GridLayout {
  nx: number
  ny: number
  nz: number
  x0: number
  y0: number
  z0: number
}

export const HAY_CFG = {
  cellSize: 0.25,
  chunkCells: 16,
  densityMax: 16,
  strawPerTick: 625,
  isoLevel: 2.0,
  solidMin: 2,
  grid: { nx: 176, ny: 32, nz: 120, x0: -22.0, y0: 0.0, z0: -15.0 } as GridLayout,
}

export const LOGIC_HZ = 20
export const STEP_SEC = 1 / LOGIC_HZ
export const MAX_FRAME_DT = 0.25
export const AUTOSAVE_SEC = 10

export const PLAYER_CFG = {
  walk: 4.0,
  sprint: 6.0,
  jumpApex: 1.1,
  gravity: 20.0,
  radius: 0.30,
  height: 1.75,
  eye: 1.65,
  stepUp: 0.30,
  fovDefault: 96,
  pitchLimit: 85,
  stuckSec: 5,
}

export const VIEW_MODEL_SCALE = 0.5
export const CAMERA_CFG = {
  pullback: 1.5,
  min: 0,
  max: 5.0,
  step: 0.05,
  clearance: 0.2,
  extendSpeed: 2.0,
}

export const STAND_CFG = {
  x: -18.4,
  z: 1.6,
  yaw: 0,
  topY: 0.99,
  // A-23：抖音版照 TapTap game/needlestand.lua:6-9
  size: (TAPTAP_RULES ? [0.36, 1.0, 0.42] : [0.36, 0.99, 0.40]) as [number, number, number],
  nearR: TAPTAP_RULES ? 1.4 : 1.75,
  placeRange: TAPTAP_RULES ? 2.4 : 2.6,
}

export const NEEDLE_CFG = {
  revealRadius: 0.25,
  revealThreshold: 0.10,
  pickupRange: 2.5,
  lengthM: 0.15,
  pickRadiusMin: 0.06,
}

export interface ToolBaseDef {
  id: string
  name: string
  rateUPerSec: number
  radiusM: number
  rangeM: number
  cadence: number | null
  fire: boolean
  wind?: boolean
  magnetR?: number
  icon: string
  /** 只能看视频领取的广告武器（T07），不进金币商店（LUA/game/economy.lua:29-34）。 */
  adOnly?: boolean
}

export const TOOLS: ToolBaseDef[] = [
  { id: 'T00', name: '徒手', rateUPerSec: 2, radiusM: 0.18, rangeM: 2.2, cadence: 0.25, fire: false, icon: 'icon_hand.png' },
  { id: 'T01', name: '火柴', rateUPerSec: 6, radiusM: 0.28, rangeM: 2.4, cadence: 0.20, fire: true, icon: 'icon_match.png' },
  { id: 'T02', name: '打火机', rateUPerSec: 18, radiusM: 0.42, rangeM: 3.0, cadence: null, fire: true, icon: 'icon_lighter.png' },
  { id: 'T03', name: '喷灯', rateUPerSec: 45, radiusM: 0.65, rangeM: 4.0, cadence: null, fire: true, icon: 'icon_blowtorch.png' },
  { id: 'T04', name: '火焰喷射器', rateUPerSec: 100, radiusM: 1.00, rangeM: 5.5, cadence: null, fire: true, icon: 'icon_flamethrower.png' },
  { id: 'T05', name: '焚烧器', rateUPerSec: 180, radiusM: 1.35, rangeM: 6.5, cadence: null, fire: true, icon: 'icon_incinerator.png' },
  { id: 'T06', name: '飓风吸草器', rateUPerSec: 145, radiusM: 1.55, rangeM: 7.0, cadence: null, fire: false, wind: true, magnetR: 9.0, icon: 'icon_vacuum.png' },
  // 抖音版（TAPTAP_RULES）：独立工具 T07 超载蓝焰（LUA/game/config.lua:339），吃 F02 加成，画面复用蓝焰焚烧器皮肤。
  ...(TAPTAP_RULES
    ? [{ id: 'T07', name: '超载蓝焰', rateUPerSec: 216, radiusM: 1.55, rangeM: 7.15, cadence: null, fire: true, adOnly: true, icon: 'icon_incinerator_blue.png' }]
    : []),
]
export const TOOL_SWITCH_SEC = 0.2

export interface LootConfig {
  baseIntervalU: number
  baseAmount: number
  earlyBaseGroups: number
  earlyBaseAmount: number
  newbie: { id: string; atU: number; amount: number }[]
  extraEnabled: boolean
  extraIntervalU: number
  extraChance: number
  extraAmount: number
  magnetRadius: number
  autoCollectSec: number
  autoCollectFarM: number
  maxGroups: number
}

export const LOOT_CFG: LootConfig = {
  baseIntervalU: 250,
  baseAmount: 4,
  earlyBaseGroups: 4,
  earlyBaseAmount: 5,
  newbie: [
    { id: 'N1', atU: 20, amount: 1 },
    { id: 'N2', atU: 60, amount: 1 },
    { id: 'N3', atU: 100, amount: 2 },
    { id: 'N4', atU: 160, amount: 4 },
  ],
  extraEnabled: true,
  extraIntervalU: 1000,
  extraChance: 0.20,
  extraAmount: 20,
  magnetRadius: 1.8,
  autoCollectSec: 20,
  autoCollectFarM: 6.0,
  maxGroups: 40,
}

export const CHEST_BONUS_TIERS = [
  { amount: 10, clearPercent: 0 },
  { amount: 20, clearPercent: 1 },
  { amount: 50, clearPercent: 5 },
  { amount: 100, clearPercent: 10 },
  { amount: 200, clearPercent: 16 },
]

export const BOOM_CFG = {
  startTools: ['T01'],
  coinMul: 2,
  firepower: { duration: 30, cooldown: 120, buffs: ['B01', 'B03'] },
  steps: [
    {
      id: 'flame', name: '火焰喷射器', desc: '直接升级到火焰喷射器，打火机、喷灯一起送',
      tools: ['T02', 'T03', 'T04'], equip: 'T04',
      placement: '爆爽补给·火焰喷射器', milestone: '爆爽补给1·火焰喷射器',
    },
    {
      id: 'coins', name: '金币全程翻倍', desc: '本局清草掉的金币、箱子里的金币都翻倍',
      tools: [] as string[], equip: '',
      placement: '爆爽补给·金币翻倍', milestone: '爆爽补给2·金币翻倍',
    },
    {
      id: 'all', name: '解锁全部技能', desc: '技能树全部满级：焚烧器、动物大炮、冲锋、喷气背包、金属探测器……',
      tools: [] as string[], equip: 'T05',
      placement: '爆爽补给·全部技能', milestone: '爆爽补给3·全部技能',
    },
  ],
}

// ---------------- Skill Tree ----------------
export interface SkillGroup {
  id: string
  name: string
  x: number
  y: number
  w: number
  scene?: string
}

export interface SkillNode {
  id: string
  group: string
  scene?: string
  name: string
  icon: string
  imgIcon?: string
  kind: 'tool' | 'hand' | 'animal' | 'upgrade' | 'ability'
  chain?: string
  free?: boolean
  prereq?: string | null
  levels?: number
  cost?: number | number[]
  x: number
  y: number
  desc: string
  effect: string
}

export interface BuffDef {
  id: string
  name: string
  icon: string
  sec?: number
  warrantySecPerLv?: number
  maxSec?: number
  need?: string
  instant?: boolean
  endless?: boolean
  model: 'fan_nozzle' | 'coins' | 'dual' | 'rat' | 'bomb' | 'duck' | 'hourglass'
  desc: string
}

export const SKILL_TREE = {
  cardW: 150,
  cardH: 60,
  canvasW: 1110,
  // A-28：抖音版技能树画布照 TapTap game/skilltree.lua:9、:18、:99-109，data/siege.lua:17-20
  canvasH: TAPTAP_RULES ? 925 : 1020,
  groups: [
    { id: 'charge', name: '冲锋', x: 0, y: 0, w: 482 },
    { id: 'crate', name: '箱子', x: 726, y: 0, w: 384 },
    { id: 'fire', name: '火焰升级', x: 0, y: 300, w: 340 },
    { id: 'animal', name: '动物大炮', x: 376, y: 300, w: 340 },
    { id: 'ability', name: '能力', x: 752, y: 300, w: 358 },
    { id: 'siege', name: '围攻专属 · 仅本局', x: 752, y: TAPTAP_RULES ? 600 : 656, w: 358, scene: 'siege' },
    { id: 'wind', name: TAPTAP_RULES ? '暴风科技' : '暴风吸草', x: 0, y: 812, w: TAPTAP_RULES ? 520 : 340 },
  ] as SkillGroup[],
  nodes: [
    { id: 'H00', group: 'pickup', name: '单根拾取', icon: '✋', imgIcon: 'icon_hand.png', kind: 'hand', chain: 'hand', free: true, x: 529, y: 0, desc: '一根一根地拔。按住清理键会自动重复。', effect: '徒手 2 U/s' },
    { id: 'H01', group: 'pickup', name: '一拾五根', icon: '🖐', imgIcon: 'icon_hand.png', kind: 'hand', chain: 'hand', prereq: 'H00', cost: 4, x: 529, y: 76, desc: '一把抓五根，徒手清草快一倍，范围也更大。', effect: '徒手速度 ×2，范围 +33%' },
    { id: 'H02', group: 'pickup', name: '长按拔草', icon: '👐', imgIcon: 'icon_hand.png', kind: 'hand', chain: 'hand', prereq: 'H01', cost: 10, x: 529, y: 152, desc: '手速拉满：按住就连续狂拔，动作快一倍。', effect: '徒手再快 50%，挥动间隔减半' },

    { id: 'C01', group: 'charge', name: '冲锋', icon: '🏃', imgIcon: 'ui_dash.png', kind: 'ability', prereq: null, cost: 40, x: 166, y: 40, desc: '按住 Shift（手机把摇杆推到底）冲刺，消耗体力。', effect: '冲锋 7 m/s，体力 3 秒' },
    { id: 'C02', group: 'charge', name: '心肺强化', icon: '🫁', kind: 'upgrade', prereq: 'C01', levels: 3, cost: [20, 30, 40], x: 0, y: 128, desc: '跑得更久，喘得更少。', effect: '每级体力 +1.5 秒，恢复 +15%' },
    { id: 'C03', group: 'charge', name: '肾上腺素', icon: '💉', kind: 'upgrade', prereq: 'C01', levels: 5, cost: [15, 20, 25, 30, 35], x: 166, y: 128, desc: '心跳加速，越冲越快。', effect: '每级冲锋速度 +0.5 m/s' },
    { id: 'C04', group: 'charge', name: '强力冲锋', icon: '🐂', kind: 'upgrade', prereq: 'C01', cost: 130, x: 332, y: 128, desc: '人形推土机：冲锋时直接撞穿草堆，草屑漫天。', effect: '冲锋时推开身前的草，约 90 U/s' },

    { id: 'X01', group: 'crate', name: '延长保修', icon: '📦', imgIcon: 'icon_crate.png', kind: 'upgrade', prereq: null, levels: 5, cost: [25, 35, 50, 65, 80], x: 843, y: 40, desc: '箱子强化持续更久。鼠鼠狂欢（无限大炮）从 5 秒升至 15 秒。', effect: '每级无限大炮 +2 秒，其他强化 +25%' },
    { id: 'X02', group: 'crate', name: '好事成双', icon: '🎁', imgIcon: 'icon_crate.png', kind: 'upgrade', prereq: 'X01', cost: 100, x: 726, y: 128, desc: '使箱子额外提供一份奖励。', effect: '箱子金币翻倍，再多开一个强化' },

    { id: 'T01', group: 'fire', name: '火柴', icon: '🔥', imgIcon: 'icon_match.png', kind: 'tool', chain: 'fire', prereq: null, cost: 8, x: 96, y: 340, desc: '第一次火焰跃迁：一点就着。', effect: '6 U/s，烧出焦边' },
    { id: 'T02', group: 'fire', name: '打火机', icon: '🔥', imgIcon: 'icon_lighter.png', kind: 'tool', chain: 'fire', prereq: 'T01', cost: 25, x: 96, y: 416, desc: '按住连续喷火，坑更圆更深。', effect: '18 U/s，连续喷火' },
    { id: 'T03', group: 'fire', name: '喷灯', icon: '🔥', imgIcon: 'icon_blowtorch.png', kind: 'tool', chain: 'fire', prereq: 'T02', cost: 80, x: 96, y: 492, desc: '够得更远，能从侧面打穿草丘。', effect: '45 U/s，射程 4 m' },
    { id: 'T04', group: 'fire', name: '火焰喷射器', icon: '🔥', imgIcon: 'icon_flamethrower.png', kind: 'tool', chain: 'fire', prereq: 'T03', cost: 180, x: 96, y: 568, desc: '大面积连续清理，箱子和地面一片片露出来。', effect: '100 U/s，射程 5.5 m' },
    { id: 'T05', group: 'fire', name: '焚烧器', icon: '☄', imgIcon: 'icon_incinerator.png', kind: 'tool', chain: 'fire', prereq: 'T04', cost: 320, x: 96, y: 644, desc: '工业级火龙。这东西……有点吓人。', effect: '180 U/s，射程 6.5 m' },
    { id: 'F01', group: 'fire', name: '双倍麻烦', icon: '🔱', kind: 'upgrade', prereq: 'T05', cost: 180, x: 0, y: 732, desc: '左手再拎一把：两道火同时喷（打火机以上生效）。', effect: '第二道火焰，清理量 ×2' },
    { id: 'F02', group: 'fire', name: '烈焰强化', icon: '💥', kind: 'upgrade', prereq: 'T05', levels: 5, cost: [40, 60, 80, 105, 130], x: 190, y: 732, desc: '火力等级 +1。对所有火焰工具生效。', effect: '每级速度 +12%、范围 +8%、射程 +0.5 m' },

    { id: 'A01', group: 'animal', name: '机械鼠', icon: '🐭', imgIcon: 'icon_mech_mouse.png', kind: 'animal', chain: 'animal', prereq: 'T02', cost: 45, x: 471, y: 340, desc: '解锁动物大炮。发条老鼠落地就啃草，啃饱了就炸。', effect: '啃草 8 秒后爆炸，充能 3 发' },
    { id: 'A02', group: 'animal', name: '破坏鸭', icon: '🦆', kind: 'animal', chain: 'animal', prereq: 'A01', cost: 75, x: 471, y: 416, desc: '一头扎进草堆里潜泳，边游边吃，最后嘎地一声炸开。', effect: '在草里游动开路，爆炸更大' },
    { id: 'A03', group: 'animal', name: '饿饿马', icon: '🐴', kind: 'animal', chain: 'animal', prereq: 'A02', cost: 130, x: 471, y: 492, desc: '砸地落下，一路狂奔狂吃，最后打个惊天大饱嗝。', effect: '直线犁出一条沟，饱嗝冲击波' },
    { id: 'A04', group: 'animal', name: '退后！', icon: '💣', imgIcon: 'icon_bomb.png', kind: 'upgrade', prereq: 'A03', levels: 2, cost: [35, 65], x: 376, y: 580, desc: '动物爆炸前大喊「退后！」，炸得更狠。', effect: '每级爆炸量 +50%、半径 +20%' },
    { id: 'A05', group: 'animal', name: '多重发射', icon: '🎯', kind: 'upgrade', prereq: 'A03', levels: 4, cost: [30, 40, 55, 75], x: 566, y: 580, desc: '一炮多发，混着打出你拥有的各种动物。', effect: '每级每发多 1 只' },
    { id: 'A06', group: 'animal', name: '兽群奔袭', icon: '🐾', kind: 'upgrade', prereq: 'A03', levels: 3, cost: [50, 70, 90], x: 376, y: 656, desc: '偶尔整群动物冲出炮口，排成一线犁穿草堆。', effect: '每级触发概率 +12%（6 只一起冲）' },
    { id: 'A07', group: 'animal', name: '偶尔变红', icon: '😡', kind: 'upgrade', prereq: 'A03', cost: 100, x: 566, y: 656, desc: '有时会射出红色的狂暴动物：狂暴鼠、恶魔鸭、烈焰马。', effect: '12% 变红：吃得快 3 倍、爆炸 ×2' },
    { id: 'A08', group: 'animal', name: '基因工程', icon: '🧬', kind: 'upgrade', prereq: 'A03', cost: 90, x: 376, y: 732, desc: '加大号动物。别问为什么炮管塞得下。', effect: '体型 ×1.6，吃得更久、范围更大' },
    { id: 'A09', group: 'animal', name: '追踪动物', icon: '🧭', kind: 'upgrade', prereq: 'A03', cost: 65, x: 566, y: 732, desc: '动物精准落在准星处，落地后自己找最厚的草吃。', effect: '落点跟随准星（25 m 内），自动寻草' },

    { id: 'M01', group: 'ability', name: '点石成金', icon: '🪙', imgIcon: 'icon_coin.png', kind: 'upgrade', prereq: null, levels: 5, cost: [25, 35, 50, 65, 80], x: 752, y: 340, desc: '清出的金币有几率变成大金币。', effect: '每级 6% 几率金币价值 ×3' },
    { id: 'M02', group: 'ability', name: '电流光环', icon: '⚡', kind: 'upgrade', prereq: 'M01', cost: 75, x: 752, y: 416, desc: '人形电钻：身边的草被电得噼啪作响自己消失。', effect: '周身 1.1 m 持续清草，吸金币范围 +1 m' },
    { id: 'M03', group: 'ability', name: '金属探测器', icon: '📡', kind: 'upgrade', prereq: 'M02', cost: 150, x: 752, y: 492, desc: '嘀……嘀……嘀嘀嘀！提示你离针有多远。', effect: '四档距离信号，每 0.25 秒刷新' },
    // A-19：抖音版 M04 价格、文案、坐标照 TapTap game/skilltree.lua:95-96
    { id: 'M04', group: 'ability', name: '声呐滤波', icon: TAPTAP_RULES ? '🧭' : '🛰', kind: 'upgrade', prereq: 'M03', cost: TAPTAP_RULES ? 110 : 180, x: TAPTAP_RULES ? 960 : 752, y: TAPTAP_RULES ? 492 : 568,
      desc: TAPTAP_RULES ? '升级脉冲声呐：标出金针方位，并在寻宝仓精准区分传家奇物与废铁诱饵。' : '升级高精声呐：寻宝仓内自动过滤生锈废铁，精准分辨真金针与传家奇物！',
      effect: TAPTAP_RULES ? '报出方位 + 辨别奇物与废铁' : '过滤废铁干扰，区分金针/奇物信号' },
    { id: 'J01', group: 'ability', name: '二段跳', icon: '🦘', imgIcon: 'ui_jump.png', kind: 'ability', prereq: null, cost: 30, x: 960, y: 340, desc: '空中再跳一次。', effect: '空中额外跳跃 1 次' },
    { id: 'J02', group: 'ability', name: '喷气背包', icon: '🚀', kind: 'ability', prereq: 'J01', cost: 50, x: 960, y: 416, desc: '空中按住跳跃键悬浮上升，落地自动充能。', effect: '燃料 2.5 秒，免费充能' },

    { id: 'S01', group: 'siege', scene: 'siege', name: '疾行', icon: '🏃', imgIcon: 'ui_dash.png', kind: 'upgrade', levels: 5, cost: [15, 25, 40, 60, 90], x: 752, y: TAPTAP_RULES ? 644 : 696, desc: '仅稻草人围攻本局生效。步行和冲刺同时加速。', effect: '每级移速 +8%，最高 +40%' },
    { id: 'S02', group: 'siege', scene: 'siege', name: '迟滞攻击', icon: '❄', kind: 'upgrade', levels: 5, cost: [20, 30, 45, 65, 90], x: 960, y: TAPTAP_RULES ? 644 : 696, desc: '命中移动稻草人后减速5秒，再次命中刷新，不叠加。仅本场景生效。', effect: '每级减速 10%，最高 50%' },

    { id: 'T06', group: 'wind', name: '飓风吸草器', icon: '🌪', imgIcon: 'icon_vacuum.png', kind: 'tool', chain: 'wind', prereq: 'T04', cost: 240, x: TAPTAP_RULES ? 12 : 96, y: 852, desc: '强力负压气旋卷走大片干草，顺便把附近金币与强化气泡直接吸过来！', effect: '145 U/s，射程 7 m，9 m 暴风吸金' },
    { id: 'W01', group: 'wind', name: '烈焰龙卷', icon: '🔥', kind: 'upgrade', prereq: 'T06', levels: 3, cost: [90, 130, 180], x: TAPTAP_RULES ? 185 : 0, y: TAPTAP_RULES ? 852 : 940, desc: '吸草蓄满或卷入火焰余烬时掀起移动火龙卷，自动向厚草区席卷清场！', effect: '自动放出火龙卷，每级威力 +35%' },
    { id: 'W02', group: 'wind', name: '涡轮增压', icon: '🌀', kind: 'upgrade', prereq: 'T06', levels: 3, cost: [50, 75, 110], x: TAPTAP_RULES ? 358 : 190, y: TAPTAP_RULES ? 852 : 940, desc: '提高负压叶轮转速，气旋更猛、卷得更宽，暴风吸金范围进一步扩大。', effect: '每级吸草 +18%、范围 +12%、吸金 +2 m' },
  ] as SkillNode[],
  headerLinks: [
    { group: 'charge', to: 'C01' },
    { group: 'crate', to: 'X01' },
    { group: 'fire', to: 'T01' },
    { group: 'animal', to: 'A01' },
    { group: 'ability', to: 'M01' },
    { group: 'ability', to: 'J01' },
    { group: 'wind', to: 'T06' },
  ],
  wind: {
    ratePerLv: 0.18,
    radiusPerLv: 0.12,
    rangePerLv: 0.4,
    magnetPerLv: 2.0,
    passiveMagnetBonus: 2.5,
    pickupPullR: 6.0,
    pickupPullSpeed: 6.5,
    chargeTicks: 2200 * 16,
    comboWindowSec: 4.5,
    comboCooldownSec: 10.0,
    tornado: { duration: 6.0, speed: 3.2, radiusM: 1.75, rateU: 95, ratePerLv: 0.35, maxActive: 2 },
  },
  hand: {
    H01: { rateMul: 2.0, radiusMul: 1.33 },
    H02: { rateMul: 1.5, cadenceMul: 0.5 },
  },
  flame: { ratePerLv: 0.12, radiusPerLv: 0.08, rangePerLv: 0.5, dualOffset: 0.55 },
  charge: {
    speed: 7.0, speedPerLv: 0.5,
    stamina: 3.0, staminaPerLv: 1.5,
    regen: 0.8, regenPerLv: 0.15, regenDelay: 0.6, restartFrac: 0.3,
    bulldozeU: 90, bulldozeR: 0.6, bulldozeAhead: 0.1,
  },
  jump: {
    airJumps: 1, airApex: 1.0,
    jetFuel: 2.5, jetAccel: 34, jetMaxUp: 4.0, jetRefill: 1.2, jetHoldDelay: 0.15, ceilingY: 7.8,
  },
  midas: { chancePerLv: 0.06, mult: 3 },
  aura: { radius: 1.1, rateU: 8, magnetBonus: 1.0, tick: 0.25 },
  detector: { bands: [2, 5, 15], refresh: 0.25 },
  cannon: {
    charges: 3, recharge: 15, flight: 0.65, range: 14, homingRange: 25,
    maxActive: 40, minEatSec: 3, hardMax: 120,
    freeScatter: [0.3, 1.0] as [number, number],
    spread: 9,
    stampede: { chancePerLv: 0.12, count: 6, length: 10, speed: 5, rateU: 30, radius: 0.5, blastMul: 0.5 },
    red: { chance: 0.12, rateMul: 3, blastMul: 2, scale: 1.2 },
    gene: { scale: 1.6, radiusMul: 1.5, timeMul: 1.4, blastRMul: 1.25 },
    backoff: { blastPerLv: 0.5, radiusPerLv: 0.2, warn: 0.6 },
  },
  animals: {
    A01: { name: '机械鼠', redName: '狂暴鼠', shout: '吱！', boom: '砰！', eatSec: 8, rateU: 12, eatR: 0.35, speed: 1.2, swim: false, gallop: false, bomb: false, landU: 0, landR: 0, blastU: 80, blastR: 0.75, size: 0.28 },
    A02: { name: '破坏鸭', redName: '恶魔鸭', shout: '嘎？', boom: '嘎——！', eatSec: 7, rateU: 20, eatR: 0.45, speed: 2.0, swim: true, gallop: false, bomb: false, landU: 0, landR: 0, blastU: 120, blastR: 1.0, size: 0.42 },
    A03: { name: '饿饿马', redName: '烈焰马', shout: '嘶——', boom: '嗝！！', eatSec: 6, rateU: 30, eatR: 0.7, speed: 3.0, swim: false, gallop: true, bomb: false, landU: 40, landR: 0.9, blastU: 180, blastR: 1.3, size: 1.1 },
    BOMB: { name: '大炸弹', redName: '大炸弹', shout: '嘶嘶——', boom: '轰！！', eatSec: 0.35, rateU: 0, eatR: 0.1, speed: 0, swim: false, gallop: false, bomb: true, landU: 0, landR: 0, blastU: 260, blastR: 2.2, size: 0.3 },
  } as Record<string, {
    name: string; redName: string; shout: string; boom: string; eatSec: number; rateU: number; eatR: number;
    speed: number; swim: boolean; gallop: boolean; bomb: boolean; landU: number; landR: number; blastU: number; blastR: number; size: number
  }>,
  crates: {
    fixed: { barn_main: [25, 25, 30, 40, 50, 80], barn_test: [] as number[] } as Record<string, number[]>,
    randomEveryU: 1500, randomChance: 0.35, randomCoins: [8, 20] as [number, number],
    powerChance: { fixed: 1.0, random: 1.0 },
    breakRange: 3.0, size: 0.5,
    guaranteeStarAfterU: 300,
    revealSec: 1.25,
    bubbleR: 0.32,
    bubbleLift: 0.45,
    touchR: 0.75,
    pairGap: 0.42,
  },
  buffs: {
    B01: { id: 'B01', name: '五管齐喷', icon: '🔱', sec: 30, need: 'T03', model: 'fan_nozzle', desc: '多出四道侧焰，清理 ×2' },
    B02: { id: 'B02', name: '双倍金币', icon: '💰', sec: 30, model: 'coins', desc: '金币 ×2，8 米内金币自动飞来' },
    B03: { id: 'B03', name: '双持狂热', icon: '🔥', sec: 30, model: 'dual', desc: '左右手各拿一把，清理 ×2' },
    B04: { id: 'B04', name: '鼠鼠狂欢', icon: '🐭', sec: 5, warrantySecPerLv: 2, maxSec: 15, need: 'A01', model: 'rat', desc: '动物大炮无限连发' },
    B05: { id: 'B05', name: '大炸弹', icon: '💣', instant: true, model: 'bomb', desc: '朝准星扔出去，落地炸飞一大片草' },
    B06: { id: 'B06', name: '鸭群出动', icon: '🦆', instant: true, model: 'duck', desc: '放出 6 只红色破坏鸭横冲直撞' },
    B07: { id: 'B07', name: '时间沙漏', icon: '⏳', instant: true, endless: true, model: 'hourglass', desc: '倒计时加时' },
  } as Record<string, BuffDef>,
  buffOrder: ['B05', 'B01', 'B03', 'B02', 'B04', 'B06', 'B07'],
  timedBuffs: ['B01', 'B02', 'B03', 'B04'],
  warrantyPerLv: 0.25,
  bomb: { range: 9, flight: 0.75, warn: 0.6 },
  duckParade: { count: 6, length: 14, gap: 0.5, ahead: 1.6 },
  coinBuffMul: 2,
}

// ---------------- Windmill Farm Procedural Layout ----------------
export interface FarmBoxObj {
  name: string
  center: [number, number, number]
  size: [number, number, number]
  material: 'grass' | 'field' | 'earth' | 'wood' | 'cream' | 'planks' | 'dark' | 'red'
  solid: boolean
}

function buildWindmillFarm() {
  const objects: FarmBoxObj[] = []
  const collision: Aabb6[] = []
  const box = (name: string, x: number, y: number, z: number, sx: number, sy: number, sz: number, material: FarmBoxObj['material'], solid: boolean) => {
    objects.push({ name, center: [x, y, z], size: [sx, sy, sz], material, solid })
    if (solid) {
      collision.push([x - sx * 0.5, y - sy * 0.5, z - sz * 0.5, x + sx * 0.5, y + sy * 0.5, z + sz * 0.5])
    }
  }
  box('FarmGround', 0, -0.16, 0, 180, 0.32, 160, 'grass', false)
  box('FieldBed', 4, 0.002, 0, 51, 0.004, 31.6, 'field', false)
  for (const sign of [-1, 1]) {
    box('SideLane' + sign, 0, 0.003, sign * 18, 72, 0.006, 3.0, 'earth', false)
    box('EndLane' + sign, sign * 32.5, 0.003, 0, 6.8, 0.006, 48, 'earth', false)
    for (const y of [0.55, 1.25, 1.95]) {
      box(`FenceNS${sign}_${y}`, 0, y, sign * 24, 72.4, 0.18, 0.18, 'wood', true)
      box(`FenceEW${sign}_${y}`, sign * 36, y, 0, 0.18, 0.18, 48, 'wood', true)
    }
    for (let x = -36; x <= 36; x += 4) box(`PostNS${sign}_${x}`, x, 1.1, sign * 24, 0.28, 2.2, 0.28, 'cream', true)
    for (let z = -20; z <= 20; z += 4) box(`PostEW${sign}_${z}`, sign * 36, 1.1, z, 0.28, 2.2, 0.28, 'cream', true)
    const z = sign * 20.5
    box('Deck' + sign, 10, 5.88, z, 20, 0.24, 3.4, 'planks', true)
    for (let x = 0.5; x <= 19.5; x += 1) box(`DeckSeam${sign}_${x}`, x, 6.003, z, 0.025, 0.006, 3.38, 'dark', false)
    for (const x of [0.2, 6.5, 13.5, 19.8]) {
      for (const edge of [-1, 1]) {
        box(`DeckPost${sign}_${x}_${edge}`, x, 3.55, z + edge * 1.55, 0.26, 7.1, 0.26, 'wood', true)
      }
    }
    for (const edge of [-1, 1]) {
      for (const y of [6.5, 7.0]) {
        box(`DeckRail${sign}_${edge}_${y}`, 10, y, z + edge * 1.62, 20, 0.14, 0.14, 'cream', true)
      }
    }
    for (const y of [6.5, 7.0]) box(`DeckEnd${sign}_${y}`, 20, y, z, 0.14, 0.14, 3.4, 'cream', true)
    for (let i = 1; i <= 24; i++) {
      const h = i * 0.25, x = -9.6 + (i - 0.5) * 0.4
      box(`Stair${sign}_${i}`, x, h / 2, z, 0.4, h, 2.8, 'planks', true)
      box(`StairNose${sign}_${i}`, x - 0.16, h + 0.003, z, 0.06, 0.006, 2.8, 'cream', false)
    }
  }
  for (const z of [-3.9, 3.9]) box('EntrancePillar' + z, -34, 2.25, z, 0.55, 4.5, 0.55, 'wood', true)
  box('EntranceHeader', -34, 4.5, 0, 0.65, 0.55, 8.5, 'red', true)
  return {
    objects,
    collision,
    spawn: { x: -33, y: 0, z: 0, yaw: 90 },
    stand: { x: -31.0, z: 2.4, yaw: 0 },
    grid: { nx: 208, ny: 38, nz: 132, x0: -22.0, y0: 0, z0: -16.5 } as GridLayout,
    lofts: [
      { x0: 2, x1: 18, z: -20.5, y: 6 },
      { x0: 2, x1: 18, z: 20.5, y: 6 },
    ],
    pile: { area: { x0: -21.2, x1: 29.2, z0: -15.8, z1: 15.8 }, hmax: 9.25, ramp: 7.7, cornerRadius: 6.3 },
  }
}

export const WINDMILL_FARM = buildWindmillFarm()

// ---------------- Escape Field Layout ----------------
export interface EscapeRegion {
  i0: number; i1: number; k0: number; k1: number; h: number; count: number
  id?: string; x?: number; z?: number; seconds?: number; side?: boolean
}
export interface EscapePoint {
  id: number; x: number; y: number; z: number; amount: number; kind: number; depth: string; covered: boolean; lip?: number
}

export interface EscapeGroup extends EscapeRegion {
  id: string; x: number; z: number; seconds: number; side?: boolean
}

function buildEscapeField() {
  const regions: EscapeRegion[] = []
  const groups: EscapeGroup[] = []
  const boxes: Aabb6[] = []
  const used = [0, 0, 0, 0]
  const zoneU = [50000, 200000, 300000, 450000]

  const region = (zone: number, x0: number, x1: number, z0: number, z1: number, height: number, count?: number) => {
    const i0 = Math.round(x0 * 4), i1 = Math.round(x1 * 4) - 1, k0 = Math.round(z0 * 4), k1 = Math.round(z1 * 4) - 1, h = Math.round(height * 4)
    const capacity = (i1 - i0 + 1) * (k1 - k0 + 1) * h
    const c = count ?? capacity
    used[zone - 1] += c
    const r: EscapeRegion = { i0, i1, k0, k1, h, count: c }
    regions.push(r)
    return r
  }
  const group = (id: string, zone: number, x0: number, x1: number, z0: number, z1: number, height: number, count: number, markZ: number, seconds: number, side?: boolean) => {
    const r = region(zone, x0, x1, z0, z1, height, count)
    r.id = id; r.x = x0 - 56; r.z = markZ - 32; r.seconds = seconds; r.side = side
    groups.push(r as any)
    return r
  }
  const wall = (x0: number, x1: number, z0: number, z1: number, height: number, y0 = 0) => {
    boxes.push([x0 - 56, y0, z0 - 32, x1 - 56, height, z1 - 32])
  }
  const partition = (x0: number, x1: number, lo: number, hi: number, height: number) => {
    wall(x0, x1, 0, lo, height)
    wall(x0, x1, hi, 64, height)
  }

  wall(-0.5, 0, 0, 64, 10)
  wall(0, 112, -0.5, 0, 10)
  wall(0, 112, 64, 64.5, 10)
  partition(112, 112.5, 30, 34, 10)
  wall(112, 119, 28.5, 29, 3)
  wall(112, 119, 35, 35.5, 3)

  partition(8, 8.75, 29, 35, 10)
  wall(8, 8.75, 29, 35, 10, 3)
  region(1, 8, 8.75, 29, 35, 3)

  wall(27.5, 29, 0, 24, 10)
  wall(27.5, 29, 38, 42, 10)
  wall(27.5, 29, 56, 64, 10)
  group('direct', 2, 27, 30.5, 24, 38, 6.5, 20000, 32, 6.5)
  group('detour', 2, 27, 31.5, 42, 56, 7.5, 30000, 48, 7)
  region(2, 24.25, 25, 29.5, 34.5, 2.5)
  wall(24.25, 25, 24, 29.5, 3)
  wall(24.25, 25, 34.5, 38, 3)

  partition(56, 57, 24, 38, 10)
  partition(68, 69, 25, 39, 10)
  group('alley1', 3, 56, 59.5, 24, 38, 6.5, 20000, 32, 6)
  group('alley2', 3, 68, 71.5, 25, 39, 6.5, 20000, 32, 6)
  group('needle', 3, 62.25, 66.75, 8, 18, 7, 20000, 13, 8)
  wall(61.75, 67.25, 7.5, 8, 7)
  wall(61.75, 67.25, 18, 18.5, 7)

  const exitSteps: [number, number][] = [[86, 28], [96, 36], [106, 28]]
  exitSteps.forEach(([x, z], idx) => {
    const i = idx + 1
    const lo = z - 6.25, hi = z + 6.25
    partition(x + 3.75, x + 4.25, lo, hi, 10)
    group('exit' + i, 4, x, x + 4, lo, hi, 6.25, 20000, hi - 0.55, 5.2)
    group('wing' + i, 4, x, x + 4, hi, hi + 6.25, 6.25, 10000, hi + 0.55, 9, true)
  })

  // Legacy covered regions preserve exact grass budget
  const legacyCov: [number, number, number][] = [
    [12, 31.5, 1], [14.5, 32.5, 1], [14.5, 37, 1],
    [22, 32, 2], [37.5, 32, 2], [26, 48, 2], [37, 51, 2],
    [65, 31, 3], [64.5, 19.5, 3],
    [79.5, 31, 4], [102, 46, 4],
  ]
  for (const [x, z, zIdx] of legacyCov) {
    region(zIdx, x - 0.5, x + 0.5, z - 0.5, z + 0.5, 0.75)
  }

  const points: EscapePoint[] = []
  const salvage = (x: number, z: number, amount: number, kind: number, depth: string, lip?: number) => {
    const id = points.length + 1
    points.push({ id, x: x - 56, y: 0.32, z: z - 32, amount, kind, depth, covered: depth !== 'open', lip })
  }
  salvage(9.5, 32, 3, 1, 'open')
  salvage(12, 33, 3, 2, 'open')
  salvage(14.5, 24.875, 4, 3, 'shallow', 0.14)
  salvage(12, 21.5, 4, 4, 'deep')
  salvage(22, 32, 3, 4, 'shallow')
  salvage(40, 32, 2, 1, 'open')
  salvage(24.375, 32, 2, 2, 'shallow')
  salvage(29, 32, 3, 1, 'main')
  salvage(37.5, 32, 2, 3, 'shallow')
  salvage(26, 48, 2, 4, 'shallow')
  salvage(28.5, 48, 3, 2, 'main')
  salvage(37, 51, 3, 3, 'shallow')
  salvage(35, 59.5, 4, 1, 'deep')
  salvage(56.875, 32, 3, 3, 'main')
  salvage(58.875, 32, 3, 4, 'main')
  salvage(68.875, 32, 3, 1, 'main')
  salvage(70.875, 32, 3, 2, 'main')
  salvage(64.5, 14, 4, 2, 'deep')
  salvage(87.25, 28, 4, 3, 'main')
  salvage(97.25, 36, 3, 4, 'main')
  salvage(107.25, 28, 3, 2, 'main')

  const banks: [number, number, number, number, number][][] = [
    [[3, 15.5, 17, 25, 7], [3, 15.5, 39, 47, 7]],
    [[16, 42, 3, 13, 10], [16, 42, 57, 63.25, 10]],
    [[42, 76, 0.5, 7.25, 12], [42, 76, 47, 60.25, 12]],
    [[76, 112, 1, 12.5, 12], [76, 112, 51, 63.5, 12]],
  ]
  banks.forEach((pair, idx) => {
    const zone = idx + 1
    const left = zoneU[idx] - used[idx]
    region(zone, pair[0][0], pair[0][1], pair[0][2], pair[0][3], pair[0][4], Math.floor(left / 2))
    region(zone, pair[1][0], pair[1][1], pair[1][2], pair[1][3], pair[1][4], zoneU[idx] - used[idx])
  })

  return {
    id: 'escape_field',
    grid: { nx: 448, ny: 48, nz: 256, x0: -56, y0: 0, z0: -32 } as GridLayout,
    spawn: { x: -52, y: 0, z: 0, yaw: 90 },
    exit: { x: 56.5, z0: -2, z1: 2 },
    needle: { x: 8.5, y: 0.375, z: -20 },
    targetU: 1000000,
    displayTotal: 10000000000,
    regions,
    groups,
    boxes,
    points,
    supply: [
      { id: 'T02', name: '打火机', desc: '按住清理，连续烧草。', placement: '脱离草场·升级打火机' },
      { id: 'T03', name: '喷灯', desc: '火焰伸得更远，烧开更宽的路。', placement: '脱离草场·升级喷灯' },
      { id: 'T04', name: '火焰喷射器', desc: '用更大范围的火焰清开厚草墙。', placement: '脱离草场·升级火焰喷射器' },
    ],
    upgrades: [
      { count: 10, id: 'T03', equip: 'T03', name: '喷灯' },
      { count: 20, id: 'T04', equip: 'T04', name: '火焰喷射器' },
      { count: 35, id: 'T05', equip: 'T05', name: '焚烧器' },
      { count: 50, id: 'F01', equip: 'T05', name: '双倍麻烦' },
    ],
    kinds: ['铜喷嘴', '火花塞', '旧齿轮', '耐热布卷'],
    checkpoints: [
      { x: -52, y: 0, z: 0, yaw: 90 },
      { x: -40.75, y: 0, z: 0, yaw: 90 },
      { x: -13.75, y: 0, z: 0, yaw: 90 },
      { x: 19, y: 0, z: 0, yaw: 90 },
    ],
    walls: { x0: -56, x1: 62, z0: -32, z1: 32 },
    bounds: { x: 63, z: 33, y: 18 },
    ceilingY: 13,
  }
}

export const ESCAPE_DATA = buildEscapeField()

// ---------------- Siege Data ----------------
export const SIEGE_DATA = {
  initialTicks: 4800000,
  bodyTicks: 320000,
  breakTicks: 208000,
  speed: 0.2,
  hintCell: 4,
  slowSeconds: 5,
  grid: { nx: 208, ny: 64, nz: 160, x0: -26, y0: 0, z0: -20 } as GridLayout,
  area: { x0: -24, x1: 24, z0: -18, z1: 18 },
  classic: { seconds: 900, waves: [30, 210, 390, 570, 750], tool: 'T04' },
  boom: { seconds: 600, waves: [20, 200, 380, 560, 740], tool: 'T01' },
  lanes: [
    { name: '北', x: 0, z: 66, tx: 0, tz: 18 },
    { name: '西', x: -74, z: 0, tx: -24, tz: 0 },
    { name: '东', x: 74, z: 0, tx: 24, tz: 0 },
    { name: '南', x: 0, z: -66, tx: 0, tz: -18 },
  ],
  formations: [[1], [2, 3], [1, 2, 3], [1, 2, 3, 4], [1, 2, 3, 4, 1]],
}

// ---------------- Straw Monster Data ----------------
export const MONSTER_DATA = {
  grid: { nx: 144, ny: 52, nz: 128, x0: -18, y0: 0, z0: -16 } as GridLayout,
  baseY: 2.5,
  center: { x: 4, y: 5.7, z: 0 },
  mouth: { x: 1.15, y: 6.3, z: 0 },
  body: [
    { x: 4, y: 3.35 + 2.5, z: 0, rx: 3.15, ry: 3.3, rz: 3.0 },
    { x: 4, y: 7.3 + 2.5, z: 0, rx: 1.8, ry: 1.65, rz: 1.85 },
    { x: 4, y: 4.9 + 2.5, z: -4, rx: 1.1, ry: 0.95, rz: 2.0 },
    { x: 4, y: 4.9 + 2.5, z: 4, rx: 1.1, ry: 0.95, rz: 2.0 },
    { x: 4, y: 0.9 + 2.5, z: -1.5, rx: 1.4, ry: 1.4, rz: 1.0 },
    { x: 4, y: 0.9 + 2.5, z: 1.5, rx: 1.4, ry: 1.4, rz: 1.0 },
  ],
  supplies: [{ x: 2, y: -3.2, z: 0, rx: 16, ry: 7.2, rz: 13 }],
  groundTicks: 1600000,
  bodyTicks: 1600000,
  refillTicks: 80000,
  graceSec: 20,
  idleMin: 20,
  idleMax: 28,
  retrySec: 5,
  windupSec: 3,
  channelSec: 3,
  refillRadius: 5,
  moveWindupSec: 4,
  moveGraceSec: 60,
  moveCooldown: 60,
  maxMoves: 2,
  stunSec: 8,
  stopRatio: 0.30,
  bodyDamageMul: 5,
  weakpoint: { x: -0.4, y: 5.1, z: 0 },
  weakpointRadius: 0.65,
  fireInterruptSec: 1,
  fireMissGrace: 0.3,
  entrance: { x: -16, z: 0 },
  stand: { x: -17, z: 3 },
}

// ---------------- Disaster Data ----------------
export const DISASTER_DATA = {
  hz: 20,
  roundTicks: 1200,
  totalTicks: 9600,
  prepTicks: 60,
  kinds: [
    { name: '干燥蓬松草', color: [1, 0.88, 0.38] as Point3, hint: '喷火点燃，火势连片蔓延', action: '拨散干草', hold: 2 },
    { name: '压实草捆', color: [0.55, 0.32, 0.14] as Point3, hint: '按E拆捆绳，散捆后快速清理；大炮可破捆', action: '拆开捆绳', hold: 2 },
    { name: '飞絮草', color: [0.88, 0.94, 1.0] as Point3, hint: '范围火焰有效；按E吸除或补开风机', action: '启动吸絮口', hold: 2 },
    { name: '带电草', color: [0.47, 0.34, 1.0] as Point3, hint: '按E接地后清理，带电时会间歇打断作业', action: '接地放电', hold: 2 },
    { name: '湿泥草', color: [0.18, 0.43, 0.27] as Point3, hint: '徒手切割有效；火焰先烘干，补排水可干燥', action: '疏通积水', hold: 2 },
    { name: '再生青草', color: [0.26, 0.92, 0.24] as Point3, hint: '按E清种籽核心，或补停传送带，阻止回长', action: '摘除种籽核心', hold: 2 },
    { name: '铁丝缠草', color: [0.55, 0.62, 0.60] as Point3, hint: '按E拆两道扣，再清内部；大炮可破网', action: '拆铁丝扣', hold: 2 },
  ],
  devices: {
    subL: { x: -12, z: -9, name: '西输草分阀', round: 1, hold: 2, kind: 'valve', clumps: ['valveL'] },
    subR: { x: 2, z: -9, name: '东输草分阀', round: 1, hold: 2, kind: 'valve', clumps: ['valveR'] },
    valve: { x: 7, z: -9, name: '输草主阀', round: 1, hold: 2, kind: 'valve', needs: ['subL', 'subR'] },
    brakeL: { x: -15, z: 0, name: '西草仓制动', round: 2, hold: 2, kind: 'brake', clumps: ['brakeL'] },
    brakeR: { x: 15, z: 0, name: '东草仓制动', round: 2, hold: 2, kind: 'brake', clumps: ['brakeR'] },
    fanIn: { x: 10, z: -9, name: '进风口开关', round: 3, hold: 2, kind: 'fan', clumps: ['fanIn'] },
    fanOut: { x: 15, z: -4, name: '出风口开关', round: 3, hold: 2, kind: 'fan', clumps: ['fanOut'] },
    fan: { x: 15, z: 2, name: '防护风机', round: 3, hold: 2, kind: 'fan', needs: ['fanIn', 'fanOut'] },
    fuse: { x: 12, z: 9, name: '保险丝托盘', round: 4, hold: 0.1, kind: 'fuse' },
    panel: { x: -4, z: 9, name: '配电箱', round: 4, hold: 2, kind: 'panel', needs: ['fuse'], clumps: ['panel'] },
    circuitL: { x: -10, z: 9, name: '一号电路', round: 4, hold: 2, kind: 'panel', needs: ['panel'], clumps: ['circuit'] },
    circuitR: { x: -15, z: 5, name: '二号电路', round: 4, hold: 2, kind: 'panel', needs: ['circuitL'] },
    drainL: { x: -6, z: -9, name: '西侧排水', round: 5, hold: 2, kind: 'drain', clumps: ['drainL'] },
    drainR: { x: 6, z: -9, name: '东侧排水', round: 5, hold: 2, kind: 'drain', clumps: ['drainR'] },
    seed: { x: 15, z: -6, name: '种籽供给闸', round: 6, hold: 2, kind: 'gate', clumps: ['shaft1', 'shaft2', 'shaft3'] },
    belt: { x: 14, z: 6, name: '传送带制动杆', round: 6, hold: 2, kind: 'belt', needs: ['seed'] },
    lockL: { x: -7, z: 9, name: '西封仓锁扣', round: 7, hold: 2, kind: 'brake', clumps: ['gateL'] },
    lockR: { x: 4, z: 9, name: '东封仓锁扣', round: 7, hold: 2, kind: 'brake', clumps: ['gateR'] },
    gate: { x: 0, z: 9, name: '总进料闸', round: 7, hold: 3, kind: 'gate', needs: ['lockL', 'lockR'] },
    emergencyL: { x: -13, z: 9, name: '西应急电源', round: 8, hold: 2, kind: 'panel' },
    emergencyR: { x: 8, z: 9, name: '东应急电源', round: 8, hold: 2, kind: 'panel' },
    emergencyGate: { x: 0, z: 9, name: '手动封仓', round: 8, hold: 3, kind: 'gate', needs: ['emergencyL', 'emergencyR'] },
  } as Record<string, { x: number; z: number; name: string; round: number; hold: number; kind: string; clumps?: string[]; needs?: string[] }>,
  clumps: [
    { id: 'valveL', x: -11, z: -6, U: 500, round: 1, name: '西分阀缠草' },
    { id: 'valveR', x: 2, z: -6, U: 500, round: 1, name: '东分阀缠草' },
    { id: 'brakeL', x: -12, z: 0, U: 350, round: 2, name: '西制动缠草' },
    { id: 'brakeR', x: 12, z: 0, U: 350, round: 2, name: '东制动缠草' },
    { id: 'fanIn', x: 10, z: -6, U: 450, round: 3, name: '进风口缠草' },
    { id: 'fanOut', x: 12, z: -4, U: 450, round: 3, name: '出风口缠草' },
    { id: 'panel', x: -4, z: 6, U: 450, round: 4, name: '配电箱缠草' },
    { id: 'circuit', x: -11, z: 6, U: 450, round: 4, name: '电路缠草' },
    { id: 'drainL', x: -6, z: -6, U: 500, round: 5, name: '西排水口堵草' },
    { id: 'drainR', x: 6, z: -6, U: 500, round: 5, name: '东排水口堵草' },
    { id: 'shaft1', x: 8, z: 6, U: 250, round: 6, name: '一号传动轴缠草' },
    { id: 'shaft2', x: 11, z: 4, U: 250, round: 6, name: '二号传动轴缠草' },
    { id: 'shaft3', x: 12, z: 2, U: 250, round: 6, name: '三号传动轴缠草' },
    { id: 'gateL', x: -7, z: 6, U: 400, round: 7, name: '西锁扣缠草' },
    { id: 'gateR', x: 4, z: 6, U: 400, round: 7, name: '东锁扣缠草' },
  ],
  rounds: [
    { name: '关闭支管与主阀', targets: ['subL', 'subR', 'valve'], coins: 45, quota: 2000, seconds: 4, zones: [[-13, -7, -7, -3]] as [number, number, number, number][], failure: '超时新增2000万干燥蓬松草' },
    { name: '清障并制动两侧草仓', targets: ['brakeL', 'brakeR'], coins: 60, quota: 5000, seconds: 5, zones: [[-13, -9, 1, 6], [9, 13, -6, -1]] as [number, number, number, number][], branches: ['brakeL', 'brakeR'], failure: '超时新增5000万压实草捆' },
    { name: '清通进出风口', targets: ['fanIn', 'fanOut', 'fan'], coins: 80, quota: 10000, seconds: 6, zones: [[1, 7, 1, 5]] as [number, number, number, number][], failure: '超时新增1亿飞絮草' },
    { name: '运保险丝并恢复电路', targets: ['fuse', 'panel', 'circuitL', 'circuitR'], coins: 100, quota: 20000, seconds: 6, zones: [[-9, -3, 1, 5]] as [number, number, number, number][], failure: '超时新增2亿带电草' },
    { name: '清堵并打开两个排水口', targets: ['drainL', 'drainR'], coins: 120, quota: 40000, seconds: 7, zones: [[-8, -3, -7, -3], [3, 8, -7, -3]] as [number, number, number, number][], branches: ['drainL', 'drainR'], failure: '超时新增4亿湿泥草' },
    { name: '清三处缠草并停种籽带', targets: ['seed', 'belt'], coins: 140, quota: 70000, seconds: 8, zones: [[-11, -4, -2, 3], [4, 11, -2, 3]] as [number, number, number, number][], failure: '超时新增7亿再生青草' },
    { name: '拆锁扣并关闭总闸', targets: ['lockL', 'lockR', 'gate'], coins: 160, quota: 100000, seconds: 9, zones: [[-6, 6, 3, 7]] as [number, number, number, number][], failure: '超时新增10亿铁丝缠草' },
    { name: '应急封仓与取针归位', targets: ['emergencyL', 'emergencyR', 'emergencyGate'], coins: 0, quota: 0, seconds: 1, zones: [] as [number, number, number, number][], failure: '8分钟内完成针归位与封仓' },
  ],
  aidOffers: [
    { id: 'supply', name: '物资补给', desc: '立即获得 90 金币，并补充大炮至 3 发', placement: '救灾支援·物资补给' },
    { id: 'rush', name: '抢修强化', desc: '25 秒内清理速度 ×1.5、移动速度 +25%', placement: '救灾支援·抢修强化' },
    { id: 'clear', name: '灾草清运', desc: '立即清除场上 35% 新增灾草，缓解堵路', placement: '救灾支援·灾草清运' },
  ],
}

// ---------------- Venues & Levels ----------------
export type VenueId = 'barn' | 'grand' | 'farm' | 'escape' | 'siege' | 'straw'

export interface VenueConfig {
  id: VenueId
  name: string
  grid: GridLayout
  boxes: Aabb6[]
  stand: { x: number; z: number; yaw: number }
  walls: { x0: number; x1: number; z0: number; z1: number }
  bounds: { x: number; z: number; y: number }
  ceilingY: number
  lofts: { x0: number; x1: number; z: number; y: number }[]
}

export const VENUES: Record<VenueId, VenueConfig> = {
  barn: {
    id: 'barn',
    name: '谷仓',
    grid: HAY_CFG.grid,
    boxes: BARN_BOXES,
    stand: { x: -18.4, z: 1.6, yaw: 0 },
    walls: { x0: -21.6, x1: 21.6, z0: -14.6, z1: 14.6 },
    bounds: { x: 22, z: 15, y: 12 },
    ceilingY: 7.8,
    lofts: [{ x0: -12.0, x1: 16.0, z: -13.6, y: 4.0 }, { x0: -12.0, x1: 16.0, z: 13.6, y: 4.0 }],
  },
  grand: {
    id: 'grand',
    name: '草海大仓',
    grid: { nx: 208, ny: 38, nz: 132, x0: -22.0, y0: 0.0, z0: -16.5 },
    boxes: GRAND_BARN_BOXES,
    stand: { x: -30.9, z: 1.6, yaw: 0 },
    walls: { x0: -35.6, x1: 35.6, z0: -23.6, z1: 23.6 },
    bounds: { x: 36, z: 24, y: 20 },
    ceilingY: 12.0,
    lofts: [{ x0: -18.0, x1: 30.0, z: -22.4, y: 6.0 }, { x0: -18.0, x1: 30.0, z: 22.4, y: 6.0 }],
  },
  farm: {
    id: 'farm',
    name: '落日风车农场',
    grid: WINDMILL_FARM.grid,
    boxes: WINDMILL_FARM.collision,
    stand: WINDMILL_FARM.stand,
    walls: { x0: -35.6, x1: 35.6, z0: -23.6, z1: 23.6 },
    bounds: { x: 36, z: 24, y: 20 },
    ceilingY: 12.0,
    lofts: WINDMILL_FARM.lofts,
  },
  escape: {
    id: 'escape',
    name: '脱离草场',
    grid: ESCAPE_DATA.grid,
    boxes: ESCAPE_DATA.boxes,
    stand: { x: 56.5, z: 0, yaw: 0 },
    walls: ESCAPE_DATA.walls,
    bounds: ESCAPE_DATA.bounds,
    ceilingY: ESCAPE_DATA.ceilingY,
    lofts: [],
  },
  siege: {
    id: 'siege',
    name: '围攻晒谷场',
    grid: SIEGE_DATA.grid,
    boxes: [],
    stand: { x: -31, z: -27, yaw: 0 },
    walls: { x0: -79, x1: 79, z0: -69, z1: 69 },
    bounds: { x: 79, z: 69, y: 30 },
    ceilingY: 24,
    lofts: [],
  },
  straw: {
    id: 'straw',
    name: '怪物晒谷场',
    grid: MONSTER_DATA.grid,
    boxes: WINDMILL_FARM.collision,
    stand: { x: -17, z: 3, yaw: 0 },
    walls: { x0: -35.6, x1: 35.6, z0: -23.6, z1: 23.6 },
    bounds: { x: 36, z: 24, y: 20 },
    ceilingY: 12.0,
    lofts: WINDMILL_FARM.lofts,
  },
}

export interface RaisedHayRegion {
  id: string
  x0: number; x1: number; z0: number; z1: number
  y: number; height: number; crates: number
}

const BARN_RAISED_HAY: RaisedHayRegion[] = [
  { id: 'loft_deck_n', x0: -19.78, x1: 19.78, z0: -14.63, z1: -13.45, y: 4, height: 1.65, crates: 3 },
  { id: 'stair_n_c0', x0: -16.3, x1: -16, z0: -12, z1: -11.72, y: 0.25, height: 0.18, crates: 0 },
  { id: 'stair_n_c1', x0: -16.6, x1: -16.3, z0: -12, z1: -11.72, y: 0.5, height: 0.18, crates: 0 },
  { id: 'stair_n_c2', x0: -16.9, x1: -16.6, z0: -12, z1: -11.72, y: 0.75, height: 0.18, crates: 0 },
  { id: 'stair_n_c3', x0: -17.2, x1: -16.9, z0: -12, z1: -11.72, y: 1, height: 0.18, crates: 0 },
  { id: 'stair_n_c4', x0: -17.5, x1: -17.2, z0: -12, z1: -11.72, y: 1.25, height: 0.18, crates: 0 },
  { id: 'stair_n_c5', x0: -17.8, x1: -17.5, z0: -12, z1: -11.72, y: 1.5, height: 0.18, crates: 0 },
  { id: 'stair_n_c6', x0: -18.1, x1: -17.8, z0: -12, z1: -11.72, y: 1.75, height: 0.18, crates: 0 },
  { id: 'stair_n_c7', x0: -18.4, x1: -18.1, z0: -12, z1: -11.72, y: 2, height: 0.18, crates: 0 },
  { id: 'stair_n_c8', x0: -18.7, x1: -18.4, z0: -12, z1: -11.72, y: 2.25, height: 0.18, crates: 0 },
  { id: 'stair_n_c9', x0: -19, x1: -18.7, z0: -12, z1: -11.72, y: 2.5, height: 0.18, crates: 0 },
  { id: 'stair_n_c10', x0: -19.3, x1: -19, z0: -12, z1: -11.72, y: 2.75, height: 0.18, crates: 0 },
  { id: 'stair_n_c11', x0: -19.6, x1: -19.3, z0: -12, z1: -11.72, y: 3, height: 0.18, crates: 0 },
  { id: 'stair_n_c12', x0: -19.9, x1: -19.6, z0: -12, z1: -11.72, y: 3.25, height: 0.18, crates: 0 },
  { id: 'stair_n_c13', x0: -20.2, x1: -19.9, z0: -12, z1: -11.72, y: 3.5, height: 0.18, crates: 0 },
  { id: 'stair_n_c14', x0: -20.5, x1: -20.2, z0: -12, z1: -11.72, y: 3.75, height: 0.18, crates: 0 },
  { id: 'stair_n_c15', x0: -20.8, x1: -20.5, z0: -12, z1: -11.72, y: 4, height: 0.18, crates: 0 },
  { id: 'loft_deck_s', x0: -19.78, x1: 19.78, z0: 13.45, z1: 14.63, y: 4, height: 1.65, crates: 3 },
  { id: 'stair_s_c0', x0: -16.3, x1: -16, z0: 11.72, z1: 12, y: 0.25, height: 0.18, crates: 0 },
  { id: 'stair_s_c1', x0: -16.6, x1: -16.3, z0: 11.72, z1: 12, y: 0.5, height: 0.18, crates: 0 },
  { id: 'stair_s_c2', x0: -16.9, x1: -16.6, z0: 11.72, z1: 12, y: 0.75, height: 0.18, crates: 0 },
  { id: 'stair_s_c3', x0: -17.2, x1: -16.9, z0: 11.72, z1: 12, y: 1, height: 0.18, crates: 0 },
  { id: 'stair_s_c4', x0: -17.5, x1: -17.2, z0: 11.72, z1: 12, y: 1.25, height: 0.18, crates: 0 },
  { id: 'stair_s_c5', x0: -17.8, x1: -17.5, z0: 11.72, z1: 12, y: 1.5, height: 0.18, crates: 0 },
  { id: 'stair_s_c6', x0: -18.1, x1: -17.8, z0: 11.72, z1: 12, y: 1.75, height: 0.18, crates: 0 },
  { id: 'stair_s_c7', x0: -18.4, x1: -18.1, z0: 11.72, z1: 12, y: 2, height: 0.18, crates: 0 },
  { id: 'stair_s_c8', x0: -18.7, x1: -18.4, z0: 11.72, z1: 12, y: 2.25, height: 0.18, crates: 0 },
  { id: 'stair_s_c9', x0: -19, x1: -18.7, z0: 11.72, z1: 12, y: 2.5, height: 0.18, crates: 0 },
  { id: 'stair_s_c10', x0: -19.3, x1: -19, z0: 11.72, z1: 12, y: 2.75, height: 0.18, crates: 0 },
  { id: 'stair_s_c11', x0: -19.6, x1: -19.3, z0: 11.72, z1: 12, y: 3, height: 0.18, crates: 0 },
  { id: 'stair_s_c12', x0: -19.9, x1: -19.6, z0: 11.72, z1: 12, y: 3.25, height: 0.18, crates: 0 },
  { id: 'stair_s_c13', x0: -20.2, x1: -19.9, z0: 11.72, z1: 12, y: 3.5, height: 0.18, crates: 0 },
  { id: 'stair_s_c14', x0: -20.5, x1: -20.2, z0: 11.72, z1: 12, y: 3.75, height: 0.18, crates: 0 },
  { id: 'stair_s_c15', x0: -20.8, x1: -20.5, z0: 11.72, z1: 12, y: 4, height: 0.18, crates: 0 },
]

export interface LevelConfig {
  id: string
  venue: VenueId
  targetU: number
  displayTotal: number
  area?: { x0: number; x1: number; z0: number; z1: number }
  hmax?: number
  ramp?: number
  cornerRadius?: number
  shapeExp?: number
  plateau?: number
  edgeSoft?: number
  needleZone?: { x0: number; x1: number; z0: number; z1: number; minColumnH: number; y0: number; y1: number }
  spawn: { x: number; y: number; z: number; yaw: number }
  fixed?: number[]
  raisedHay?: RaisedHayRegion[]
  tutorial?: boolean
  boom?: boolean
  endless?: boolean
  index?: number
  timeSec?: number
  timers?: number
  loftTimers?: number
  hourglassSec?: number
  coinsPerSec?: number
  randomHourglassCap?: number
  randomEveryU?: number
  tip?: string
  escape?: boolean
  siege?: 'classic' | 'boom'
  disaster?: boolean
  monster?: boolean
  treasure?: boolean
  daily?: boolean
  rogue?: boolean
  rogueFloor?: number
  rogueHardMul?: number
  startTools?: string[]
  loot?: Partial<LootConfig>
  guide?: { pile: { x: number; y: number; z: number }; crate: { id: string; coins: number; buff: string } }
}

export const ENDLESS_CFG = {
  count: 7,
  reviveSec: 60,
  revivePerRun: 1,
  timerRevealSec: 0.6,
  hourglassWarrantyPerLv: 0.10,
  hourglassWeight: 2,
  timeupGraceSec: 1.0,
  lowTimeSec: 30,
  criticalSec: 10,
  detectorHintFrom: 5,
  adCoins: [5, 10, 20, 50, 100, 200, 300],
  levelIds: ['E01', 'E02', 'E03', 'E04', 'E05', 'E06', 'E07'],
}

const BARN_MAIN_BASE: LevelConfig = {
  id: 'barn_main',
  venue: 'barn',
  targetU: 100000,
  displayTotal: 1000000000,
  area: { x0: -16.0, x1: 16.0, z0: -11.5, z1: 11.5 },
  hmax: 7.5,
  ramp: 6.5,
  cornerRadius: 5.0,
  needleZone: { x0: -10, x1: 13, z0: -6, z1: 6, minColumnH: 3.0, y0: 0.25, y1: 1.0 },
  spawn: { x: -20.5, y: 0.0, z: 0.0, yaw: 90 },
  fixed: [25, 25, 30, 40, 50, 80],
  raisedHay: BARN_RAISED_HAY,
}

const ENDLESS_STAGES: Omit<LevelConfig, 'id'>[] = [
  {
    targetU: 1000, displayTotal: 10000000, venue: 'barn', timeSec: 270, timers: 1, hourglassSec: 25, coinsPerSec: 0.2,
    fixed: [10], randomHourglassCap: 1,
    area: { x0: -3.1, x1: 3.1, z0: -2.0, z1: 2.0 }, hmax: 1.4, ramp: 1.2, cornerRadius: 1.0,
    needleZone: { x0: -1.9, x1: 1.9, z0: -1.1, z1: 1.1, minColumnH: 0.7, y0: 0.25, y1: 0.40 },
    spawn: { x: -20.5, y: 0, z: 0, yaw: 90 },
    tip: '倒计时归零前把针拿到手。蓝色的计时箱里有时间沙漏。',
  },
  {
    targetU: 5000, displayTotal: 50000000, venue: 'barn', timeSec: 270, timers: 2, hourglassSec: 25, coinsPerSec: 0.5,
    fixed: [15, 20], randomHourglassCap: 1,
    area: { x0: -5.0, x1: 5.0, z0: -3.4, z1: 3.4 }, hmax: 2.4, ramp: 2.0, cornerRadius: 1.7,
    needleZone: { x0: -3.0, x1: 3.0, z0: -1.9, z1: 1.9, minColumnH: 1.2, y0: 0.25, y1: 0.70 },
    spawn: { x: -20.5, y: 0, z: 0, yaw: 90 },
    tip: '草一下多了五倍。攒 80 金币买喷灯，清理速度翻倍。',
  },
  {
    targetU: 20000, displayTotal: 200000000, venue: 'barn', timeSec: 200, timers: 2, loftTimers: 1, hourglassSec: 25, coinsPerSec: 1.5,
    fixed: [20, 25, 30], randomHourglassCap: 2,
    area: { x0: -8.0, x1: 8.0, z0: -5.4, z1: 5.4 }, hmax: 3.8, ramp: 3.2, cornerRadius: 2.7,
    needleZone: { x0: -4.8, x1: 4.8, z0: -3.0, z1: 3.0, minColumnH: 1.9, y0: 0.25, y1: 1.00 },
    spawn: { x: -20.5, y: 0, z: 0, yaw: 90 },
    tip: '火焰喷射器 180 金币。二层走廊上放着一个计时箱，绕过去要花点时间。',
  },
  {
    ...BARN_MAIN_BASE,
    targetU: 100000, displayTotal: 1000000000, venue: 'barn', timeSec: 210, timers: 3, hourglassSec: 25, coinsPerSec: 4,
    fixed: [25, 25, 30, 40, 50, 80], randomHourglassCap: 2,
    tip: '这就是经典谷仓的十亿根草。焚烧器 320 金币。',
  },
  {
    targetU: 200000, displayTotal: 2000000000, venue: 'grand', timeSec: 270, timers: 4, loftTimers: 1, hourglassSec: 35, coinsPerSec: 5,
    fixed: [40, 50, 60, 70, 80, 100], randomHourglassCap: 2,
    area: { x0: -14.4, x1: 22.4, z0: -11.5, z1: 11.5 }, hmax: 7.0, ramp: 6.0, cornerRadius: 4.9,
    needleZone: { x0: -7.0, x1: 15.0, z0: -6.3, z1: 6.3, minColumnH: 3.5, y0: 0.25, y1: 1.00 },
    spawn: { x: -33.0, y: 0, z: 0, yaw: 90 },
    tip: '谷仓装不下了，欢迎来到草海大仓。下一关推荐带上金属探测器。',
  },
  {
    targetU: 500000, displayTotal: 5000000000, venue: 'grand', timeSec: 600, timers: 5, loftTimers: 2, hourglassSec: 60, coinsPerSec: 5,
    fixed: [50, 60, 70, 80, 90, 100, 120, 150], randomHourglassCap: 2,
    area: { x0: -21.2, x1: 29.2, z0: -15.8, z1: 15.8 }, hmax: 9.0, ramp: 7.7, cornerRadius: 6.3,
    needleZone: { x0: -11.1, x1: 19.1, z0: -8.7, z1: 8.7, minColumnH: 4.5, y0: 0.25, y1: 1.00 },
    spawn: { x: -33.0, y: 0, z: 0, yaw: 90 },
    tip: '五十亿根草，建议带上金属探测器。下一关走出谷仓，前往落日风车农场。',
  },
  {
    targetU: 600000, displayTotal: 6000000000, venue: 'farm', timeSec: 720, timers: 6, loftTimers: 2, hourglassSec: 60, coinsPerSec: 5,
    fixed: [60, 80, 100, 120, 140, 160, 180, 200], randomHourglassCap: 3,
    area: WINDMILL_FARM.pile.area, hmax: WINDMILL_FARM.pile.hmax, ramp: WINDMILL_FARM.pile.ramp, cornerRadius: WINDMILL_FARM.pile.cornerRadius,
    spawn: WINDMILL_FARM.spawn,
    needleZone: { x0: -11.1, x1: 19.1, z0: -11.5, z1: 11.5, minColumnH: 5.0, y0: 0.25, y1: 1.00 },
    tip: '整片草海里只藏一根针，沿外围探测后向深处清理。南北木栈台各有一个计时箱，沿楼梯可达；每个沙漏加 60 秒。',
  },
]

export const LEVELS: Record<string, LevelConfig> = {
  barn_main: BARN_MAIN_BASE,
  barn_boom: { ...BARN_MAIN_BASE, id: 'barn_boom', boom: true },
  treasure_main: {
    id: 'treasure_main',
    venue: 'grand',
    treasure: true,
    targetU: 500000,
    displayTotal: 5000000000,
    area: { x0: -21.2, x1: 29.2, z0: -15.8, z1: 15.8 },
    hmax: 9.0,
    ramp: 7.7,
    cornerRadius: 6.3,
    needleZone: { x0: -11.1, x1: 19.1, z0: -8.7, z1: 8.7, minColumnH: 4.5, y0: 0.25, y1: 1.0 },
    spawn: { x: -33.0, y: 0.0, z: 0.0, yaw: 90 },
    fixed: [40, 50, 60, 70, 80, 100, 120, 150],
  },
  treasure_boom: {
    id: 'treasure_boom',
    venue: 'grand',
    treasure: true,
    boom: true,
    targetU: 500000,
    displayTotal: 5000000000,
    area: { x0: -21.2, x1: 29.2, z0: -15.8, z1: 15.8 },
    hmax: 9.0,
    ramp: 7.7,
    cornerRadius: 6.3,
    needleZone: { x0: -11.1, x1: 19.1, z0: -8.7, z1: 8.7, minColumnH: 4.5, y0: 0.25, y1: 1.0 },
    spawn: { x: -33.0, y: 0.0, z: 0.0, yaw: 90 },
    fixed: [40, 50, 60, 70, 80, 100, 120, 150],
  },
  daily_challenge: {
    ...BARN_MAIN_BASE,
    id: 'daily_challenge',
    daily: true,
    fixed: [25, 25, 30, 40, 50, 80],
  },
  barn_test: {
    id: 'barn_test',
    venue: 'barn',
    targetU: 300,
    displayTotal: 3000000,
    tutorial: true,
    area: { x0: -16.0, x1: -12.0, z0: -2.0, z1: 2.0 },
    hmax: 2.0,
    ramp: 2.0,
    cornerRadius: 2.0,
    needleZone: { x0: -14.4, x1: -13.6, z0: -0.4, z1: 0.4, minColumnH: 1.0, y0: 0.05, y1: 0.2 },
    spawn: { x: -20.5, y: 0.0, z: 0.0, yaw: 90 },
    fixed: [],
    loot: {
      newbie: [
        { id: 'N1', atU: 0.5, amount: 3 },
        { id: 'N2', atU: 2, amount: 4 },
        { id: 'N3', atU: 4, amount: 6 },
        { id: 'N4', atU: 6, amount: 8 },
      ],
      baseIntervalU: 8,
      baseAmount: 6,
      earlyBaseGroups: 0,
      extraIntervalU: 30,
      extraChance: 0.5,
      extraAmount: 15,
      magnetRadius: 3.0,
      autoCollectSec: 4,
      autoCollectFarM: 3.0,
    },
    guide: { pile: { x: -14.0, y: 1.55, z: 0.0 }, crate: { id: 'G1', coins: 40, buff: 'B02' } },
  },
  farm_main: {
    id: 'farm_main',
    venue: 'farm',
    targetU: 600000,
    displayTotal: 6000000000,
    area: WINDMILL_FARM.pile.area,
    hmax: WINDMILL_FARM.pile.hmax,
    ramp: WINDMILL_FARM.pile.ramp,
    cornerRadius: WINDMILL_FARM.pile.cornerRadius,
    needleZone: { x0: -11.1, x1: 19.1, z0: -11.5, z1: 11.5, minColumnH: 5, y0: 0.25, y1: 1 },
    spawn: WINDMILL_FARM.spawn,
    fixed: [25, 25, 30, 40, 50, 80],
  },
  farm_boom: {
    id: 'farm_boom',
    venue: 'farm',
    boom: true,
    targetU: 600000,
    displayTotal: 6000000000,
    area: WINDMILL_FARM.pile.area,
    hmax: WINDMILL_FARM.pile.hmax,
    ramp: WINDMILL_FARM.pile.ramp,
    cornerRadius: WINDMILL_FARM.pile.cornerRadius,
    needleZone: { x0: -11.1, x1: 19.1, z0: -11.5, z1: 11.5, minColumnH: 5, y0: 0.25, y1: 1 },
    spawn: WINDMILL_FARM.spawn,
    fixed: [25, 25, 30, 40, 50, 80],
  },
  escape_field: {
    id: 'escape_field',
    venue: 'escape',
    escape: true,
    targetU: ESCAPE_DATA.targetU,
    displayTotal: ESCAPE_DATA.displayTotal,
    spawn: ESCAPE_DATA.spawn,
    fixed: [],
  },
  siege_classic: {
    id: 'siege_classic',
    venue: 'siege',
    siege: 'classic',
    targetU: 300000,
    displayTotal: 3000000000,
    area: SIEGE_DATA.area,
    hmax: 11,
    ramp: 8,
    cornerRadius: 6,
    needleZone: { x0: -20, x1: 20, z0: -14, z1: 14, minColumnH: 1.5, y0: 0.25, y1: 0.5 },
    spawn: { x: -30, y: 0, z: -25, yaw: 55 },
    fixed: [25, 25, 30, 40, 50, 80],
  },
  siege_boom: {
    id: 'siege_boom',
    venue: 'siege',
    siege: 'boom',
    boom: true,
    targetU: 300000,
    displayTotal: 3000000000,
    area: SIEGE_DATA.area,
    hmax: 11,
    ramp: 8,
    cornerRadius: 6,
    needleZone: { x0: -20, x1: 20, z0: -14, z1: 14, minColumnH: 1.5, y0: 0.25, y1: 0.5 },
    spawn: { x: -30, y: 0, z: -25, yaw: 55 },
    fixed: [25, 25, 30, 40, 50, 80],
  },
  disaster_v1: {
    id: 'disaster_v1',
    venue: 'barn',
    disaster: true,
    targetU: 20000,
    displayTotal: 200000000,
    area: { x0: -14, x1: 14, z0: -8, z1: 8 },
    hmax: 3.8,
    ramp: 2.5,
    cornerRadius: 2,
    needleZone: { x0: -12, x1: 12, z0: -5, z1: 5, minColumnH: 1, y0: 0.25, y1: 0.65 },
    spawn: { x: -20.5, y: 0, z: 0, yaw: 90 },
    fixed: [25, 25, 25],
    loot: { newbie: [], baseIntervalU: 250, baseAmount: 4, earlyBaseGroups: 0, extraEnabled: false },
  },
  straw_monster: {
    id: 'straw_monster',
    venue: 'straw',
    monster: true,
    targetU: 200000,
    displayTotal: 2000000000,
    area: { x0: -14, x1: 18, z0: -13, z1: 13 },
    hmax: 12,
    needleZone: { x0: -12, x1: 15, z0: -11, z1: 11, minColumnH: 0.75, y0: 0.375, y1: 0.625 },
    spawn: { x: -16, y: 0, z: 0, yaw: 90 },
    startTools: ['T01', 'T02', 'T03', 'T04', 'A01', 'A02', 'J01', 'J02'],
    fixed: [20, 25, 30, 40, 50, 80],
  },
}

ENDLESS_STAGES.forEach((st, idx) => {
  const n = idx + 1
  const id = `E0${n}`
  LEVELS[id] = {
    ...st,
    id,
    endless: true,
    index: n,
    randomEveryU: 1500 * Math.max(1, st.targetU / 100000),
    loot: n > 1 ? { newbie: [], earlyBaseGroups: 0 } : undefined,
  }
})

export interface SceneCardDef {
  id: string
  name: string
  image: string
  description: string
  detail: string
  classic: string
  boom: string
}

export const SCENES: SceneCardDef[] = [
  {
    id: 'barn', name: '仓库', image: './ui/home_barn.jpg',
    description: '阳光穿过木窗，干草堆满仓库。沿着木梯，找回藏在草里的针。',
    detail: '10 亿根干草 · 室内木仓', classic: 'barn_main', boom: 'barn_boom',
  },
  {
    id: 'treasure', name: '奇物寻宝仓', image: './ui/home_barn.jpg',
    description: '50 亿根干草下埋着 8 件传家奇物与生锈废铁！升级声呐辨别真假信号，点亮奇物馆图鉴。',
    detail: '50 亿根干草 · 8 件奇物盲盒 · 声呐辨宝', classic: 'treasure_main', boom: 'treasure_boom',
  },
  {
    id: 'daily', name: '每日一针', image: './ui/scene_farm.jpg',
    description: '每天同一座草山、同一根针！开局自带今日特色词缀，刷新今日最快纪录。',
    detail: '每日固定种子 · 6 种每日词缀 · 每日挑战', classic: 'daily_challenge', boom: 'daily_challenge',
  },
  {
    id: 'escape', name: '脱离草场', image: './ui/scene_farm.jpg',
    description: '烧草找零件，升级火具和定位器。烧出一条生路，也可以找到金针再撤离。',
    detail: '100 亿根干草 · 64 件零件 · 双路线', classic: 'escape_field', boom: 'escape_field',
  },
  {
    id: 'siege', name: '稻草人围攻', image: './ui/scene_monster.jpg',
    description: '五轮稻草人，每轮间隔3分钟！破坏65%拦截，每只撞入都移针。不限时找针，挑战最快纪录。',
    detail: '主草堆30亿 · 每只2亿 · 五轮防守', classic: 'siege_classic', boom: 'siege_boom',
  },
  {
    id: 'disaster', name: '分钟救灾挑战', image: './ui/home_barn.jpg',
    description: '七种灾草逐轮来袭！前六轮盲找，第七轮解锁探测；针归位＋封仓才通关。',
    detail: '8分钟挑战 · 单次灾难新增2000万～10亿', classic: 'disaster_v1', boom: 'disaster_v1',
  },
  {
    id: 'farm', name: '农村', image: './ui/scene_farm.jpg',
    description: '走出仓库，来到风车旁的农场。绕过木栅栏，探索一整片大草垛。',
    detail: '60 亿根干草 · 风车农场', classic: 'farm_main', boom: 'farm_boom',
  },
  {
    id: 'straw', name: '草垛成精了', image: './ui/scene_monster.jpg',
    description: '针藏在地面草堆里！稻草人会回填草、转移针，击中亮起的手打断它。',
    detail: '地面 10 亿 · 稻草人 10 亿', classic: 'straw_monster', boom: 'straw_monster',
  },
]

export function lootConfigFor(level: LevelConfig): LootConfig {
  if (!level.loot) return LOOT_CFG
  return { ...LOOT_CFG, ...level.loot }
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  const pad = (v: number) => (v < 10 ? '0' + v : String(v))
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`
}

export function formatMs(ms: number): string {
  const totalSec = Math.max(0, ms) / 1000
  const m = Math.floor(totalSec / 60)
  const s = Math.floor(totalSec % 60)
  const cs = Math.floor((totalSec * 100) % 100)
  const pad = (v: number) => (v < 10 ? '0' + v : String(v))
  return `${pad(m)}:${pad(s)}.${pad(cs)}`
}

export function formatNumber(n: number): string {
  return String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}
