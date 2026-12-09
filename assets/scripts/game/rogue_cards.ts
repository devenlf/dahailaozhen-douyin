// ==================== 无尽海草塔（Roguelite 无限闯关）卡牌与 6 级平衡系统 ====================
// 6 把主武器（Lv1->Lv6 + 超武进化 EVO）
// 12 张流派技能（6 张超武配对核心技 + 6 张跨武器质变技，占 5 流派槽，Lv1->Lv6）
// 10 张原版基础属性与寻针升级卡（不占流派槽，Lv1->Lv6）
// 3 张无限深渊突破卡（Floor 16+ 满级后继续成长）

import { RNG } from './rng'

export const ROGUE_MAX_LV = 6
export const ROGUE_SKILL_SLOTS = 5

export type RogueWeaponId =
  | 'RW_ANIMAL'
  | 'RW_PLASMA'
  | 'RW_THUNDER'
  | 'RW_INCIN'
  | 'RW_VACUUM'
  | 'RW_LASER'

export function isOrangeWeapon(id: string): id is 'RW_PLASMA' | 'RW_VACUUM' {
  return id === 'RW_PLASMA' || id === 'RW_VACUUM'
}

export type RogueSkillId =
  | 'RS_BEAST'
  | 'RS_MAGNET'
  | 'RS_VOLT'
  | 'RS_DUAL'
  | 'RS_STORM'
  | 'RS_FUSION'
  | 'RS_HASTE'
  | 'RS_WIDE'
  | 'RS_PIERCE'
  | 'RS_SCORCH'
  | 'RS_CHAIN'
  | 'RS_SPLIT'

export type RogueBaseId =
  | 'RB_DETECTOR'
  | 'RB_NEEDLE_EYE'
  | 'RB_ANCHOR'
  | 'RB_SPRINT'
  | 'RB_STAMINA'
  | 'RB_JETPACK'
  | 'RB_AURA'
  | 'RB_MIDAS'
  | 'RB_CRATE'
  | 'RB_TIME'

export type RogueInfId = 'RI_POWER' | 'RI_TIME' | 'RI_SLOW'

export type RogueRarity = 'common' | 'rare' | 'epic' | 'legend'

export interface RogueWeaponDef {
  id: RogueWeaponId
  name: string
  evoName: string
  evoSkill: RogueSkillId
  icon: string
  imgIcon?: string
  holdId: string // key in Props.ts HOLDS
  kind: 'animal' | 'plasma' | 'thunder' | 'fire' | 'wind' | 'laser'
  tag: string
  summary: string
  evoDesc: string
  levelDesc: readonly [string, string, string, string, string, string]
  baseRate: number       // baseline U/s or burst equivalent
  baseRadius: number     // meters
  baseRange: number      // meters
  baseCadence: number    // seconds between shots (0 = continuous)
  baseDelay?: number     // laser thermal burn delay (sec) or plasma arming (sec)
}

export interface RogueSkillDef {
  id: RogueSkillId
  name: string
  icon: string
  imgIcon?: string
  category: 'evo_key' | 'synergy'
  pairsWith?: RogueWeaponId
  rarity: RogueRarity
  summary: string
  levelDesc: readonly [string, string, string, string, string, string]
}

export interface RogueBaseDef {
  id: RogueBaseId
  name: string
  icon: string
  imgIcon?: string
  group: 'needle' | 'mobility' | 'utility'
  rarity: RogueRarity
  summary: string
  levelDesc: readonly [string, string, string, string, string, string]
}

export interface RogueInfDef {
  id: RogueInfId
  name: string
  icon: string
  desc: string
}

export const ROGUE_WEAPONS: readonly RogueWeaponDef[] = [
  {
    id: 'RW_ANIMAL',
    name: '动物大炮',
    evoName: '万兽齐奔 · 终极兽炮',
    evoSkill: 'RS_BEAST',
    icon: '🐾',
    imgIcon: 'icon_mech_mouse.png',
    holdId: 'RW_ANIMAL',
    kind: 'animal',
    tag: '活体召唤轰炸',
    summary: '主手连发机械鼠/破坏鸭/饿饿马，落地自动钻草啃食并爆出大坑',
    evoDesc: '每 3 发额外召唤 6 只狂暴兽群横扫，自动追踪移动草团与逃跑金针！',
    levelDesc: [
      '单发机械鼠主炮（1.15s/发），落地自动寻草啃食爆炸',
      '射速 +18%，解锁「破坏鸭」混发潜泳犁沟',
      '【质变】双联弹仓（每发 2 只），啃食速度 +20%',
      '解锁「饿饿马」直线冲撞，撞碎移动草团伤害 +50%',
      '射速再 +18%，所有动物爆炸半径 +25%',
      '【满级】三联齐射 + 18% 狂暴红温动物（3×啃速、2×爆炸）',
    ],
    baseRate: 135,
    baseRadius: 1.5,
    baseRange: 20,
    baseCadence: 1.15,
  },
  {
    id: 'RW_PLASMA',
    name: '电磁炮',
    evoName: '轨道磁暴炮',
    evoSkill: 'RS_MAGNET',
    icon: '⚡',
    imgIcon: 'icon_incinerator_blue.png',
    holdId: 'T05_MECHA',
    kind: 'plasma',
    tag: '延迟爆破陨石坑',
    summary: '连发高速电光等离子球，吸附草面蓄能 0.35~0.5s 后轰出巨型陨石坑',
    evoDesc: '引爆后留下 3 秒蓝色电磁力场，持续融草并强行定身场内逃跑金针！',
    levelDesc: [
      '重型电磁球：每 1.45 秒发射，主爆半径 1.65 米',
      '发射间隔缩至 1.28 秒，爆炸半径增至 1.82 米，吸附后更快引爆',
      '每 1.16 秒一发，半径 2.01 米；爆炸追加两道弧光副爆',
      '发射间隔缩至 1.04 秒，爆炸半径 2.18 米，强化破硬草能力',
      '每 0.94 秒一发，爆炸半径增至 2.38 米',
      '每 0.84 秒一发，半径 2.57 米；双核分裂追加两次轰炸',
    ],
    baseRate: 165,
    baseRadius: 1.65,
    baseRange: 14,
    baseCadence: 1.45,
    baseDelay: 0.5,
  },
  {
    id: 'RW_THUNDER',
    name: '雷霆清草棒',
    evoName: '九霄雷神杵',
    evoSkill: 'RS_VOLT',
    icon: '🌩',
    holdId: 'RW_THUNDER',
    kind: 'thunder',
    tag: '近战横扫 + 引天雷',
    summary: '近距高速电弧挥击 + 连锁跳电，每数击召下垂直天雷劈穿草底',
    evoDesc: '每次挥击爆发 360° 雷暴波，天雷落地形成持续高压电网，触即碳化！',
    levelDesc: [
      '2.8m 扇面电弧横扫 + 1 道连锁跳电',
      '挥击攻速 +15%，横扫半径 +12%，连锁跳电升至 2 道',
      '【质变】四击引天雷：每 4 挥降下直穿草底的垂直天雷柱',
      '横扫扩至 3.6m，跳电优先秒碎移动草团与硬草壳',
      '攻速再 +15%，连锁跳电升至 4 道',
      '【满级】常驻周身雷环 + 每 3 挥降下双天雷柱（4.4m）',
    ],
    baseRate: 175,
    baseRadius: 1.4,
    baseRange: 2.8,
    baseCadence: 0.34,
  },
  {
    id: 'RW_INCIN',
    name: '终极焚烧器',
    evoName: '双持星焰焚天炮',
    evoSkill: 'RS_DUAL',
    icon: '🔥',
    imgIcon: 'icon_incinerator.png',
    holdId: 'T05',
    kind: 'fire',
    tag: '高压持续火龙',
    summary: '零延迟工业级火龙持续横扫，焦痕铺场、清草 DPS 顶尖',
    evoDesc: '左右双持无衰减超宽火龙，烧过地表永久封禁本关再生并向两侧蔓延火线！',
    levelDesc: [
      '工业级持续火龙（射程 6.0m，稳定高 DPS）',
      '清草速率 +18%，射程增至 6.4m',
      '【质变】炙热宽焰：火柱宽度 +16%，自带余烬持续灼烧',
      '清草速率再 +20%，射程增至 7.0m，焦痕更持久',
      '速率再 +20%，对压缩硬草额外 +35% 熔毁伤害',
      '【满级】白炽高温核心（射程 8.0m），烧过地表抑再生 8 秒',
    ],
    baseRate: 155,
    baseRadius: 1.25,
    baseRange: 6.0,
    baseCadence: 0,
  },
  {
    id: 'RW_VACUUM',
    name: '飓风吸草器',
    evoName: '末日双龙飓风',
    evoSkill: 'RS_STORM',
    icon: '🌪',
    imgIcon: 'icon_vacuum.png',
    holdId: 'T06',
    kind: 'wind',
    tag: '负压吸金 + 控针龙卷',
    summary: '强力负压气旋卷草吸金吸气泡，蓄能掀起移动火龙卷自动扫场',
    evoDesc: '常驻最多 3 道高速追踪火龙卷清场，全图金币与强化气泡自动飞来！',
    levelDesc: [
      '负压气旋半径 1.45 米、射程 7 米，吸金范围 9 米',
      '气旋半径 1.68 米、射程 7.56 米，吸金范围 10.5 米',
      '气旋半径 1.94 米、射程 8.12 米；吸草蓄能释放移动火龙卷',
      '气旋半径增至 2.25 米，射程 8.96 米',
      '气旋半径 2.58 米、射程 9.8 米，吸金范围 14 米',
      '气旋半径 2.90 米、射程 10.85 米，持续开火可拖慢并拉近移动金针',
    ],
    baseRate: 132,
    baseRadius: 1.45,
    baseRange: 7.0,
    baseCadence: 0,
  },
  {
    id: 'RW_LASER',
    name: '激光巨枪',
    evoName: '灭世轨道切割炮',
    evoSkill: 'RS_FUSION',
    icon: '🔴',
    holdId: 'RW_LASER',
    kind: 'laser',
    tag: '1-3秒延迟热熔切割',
    summary: '超远穿透红光束刻下蓄热光轨，1~3 秒后整条光轨轰然熔断塌陷！',
    evoDesc: '白炽金红巨束，全线触发连锁热爆，大范围草墙延迟整片汽化！',
    levelDesc: [
      '10m 穿透红光束，照射后 1.5~3.0s 延迟烧断（定点聚焦可加速）',
      '射程 11.5m，熔断宽度 +18%，烧断延迟缩短至 ~2.2s',
      '【质变】热浪爆裂：烧断瞬间沿线爆出侧向热波，延迟 ~2.0s',
      '射程 14m，同时热熔光轨上限 +50%，延迟 ~1.8s',
      '射程 15.5m，持续聚焦升温速度 ×1.7，延迟 ~1.6s',
      '【满级】三棱折射束（17m，1 主 + 2 副同步切割），延迟 ~1.4s',
    ],
    baseRate: 170,
    baseRadius: 0.9,
    baseRange: 10.0,
    baseCadence: 0,
    baseDelay: 2.4,
  },
]

