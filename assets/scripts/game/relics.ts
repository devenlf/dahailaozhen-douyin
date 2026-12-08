// ==================== 1.1 Storm Relics: Barn Curio Museum (24 Cross-Run Relics) ====================
// Ported from TapTap Maker 1.0.59 (scripts/data/relics.lua & scripts/game/relics.lua).
// Persisted independently in localStorage so discovered curios remain unlocked across all modes.

export type RelicCategoryId = 'lost' | 'tool' | 'animal' | 'legend'

export interface RelicCategoryDef {
  id: RelicCategoryId
  name: string
}

export interface RelicDef {
  id: string
  category: RelicCategoryId
  icon: string
  name: string
  coins: number
  story: string
  index: number
}

export const RELIC_CATEGORIES: readonly RelicCategoryDef[] = [
  { id: 'lost', name: '谷仓失物柜' },
  { id: 'tool', name: '离谱农具柜' },
  { id: 'animal', name: '动物秘宝柜' },
  { id: 'legend', name: '传说奇物柜' },
]

const RAW_RELICS: readonly Omit<RelicDef, 'index'>[] = [
  // 1. 谷仓失物柜
  { id: 'R01', category: 'lost', icon: '⌚', name: '停摆的黄金怀表', coins: 65, story: '指针永远停在下午三点——据说是老场主决定去草堆里找针的那一刻。' },
  { id: 'R02', category: 'lost', icon: '🐔', name: '发条金母鸡', coins: 75, story: '拧满三圈就会原地咯咯乱跳，可惜下出来的全是黄铜螺丝帽。' },
  { id: 'R03', category: 'lost', icon: '💍', name: '祖传纯金顶针', coins: 80, story: '找针找了三年没找到，倒是先把配套的金顶针给翻出来了。' },
  { id: 'R04', category: 'lost', icon: '🧲', name: '镶钻马蹄铁', coins: 85, story: '本来是给农场头马订做的礼服鞋，跑了一圈就甩进了十亿根草里。' },
  { id: 'R05', category: 'lost', icon: '📺', name: '老式显像管电视', coins: 95, story: '拍两下雪花屏还能亮，里面正在重播《如何在草山里优雅找针》。' },
  { id: 'R06', category: 'lost', icon: '🫖', name: '镀金园艺喷壶', coins: 70, story: '千万别往里面装汽油——上一任管理员就是这么把喷壶变成喷火器的。' },

  // 2. 离谱农具柜
  { id: 'R07', category: 'tool', icon: '🛞', name: '拖拉机方向盘', coins: 80, story: '好消息：方向盘找到了。坏消息：那台拖拉机还在草堆更深处没影呢。' },
  { id: 'R08', category: 'tool', icon: '🔔', name: '纯铜牛铃王', coins: 75, story: '晃一下整座谷仓嗡嗡响三分钟，连金属探测器都会被震得满格乱跳。' },
  { id: 'R09', category: 'tool', icon: '🔧', name: '蒸汽时代大扳手', coins: 85, story: '沉得能当船锚使，上面刻着一行小字：修不好就用力敲两下。' },
  { id: 'R10', category: 'tool', icon: '⏰', name: '永动发条闹钟', coins: 90, story: '埋在干草底下响了整整一秋天，硬是没把任何一只冬眠的机械鼠吵醒。' },
  { id: 'R11', category: 'tool', icon: '⚙', name: '暴走除草机核心', coins: 110, story: '飓风吸草器的初代原型叶轮，因为吸走过农场主的假发而被紧急封印。' },
  { id: 'R12', category: 'tool', icon: '📢', name: '防丢扩音大喇叭', coins: 70, story: '原本用来在草海里喊同伴吃饭，结果自己成了第一件丢进草海的东西。' },

  // 3. 动物秘宝柜
  { id: 'R13', category: 'animal', icon: '👑', name: '鼠王迷你金冠', coins: 100, story: '只有巴掌大的纯金王冠，内圈留着两排整整齐齐的门牙印。' },
  { id: 'R14', category: 'animal', icon: '🕶', name: '恶魔鸭防风墨镜', coins: 95, story: '戴上它潜入草堆完全看不见路，但爆炸转身离开时帅度翻倍。' },
  { id: 'R15', category: 'animal', icon: '🥣', name: '饿饿马黄金饭盆', coins: 105, story: '盆底刻着『再来一亿根』，边缘还被意犹未尽地啃掉了一小块。' },
  { id: 'R16', category: 'animal', icon: '🌰', name: '纯金松果标本', coins: 80, story: '不知道哪只松鼠藏的私房钱，重达三斤，砸开木箱一砸一个准。' },
  { id: 'R17', category: 'animal', icon: '🤖', name: '机械鼠初号机', coins: 120, story: '手工铆接的初代发条鼠，肚子里没装炸药，只塞了一张谷仓藏宝图。' },
  { id: 'R18', category: 'animal', icon: '🥚', name: '实心金鸭蛋', coins: 115, story: '破坏鸭某次吃撑后的神秘产物，拿在手里沉甸甸地发着暖光。' },

  // 4. 传说奇物柜
  { id: 'R19', category: 'legend', icon: '🪡', name: '定海神针微缩模', coins: 135, story: '按一万分之一比例打造的纯金摆件——幸好真找的那根没能变大变小。' },
  { id: 'R20', category: 'legend', icon: '📜', name: '百年谷仓羊皮卷', coins: 130, story: '泛黄的地契背面写着祖训：永远不要在刮大风的日子往谷仓里晒干草。' },
  { id: 'R21', category: 'legend', icon: '🛸', name: '麦田怪圈圆盘', coins: 150, story: '落日风车农场夜里捡到的发光合金盘，靠近时探测器的指针会原地转圈。' },
  { id: 'R22', category: 'legend', icon: '🔥', name: '烈焰清草勋章', coins: 140, story: '颁给第一位烧穿五十亿根干草却没把谷仓屋顶一块儿点着的传奇寻针人。' },
  { id: 'R23', category: 'legend', icon: '🌪', name: '暴风气旋水晶', coins: 160, story: '封存着一缕永不停歇的微缩龙卷风，贴近耳边能听见金币叮当旋转的声音。' },
  { id: 'R24', category: 'legend', icon: '🍳', name: '厨神纯金锅铲', coins: 180, story: '传说中『地表最强的厨神』遗落在草垛里的镇店宝铲，翻草如颠勺！' },
]

