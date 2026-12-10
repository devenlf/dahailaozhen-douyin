// ==================== 无尽海草塔（Roguelite 无限闯关）卡牌与 6 级平衡系统 ====================
// 1.0.15：火柴起步，开局看 1 次视频直接领喷火神器（1.0.16 起不再分三步）；宝箱掉落其余 5 把神装，
// 看视频永久解锁；金币在升级面板里买「神器升级」与「属性升级」，不再三选一、不再有充能条。
// 6 把神装（Lv1->Lv6 + 超武进化 EVO），每把配 1 张超武钥匙技能
// 6 张通用技能 + 10 项基础属性（Lv1->Lv6），3 张无限突破（第 16 层起）

export const ROGUE_MAX_LV = 6

export type RogueWeaponId =
  | 'RW_ANIMAL'
  | 'RW_PLASMA'
  | 'RW_THUNDER'
  | 'RW_INCIN'
  | 'RW_VACUUM'
  | 'RW_LASER'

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
    summary: '原版 M01：大幅提升大金币概率与金币收益，Lv3/6 升级面板价格降低',
    levelDesc: [
      '×3 大金币概率 +7%，金币收益 +20%',
      '×3 大金币概率 +14%，金币收益 +40%',
      '×3 大金币概率 +21%，金币收益 +60%，升级价格 -10%！',
      '×3 大金币概率 +28%，金币收益 +80%',
      '×3 大金币概率 +35%，金币收益 +100%',
      '【满级】42% 大金币 + 120% 收益，升级价格 -20%',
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

// ==================== 1.0.15 成长模型：火种补给 + 宝箱神装 + 升级面板 ====================

/** Time-up extensions per tower run (rewarded video / ad-free pass) and the seconds each one adds. */
export const ROGUE_REVIVE_LIMIT = 5
export const ROGUE_REVIVE_SEC = 60
/** RI_SLOW stops at this level (hazard slow is capped at 60%). */
export const ROGUE_INF_SLOW_MAX = 5
/** 无限突破从这一层起出现在属性升级里。 */
export const ROGUE_INF_FLOOR = 16

// ---- 开局火种：火柴起步，看 1 次视频直接给喷火神器；视频不可用时可用金币先买打火机 / 喷灯过渡 ----
export interface RogueFireTierDef {
  tier: number
  tool: string // classic tool id held while no god weapon is owned ('' = the god weapon itself)
  name: string
  icon: string
  /** Coins to buy this tier in the panel instead of watching the video (undefined = video only). */
  coinCost?: number
}

export const ROGUE_FIRE_WEAPON: RogueWeaponId = 'RW_INCIN'
export const ROGUE_FIRE_TIERS: readonly RogueFireTierDef[] = [
  { tier: 1, tool: 'T01', name: '火柴', icon: 'icon_match.png' },
  { tier: 2, tool: 'T02', name: '打火机', icon: 'icon_lighter.png', coinCost: 80 },
  { tier: 3, tool: 'T03', name: '喷灯', icon: 'icon_blowtorch.png', coinCost: 240 },
  { tier: 4, tool: '', name: '喷火神器 · 终极焚烧器', icon: 'icon_incinerator.png' },
]
export const ROGUE_FIRE_MAX_TIER = 4

// ---- 升级面板：每一项按自己的等级单独计价（不再有全局涨价计数）----
/** 所有升级统一：每升一级，下一级价格 ×1.5（涨 50%）。 */
export const ROGUE_PRICE_GROWTH = 1.5
/** 神器 Lv n → n+1：round5(150 × 1.5^(n−1))（150 / 225 / 340 / 505 / 760）。 */
export const ROGUE_WEAPON_BASE_PRICE = 150
/** 超武进化（满级 + 钥匙技能 Lv1）：接着神器价格再涨 50%，round5(150 × 1.5^5) = 1140。 */
export const ROGUE_EVO_PRICE = 1140
/** 属性 / 技能 当前 Lv n 的下一级：round5(30 × 稀有度倍率 × 1.5^n)。 */
export const ROGUE_ATTR_BASE_PRICE = 30
export const ROGUE_RARITY_PRICE_MUL: Record<RogueRarity, number> = { common: 1, rare: 1, epic: 1.3, legend: 1.6 }
/** 点石成金（加金币收益）自带更高的倍率：传说 ×1.6 再 ×2。 */
export const ROGUE_MIDAS_ID: RogueBaseId = 'RB_MIDAS'
export const ROGUE_MIDAS_PRICE_MUL = 3.2
/** 无限突破（每张卡单独计价）：round5(400 × 1.5^这张卡的等级)。 */
export const ROGUE_INF_BASE_PRICE = 400
export const ROGUE_INF_PRICE_GROWTH = ROGUE_PRICE_GROWTH
/**
 * 免费升级券（每层看视频 / Boss 通关）能不能用在神器升级与超武进化上。
 * true：任何一项都能用（现状）；false：只能用在属性 / 技能 / 无限突破，神器与进化一律花金币。
 */
export const ROGUE_TICKETS_ON_WEAPONS: boolean = true

const round5 = (x: number) => Math.round(x / 5) * 5

/** Coins for a god weapon going from `lv` to `lv + 1` (before the 点石成金 discount). */
export function rogueWeaponUpgradePrice(lv: number): number {
  const n = Math.max(1, Math.min(ROGUE_MAX_LV - 1, Math.floor(lv)))
  return round5(ROGUE_WEAPON_BASE_PRICE * Math.pow(ROGUE_PRICE_GROWTH, n - 1))
}

/** Coins for an attribute / skill at `curLv` (before the 点石成金 discount). */
export function rogueAttrUpgradePrice(rarity: RogueRarity, curLv: number, id?: string): number {
  const mul = id === ROGUE_MIDAS_ID ? ROGUE_MIDAS_PRICE_MUL : ROGUE_RARITY_PRICE_MUL[rarity] ?? 1
  return round5(ROGUE_ATTR_BASE_PRICE * mul * Math.pow(ROGUE_PRICE_GROWTH, Math.max(0, Math.floor(curLv))))
}

/** Coins for an infinite breakthrough card at `cardLv` (before the 点石成金 discount). */
export function rogueInfUpgradePrice(cardLv: number): number {
  return round5(ROGUE_INF_BASE_PRICE * Math.pow(ROGUE_INF_PRICE_GROWTH, Math.max(0, Math.floor(cardLv))))
}

/** 点石成金 discount: Lv3 ×0.9, Lv6 ×0.8. */
export function roguePriceMul(midasLv: number): number {
  return midasLv >= 6 ? 0.8 : midasLv >= 3 ? 0.9 : 1
}

/** Final coin price: base × discount, rounded to 5, at least 5. */
export function rogueDiscountedPrice(base: number, priceMul: number): number {
  return Math.max(5, round5(base * priceMul))
}

/** Whether a free-upgrade ticket can pay for this kind of upgrade. */
export function rogueTicketUsable(kind: RogueUpgradeKind, onWeapons: boolean = ROGUE_TICKETS_ON_WEAPONS): boolean {
  return onWeapons || (kind !== 'weapon_up' && kind !== 'weapon_evo')
}

function cheapestPrice(items: readonly RogueUpgradeItem[]): number | null {
  let best: number | null = null
  for (const i of items) if (best === null || i.price < best) best = i.price
  return best
}

// ---- 宝箱神装：喷火神器只走开局补给，其余 5 把从宝箱掉落，掉落后看视频永久解锁 ----
export const ROGUE_GOD_DROP_BASE = 0.12
/** Each crate opened without a drop raises the next chance (pity). */
export const ROGUE_GOD_DROP_STEP = 0.15

/** 前三层宝箱不开神装（也不累计保底），第 4 层起才可能开出。 */
export const ROGUE_GOD_MIN_FLOOR = 4

/** 宝箱开出的神装只保留 5 分钟：期间可随时看视频解锁，过期后重新回到掉落池。 */
export const ROGUE_GOD_OFFER_MS = 5 * 60 * 1000

export function rogueGodDropChance(dry: number): number {
  return Math.min(1, ROGUE_GOD_DROP_BASE + Math.max(0, Math.floor(dry)) * ROGUE_GOD_DROP_STEP)
}

/** Pre-1.0.15 charge bar cost (only used to migrate old saves). */
function legacyChargeCost(lv: number): number {
  const l = Math.max(1, Math.floor(lv))
  return Math.round((100 * Math.pow(1.35, l - 1)) / 5) * 5
}

export type RogueUpgradeKind = 'weapon_up' | 'weapon_evo' | 'skill' | 'base' | 'infinite'

export interface RogueUpgradeItem {
  /** Stable key: w:/s:/b:/i: + id. */
  key: string
  kind: RogueUpgradeKind
  id: string
  name: string
  icon: string
  imgIcon?: string
  rarity: RogueRarity
  fromLv: number
  toLv: number
  maxLv: number
  desc: string
  subDesc?: string
  maxed: boolean
  /** Why it cannot be bought yet (e.g. evolution needs its key skill). */
  locked?: string
  /** Coin price of this item's next level, 点石成金 discount included (0 once maxed). */
  price: number
  /** Whether a free-upgrade ticket can pay for it (see ROGUE_TICKETS_ON_WEAPONS). */
  ticketOk: boolean
}

export type RogueGodStatus = 'owned' | 'pending' | 'locked'

export interface RogueGodPanelEntry {
  def: RogueWeaponDef
  status: RogueGodStatus
  /** Weapon level / evolution (only when owned). Key skills live in the attribute list. */
  item: RogueUpgradeItem | null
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
  /** ≤1.0.14 charge bar level (migrated into free upgrades). */
  chargeLv?: number
  // ---- 1.0.15 ----
  fireTier?: number
  pendingWeapons?: RogueWeaponId[]
  /** Epoch ms when each pending (dropped, not yet unlocked) god weapon disappears. */
  pendingUntil?: Partial<Record<RogueWeaponId, number>>
  godDry?: number
  godFloor?: number
  upgradesBought?: number
  freeTickets?: number
  adFreeFloor?: number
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
  /** Upgrade price multiplier from 点石成金 (1 / 0.9 / 0.8). */
  priceMul: number
}

export class RogueBuild {
  /** Owned god weapons in acquisition order — only the held one fires. */
  weaponOrder: RogueWeaponId[] = []
  weapons: Partial<Record<RogueWeaponId, RogueWeaponState>> = {}
  activeWeapon: RogueWeaponId | null = null
  skills: Partial<Record<RogueSkillId, number>> = {}
  bases: Partial<Record<RogueBaseId, number>> = {}
  inf: Partial<Record<RogueInfId, number>> = {}
  /** 火种阶段：1 火柴 / 2 打火机 / 3 喷灯 / 4 喷火神器（终极焚烧器）。 */
  fireTier = 1
  /** 宝箱开出、还没看视频解锁的神装（各自保留 5 分钟）。 */
  pendingWeapons: RogueWeaponId[] = []
  pendingUntil: Partial<Record<RogueWeaponId, number>> = {}
  /** Crates opened since the last god-weapon drop (pity counter). */
  godDry = 0
  /** Floor of the last god-weapon drop (at most one per floor). */
  godFloor = 0
  /** Coin upgrades bought so far (statistic only; prices come from each item's level). Free upgrades do not count. */
  upgradesBought = 0
  /** 免费升级次数（Boss 通关 / 每层看视频 / 旧存档补偿）。 */
  freeTickets = 0
  /** Floor whose rewarded free upgrade was already claimed. */
  adFreeFloor = 0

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

  /** Evo-key skills can only be learned once their paired god weapon is unlocked. */
  skillUnlocked(s: RogueSkillDef): boolean {
    const keyOf = ROGUE_WEAPONS.find(w => w.evoSkill === s.id)
    return !keyOf || this.ownsWeapon(keyOf.id) || this.skillLv(s.id) > 0
  }

  // ==================== 火种补给 ====================

  /** Classic tool held while no god weapon is owned (T01 火柴 / T02 打火机 / T03 喷灯). */
  starterTool(): string {
    const t = Math.max(1, Math.min(3, this.fireTier))
    return ROGUE_FIRE_TIERS[t - 1].tool
  }

  /** True while the held tool is a starter tool (no god weapon unlocked yet). */
  usesStarterTool(): boolean {
    return !this.activeWeapon || !this.ownsWeapon(this.activeWeapon)
  }

  /** Next fire tier the supply gives (null once the fire god weapon is owned). */
  nextFireTier(): RogueFireTierDef | null {
    if (this.fireTier >= ROGUE_FIRE_MAX_TIER || this.ownsWeapon(ROGUE_FIRE_WEAPON)) return null
    return ROGUE_FIRE_TIERS[this.fireTier] || null
  }

  /** 火种补给视频：不论现在拿的是火柴 / 打火机 / 喷灯，看 1 次直接拿到喷火神器（终极焚烧器）。 */
  unlockFireWeapon(): boolean {
    if (!this.nextFireTier()) return false
    this.fireTier = ROGUE_FIRE_MAX_TIER
    this.ensureWeapon(ROGUE_FIRE_WEAPON, 1)
    this.activeWeapon = ROGUE_FIRE_WEAPON
    return true
  }

  /** Advance one fire tier (coin purchase of 打火机 / 喷灯). Tier 4 unlocks the fire god weapon. */
  advanceFireTier(): RogueFireTierDef | null {
    const next = this.nextFireTier()
    if (!next) return null
    this.fireTier = next.tier
    if (next.tier >= ROGUE_FIRE_MAX_TIER) {
      this.ensureWeapon(ROGUE_FIRE_WEAPON, 1)
      this.activeWeapon = ROGUE_FIRE_WEAPON
    }
    return next
  }

  // ==================== 宝箱神装 ====================

  /** God weapons a crate may still drop (never the fire one, never owned / pending ones). */
  godDropPool(): RogueWeaponId[] {
    return ROGUE_WEAPONS
      .map(w => w.id)
      .filter(id => id !== ROGUE_FIRE_WEAPON && !this.ownsWeapon(id) && this.pendingWeapons.indexOf(id) < 0)
  }

  /**
   * Called for every opened crate in a tower floor. `chanceRoll` / `pickRoll` are uniform [0, 1).
   * At most one drop per floor; the chance grows with every dry crate. The offer lasts 5 minutes.
   * Floors below ROGUE_GOD_MIN_FLOOR never drop and do not raise the pity counter.
   */
  rollGodDrop(floor: number, chanceRoll: number, pickRoll: number, now = Date.now()): RogueWeaponId | null {
    this.expirePending(now)
    if (floor < ROGUE_GOD_MIN_FLOOR) return null
    const pool = this.godDropPool()
    if (!pool.length || this.godFloor === floor) return null
    if (chanceRoll >= rogueGodDropChance(this.godDry)) {
      this.godDry += 1
      return null
    }
    const id = pool[Math.min(pool.length - 1, Math.floor(Math.max(0, pickRoll) * pool.length))]
    this.godDry = 0
    this.godFloor = floor
    this.pendingWeapons.push(id)
    this.pendingUntil[id] = now + ROGUE_GOD_OFFER_MS
    return id
  }

  /** Milliseconds left on a pending god weapon (0 = gone). */
  pendingLeftMs(id: RogueWeaponId, now = Date.now()): number {
    if (this.pendingWeapons.indexOf(id) < 0) return 0
    const until = this.pendingUntil[id]
    return until === undefined ? ROGUE_GOD_OFFER_MS : Math.max(0, until - now)
  }

  /** Drops offers older than 5 minutes; they can come out of a later crate again. */
  expirePending(now = Date.now()): RogueWeaponId[] {
    const gone = this.pendingWeapons.filter(id => this.pendingUntil[id] !== undefined && this.pendingUntil[id]! <= now)
    if (!gone.length) return gone
    this.pendingWeapons = this.pendingWeapons.filter(id => gone.indexOf(id) < 0)
    for (const id of gone) delete this.pendingUntil[id]
    return gone
  }

  /** Video watched: a dropped god weapon joins the weapon bar at Lv1 and becomes the held one. */
  unlockPendingWeapon(id: RogueWeaponId, now = Date.now()): boolean {
    this.expirePending(now)
    const i = this.pendingWeapons.indexOf(id)
    if (i < 0 || !ROGUE_WEAPON_BY_ID[id]) return false
    this.pendingWeapons.splice(i, 1)
    delete this.pendingUntil[id]
    if (this.ownsWeapon(id)) return false
    this.ensureWeapon(id, 1)
    this.activeWeapon = id
    return true
  }

  // ==================== 升级面板 ====================

  /** Price multiplier from 点石成金 (1 / 0.9 / 0.8); same as computeStats().priceMul. */
  private priceMul(): number {
    return roguePriceMul(this.baseLv(ROGUE_MIDAS_ID))
  }

  private weaponItem(id: RogueWeaponId): RogueUpgradeItem {
    const w = ROGUE_WEAPON_BY_ID[id]
    const lv = this.weaponLvOf(id)
    const evo = this.weaponEvoOf(id)
    const key = ROGUE_SKILL_BY_ID[w.evoSkill]
    const base = { key: `w:${id}`, id, icon: w.icon, imgIcon: w.imgIcon, rarity: 'legend' as RogueRarity, maxLv: ROGUE_MAX_LV }
    if (evo) {
      return {
        ...base, kind: 'weapon_evo', name: w.evoName, fromLv: ROGUE_MAX_LV, toLv: ROGUE_MAX_LV, desc: w.evoDesc, subDesc: '已进化为超武', maxed: true,
        price: 0, ticketOk: rogueTicketUsable('weapon_evo'),
      }
    }
    if (lv >= ROGUE_MAX_LV) {
      return {
        ...base, kind: 'weapon_evo', name: `${w.name} → ${w.evoName}`, fromLv: lv, toLv: lv, desc: w.evoDesc,
        subDesc: `满级 + 「${key.name}」Lv1 即可进化`,
        maxed: false,
        locked: this.skillLv(key.id) >= 1 ? undefined : `需学「${key.name}」`,
        price: rogueDiscountedPrice(ROGUE_EVO_PRICE, this.priceMul()),
        ticketOk: rogueTicketUsable('weapon_evo'),
      }
    }
    return {
      ...base, kind: 'weapon_up', name: w.name, fromLv: lv, toLv: lv + 1, desc: w.levelDesc[lv],
      subDesc: lv + 1 === ROGUE_MAX_LV ? `满级后配合「${key.name}」可进化超武` : w.tag,
      maxed: false,
      price: rogueDiscountedPrice(rogueWeaponUpgradePrice(lv), this.priceMul()),
      ticketOk: rogueTicketUsable('weapon_up'),
    }
  }

  private skillItem(s: RogueSkillDef): RogueUpgradeItem {
    const cur = this.skillLv(s.id)
    const maxed = cur >= ROGUE_MAX_LV
    const next = Math.min(ROGUE_MAX_LV, cur + 1)
    return {
      key: `s:${s.id}`,
      kind: 'skill',
      id: s.id,
      name: s.name,
      icon: s.icon,
      imgIcon: s.imgIcon,
      rarity: s.rarity,
      fromLv: cur,
      toLv: next,
      maxLv: ROGUE_MAX_LV,
      desc: maxed ? s.levelDesc[ROGUE_MAX_LV - 1] : s.levelDesc[next - 1],
      subDesc: s.pairsWith ? `「${ROGUE_WEAPON_BY_ID[s.pairsWith].name}」超武钥匙` : s.summary,
      maxed,
      locked: this.skillUnlocked(s) ? undefined : `需解锁${s.pairsWith ? ROGUE_WEAPON_BY_ID[s.pairsWith].name : '神装'}`,
      price: maxed ? 0 : rogueDiscountedPrice(rogueAttrUpgradePrice(s.rarity, cur, s.id), this.priceMul()),
      ticketOk: rogueTicketUsable('skill'),
    }
  }

  private baseItem(b: RogueBaseDef): RogueUpgradeItem {
    const cur = this.baseLv(b.id)
    const maxed = cur >= ROGUE_MAX_LV
    const next = Math.min(ROGUE_MAX_LV, cur + 1)
    return {
      key: `b:${b.id}`,
      kind: 'base',
      id: b.id,
      name: b.name,
      icon: b.icon,
      imgIcon: b.imgIcon,
      rarity: b.rarity,
      fromLv: cur,
      toLv: next,
      maxLv: ROGUE_MAX_LV,
      desc: maxed ? b.levelDesc[ROGUE_MAX_LV - 1] : b.levelDesc[next - 1],
      subDesc: b.summary,
      maxed,
      price: maxed ? 0 : rogueDiscountedPrice(rogueAttrUpgradePrice(b.rarity, cur, b.id), this.priceMul()),
      ticketOk: rogueTicketUsable('base'),
    }
  }

  private infItem(inf: RogueInfDef): RogueUpgradeItem {
    const cur = this.infLv(inf.id)
    const maxed = !this.infUpgradeable(inf.id)
    return {
      key: `i:${inf.id}`,
      kind: 'infinite',
      id: inf.id,
      name: inf.name,
      icon: inf.icon,
      rarity: 'legend',
      fromLv: cur,
      toLv: cur + 1,
      maxLv: 99,
      desc: inf.desc,
      maxed,
      price: maxed ? 0 : rogueDiscountedPrice(rogueInfUpgradePrice(cur), this.priceMul()),
      ticketOk: rogueTicketUsable('infinite'),
    }
  }

  private infUpgradeable(id: RogueInfId): boolean {
    return id !== 'RI_SLOW' || this.infLv(id) < ROGUE_INF_SLOW_MAX
  }

  /** 神器列表：6 把神装，解锁后只有一个升级按钮（Lv1→Lv6→超武进化）。 */
  godPanel(): RogueGodPanelEntry[] {
    return ROGUE_WEAPONS.map(w => {
      const owned = this.ownsWeapon(w.id)
      const status: RogueGodStatus = owned ? 'owned' : this.pendingWeapons.indexOf(w.id) >= 0 ? 'pending' : 'locked'
      return { def: w, status, item: owned ? this.weaponItem(w.id) : null }
    })
  }

  /**
   * 属性列表：10 项基础属性 + 6 张通用技能 + 6 张神装钥匙技能（对应神装解锁前置灰），
   * 第 16 层起追加无限突破。每项一级一级升。
   */
  attributePanel(floor: number): RogueUpgradeItem[] {
    const out: RogueUpgradeItem[] = []
    for (const b of ROGUE_BASES) out.push(this.baseItem(b))
    for (const s of ROGUE_SKILLS) if (s.category === 'synergy') out.push(this.skillItem(s))
    for (const s of ROGUE_SKILLS) if (s.category === 'evo_key') out.push(this.skillItem(s))
    if (floor >= ROGUE_INF_FLOOR) for (const inf of ROGUE_INF_CARDS) out.push(this.infItem(inf))
    return out
  }

  findUpgrade(key: string, floor: number): RogueUpgradeItem | null {
    const [kind, id] = key.split(':')
    if (kind === 'w') return this.ownsWeapon(id) ? this.weaponItem(id as RogueWeaponId) : null
    if (kind === 's') {
      const s = ROGUE_SKILL_BY_ID[id as RogueSkillId]
      return s ? this.skillItem(s) : null
    }
    if (kind === 'b') {
      const b = ROGUE_BASE_BY_ID[id as RogueBaseId]
      return b ? this.baseItem(b) : null
    }
    if (kind === 'i') {
      const inf = ROGUE_INF_CARDS.find(x => x.id === id)
      return inf && floor >= ROGUE_INF_FLOOR ? this.infItem(inf) : null
    }
    return null
  }

  private applyUpgrade(item: RogueUpgradeItem) {
    if (item.kind === 'weapon_up') {
      const st = this.ensureWeapon(item.id as RogueWeaponId, 1)
      st.lv = Math.min(ROGUE_MAX_LV, st.lv + 1)
    } else if (item.kind === 'weapon_evo') {
      const st = this.ensureWeapon(item.id as RogueWeaponId, ROGUE_MAX_LV)
      st.lv = ROGUE_MAX_LV
      st.evo = true
    } else if (item.kind === 'skill') {
      const sid = item.id as RogueSkillId
      this.skills[sid] = Math.min(ROGUE_MAX_LV, (this.skills[sid] || 0) + 1)
    } else if (item.kind === 'base') {
      const bid = item.id as RogueBaseId
      this.bases[bid] = Math.min(ROGUE_MAX_LV, (this.bases[bid] || 0) + 1)
    } else {
      const iid = item.id as RogueInfId
      this.inf[iid] = (this.inf[iid] || 0) + 1
    }
  }

  /**
   * Buys one upgrade. A free upgrade is used first when available and the item accepts tickets;
   * otherwise it costs the item's own `price` out of `balance`.
   */
  buyUpgrade(key: string, floor: number, balance: number): { ok: boolean; cost: number; free: boolean; item?: RogueUpgradeItem } {
    const item = this.findUpgrade(key, floor)
    if (!item || item.maxed || item.locked) return { ok: false, cost: 0, free: false }
    if (this.freeTickets > 0 && item.ticketOk) {
      this.freeTickets -= 1
      this.applyUpgrade(item)
      return { ok: true, cost: 0, free: true, item }
    }
    const cost = item.price
    if (Math.floor(balance) < cost) return { ok: false, cost, free: false, item }
    this.applyUpgrade(item)
    this.upgradesBought += 1
    return { ok: true, cost, free: false, item }
  }

  /** Everything that can be bought right now (not maxed, not locked): owned weapons, then the attribute list. */
  purchasableUpgrades(floor: number): RogueUpgradeItem[] {
    const out: RogueUpgradeItem[] = []
    for (const g of this.godPanel()) if (g.item && !g.item.maxed && !g.item.locked) out.push(g.item)
    for (const i of this.attributePanel(floor)) if (!i.maxed && !i.locked) out.push(i)
    return out
  }

  /** Coin price of the cheapest purchasable upgrade (null when nothing can be bought). */
  cheapestUpgradePrice(floor: number): number | null {
    return cheapestPrice(this.purchasableUpgrades(floor))
  }

  /** True when a free ticket is held and some purchasable upgrade accepts it. */
  canUseTicket(floor: number): boolean {
    return this.freeTickets > 0 && this.purchasableUpgrades(floor).some(i => i.ticketOk)
  }

  /** True when the cheapest purchasable upgrade fits in `balance`, or a held free ticket fits some purchasable upgrade. */
  hasAffordableUpgrade(floor: number, balance: number): boolean {
    const items = this.purchasableUpgrades(floor)
    if (this.freeTickets > 0 && items.some(i => i.ticketOk)) return true
    const cheapest = cheapestPrice(items)
    return cheapest !== null && balance >= cheapest
  }

  /** One rewarded free upgrade per floor. */
  canClaimAdFreeUpgrade(floor: number): boolean {
    return this.adFreeFloor !== floor
  }

  claimAdFreeUpgrade(floor: number): boolean {
    if (!this.canClaimAdFreeUpgrade(floor)) return false
    this.adFreeFloor = floor
    this.freeTickets += 1
    return true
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
    const rateMul = wCurve * (1 + hasteBonus) * (1 + infPower * 0.08)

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

    const moveSpeedMul = 1 + [0, 0.08, 0.15, 0.22, 0.28, 0.34, 0.40][sprintLv]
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
    const priceMul = roguePriceMul(midasLv)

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
      priceMul,
    }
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
      fireTier: this.fireTier,
      pendingWeapons: [...this.pendingWeapons],
      pendingUntil: { ...this.pendingUntil },
      godDry: this.godDry,
      godFloor: this.godFloor,
      upgradesBought: this.upgradesBought,
      freeTickets: this.freeTickets,
      adFreeFloor: this.adFreeFloor,
    }
  }

  /** Copies another build into this object (keeps references shared by the tower run and the floor). */
  assign(other: RogueBuild) {
    this.weaponOrder = [...other.weaponOrder]
    this.weapons = JSON.parse(JSON.stringify(other.weapons))
    this.activeWeapon = other.activeWeapon
    this.skills = { ...other.skills }
    this.bases = { ...other.bases }
    this.inf = { ...other.inf }
    this.fireTier = other.fireTier
    this.pendingWeapons = [...other.pendingWeapons]
    this.pendingUntil = { ...other.pendingUntil }
    this.godDry = other.godDry
    this.godFloor = other.godFloor
    this.upgradesBought = other.upgradesBought
    this.freeTickets = other.freeTickets
    this.adFreeFloor = other.adFreeFloor
  }

  static fromSnapshot(snap: Partial<RogueBuildSnapshot> | null | undefined): RogueBuild {
    const b = new RogueBuild()
    if (!snap || typeof snap !== 'object') return b
    const int = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER) => Math.max(min, Math.min(max, Math.floor(Number(v) || 0)))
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
          const lv = int(snap.skills[k], 0, ROGUE_MAX_LV)
          if (lv > 0) b.skills[k] = lv
        }
      }
    }
    if (snap.bases && typeof snap.bases === 'object') {
      for (const k of Object.keys(snap.bases) as RogueBaseId[]) {
        if (ROGUE_BASE_BY_ID[k]) {
          const lv = int(snap.bases[k], 0, ROGUE_MAX_LV)
          if (lv > 0) b.bases[k] = lv
        }
      }
    }
    if (snap.inf && typeof snap.inf === 'object') {
      for (const k of Object.keys(snap.inf) as RogueInfId[]) {
        if (!ROGUE_INF_CARDS.some(x => x.id === k)) continue
        const lv = int(snap.inf[k], 0)
        if (lv > 0) b.inf[k] = lv
      }
    }
    if (snap.fireTier !== undefined) {
      b.fireTier = int(snap.fireTier, 1, ROGUE_FIRE_MAX_TIER)
      b.pendingWeapons = (Array.isArray(snap.pendingWeapons) ? snap.pendingWeapons : [])
        .filter((id, i, all) => ROGUE_WEAPON_BY_ID[id] && id !== ROGUE_FIRE_WEAPON && !b.ownsWeapon(id) && all.indexOf(id) === i)
      const until = snap.pendingUntil && typeof snap.pendingUntil === 'object' ? snap.pendingUntil : {}
      for (const id of b.pendingWeapons) {
        const t = Math.floor(Number(until[id]) || 0)
        // Saves without a deadline (or a forged far-future one) get a fresh 5-minute window at most.
        b.pendingUntil[id] = t > 0 ? Math.min(t, Date.now() + ROGUE_GOD_OFFER_MS) : Date.now() + ROGUE_GOD_OFFER_MS
      }
      b.godDry = int(snap.godDry, 0)
      b.godFloor = int(snap.godFloor, 0)
      b.upgradesBought = int(snap.upgradesBought, 0)
      b.freeTickets = int(snap.freeTickets, 0)
      b.adFreeFloor = int(snap.adFreeFloor, 0)
    } else {
      // ≤1.0.14 save: weapons came from 3-choice drafts. Keep them; the fire supply only
      // has its last (god weapon) step left, and every charge level becomes a free upgrade.
      b.fireTier = b.ownsWeapon(ROGUE_FIRE_WEAPON) ? ROGUE_FIRE_MAX_TIER : b.weaponIds().length ? 3 : 1
      b.freeTickets = Math.max(0, int(snap.chargeLv, 1) - 1)
    }
    if (b.ownsWeapon(ROGUE_FIRE_WEAPON)) b.fireTier = ROGUE_FIRE_MAX_TIER
    return b
  }
}

/** Coins the ≤1.0.14 charge bar had consumed to reach `chargeLv` (for reference in migrations / tests). */
export function legacyChargeSpent(chargeLv: number): number {
  let total = 0
  for (let lv = 1; lv < Math.max(1, Math.floor(chargeLv)); lv++) total += legacyChargeCost(lv)
  return total
}