export const ROGUE_WEAPON_BY_ID: Record<RogueWeaponId, RogueWeaponDef> = Object.fromEntries(
  ROGUE_WEAPONS.map(w => [w.id, w]),
) as Record<RogueWeaponId, RogueWeaponDef>

export const ROGUE_SKILLS: readonly RogueSkillDef[] = [
  // ---- 6 张超武配对核心技 ----
  {
    id: 'RS_BEAST',
    name: '兽群狂潮',
    icon: '🐭',
    imgIcon: 'icon_mech_mouse.png',
    category: 'evo_key',
    pairsWith: 'RW_ANIMAL',
    rarity: 'epic',
    summary: '清草蓄能自动放出机械鼠/破坏鸭助战（动物大炮超武钥匙）',
    levelDesc: [
      '清草累计进度自动放出 1 只机械鼠钻草引爆',
      '触发频率 +15%，动物爆炸范围 +10%',
      '触发频率 +30%，混出破坏鸭潜泳开路',
      '触发频率 +45%，动物爆炸范围 +30%',
      '每次自动放出 2 只动物齐冲',
      '【满级】每次放出 3 只（含破坏鸭）；动物大炮单发额外 +1',
    ],
  },
  {
    id: 'RS_MAGNET',
    name: '磁暴共振',
    icon: '🌀',
    category: 'evo_key',
    pairsWith: 'RW_PLASMA',
    rarity: 'epic',
    summary: '周期释放电磁震波清草并减速逃跑金针（电磁炮超武钥匙）',
    levelDesc: [
      '每 4.5s 在命中区释放电磁震波，减速逃跑针 20%',
      '冷却缩至 3.9s，震波半径 +15%',
      '冷却缩至 3.4s，减速升至 30%，清草威力 +25%',
      '冷却缩至 2.9s，震波半径 +35%',
      '冷却缩至 2.4s，减速升至 40%',
      '【满级】每 2.0s 触发双倍震波，可打断金针瞬移读条',
    ],
  },
  {
    id: 'RS_VOLT',
    name: '高压导电',
    icon: '⚡',
    category: 'evo_key',
    pairsWith: 'RW_THUNDER',
    rarity: 'epic',
    summary: '攻击触发连锁跳电清草，专劈移动草团（雷霆清草棒超武钥匙）',
    levelDesc: [
      '攻击 20% 概率迸发 2 道连锁跳电清草',
      '触发率 28%，跳电升至 3 道',
      '触发率 36%，对移动草团伤害翻倍',
      '触发率 45%，跳电升至 4 道',
      '触发率 55%，跳电升至 5 道',
      '【满级】65% 触发 6 道跳电且末梢落雷；雷霆棒跳电翻倍',
    ],
  },
  {
    id: 'RS_DUAL',
    name: '双倍麻烦',
    icon: '🔱',
    category: 'evo_key',
    pairsWith: 'RW_INCIN',
    rarity: 'legend',
    summary: '副手追加同步辅助火力，6 把武器全兼容（终极焚烧器超武钥匙）',
    levelDesc: [
      '副手同步追加 45% 效率辅助攻击（双炮/双棍/双火/双激光）',
      '副手输出效率提升至 55%',
      '副手输出效率提升至 65%',
      '副手输出效率提升至 75%',
      '副手输出效率提升至 88%',
      '【满级】副手 100% 满额同步输出，双持零衰减',
    ],
  },
  {
    id: 'RS_STORM',
    name: '烈焰龙卷',
    icon: '🔥',
    category: 'evo_key',
    pairsWith: 'RW_VACUUM',
    rarity: 'legend',
    summary: '清草蓄满掀起移动火龙卷横扫厚草区（飓风吸草器超武钥匙）',
    levelDesc: [
      '清草蓄满掀起 1 道移动火龙卷席卷草堆',
      '火龙卷威力 +18%，持续时间 +0.8s',
      '龙卷上限升至 2 道，威力 +36%',
      '龙卷移速 +20%，威力 +54%',
      '龙卷蓄能加快 20%，威力 +72%',
      '【满级】最多同时 3 道火龙卷自动寻厚草；飓风蓄能 -30%',
    ],
  },
  {
    id: 'RS_FUSION',
    name: '热能聚变',
    icon: '☄',
    category: 'evo_key',
    pairsWith: 'RW_LASER',
    rarity: 'legend',
    summary: '命中草体延迟二次热爆，显著缩短激光烧断延迟（激光巨枪超武钥匙）',
    levelDesc: [
      '命中草体 1.5s 后二次热爆；激光延迟 -6%',
      '二次热爆范围 +16%；激光延迟 -12%',
      '二次热爆威力 +32%；激光延迟 -18%',
      '二次热爆范围 +48%；激光延迟 -24%',
      '二次热爆威力 +64%；激光延迟 -30%',
      '【满级】热爆连锁引燃周边；激光延迟 -36%（最低锁底 0.95s）',
    ],
  },

  // ---- 6 张跨武器通用质变技 ----
  {
    id: 'RS_HASTE',
    name: '极速充能',
    icon: '⏩',
    category: 'synergy',
    rarity: 'rare',
    summary: '武器攻速、装填、挥速与激光升温速度全面加速',
    levelDesc: [
      '武器攻速 / 装填 / 激光升温 +10%',
      '武器攻速 / 装填 / 激光升温 +20%',
      '武器攻速 / 装填 / 激光升温 +30%',
      '武器攻速 / 装填 / 激光升温 +40%',
      '武器攻速 / 装填 / 激光升温 +50%',
      '【满级】攻速 / 装填 / 激光升温 +62%，后摇大幅缩短',
    ],
  },
  {
    id: 'RS_WIDE',
    name: '广域增幅',
    icon: '💥',
    category: 'synergy',
    rarity: 'rare',
    summary: '所有武器爆炸半径、激光宽度、喷火/吸草/挥棍范围膨胀',
    levelDesc: [
      '全武器作用半径与宽度 +10%',
      '全武器作用半径与宽度 +19%',
      '全武器作用半径与宽度 +28%',
      '全武器作用半径与宽度 +37%',
      '全武器作用半径与宽度 +46%',
      '【满级】全武器范围 +56%，边缘附带推草冲击波',
    ],
  },
  {
    id: 'RS_PIERCE',
    name: '破甲穿刺',
    icon: '🗡',
    category: 'synergy',
    rarity: 'epic',
    summary: '增加射程，对压缩硬草与 Boss 护针草壳造成高额破甲倍率',
    levelDesc: [
      '射程 +8%，对压缩硬草 / Boss 壳伤害 1.4×',
      '射程 +16%，硬草 / Boss 壳伤害 1.7×',
      '射程 +24%，硬草 / Boss 壳伤害 2.0×',
      '射程 +32%，硬草 / Boss 壳伤害 2.3×',
      '射程 +40%，硬草 / Boss 壳伤害 2.6×',
      '【满级】射程 +48%，硬草伤害 2.9×，破壳触发 3 秒狂热',
    ],
  },
  {
    id: 'RS_SCORCH',
    name: '焦土封禁',
    icon: '🌋',
    category: 'synergy',
    rarity: 'rare',
    summary: '清草后在地面留下封禁印记，彻底阻止野草回潮并烫碎滚草团',
    levelDesc: [
      '清草区域 5 秒内禁止野草再生',
      '封禁延长至 7 秒，滚草团经过受灼烧',
      '封禁延长至 9 秒，滚草团减速 30%',
      '封禁延长至 11 秒，滚草团快速消融',
      '封禁延长至 13 秒，封禁范围扩大',
      '【满级】封禁 16 秒，移动草团滚过焦土每秒损失 50% 直接溃散',
    ],
  },
  {
    id: 'RS_CHAIN',
    name: '连环爆破',
    icon: '💣',
    imgIcon: 'icon_bomb.png',
    category: 'synergy',
    rarity: 'rare',
    summary: '累计清草或击碎废铁/移动草团时原地引爆冲击弹，越炸越爽',
    levelDesc: [
      '每清理一片草或碎掉障碍，原地引爆小型冲击弹',
      '冲击弹威力 +16%，半径 +12%',
      '冲击弹威力 +32%，触发门槛降低 15%',
      '冲击弹威力 +48%，半径 +28%',
      '冲击弹威力 +64%，触发门槛降低 30%',
      '【满级】威力 +80%，炸碎废铁/草团可触发二次连锁爆破',
    ],
  },
  {
    id: 'RS_SPLIT',
    name: '多重折射',
    icon: '✨',
    category: 'synergy',
    rarity: 'epic',
    summary: '弹道分裂、激光折射副线、雷霆分叉落雷、火/风两侧溢出副流',
    levelDesc: [
      '35% 概率额外触发 1 道副射线 / 分裂副流',
      '55% 概率额外触发 1 道副射线 / 分裂副流',
      '70% 概率额外触发 2 道副射线 / 分裂副流',
      '85% 概率额外触发 2 道副射线 / 分裂副流',
      '100% 触发 2 道副射线 / 分裂副流',
      '【满级】100% 触发 3 道多重折射 / 分裂弹幕',
    ],
  },
]