export const RELIC_LIST: readonly RelicDef[] = RAW_RELICS.map((r, i) => ({ ...r, index: i + 1 }))
export const RELIC_BY_ID: Record<string, RelicDef> = Object.fromEntries(RELIC_LIST.map(r => [r.id, r]))

export interface RelicStoreData {
  v: 1
  unlocked: Record<string, number>
  counts: Record<string, number>
  totalFound: number
}

export interface RelicGroupSummary {
  id: RelicCategoryId
  name: string
  got: number
  total: number
  items: {
    id: string
    icon: string
    name: string
    coins: number
    story: string
    unlocked: boolean
    count: number
  }[]
}

export interface RelicSummary {
  count: number
  total: number
  totalFound: number
  title: string
  groups: RelicGroupSummary[]
}

export interface RelicStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const RELIC_STORAGE_KEY = 'needle-haystack.v2.relics'

function emptyRelicData(): RelicStoreData {
  return { v: 1, unlocked: {}, counts: {}, totalFound: 0 }
}

function sanitizeRelicData(raw: any): RelicStoreData {
  const out = emptyRelicData()
  if (!raw || typeof raw !== 'object') return out
  const unlocked = raw.unlocked && typeof raw.unlocked === 'object' ? raw.unlocked : {}
  const counts = raw.counts && typeof raw.counts === 'object' ? raw.counts : {}
  let n = 0
  for (const id of Object.keys(unlocked)) {
    if (!RELIC_BY_ID[id]) continue
    const ts = Number(unlocked[id])
    if (!Number.isFinite(ts) || ts < 0 || ts > 1e14) continue
    out.unlocked[id] = Math.floor(ts)
    const c = Number(counts[id])
    out.counts[id] = Number.isFinite(c) && c >= 1 && c <= 1e6 ? Math.floor(c) : 1
    n++
  }
  const tf = Number(raw.totalFound)
  out.totalFound = Number.isFinite(tf) && tf >= n ? Math.floor(tf) : n
  return out
}

export class RelicStore {
  data: RelicStoreData = emptyRelicData()
  private readonly key: string

  constructor(private readonly storage: RelicStorage | null = null, key = RELIC_STORAGE_KEY) {
    this.key = key
    this.load()
  }

  load(): RelicStoreData {
    if (!this.storage) return this.data
    try {
      const raw = this.storage.getItem(this.key)
      this.data = raw ? sanitizeRelicData(JSON.parse(raw)) : emptyRelicData()
    } catch {
      this.data = emptyRelicData()
    }
    return this.data
  }

  save(): boolean {
    if (!this.storage) return true
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data))
      return true
    } catch {
      return false
    }
  }

  has(id: string): boolean {
    return this.data.unlocked[id] !== undefined
  }

  count(): number {
    return Object.keys(this.data.unlocked).length
  }

  unlock(id: string, now = Date.now()): { item: RelicDef; isNew: boolean; count: number } | null {
    const def = RELIC_BY_ID[id]
    if (!def) return null
    const isNew = this.data.unlocked[id] === undefined
    if (isNew) this.data.unlocked[id] = Math.floor(now)
    this.data.counts[id] = (this.data.counts[id] || 0) + 1
    this.data.totalFound += 1
    this.save()
    return { item: def, isNew, count: this.data.counts[id] }
  }

  summary(): RelicSummary {
    const unlockedCount = this.count()
    const total = RELIC_LIST.length
    const groups: RelicGroupSummary[] = RELIC_CATEGORIES.map(cat => {
      const items: RelicGroupSummary['items'] = []
      let got = 0
      for (const r of RELIC_LIST) {
        if (r.category !== cat.id) continue
        const ok = this.has(r.id)
        if (ok) got++
        items.push({
          id: r.id,
          icon: r.icon,
          name: r.name,
          coins: r.coins,
          story: r.story,
          unlocked: ok,
          count: this.data.counts[r.id] || 0,
        })
      }
      return { id: cat.id, name: cat.name, got, total: items.length, items }
    })
    const title =
      unlockedCount >= 24 ? '传奇馆长 · 全图鉴达成'
        : unlockedCount >= 16 ? '资深掘金专家'
        : unlockedCount >= 8 ? '谷仓寻宝猎人'
        : unlockedCount >= 1 ? '见习拾荒客'
        : '尚未发现传家奇物'
    return {
      count: unlockedCount,
      total,
      totalFound: this.data.totalFound,
      title,
      groups,
    }
  }
}