export const ROGUE_SKILL_BY_ID: Record<RogueSkillId, RogueSkillDef> = Object.fromEntries(
  ROGUE_SKILLS.map(s => [s.id, s]),
) as Record<RogueSkillId, RogueSkillDef>

export const ROGUE_BASES: readonly RogueBaseDef[] = [
  {
    id: 'RB_DETECTOR',
    name: '金属探测器 · 声呐',
    icon: '📡',
    group: 'needle',
    rarity: 'rare',
    summary: '原版 M03+M04：四档找针测距、声呐过滤废铁假针、方位箭头与移动针减速',
    levelDesc: [
      '解锁四档距离金属探测器，提示离针多远',
      '探测器刷新提速，感应距离扩大',
      '【声呐滤波】自动过滤生锈废铁与幻影假针！',
      '【方位锁定】HUD 实时显示金针相对方向箭头',
      '【轨迹追踪】标记移动金针轨迹并使其移速 -35%',
      '【满级】全图声呐脉冲定位，移动金针移速 -50%',
    ],
  },
  {
    id: 'RB_NEEDLE_EYE',
    name: '金针感应 · 隔空摄针',
    icon: '🧭',
    group: 'needle',
    rarity: 'legend',
    summary: '放宽金针暴露判定、透草泛金光并大幅扩大隔空拾取/放回范围',
    levelDesc: [
      '金针更容易暴露，靠近 4m 泛出透草微光，拾取距 2.0m',
      '透草感应距 6m，拾取/放回范围扩至 2.5m',
      '透草感应距 8m，少清一层草即可提前露头',
      '透草感应距 10m，拾取/放回范围扩至 3.3m',
      '透草感应距 12m，靠近自动微吸金针',
      '【满级】14m 透草金光信标，4.5m 内自动隔空吸针入手',
    ],
  },
  {
    id: 'RB_ANCHOR',
    name: '磁力锚定',
    icon: '🧲',
    group: 'needle',
    rarity: 'epic',
    summary: '电磁锁链压制附近逃跑金针，禁止其受惊瞬移！',
    levelDesc: [
      '5m 内施加电磁锚定：禁止金针瞬移，移速 -30%',
      '锚定半径扩至 7m，移速压制 -42%',
      '锚定半径扩至 9m，移速压制 -54%',
      '锚定半径扩至 11m，移速压制 -65%',
      '锚定半径扩至 13m，移速压制 -75%',
      '【满级】16m 超大定身场，逃跑金针移速 -85% 近乎定身',
    ],
  },
  {
    id: 'RB_SPRINT',
    name: '冲锋 · 肾上腺素',
    icon: '🏃',
    imgIcon: 'ui_dash.png',
    group: 'mobility',
    rarity: 'rare',
    summary: '原版 C01+C03+C04：解锁冲锋加速，Lv3 解锁人形推土机撞草',
    levelDesc: [
      '解锁冲锋，移动与冲刺速度 +8%',
      '移动与冲刺速度 +15%',
      '【强力冲锋】解锁人形推土机，冲锋直接撞穿厚草与草团！',
      '移动与冲刺速度 +28%，撞草范围扩大',
      '移动与冲刺速度 +34%，撞草效率 +50%',
      '【满级】移速 +40%，撞碎移动草团后移速爆发',
    ],
  },
  {
    id: 'RB_STAMINA',
    name: '心肺强化',
    icon: '🫁',
    group: 'mobility',
    rarity: 'rare',
    summary: '原版 C02：大幅增加冲锋/喷气体力上限与恢复速度',
    levelDesc: [
      '体力上限 +1.2s，体力恢复速度 +18%',
      '体力上限 +2.4s，体力恢复速度 +36%',
      '体力上限 +3.6s，体力恢复速度 +54%',
      '体力上限 +4.8s，体力恢复速度 +72%',
      '体力上限 +6.0s，体力恢复速度 +90%',
      '【满级】体力 +7.2s、恢复 +108%，畅快无限冲刺',
    ],
  },
  {
    id: 'RB_JETPACK',
    name: '二段跳 · 喷气背包',
    icon: '🚀',
    imgIcon: 'ui_jump.png',
    group: 'mobility',
    rarity: 'rare',
    summary: '原版 J01+J02：二段跳与空中喷气悬浮，居高俯瞰草海找针',
    levelDesc: [
      '解锁「二段跳」，空中可再跳一次',
      '解锁「喷气背包」（燃料 2.5s），按住跳跃悬浮俯瞰',
      '喷气燃料升至 3.5s，升空更快',
      '喷气燃料升至 4.5s，充能提速',
      '喷气燃料升至 5.5s，空中机动增强',
      '【满级】7.0s 超长燃料，高空俯瞰切割无压力',
    ],
  },
  {
    id: 'RB_AURA',
    name: '电流光环',
    icon: '⚡',
    group: 'utility',
    rarity: 'epic',
    summary: '原版 M02：周身自动电击清草并扩大吸金币半径，克制近身草团',
    levelDesc: [
      '周身 1.1m 持续电草，吸金币范围 +1.1m',
      '周身电草 1.45m，吸金币范围 +2.2m',
      '周身电草 1.8m，自动消融近身再生草',
      '周身电草 2.2m，吸金币范围 +4.4m',
      '周身电草 2.6m，清草威力翻倍',
      '【满级】3.0m 雷电光环 + 6.6m 吸金，近身草团瞬间蒸发',
    ],
  },
  {
    id: 'RB_MIDAS',
    name: '点石成金',
    icon: '🪙',
    imgIcon: 'icon_coin.png',
    group: 'utility',
    rarity: 'legend',
    summary: '原版 M01：大幅提升大金币概率与金币收益，Lv3/6 充能升级所需金币降低',
    levelDesc: [
      '×3 大金币概率 +7%，金币收益 +20%',
      '×3 大金币概率 +14%，金币收益 +40%',
      '×3 大金币概率 +21%，金币收益 +60%，充能所需金币 -10%！',
      '×3 大金币概率 +28%，金币收益 +80%',
      '×3 大金币概率 +35%，金币收益 +100%',
      '【满级】42% 大金币 + 120% 收益，充能所需金币 -20%',
    ],
  },
  {
    id: 'RB_CRATE',
    name: '延长保修 · 好事成双',
    icon: '📦',
    imgIcon: 'icon_crate.png',
    group: 'utility',
    rarity: 'epic',
    summary: '原版 X01+X02：强化气泡更久、开箱双倍收益并增加每关补给箱',
    levelDesc: [
      '强化气泡持续 +25%，计时沙漏延秒 +15%',
      '【好事成双】开箱金币翻倍，并额外多掉 1 个强化气泡！',
      '每关额外多刷 2 个补给/沙漏箱，时长 +60%',
      '每关额外多刷 3 个补给/沙漏箱，时长 +85%',
      '每关额外多刷 4 个补给/沙漏箱，时长 +105%',
      '【满级】时长 +130%，每关额外 5 箱且含高额沙漏补给',
    ],
  },
  {
    id: 'RB_TIME',
    name: '时间沙漏',
    icon: '⏳',
    group: 'utility',
    rarity: 'epic',
    summary: '增加每关基础时限，清草与碎障自动返还秒数',
    levelDesc: [
      '每关基础时限 +10s，每清 10% 草量返还 +1.5s',
      '基础时限 +20s，清草返还 +2.3s',
      '基础时限 +30s，击碎废铁/移动草团也返还 +2s',
      '基础时限 +40s，清草返还 +3.8s',
      '基础时限 +50s，清草返还 +4.6s',
      '【满级】基础时限 +60s，清草每 10% 返还 +5.5s',
    ],
  },
]

export const ROGUE_BASE_BY_ID: Record<RogueBaseId, RogueBaseDef> = Object.fromEntries(
  ROGUE_BASES.map(b => [b.id, b]),
) as Record<RogueBaseId, RogueBaseDef>

export const ROGUE_INF_CARDS: readonly RogueInfDef[] = [
  { id: 'RI_POWER', name: '无限突破 · 火力过载', icon: '🌟', desc: '全武器清草与爆炸威力永久 +8%（可无限叠加）' },
  { id: 'RI_TIME', name: '无限突破 · 时光延展', icon: '⏳', desc: '每关基础倒计时永久 +10 秒（可无限叠加）' },
  { id: 'RI_SLOW', name: '无限突破 · 重力迟滞', icon: '⚓', desc: '移动金针与滚草团移速永久 -12%（可叠加至上限 60%）' },
]

// ==================== Draft Card Model & Computed Stats ====================

export type RogueCardKind = 'weapon_pick' | 'weapon_up' | 'weapon_evo' | 'skill' | 'base' | 'infinite'

export interface RogueDraftOption {
  uid: string
  kind: RogueCardKind
  id: string
  name: string
  icon: string
  imgIcon?: string
  rarity: RogueRarity
  fromLv: number
  toLv: number
  maxLv: number
  badge: string
  desc: string
  subDesc?: string
}

export function isOrangeWeaponPick(opt: RogueDraftOption): boolean {
  return opt.kind === 'weapon_pick' && isOrangeWeapon(opt.id)
}

export function ownsRogueWeaponEntitlement(id: string, adFree: boolean, mecha: boolean, storm: boolean): boolean {
  return adFree || (id === 'RW_PLASMA' && mecha) || (id === 'RW_VACUUM' && storm)
}

export interface RogueDraftState {
  /** weapon_unlock = Boss reward「新武器三选一」(only while some weapons are not owned yet). */
  phase: 'opening_weapon' | 'opening_skill' | 'floor_clear' | 'weapon_unlock'
  floor: number
  drawsLeft: number
  picksRemaining: number // normally 1; becomes 2 when Boss double-pick activated
  isBossReward: boolean
  options: RogueDraftOption[]
  /** Successful refreshes on this hand, including the first free one. */
  rerollsUsed: number
  doubleUsedThisDraft: boolean
}

/** One free reroll, followed by up to two rewarded rerolls. */
export const ROGUE_REROLL_LIMIT = 3
/** Time-up extensions per tower run (rewarded video / ad-free pass) and the seconds each one adds. */
export const ROGUE_REVIVE_LIMIT = 5
export const ROGUE_REVIVE_SEC = 60
/** Coins granted when a brand-new tower run starts (fills the charge bar right away). */
export const ROGUE_START_COINS = 100
/** RI_SLOW stops at this level (hazard slow is capped at 60%). */
export const ROGUE_INF_SLOW_MAX = 5

/** Charge bar: coins needed to go from `lv` to `lv + 1` (before the 点石成金 discount). */
export function rogueChargeBaseReq(lv: number): number {
  const l = Math.max(1, Math.floor(lv))
  return Math.round((100 * Math.pow(1.35, l - 1)) / 5) * 5
}
/** Passive bonus per charge level above Lv1. */
export const ROGUE_CHARGE_POWER_PER_LV = 0.04
export const ROGUE_CHARGE_SPEED_PER_LV = 0.015
export const ROGUE_CHARGE_SPEED_CAP = 0.3
/** High-quality card weight bonus per charge level above Lv1. */
export const ROGUE_CHARGE_QUALITY_PER_LV = 0.1

function newWeaponBadge(w: RogueWeaponDef, first: boolean): string {
  return `${first ? '初始武器' : '新武器'} · Lv1起步 · ${w.tag}`
}

/** Normalizes a persisted draft (incl. pre-1.0.10 saves that used coin rerolls). */
export function normalizeRogueDraft(raw: any): RogueDraftState | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.options)) return null
  const d = JSON.parse(JSON.stringify(raw))
  const oldUses = (Number(d.rerollCount) || 0) + (d.adRerollUsed ? 1 : 0)
  const used = Number(d.rerollsUsed ?? d.adRerollsUsed ?? oldUses)
  d.rerollsUsed = Number.isFinite(used) ? Math.max(0, Math.min(ROGUE_REROLL_LIMIT, Math.floor(used))) : 0
  delete d.adRerollsUsed
  delete d.adRerollUsed
  delete d.rerollCount
  delete d.freeRerollsLeft
  d.doubleUsedThisDraft = Boolean(d.doubleUsedThisDraft)
  for (const opt of d.options as RogueDraftOption[]) {
    if (opt.kind === 'skill') {
      const def = ROGUE_SKILL_BY_ID[opt.id as RogueSkillId]
      if (def) opt.rarity = def.rarity
    } else if (opt.kind === 'base') {
      const def = ROGUE_BASE_BY_ID[opt.id as RogueBaseId]
      if (def) opt.rarity = def.rarity
    } else if (opt.kind === 'weapon_pick' || opt.kind === 'weapon_up') {
      const w = ROGUE_WEAPON_BY_ID[opt.id as RogueWeaponId]
      if (!w) continue
      if (opt.kind === 'weapon_pick') {
        opt.fromLv = 0
        opt.toLv = 1
        opt.rarity = isOrangeWeapon(w.id) ? 'legend' : 'rare'
        opt.desc = w.summary
        const prefix = opt.badge?.startsWith('👑 Boss 保底 · ') ? '👑 Boss 保底 · ' : ''
        opt.badge = prefix + newWeaponBadge(w, d.phase === 'opening_weapon')
      } else if (isOrangeWeapon(w.id)) {
        opt.rarity = 'legend'
        opt.desc = w.levelDesc[opt.toLv - 1]
      }
    }
  }
  return d
}

export interface RogueWeaponState {
  lv: number
  evo: boolean
}

export interface RogueBuildSnapshot {
  /** Held weapon (kept for older readers such as the saves page). */
  weaponId: RogueWeaponId | null
  weaponLv: number
  weaponEvo: boolean
  /** All owned weapons (1.0.10+). */
  weapons?: Partial<Record<RogueWeaponId, RogueWeaponState>>
  weaponOrder?: RogueWeaponId[]
  skills: Partial<Record<RogueSkillId, number>>
  bases: Partial<Record<RogueBaseId, number>>
  inf: Partial<Record<RogueInfId, number>>
  chargeLv?: number
}

export interface RogueComputedStats {
  weaponDef: RogueWeaponDef
  weaponLv: number
  weaponEvo: boolean
  // Multiplicative groups (additive inside each group!)
  rateMul: number        // haste + weapon level + inf power
  radiusMul: number      // wide + weapon level
  rangeMul: number       // pierce + weapon level
  cadenceMul: number     // < 1 means faster firing
  dualMul: number        // 0 = none, 0.45..1.0 = secondary offhand ratio
  splitCount: number     // 0..3 extra beams/sub-orbs/sub-animals
  splitChance: number    // 0..1
  hardHayMul: number     // damage multiplier vs compressed hard hay & boss shell
  laserDelaySec: number  // 0.95..3.0s effective laser thermal burn delay
  laserFocusMul: number  // 1.3..1.7x acceleration when continuously focusing
  scorchSec: number      // 0..16s ground regrowth block duration
  chainBoomLv: number
  // Weapon / Key skill levels
  beastLv: number
  magnetLv: number
  voltLv: number
  dualLv: number
  stormLv: number
  fusionLv: number
  // Base attribute levels & derived values
  detectorLv: number
  needleEyeLv: number
  anchorLv: number
  sprintLv: number
  staminaLv: number
  jetpackLv: number
  auraLv: number
  midasLv: number
  crateLv: number
  timeLv: number
  // Derived gameplay bonuses
  moveSpeedMul: number
  staminaBonusSec: number
  staminaRegenMul: number
  jetpackFuelSec: number
  auraRadius: number
  magnetRadiusBonus: number
  coinMul: number
  bigCoinChance: number
  buffDurMul: number
  extraCrates: number
  bonusStartTimeSec: number
  timeRefundPer10Pct: number
  needleRevealBonus: number
  needleGlowRange: number
  needlePickRange: number
  anchorRange: number
  anchorSlowMul: number // e.g. 0.4 means needle moves at 40% speed
  globalHazardSlowMul: number
  /** Charge-bar requirement multiplier from 点石成金 (1 / 0.9 / 0.8). */
  chargeReqMul: number
  chargeLv: number
}

export class RogueBuild {
  /** Owned weapons in acquisition order — all 6 can be owned; only the held one fires. */
  weaponOrder: RogueWeaponId[] = []
  weapons: Partial<Record<RogueWeaponId, RogueWeaponState>> = {}
  activeWeapon: RogueWeaponId | null = null
  skills: Partial<Record<RogueSkillId, number>> = {}
  bases: Partial<Record<RogueBaseId, number>> = {}
  inf: Partial<Record<RogueInfId, number>> = {}
  /** 金币充能条等级（Lv1 起）：每级被动火力/移速加成，并提高高品质卡出现概率。 */
  chargeLv = 1
  // ---- Held-weapon accessors (most gameplay reads the held weapon through these) ----
  get weaponId(): RogueWeaponId | null {
    return this.activeWeapon
  }

  set weaponId(id: RogueWeaponId | null) {
    if (!id) {
      this.activeWeapon = null
      return
    }
    this.ensureWeapon(id, 1)
    this.activeWeapon = id
  }

  get weaponLv(): number {
    return this.activeWeapon ? this.weaponLvOf(this.activeWeapon) : 0
  }

  set weaponLv(v: number) {
    if (this.activeWeapon) this.ensureWeapon(this.activeWeapon, 1).lv = Math.max(1, Math.min(ROGUE_MAX_LV, Math.floor(v)))
  }

  get weaponEvo(): boolean {
    return this.activeWeapon ? this.weaponEvoOf(this.activeWeapon) : false
  }

  set weaponEvo(v: boolean) {
    if (this.activeWeapon) this.ensureWeapon(this.activeWeapon, 1).evo = Boolean(v)
  }

  weaponIds(): RogueWeaponId[] {
    return this.weaponOrder.filter(id => (this.weapons[id]?.lv || 0) > 0)
  }

  ownsWeapon(id: string | null | undefined): boolean {
    return Boolean(id && (this.weapons[id as RogueWeaponId]?.lv || 0) > 0)
  }

  weaponLvOf(id: RogueWeaponId): number {
    return this.weapons[id]?.lv || 0
  }

  weaponEvoOf(id: RogueWeaponId): boolean {
    return Boolean(this.weapons[id]?.evo)
  }

  unownedWeapons(): RogueWeaponDef[] {
    return ROGUE_WEAPONS.filter(w => !this.ownsWeapon(w.id))
  }

  /** Switch the held weapon (only owned ones). */
  switchWeapon(id: RogueWeaponId): boolean {
    if (!this.ownsWeapon(id) || this.activeWeapon === id) return false
    this.activeWeapon = id
    return true
  }

  private ensureWeapon(id: RogueWeaponId, startLv: number): RogueWeaponState {
    let st = this.weapons[id]
    if (!st || st.lv <= 0) {
      st = { lv: Math.max(1, Math.min(ROGUE_MAX_LV, startLv)), evo: false }
      this.weapons[id] = st
      if (this.weaponOrder.indexOf(id) < 0) this.weaponOrder.push(id)
    }
    return st
  }

  skillIds(): RogueSkillId[] {
    return Object.keys(this.skills).filter(k => (this.skills[k as RogueSkillId] || 0) > 0) as RogueSkillId[]
  }

  baseIds(): RogueBaseId[] {
    return Object.keys(this.bases).filter(k => (this.bases[k as RogueBaseId] || 0) > 0) as RogueBaseId[]
  }

  skillLv(id: RogueSkillId): number {
    return this.skills[id] || 0
  }

  baseLv(id: RogueBaseId): number {
    return this.bases[id] || 0
  }

  infLv(id: RogueInfId): number {
    return this.inf[id] || 0
  }

  canEvolveWeapon(id: RogueWeaponId | null = this.activeWeapon): boolean {
    if (!id || !this.ownsWeapon(id) || this.weaponEvoOf(id) || this.weaponLvOf(id) < ROGUE_MAX_LV) return false
    return this.skillLv(ROGUE_WEAPON_BY_ID[id].evoSkill) >= 1
  }

  applyOption(opt: RogueDraftOption) {
    if (opt.kind === 'weapon_pick') {
      const wid = opt.id as RogueWeaponId
      if (!ROGUE_WEAPON_BY_ID[wid] || this.ownsWeapon(wid)) return
      this.ensureWeapon(wid, 1)
      if (!this.activeWeapon) this.activeWeapon = wid
    } else if (opt.kind === 'weapon_up') {
      const wid = (this.ownsWeapon(opt.id) ? opt.id : this.activeWeapon) as RogueWeaponId | null
      if (!wid) return
      const st = this.ensureWeapon(wid, 1)
      st.lv = Math.min(ROGUE_MAX_LV, st.lv + 1)
    } else if (opt.kind === 'weapon_evo') {
      const wid = (this.ownsWeapon(opt.id) ? opt.id : this.activeWeapon) as RogueWeaponId | null
      if (!wid) return
      const st = this.ensureWeapon(wid, ROGUE_MAX_LV)
      st.lv = ROGUE_MAX_LV
      st.evo = true
    } else if (opt.kind === 'skill') {
      const sid = opt.id as RogueSkillId
      this.skills[sid] = Math.min(ROGUE_MAX_LV, (this.skills[sid] || 0) + 1)
    } else if (opt.kind === 'base') {
      const bid = opt.id as RogueBaseId
      this.bases[bid] = Math.min(ROGUE_MAX_LV, (this.bases[bid] || 0) + 1)
    } else if (opt.kind === 'infinite') {
      const iid = opt.id as RogueInfId
      this.inf[iid] = (this.inf[iid] || 0) + 1
    }
  }

  computeStats(): RogueComputedStats {
    const wid: RogueWeaponId = this.weaponId || 'RW_INCIN'
    const w = ROGUE_WEAPON_BY_ID[wid]
    const wLv = Math.max(1, Math.min(ROGUE_MAX_LV, this.weaponLv || 1))
    const evo = this.weaponEvo

    const beastLv = this.skillLv('RS_BEAST')
    const magnetLv = this.skillLv('RS_MAGNET')
    const voltLv = this.skillLv('RS_VOLT')
    const dualLv = this.skillLv('RS_DUAL')
    const stormLv = this.skillLv('RS_STORM')
    const fusionLv = this.skillLv('RS_FUSION')

    const hasteLv = this.skillLv('RS_HASTE')
    const wideLv = this.skillLv('RS_WIDE')
    const pierceLv = this.skillLv('RS_PIERCE')
    const scorchLv = this.skillLv('RS_SCORCH')
    const chainBoomLv = this.skillLv('RS_CHAIN')
    const splitLv = this.skillLv('RS_SPLIT')

    const detectorLv = this.baseLv('RB_DETECTOR')
    const needleEyeLv = this.baseLv('RB_NEEDLE_EYE')
    const anchorLv = this.baseLv('RB_ANCHOR')
    const sprintLv = this.baseLv('RB_SPRINT')
    const staminaLv = this.baseLv('RB_STAMINA')
    const jetpackLv = this.baseLv('RB_JETPACK')
    const auraLv = this.baseLv('RB_AURA')
    const midasLv = this.baseLv('RB_MIDAS')
    const crateLv = this.baseLv('RB_CRATE')
    const timeLv = this.baseLv('RB_TIME')

    const infPower = this.infLv('RI_POWER')
    const infTime = this.infLv('RI_TIME')
    const infSlow = this.infLv('RI_SLOW')

    // ---- Balanced 6-level growth (group-additive, cross-group-multiplicative) ----
    // Weapon Lv1->Lv6 base curve: 1.0 -> 1.22 -> 1.50 -> 1.80 -> 2.15 -> 2.55 (EVO -> 3.45)
    const wCurve = [1.0, 1.22, 1.50, 1.80, 2.15, 2.55][wLv - 1] * (evo ? 1.38 : 1.0)
    const hasteBonus = [0, 0.10, 0.20, 0.30, 0.40, 0.50, 0.62][hasteLv]
    const chargeBonus = Math.max(0, this.chargeLv - 1)
    const rateMul = wCurve * (1 + hasteBonus) * (1 + infPower * 0.08) * (1 + chargeBonus * ROGUE_CHARGE_POWER_PER_LV)

    const radiusByLevel = wid === 'RW_VACUUM'
      ? [1, 1.16, 1.34, 1.55, 1.78, 2]
      : [1, 1.10, 1.22, 1.32, 1.44, 1.56]
    const wRadCurve = radiusByLevel[wLv - 1] * (evo ? 1.15 : 1)
    const wideBonus = [0, 0.10, 0.19, 0.28, 0.37, 0.46, 0.56][wideLv]
    const radiusMul = wRadCurve * (1 + wideBonus)

    const wRngCurve = [1.0, 1.08, 1.16, 1.28, 1.40, 1.55][wLv - 1] * (evo ? 1.12 : 1.0)
    const pierceRng = pierceLv * 0.08
    const rangeMul = wRngCurve * (1 + pierceRng)

    const wCadenceScale = [1.0, 0.88, 0.80, 0.72, 0.65, 0.58][wLv - 1] * (evo ? 0.84 : 1.0)
    const cadenceMul = Math.max(0.28, wCadenceScale / (1 + hasteBonus))

    const dualMul =
      evo && wid === 'RW_INCIN'
        ? 1.0
        : [0, 0.45, 0.55, 0.65, 0.75, 0.88, 1.0][dualLv]

    const splitCount = splitLv <= 0 ? 0 : splitLv <= 2 ? 1 : splitLv <= 5 ? 2 : 3
    const splitChance = [0, 0.35, 0.55, 0.70, 0.85, 1.0, 1.0][splitLv]

    let hardHayMul = pierceLv > 0 ? 1.1 + pierceLv * 0.3 : 1.0
    if (wid === 'RW_INCIN' && wLv >= 5) hardHayMul *= 1.35
    if (wid === 'RW_PLASMA' && wLv >= 4) hardHayMul *= 1.25

    // Laser thermal burn delay: Lv1=2.4s -> Lv6=1.4s, reduced by RS_FUSION (-6%/lv), hard floor 0.95s!
    const baseLaserDelay = [2.4, 2.2, 2.0, 1.8, 1.6, 1.4][wLv - 1] * (evo ? 0.85 : 1.0)
    const fusionCut = 1 - fusionLv * 0.06
    const laserDelaySec = Math.max(0.95, baseLaserDelay * fusionCut / (1 + hasteBonus * 0.35))
    const laserFocusMul = wLv >= 5 ? 1.7 : 1.35

    let scorchSec = [0, 5, 7, 9, 11, 13, 16][scorchLv]
    if (wid === 'RW_INCIN' && wLv >= 6) scorchSec = Math.max(scorchSec, evo ? 30 : 8)

    const moveSpeedMul = (1 + [0, 0.08, 0.15, 0.22, 0.28, 0.34, 0.40][sprintLv]) * (1 + Math.min(ROGUE_CHARGE_SPEED_CAP, chargeBonus * ROGUE_CHARGE_SPEED_PER_LV))
    const staminaBonusSec = staminaLv * 1.2
    const staminaRegenMul = 1 + staminaLv * 0.18
    const jetpackFuelSec = jetpackLv >= 2 ? [0, 0, 2.5, 3.5, 4.5, 5.5, 7.0][jetpackLv] : 0
    const auraRadius = auraLv > 0 ? [0, 1.1, 1.45, 1.8, 2.2, 2.6, 3.0][auraLv] : 0
    const magnetRadiusBonus = auraLv * 1.1 + (wid === 'RW_VACUUM' ? [0, 1.5, 2.5, 3.5, 5.0, 6.5][wLv - 1] : 0)
    const coinMul = 1 + midasLv * 0.20
    const bigCoinChance = midasLv * 0.07
    const buffDurMul = 1 + [0, 0.25, 0.45, 0.60, 0.85, 1.05, 1.30][crateLv]
    const extraCrates = crateLv >= 3 ? crateLv : crateLv >= 2 ? 1 : 0
    const bonusStartTimeSec = timeLv * 10 + infTime * 10
    const timeRefundPer10Pct = [0, 1.5, 2.3, 3.0, 3.8, 4.6, 5.5][timeLv]

    const needleRevealBonus = needleEyeLv * 1.5
    const needleGlowRange = needleEyeLv > 0 ? 2 + needleEyeLv * 2 : 0 // 4m -> 14m
    const needlePickRange = 1.6 + needleEyeLv * 0.48 // 2.08m -> 4.48m
    const anchorRange = anchorLv > 0 ? [0, 5, 7, 9, 11, 13, 16][anchorLv] : 0
    const anchorSlowMul = anchorLv > 0 ? [1, 0.70, 0.58, 0.46, 0.35, 0.25, 0.15][anchorLv] : 1
    const globalHazardSlowMul = Math.max(0.40, 1 - infSlow * 0.12)
    const chargeReqMul = midasLv >= 6 ? 0.8 : midasLv >= 3 ? 0.9 : 1

    return {
      weaponDef: w,
      weaponLv: wLv,
      weaponEvo: evo,
      rateMul,
      radiusMul,
      rangeMul,
      cadenceMul,
      dualMul,
      splitCount,
      splitChance,
      hardHayMul,
      laserDelaySec,
      laserFocusMul,
      scorchSec,
      chainBoomLv,
      beastLv,
      magnetLv,
      voltLv,
      dualLv,
      stormLv,
      fusionLv,
      detectorLv,
      needleEyeLv,
      anchorLv,
      sprintLv,
      staminaLv,
      jetpackLv,
      auraLv,
      midasLv,
      crateLv,
      timeLv,
      moveSpeedMul,
      staminaBonusSec,
      staminaRegenMul,
      jetpackFuelSec,
      auraRadius,
      magnetRadiusBonus,
      coinMul,
      bigCoinChance,
      buffDurMul,
      extraCrates,
      bonusStartTimeSec,
      timeRefundPer10Pct,
      needleRevealBonus,
      needleGlowRange,
      needlePickRange,
      anchorRange,
      anchorSlowMul,
      globalHazardSlowMul,
      chargeReqMul,
      chargeLv: this.chargeLv,
    }
  }

  // ==================== 3-Choice Draft Option Generators ====================

  makeWeaponPickOptions(seed: number): RogueDraftOption[] {
    return this.makeNewWeaponOptions(seed, this.unownedWeapons().filter(w => !isOrangeWeapon(w.id)))
  }

  private skillOption(s: RogueSkillDef): RogueDraftOption {
    const cur = this.skillLv(s.id)
    const next = Math.min(ROGUE_MAX_LV, cur + 1)
    const paired = Boolean(s.pairsWith && this.ownsWeapon(s.pairsWith))
    return {
      uid: `sk_${s.id}_${next}`,
      kind: 'skill',
      id: s.id,
      name: s.name,
      icon: s.icon,
      imgIcon: s.imgIcon,
      rarity: s.rarity,
      fromLv: cur,
      toLv: next,
      maxLv: ROGUE_MAX_LV,
      badge: paired ? `超武钥匙 · Lv${cur}→${next}` : cur === 0 ? '新流派技能' : `技能升星 · Lv${cur}→${next}`,
      desc: s.levelDesc[next - 1],
      subDesc: paired && s.pairsWith ? `配合「${ROGUE_WEAPON_BY_ID[s.pairsWith].name} Lv6」可进化超武` : s.summary,
    }
  }

  private baseOption(b: RogueBaseDef): RogueDraftOption {
    const cur = this.baseLv(b.id)
    const next = Math.min(ROGUE_MAX_LV, cur + 1)
    const grpLabel = b.group === 'needle' ? '寻针天赋' : b.group === 'mobility' ? '身法加点' : '基础属性'
    return {
      uid: `bs_${b.id}_${next}`,
      kind: 'base',
      id: b.id,
      name: b.name,
      icon: b.icon,
      imgIcon: b.imgIcon,
      rarity: b.rarity,
      fromLv: cur,
      toLv: next,
      maxLv: ROGUE_MAX_LV,
      badge: `${grpLabel} · 不占技能槽`,
      desc: b.levelDesc[next - 1],
      subDesc: cur === 0 ? b.summary : `Lv${cur} → Lv${next}（基础属性叠加）`,
    }
  }

  /** Super-evolution card for an owned Lv6 weapon whose key skill is owned. */
  private weaponEvoOption(id: RogueWeaponId): RogueDraftOption {
    const w = ROGUE_WEAPON_BY_ID[id]
    return {
      uid: `wevo_${w.id}`,
      kind: 'weapon_evo',
      id: w.id,
      name: w.evoName,
      icon: w.icon,
      imgIcon: w.imgIcon,
      rarity: 'legend',
      fromLv: ROGUE_MAX_LV,
      toLv: ROGUE_MAX_LV,
      maxLv: ROGUE_MAX_LV,
      badge: '✨ 超武终极进化',
      desc: w.evoDesc,
      subDesc: `由「${w.name} Lv6」+「${ROGUE_SKILL_BY_ID[w.evoSkill].name}」融合进化`,
    }
  }

  /** +1 level card for a specific owned weapon (null when maxed / not owned). */
  weaponLevelOption(id: RogueWeaponId): RogueDraftOption | null {
    if (!this.ownsWeapon(id)) return null
    const w = ROGUE_WEAPON_BY_ID[id]
    const cur = this.weaponLvOf(id)
    if (cur >= ROGUE_MAX_LV) return null
    const next = cur + 1
    const held = this.activeWeapon === id
    return {
      uid: `wup_${w.id}_${next}`,
      kind: 'weapon_up',
      id: w.id,
      name: w.name,
      icon: w.icon,
      imgIcon: w.imgIcon,
      rarity: isOrangeWeapon(id) ? 'legend' : next === 3 || next === 6 ? 'epic' : 'rare',
      fromLv: cur,
      toLv: next,
      maxLv: ROGUE_MAX_LV,
      badge: `武器升级 · Lv${cur}→${next}${this.weaponIds().length > 1 ? (held ? ' · 手持' : ' · 备用') : ''}`,
      desc: w.levelDesc[next - 1],
      subDesc: next === ROGUE_MAX_LV ? `满级后配合「${ROGUE_SKILL_BY_ID[w.evoSkill].name}」即可进化超武！` : w.tag,
    }
  }

  /** Card for obtaining a weapon not owned yet. */
  newWeaponOption(w: RogueWeaponDef, idx = 0): RogueDraftOption {
    const first = this.weaponIds().length === 0
    return {
      uid: `wp_${w.id}_${idx}`,
      kind: 'weapon_pick',
      id: w.id,
      name: w.name,
      icon: w.icon,
      imgIcon: w.imgIcon,
      rarity: isOrangeWeapon(w.id) ? 'legend' : 'rare',
      fromLv: 0,
      toLv: 1,
      maxLv: ROGUE_MAX_LV,
      badge: newWeaponBadge(w, first),
      desc: w.summary,
      subDesc: first
        ? `配对超武钥匙：「${ROGUE_SKILL_BY_ID[w.evoSkill].name}」→ ${w.evoName}`
        : `加入武器栏，可随时切换 · 超武钥匙「${ROGUE_SKILL_BY_ID[w.evoSkill].name}」`,
    }
  }

  /** Boss reward「新武器三选一」: up to 3 weapons not owned yet. */
  makeNewWeaponOptions(seed: number, candidates = this.unownedWeapons()): RogueDraftOption[] {
    const rng = new RNG(seed)
    const pool = [...candidates]
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rng.int(0, i)
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t
    }
    return pool.slice(0, 3).map((w, idx) => this.newWeaponOption(w, idx))
  }

  makeOpeningSkillOptions(seed: number): RogueDraftOption[] {
    const rng = new RNG(seed)
    const out: RogueDraftOption[] = []
    const used = new Set<string>()

    // Slot 1: weapon's matching evo-key skill (guaranteed synergy!)
    const w = this.weaponId ? ROGUE_WEAPON_BY_ID[this.weaponId] : null
    if (w) {
      const keySkill = ROGUE_SKILL_BY_ID[w.evoSkill]
      out.push(this.skillOption(keySkill))
      used.add(keySkill.id)
    }

    // Slot 2: cross-weapon synergy skill
    const synPool = ROGUE_SKILLS.filter(s => s.category === 'synergy' && !used.has(s.id))
    if (synPool.length) {
      const pick = synPool[rng.int(0, synPool.length - 1)]
      out.push(this.skillOption(pick))
      used.add(pick.id)
    }

    // Slot 3: classic base attribute / needle-finding talent (detector, needle eye, sprint, jetpack, etc.)
    const basePool = ROGUE_BASES.filter(b => b.id === 'RB_DETECTOR' || b.id === 'RB_NEEDLE_EYE' || b.id === 'RB_SPRINT' || b.id === 'RB_JETPACK' || b.id === 'RB_AURA')
    const bPick = basePool[rng.int(0, basePool.length - 1)]
    out.push(this.baseOption(bPick))
    return out
  }

  /** Prefer the held orange weapon, then the first eligible one in acquisition order. */
  orangeUpgradeTarget(): RogueWeaponId | undefined {
    const eligible = (id: RogueWeaponId) => isOrangeWeapon(id) && this.weaponLvOf(id) < ROGUE_MAX_LV
    if (this.activeWeapon && eligible(this.activeWeapon)) return this.activeWeapon
    return this.weaponIds().find(eligible)
  }

  guaranteeOrangeUpgrade(options: RogueDraftOption[]) {
    const id = this.orangeUpgradeTarget()
    if (!id) return
    const existing = options.find(o => o.kind === 'weapon_up' && o.id === id)
    const card = existing || this.weaponLevelOption(id)
    if (!card) return
    if (!existing) {
      // The Boss reward occupies slot 0. Keep it when replacing the last ordinary slot.
      options.splice(Math.min(options.length, 2), 1, card)
    }
    if (!card.badge.includes('第3刷保底')) card.badge += ' · 第3刷保底'
  }

  /** High-quality card: super evolution, a new weapon, or an epic/legend card. */
  static isPremium(opt: RogueDraftOption): boolean {
    // Orange weapon upgrades keep the same quality-weight milestones as ordinary weapons.
    if (opt.kind === 'weapon_up') return opt.toLv === 3 || opt.toLv === 6
    return opt.kind === 'weapon_evo' || opt.kind === 'weapon_pick' || opt.rarity === 'epic' || opt.rarity === 'legend'
  }

  /** Every card that may show up in a floor-clear 3-choice, with its draw weight. */
  growthPool(floor: number): { opt: RogueDraftOption; w: number }[] {
    const pool: { opt: RogueDraftOption; w: number }[] = []
    const owned = this.weaponIds()
    // Weapons: super evolution > held weapon level > backup weapon level; new weapons from Floor 2
    for (const id of owned) {
      if (this.canEvolveWeapon(id)) pool.push({ opt: this.weaponEvoOption(id), w: 12 })
      else {
        const up = this.weaponLevelOption(id)
        const weight = id === this.activeWeapon ? 4 : 2
        if (up) pool.push({ opt: up, w: isOrangeWeapon(id) ? weight * 0.75 : weight })
      }
    }
    if (floor >= 2 && owned.length > 0) {
      this.unownedWeapons().forEach((w, i) => pool.push({ opt: this.newWeaponOption(w, i), w: 0.3 }))
    }
    // Skills (5 slots; evo keys only for unlocked weapons)
    const slotsFull = this.skillIds().length >= ROGUE_SKILL_SLOTS
    for (const sk of ROGUE_SKILLS) {
      const lv = this.skillLv(sk.id)
      if (lv >= ROGUE_MAX_LV || !this.skillUnlocked(sk) || (slotsFull && lv === 0)) continue
      const keyFor = owned.find(id => ROGUE_WEAPON_BY_ID[id].evoSkill === sk.id)
      const w = keyFor && lv === 0 && this.weaponLvOf(keyFor) >= 4 ? 3 : lv > 0 ? 1.6 : 1
      pool.push({ opt: this.skillOption(sk), w })
    }
    // Attributes / needle-finding talents
    const noFinder = this.baseLv('RB_DETECTOR') === 0 && this.baseLv('RB_NEEDLE_EYE') === 0
    for (const b of ROGUE_BASES) {
      const lv = this.baseLv(b.id)
      if (lv >= ROGUE_MAX_LV) continue
      let w = lv > 0 ? 1.2 : 1
      if (noFinder && floor >= 2 && floor <= 4 && (b.id === 'RB_DETECTOR' || b.id === 'RB_NEEDLE_EYE')) w = 2
      if (b.id === 'RB_ANCHOR' && lv === 0 && floor >= 6) w = 1.6
      pool.push({ opt: this.baseOption(b), w })
    }
    // Higher charge level → high-quality cards show up more often
    const qMul = 1 + Math.max(0, this.chargeLv - 1) * ROGUE_CHARGE_QUALITY_PER_LV
    for (const e of pool) if (RogueBuild.isPremium(e.opt)) e.w *= qMul
    return pool
  }

  /**
   * Floor-clear 3-choice: one shared random pool of weapons, skills and attributes (weighted).
   * Boss floors guarantee at least one high-quality card.
   */
  makeGrowthOptions(floor: number, seed: number, isBossReward = false): RogueDraftOption[] {
    const rng = new RNG(seed)
    const pool = this.growthPool(floor)
    const out: RogueDraftOption[] = []
    const used = new Set<string>()
    const draw = (cands: { opt: RogueDraftOption; w: number }[]): RogueDraftOption | null => {
      const live = cands.filter(e => !used.has(e.opt.id))
      const total = live.reduce((t, e) => t + e.w, 0)
      if (live.length === 0 || total <= 0) return null
      let r = rng.float() * total
      for (const e of live) {
        r -= e.w
        if (r <= 0) return e.opt
      }
      return live[live.length - 1].opt
    }
    if (isBossReward) {
      // No premium card left in the pool (late game): an infinite breakthrough keeps the guarantee.
      const prem = draw(pool.filter(e => RogueBuild.isPremium(e.opt))) ?? this.infiniteOption()
      if (prem) {
        out.push({ ...prem, badge: `👑 Boss 保底 · ${prem.badge}` })
        used.add(prem.id)
      }
    }
    while (out.length < 3) {
      const o = draw(pool)
      if (!o) break
      out.push(o)
      used.add(o.id)
    }
    // Everything maxed: infinite breakthroughs fill the remaining places
    while (out.length < 3) {
      const inf = this.infiniteOption(used)
      if (!inf) break
      out.push(inf)
      used.add(inf.id)
    }
    return out
  }

  /** Next infinite-breakthrough card not in `used` (RI_SLOW stops at its cap). */
  private infiniteOption(used: Set<string> = new Set()): RogueDraftOption | null {
    for (const inf of ROGUE_INF_CARDS) {
      if (used.has(inf.id) || !this.infUpgradeable(inf.id)) continue
      const cur = this.infLv(inf.id)
      return {
        uid: `inf_${inf.id}_${cur + 1}`,
        kind: 'infinite',
        id: inf.id,
        name: inf.name,
        icon: inf.icon,
        rarity: 'legend',
        fromLv: cur,
        toLv: cur + 1,
        maxLv: 99,
        badge: `无限突破 · +${cur + 1}`,
        desc: inf.desc,
      }
    }
    return null
  }

  private infUpgradeable(id: RogueInfId): boolean {
    return id !== 'RI_SLOW' || this.infLv(id) < ROGUE_INF_SLOW_MAX
  }

  /** Evo-key skills only appear once their paired weapon is unlocked. */
  skillUnlocked(s: RogueSkillDef): boolean {
    const keyOf = ROGUE_WEAPONS.find(w => w.evoSkill === s.id)
    return !keyOf || this.ownsWeapon(keyOf.id) || this.skillLv(s.id) > 0
  }

  // ==================== 金币充能条 ====================

  /** Coins needed for the next charge level (点石成金 lowers it). */
  chargeReq(): number {
    const mul = this.computeStats().chargeReqMul
    return Math.max(5, Math.round((rogueChargeBaseReq(this.chargeLv) * mul) / 5) * 5)
  }

  /** Feeds coins into the charge bar: every full bar consumes its cost and raises the level. */
  chargeUp(balance: number): { gained: number; left: number } {
    let left = Math.max(0, Math.floor(balance))
    let gained = 0
    for (let guard = 0; guard < 200; guard++) {
      const req = this.chargeReq()
      if (left < req) break
      left -= req
      this.chargeLv += 1
      gained += 1
    }
    return { gained, left }
  }

  snapshot(): RogueBuildSnapshot {
    const weapons: Partial<Record<RogueWeaponId, RogueWeaponState>> = {}
    for (const id of this.weaponIds()) weapons[id] = { lv: this.weaponLvOf(id), evo: this.weaponEvoOf(id) }
    return {
      weaponId: this.weaponId,
      weaponLv: this.weaponLv,
      weaponEvo: this.weaponEvo,
      weapons,
      weaponOrder: this.weaponIds(),
      skills: { ...this.skills },
      bases: { ...this.bases },
      inf: { ...this.inf },
      chargeLv: this.chargeLv,
    }
  }

  static fromSnapshot(snap: Partial<RogueBuildSnapshot> | null | undefined): RogueBuild {
    const b = new RogueBuild()
    if (!snap || typeof snap !== 'object') return b
    b.chargeLv = Math.max(1, Math.floor(Number(snap.chargeLv) || 1))
    if (snap.weapons && typeof snap.weapons === 'object') {
      const order = [
        ...(Array.isArray(snap.weaponOrder) ? snap.weaponOrder : []),
        ...(Object.keys(snap.weapons) as RogueWeaponId[]),
      ]
      for (const id of order) {
        const ws = snap.weapons[id]
        if (!ROGUE_WEAPON_BY_ID[id] || !ws || b.ownsWeapon(id)) continue
        const lv = Math.max(0, Math.min(ROGUE_MAX_LV, Math.floor(Number(ws.lv) || 0)))
        if (lv <= 0) continue
        b.weapons[id] = { lv, evo: Boolean(ws.evo) && lv >= ROGUE_MAX_LV }
        b.weaponOrder.push(id)
      }
      b.activeWeapon = snap.weaponId && b.ownsWeapon(snap.weaponId) ? snap.weaponId : b.weaponOrder[0] || null
    } else if (snap.weaponId && ROGUE_WEAPON_BY_ID[snap.weaponId]) {
      // Pre-1.0.10 single-weapon save
      b.weaponId = snap.weaponId
      b.weaponLv = Math.max(1, Math.min(ROGUE_MAX_LV, Math.floor(Number(snap.weaponLv) || 1)))
      b.weaponEvo = Boolean(snap.weaponEvo)
    }
    if (snap.skills && typeof snap.skills === 'object') {
      for (const k of Object.keys(snap.skills) as RogueSkillId[]) {
        if (ROGUE_SKILL_BY_ID[k]) {
          const lv = Math.max(0, Math.min(ROGUE_MAX_LV, Math.floor(Number(snap.skills[k]) || 0)))
          if (lv > 0) b.skills[k] = lv
        }
      }
    }
    if (snap.bases && typeof snap.bases === 'object') {
      for (const k of Object.keys(snap.bases) as RogueBaseId[]) {
        if (ROGUE_BASE_BY_ID[k]) {
          const lv = Math.max(0, Math.min(ROGUE_MAX_LV, Math.floor(Number(snap.bases[k]) || 0)))
          if (lv > 0) b.bases[k] = lv
        }
      }
    }
    if (snap.inf && typeof snap.inf === 'object') {
      for (const k of Object.keys(snap.inf) as RogueInfId[]) {
        const lv = Math.max(0, Math.floor(Number(snap.inf[k]) || 0))
        if (lv > 0) b.inf[k] = lv
      }
    }
    return b
  }
}
