// 抖音版（TAPTAP_RULES）经典核心规则：A-05/14/19/20/21/22/23/24/25/26/27/28/49/54/55。
// 期望数值取自 TapTap Lua（maker工程/scripts，提交 1e76dec）；标「Lua 实跑」的是用原版 .lua 文件跑出来的结果。
import assert from 'node:assert/strict'
import { loadTapTap, mkInput } from './_load.mjs'

const ENTRIES = [
  './assets/scripts/platform.ts',
  './assets/scripts/game/config.ts',
  './assets/scripts/game/grid.ts',
  './assets/scripts/game/systems.ts',
  './assets/scripts/game/crates_animals.ts',
  './assets/scripts/game/storm_season.ts',
  './assets/scripts/game/modes.ts',
  './assets/scripts/game/session.ts',
]
const T = await loadTapTap(ENTRIES)
const {
  TAPTAP_RULES, GameSession, GrassGrid, Economy, Tools, Needle, Animals,
  SKILL_TREE, STAND_CFG, STEP_SEC, HAY_CFG, LEVELS, compassDir,
} = T
assert.equal(TAPTAP_RULES, true)
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps

// ---------------------------------------------------------------- A-27 节奏工具出力（game/tools.lua:82-109）
// Lua 实跑：dofile(game/tools.lua)，dt = 1/20，按住清理、一直命中，200 步（10 秒）。
// 格式：[总刻度, 挥动次数, 前 8 次出力的「步序:刻度」]
{
  const LUA = {
    T00: [320, 40, '1:8,7:8,12:8,17:8,22:8,27:8,32:8,37:8'],
    'T00+H01': [640, 40, '1:16,7:16,12:16,17:16,22:16,27:16,32:16,37:16'],
    'T00+H01+H02': [960, 80, '1:12,4:12,6:12,9:12,11:12,14:12,16:12,19:12'],
    T01: [960, 50, '1:19,6:19,10:19,14:19,18:20,22:19,26:19,30:19'],
    'T01 from T00': [940, 49, '6:19,11:19,15:19,19:19,23:20,27:19,31:19,35:19'],
    T02: [2880, 0, '1:14,2:14,3:15,4:14,5:15,6:14,7:14,8:15'],
  }
  const run = (mod, equip, levels, switchFrom) => {
    const eco = new mod.Economy()
    Object.assign(eco.levels, levels)
    for (const id of ['T01', 'T02']) eco.levels[id] = 1
    eco.equipped = switchFrom || equip
    const tools = new mod.Tools(eco)
    tools.current = eco.equipped // 同 Lua T.new：current = economy.equipped，开局不走切换过渡
    if (switchFrom) eco.equipped = equip
    let total = 0, swings = 0
    const first = []
    for (let i = 1; i <= 200; i++) {
      const n = tools.update(mod.STEP_SEC, true, false, true)
      total += n
      if (tools.swing) swings++
      if (n > 0 && first.length < 8) first.push(`${i}:${n}`)
    }
    return [total, swings, first.join(',')]
  }
  const cases = {
    T00: ['T00', {}], 'T00+H01': ['T00', { H01: 1 }], 'T00+H01+H02': ['T00', { H01: 1, H02: 1 }],
    T01: ['T01', {}], 'T01 from T00': ['T01', {}, 'T00'], T02: ['T02', {}],
  }
  for (const [name, [equip, levels, from]] of Object.entries(cases)) {
    assert.deepEqual(run(T, equip, levels, from), LUA[name], `A-27 ${name} 每 10 秒出力应与 Lua 一致`)
  }
  // 对照：233 原规则（开关关闭）的火柴 / 徒手每秒出力（冷却截断到 0，每次多等一个逻辑步）
  // 多带一个入口让打包结果不同，否则 data: URL 相同会直接拿到上面已加载（开关打开）的模块
  const old = await loadTapTap([...ENTRIES, './assets/scripts/game/rng.ts'], { rules: false })
  assert.equal(old.TAPTAP_RULES, false)
  const o01 = run(old, 'T01', {}), o00 = run(old, 'T00', {})
  assert.ok(o01[0] < 960 && o00[0] < 320, 'A-27 对照：233 原规则的节奏工具出力偏低')
  console.log(`  A-27 每秒出力：火柴 TapTap ${960 / 10}（233 原规则 ${o01[0] / 10}），徒手 TapTap ${320 / 10}（233 原规则 ${o00[0] / 10}）`)
}

// ---------------------------------------------------------------- A-05 B03 双持狂热（session.lua:443、:856-861）
{
  const s = new GameSession({ levelId: 'barn_main', seed: 11 })
  s.crates.addBuff('B03', 30)
  const step = () => s.fixedStep(STEP_SEC, mkInput())
  s.eco.grant('T05'); s.eco.equip('T05'); s.tools.sync()
  step()
  assert.equal(s.toolDef().dual, true, 'A-05 连续工具没双持时 B03 给双持副本')
  assert.equal(s.tools.multiplier, 1, 'A-05 双持副本不再 ×2')
  s.eco.grant('F01')
  step()
  assert.equal(s.tools.multiplier, 2, 'A-05 已有 F01 时 B03 直接 ×2（233 原规则是无效）')
  s.eco.equip('T01'); s.tools.sync()
  step()
  assert.equal(s.tools.multiplier, 2, 'A-05 节奏工具 B03 ×2')
  s.crates.buffs.B03 = 0
  step()
  assert.equal(s.tools.multiplier, 1)
}

// ---------------------------------------------------------------- A-14 正式关一行提示（game/tutorial.lua）
{
  // Lua 实跑：用 tutorial.lua 跑同一段脚本（存根 session），逐步输出
  const LUA_OUT = [
    '你的针掉进了这堆干草里。找到它！', '你的针掉进了这堆干草里。找到它！', '对准草堆，按住清理键把草拨开',
    '清草会露出金币，靠近就能自动拾取', null, '金币够了！打开商店买「一拾五根」，一把抓五根', null,
    '动物大炮已就绪：按 Q（手机点「大炮」）把动物射进草堆', null, '金币够了！打开商店买一盒火柴，火烧比手拔快得多',
    '火柴能烧出更大的缺口，继续攒钱买打火机', null, '金属探测器：越靠近针，信号格越满', null, null,
    '打火机可以按住连续喷火', null,
  ]
  const LUA_DONE = 'buyHand,buyMatch,cannon,detector,enter,firstClear,firstCoin,lighter,useMatch'
  const s = new GameSession({ levelId: 'barn_main', seed: 21 })
  const tut = s.tutorial
  s.stats.removedTicks = 0
  s.eco.balance = 0
  const script = [
    [0, () => {}],
    [1, () => { s.stats.removedTicks = 1 }],
    [2.5, () => {}],
    [20, () => {}],
    [0.1, () => { s.stats.firstCoinAt = 5 }],
    [0.1, () => { s.eco.balance = 4 }],
    [0.1, () => { s.eco.levels.H01 = 1; s.eco.balance = 0 }],
    [0.1, () => { s.eco.levels.A01 = 1 }],
    [10, () => {}],
    [0.1, () => { s.eco.balance = 8 }],
    [0.1, () => { s.eco.levels.T01 = 1; s.eco.balance = 0 }],
    [0.1, () => { s.stats.removedTicks = 6400 }],
    [0.1, () => { s.detector = { band: 1, dist: 20, kind: 'needle' } }],
    [10, () => { s.needle.state = 'exposed' }],
    [6, () => { s.needle.state = 'buried' }],
    [0.1, () => { s.eco.levels.T02 = 1 }],
    [6, () => {}],
  ]
  const out = script.map(([dt, f]) => { f(); return tut.update(false, dt) })
  assert.deepEqual(out, LUA_OUT, 'A-14 提示顺序、15 秒上限、针露出后不提示应与 tutorial.lua 一致')
  assert.equal(tut.snapshot().sort().join(','), LUA_DONE)

  // 关掉提示：不出任何文字
  const s2 = new GameSession({ levelId: 'barn_main', seed: 22 })
  s2.tutorial.enabled = false
  assert.equal(s2.tutorial.update(false, 0.1), null)
  // 读档恢复已看过的提示
  const s3 = GameSession.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())))
  assert.equal(s3.tutorial.snapshot().sort().join(','), LUA_DONE)

  // 第一枚金币到账时记下 firstCoinAt（session.lua:1041）
  const s4 = new GameSession({ levelId: 'barn_main', seed: 23 })
  const p = s4.player
  s4.loot.coins.push({ id: 'X1', value: 3, kind: 'copper', x: p.x, y: p.y + 0.3, z: p.z, bornAt: 0 })
  s4.fixedStep(STEP_SEC, mkInput())
  assert.ok(near(s4.stats.firstCoinAt, s4.playTime), 'A-14 首枚金币时间')
}

// ---------------------------------------------------------------- A-19 / A-49 M04 声呐滤波
{
  // skilltree.lua:95-96
  const m04 = SKILL_TREE.nodes.find(n => n.id === 'M04')
  assert.equal(m04.cost, 110, 'A-19 M04 价格 110')
  assert.equal(m04.effect, '报出方位 + 辨别奇物与废铁')
  assert.equal(m04.desc, '升级脉冲声呐：标出金针方位，并在寻宝仓精准区分传家奇物与废铁诱饵。')
  assert.deepEqual([m04.x, m04.y], [960, 492])
  // Lua 实跑 treasure.lua compassDir
  const LUA_DIRS = [
    [[0, 0, 0, 0, 5], '前方'], [[0, 0, 0, 5, 0], '右侧'], [[0, 0, 90, 0, 5], '左侧'], [[0, 0, 0, 0, -5], '身后'],
    [[0, 0, 0, 5, 5], '右前方'], [[0, 0, 0, -5, 5], '左前方'], [[0, 0, 270, 3, -3], '左后方'], [[2, 1, 123.4, -7, 9], '身后'],
  ]
  for (const [args, want] of LUA_DIRS) assert.equal(compassDir(...args), want, `A-19 compassDir(${args})`)

  // 普通关：声呐锁定 · 金针 方位 米数；5 米内锁定环 30（session.lua:1125-1139）
  const s = new GameSession({ levelId: 'barn_main', seed: 31 })
  const n = s.needle
  s.eco.levels.M03 = 1
  const probe = (dz, yaw) => {
    s.player.teleport(n.x, 0, n.z - dz, yaw)
    s.detTimer = 0
    s.fixedStep(STEP_SEC, mkInput())
    return s.detector
  }
  let d = probe(3, 90)
  assert.equal(d.text, undefined, '没有 M04 时不报方位')
  s.eco.levels.M04 = 1
  d = probe(3, 90)
  assert.equal(d.text, `声呐锁定 · 金针 左侧 ${Math.floor(d.dist + 0.5)}m`)
  assert.equal(d.ring, 30, 'A-19 5 米内锁定环')
  d = probe(8, 0)
  assert.equal(d.text, `声呐锁定 · 金针 前方 ${Math.floor(d.dist + 0.5)}m`)
  assert.equal(d.ring, undefined)

  // 寻宝仓（treasure.lua:253-269）：金针还在时固定报金针 + 最近奇物；即使站在奇物旁边
  const t = new GameSession({ levelId: 'treasure_main', seed: 32 })
  const c = t.treasure.curios.find(x => x.state !== 'collected')
  const sig = t.treasure.detectorSignal(c.x, c.y - 1, c.z, true, 0)
  assert.equal(sig.kind, 'needle', 'A-49 金针在时固定报金针（233 原规则谁近报谁）')
  assert.match(sig.text, /^声呐锁定 · 金针 (前方|右前方|右侧|右后方|身后|左后方|左侧|左前方) \d+m ｜ ✨奇物 (前方|右前方|右侧|右后方|身后|左后方|左侧|左前方) 0m$/)
  assert.equal(sig.text.split(' ')[3], compassDir(c.x, c.z, 0, t.needle.x, t.needle.z))
  t.needle.state = 'picked'
  const sig2 = t.treasure.detectorSignal(c.x + 3, c.y - 1, c.z, true, 0) // 面朝 +z，奇物在 −x
  assert.equal(sig2.kind, 'curio')
  assert.equal(sig2.text, '声呐寻宝 · 传家奇物 左侧 3m')
  assert.equal(sig2.ring, 30)
  const raw = t.treasure.detectorSignal(c.x, c.y - 1, c.z, false, 0)
  assert.equal(raw.text, undefined, '未装 M04 的混合信号不变')
}

// ---------------------------------------------------------------- A-20 金币倍率与点石成金（loot.lua:87-113）
{
  const s = new GameSession({ levelId: 'barn_main', seed: 41 })
  s.eco.levels.M01 = 5
  s.loot.coinMul = 2
  s.loot.onRemoved(HAY_CFG.densityMax * 20000, { x: 0, y: 1, z: 0 }, 0, -1, 0, 0)
  const spawned = s.loot.popEvents().filter(e => e.type === 'CoinSpawned').map(e => e.coin)
  const nb = spawned.filter(c => c.id.startsWith('NB_')).map(c => c.value)
  assert.deepEqual(nb, [1, 1, 2, 4], 'A-20 新手金币按原数，不乘倍率、不吃点石成金')
  const extra = spawned.filter(c => c.id.startsWith('E'))
  assert.ok(extra.length > 0)
  assert.ok(extra.every(c => c.value === 20 * 2), 'A-20 额外团 = extraAmount × coinMul，不吃点石成金')
  const base = spawned.filter(c => c.id.startsWith('B')).map(c => c.value)
  assert.ok(base.some(v => v === 8 * 3 || v === 10 * 3), '基础团仍吃点石成金')
}

// ---------------------------------------------------------------- A-21 金币吸附与自动到账（loot.lua:119-137）
{
  const s = new GameSession({ levelId: 'barn_main', seed: 42 })
  const L = s.loot
  const x = -20, z = 6
  assert.ok(s.grid.supportY(x, 5, z) < 0.01, '测试点脚下没有支撑')
  const coin = (id, cx, cy, cz) => ({ id, value: 1, kind: 'copper', x: cx, y: cy, z: cz, bornAt: 0 })
  // 球心在脚 + 0.6 m：水平 1.5 m、高 1.2 m → 3D 1.92 m > 1.8，不吸（233 原规则的圆柱判定会吸）
  L.coins = [coin('a', x + 1.5, 1.8, z)]
  L.update(0.001, x, 0, z, 1.8, 0)
  assert.equal(L.coins.length, 1, 'A-21 3D 距离超过吸附半径不吸')
  L.coins = [coin('b', x, 2.3, z)]
  L.update(0.001, x, 0, z, 1.8, 0)
  assert.equal(L.coins.length, 0, 'A-21 3D 距离 ≤ 吸附半径就吸')
  L.popEvents()
  // 下落 6 m/s
  L.coins = [coin('c', x, 3, z)]
  L.update(0.1, x + 10, 0, z, 1.8, 0)
  assert.ok(near(L.coins[0].y, 2.4), 'A-21 金币下落 6 m/s')
  // 离开玩家连续累计 20 秒才到账；中途回到附近清零
  L.coins = [coin('d', x, 0.02, z)]
  L.update(15, x + 10, 0, z, 1.8, 0)
  assert.ok(near(L.coins[0].farTime, 15))
  L.update(0.05, x + 4, 0, z, 1.8, 1000)
  assert.equal(L.coins.length, 1)
  assert.equal(L.coins[0].farTime, 0, 'A-21 回到 6 m 内 farTime 清零（233 原规则按出生时间到账）')
  L.update(15, x + 10, 0, z, 1.8, 1000)
  assert.equal(L.coins.length, 1)
  // farTime 进存档；旧存档没有 farTime 按 0
  const snap = JSON.parse(JSON.stringify(L.snapshot()))
  assert.ok(near(snap.coins[0].farTime, 15))
  L.restore(snap)
  L.update(5, x + 10, 0, z, 1.8, 1000)
  assert.equal(L.coins.length, 0, 'A-21 累计满 20 秒自动到账')
  assert.equal(L.popEvents().find(e => e.type === 'CoinsGranted').reason, 'auto')
  delete snap.coins[0].farTime
  L.restore(snap)
  L.update(19, x + 10, 0, z, 1.8, 1000)
  assert.equal(L.coins.length, 1, '旧存档缺 farTime 时从 0 开始累计')
}

// ---------------------------------------------------------------- A-22 针的埋放、露出、拾取（game/needle.lua）
{
  // 埋放：候选是格子中心高度；x、z 抖动 ±0.05；yaw 0–360°，pitch ±12°
  let bigYaw = 0
  for (let seed = 1; seed <= 24; seed++) {
    const s = new GameSession({ levelId: 'barn_main', seed })
    const n = s.needle, g = s.grid, zone = LEVELS.barn_main.needleZone
    const [i, j, k] = g.cellOf(n.x, n.y, n.z)
    const [cx, cy, cz] = g.center(i, j, k)
    assert.ok(near(n.y, cy), 'A-22 针高 = 格子中心')
    assert.ok(Math.abs(n.x - cx) <= 0.05 + 1e-9 && Math.abs(n.z - cz) <= 0.05 + 1e-9, 'A-22 x、z 抖动 ±0.05')
    assert.ok(n.y >= zone.y0 && n.y <= zone.y1)
    assert.ok(j < g.colH[i + g.nx * k] && g.colH[i + g.nx * k] * g.cs >= zone.minColumnH)
    assert.ok(n.yaw >= 0 && n.yaw < 360 && n.pitch >= -12 && n.pitch <= 12)
    assert.ok(near(n.coverMinY(), n.y - g.cs * 0.5), 'A-22 coverMinY = y − 0.5·cs')
    if (n.yaw > 180) bigYaw++
  }
  assert.ok(bigYaw > 0, 'A-22 yaw 取 0–360°')

  // 露出：剩余为 0 或少于初始的 10%
  const grid = new GrassGrid()
  const n = new Needle(grid)
  let sum = 10
  grid.sumInSphere = () => sum
  n.initialSum = 100
  assert.equal(n.update(), null, 'A-22 恰好 10% 不露出')
  sum = 9
  assert.equal(n.update(), 'exposed')
  n.state = 'buried'; n.initialSum = 10; sum = 1
  assert.equal(n.update(), null, 'A-22 不再按 ≤ 2 刻度露出')
  sum = 0
  assert.equal(n.update(), 'exposed')

  // 拾取：对准针、≤ 2.5 m、视线不被草挡（needle.lua:102-113，grid.lua:517）
  const g2 = new GrassGrid()
  const m = new Needle(g2)
  Object.assign(m, { x: 0, y: 0.5, z: 0, yaw: 0, pitch: 0, state: 'exposed' })
  assert.equal(m.canPick(1, 0.5, 0, -1, 0, 0, 0.14), true)
  assert.equal(m.canPick(1, 0.5, 0.1, -1, 0, 0, 0.14), true, '射线到针线段 0.025 m')
  assert.equal(m.canPick(1, 0.5, 0.3, -1, 0, 0, 0.14), false, 'A-22 1.25 m 内也必须对准')
  assert.equal(m.canPick(1, 0.5, 0, 0, 0, 1, 0.14), false, 'A-22 背对针不能拿')
  assert.equal(m.canPick(2.6, 0.5, 0, -1, 0, 0, 0.14), false, 'A-22 超过 2.5 m')
  assert.equal(m.canPick(2.4, 0.5, 0, -1, 0, 0, 0.14), true)
  const wall = g2.idx(...g2.cellOf(0.5, 0.5, 0))
  g2.D[wall] = 16
  assert.equal(m.canPick(1, 0.5, 0, -1, 0, 0, 0.14), false, 'A-22 视线被草挡')
  g2.D[wall] = 2
  assert.equal(m.canPick(1, 0.5, 0, -1, 0, 0, 0.14), true, '≤ isoLevel 的残草不挡')
  m.yaw = 90
  assert.equal(m.canPick(0.05, 0.5, 1, 0, 0, -1, 0.06), true, 'yaw 90 时针沿 x 轴')
}

// ---------------------------------------------------------------- A-23 展示台（needlestand.lua:6-9，session.lua:463）
{
  assert.deepEqual(STAND_CFG.size, [0.36, 1.0, 0.42])
  assert.equal(STAND_CFG.nearR, 1.4)
  assert.equal(STAND_CFG.placeRange, 2.4)
  const s = new GameSession({ levelId: 'barn_main', seed: 51 })
  const st = s.stand
  s.player.teleport(st.x + 1.5, 0, st.z, 90)
  assert.equal(s.nearStand(st.x + 1.5, 1.65, st.z, 1, 0, 0), false, 'A-23 1.5 m 不算站在台边（233 原规则 1.75 m）')
  s.player.teleport(st.x + 1.35, 0, st.z, 90)
  assert.equal(s.nearStand(st.x + 1.35, 1.65, st.z, 1, 0, 0), true)
  s.player.teleport(st.x + 5, 0, st.z, 270)
  // 准星对准台面：碰撞盒外扩 0.05，射程 2.4
  const aim = dist => s.nearStand(st.x + 0.18 + 0.05 + dist, 0.5, st.z, -1, 0, 0)
  assert.equal(aim(2.35), true)
  assert.equal(aim(2.45), false, 'A-23 准星距离超过 2.4 m')
  assert.equal(s.nearStand(st.x, 0.5, st.z + 0.21 + 0.06 + 1, 0, 0, -1), true)
  assert.equal(s.nearStand(st.x + 0.18 + 0.065, 0.5, st.z + 1.5, 0, 0, -1), false, 'A-23 外扩只有 0.05（233 原规则 0.08）')
}

// ---------------------------------------------------------------- A-24 五管齐喷只对火系（session.lua:928）
{
  const aimAtHay = s => {
    const g = s.grid
    let hx = null
    for (let x = -17; x < 0; x += 0.25) {
      const [i, , k] = g.cellOf(x, 0, 0)
      if (g.colH[i + g.nx * k] * g.cs >= 2) { hx = x; break }
    }
    s.player.teleport(hx - 1.5, 0, 0, 90)
    s.player.pitch = 5
  }
  const side = tool => {
    const s = new GameSession({ levelId: 'barn_main', seed: 61 })
    s.eco.grant(tool); s.eco.equip(tool); s.tools.sync()
    s.crates.addBuff('B01', 30)
    aimAtHay(s)
    for (let i = 0; i < 8; i++) s.fixedStep(STEP_SEC, mkInput({ fireHeld: true }))
    assert.ok(s.aim, '准星对着草')
    return s.sideAims.length
  }
  assert.ok(side('T04') > 0, '火系有侧焰')
  assert.equal(side('T06'), 0, 'A-24 风系不吃五管齐喷')
}

// ---------------------------------------------------------------- A-25 二层平台箱子（crates.lua:178-218）
{
  for (const seed of [71, 72, 73]) {
    const s = new GameSession({ levelId: 'barn_main', seed })
    const half = SKILL_TREE.crates.size * 0.5
    const regions = LEVELS.barn_main.raisedHay.filter(r => r.crates > 0)
    let moved = 0
    for (const r of regions) {
      const list = s.crates.list.filter(c => c.id.startsWith(`L:${r.id}:`))
      assert.equal(list.length, r.crates)
      for (const c of list) {
        assert.ok(c.z >= r.z0 - 1e-9 && c.z <= r.z1 + 1e-9, '箱子在平台草带内')
        assert.ok(c.y >= r.y + half - 1e-9, '箱底不低于平台面')
        const cover = s.crates.hayTopOver(c.x, c.z, r.y) - c.y - half
        assert.ok(near(c.y, r.y + half) || cover >= 0.25 - 1e-6, 'A-25 箱顶上方至少 0.25 m 草')
        if (!near(c.y, r.y + half + 0.12) || !near(c.z, (r.z0 + r.z1) / 2)) moved++
      }
    }
    assert.ok(moved > 0, 'A-25 不再固定在中线、平台面 +0.37')
  }
}

// ---------------------------------------------------------------- A-26 气泡 / 箱子前后容差 0.2 m（session.lua:865、:881）
{
  const s = new GameSession({ levelId: 'barn_main', seed: 81 })
  const hit = { i: 0, j: 0, k: 0, idx: -1, x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, t: 1 }
  s.raycast = () => ({ ...hit })
  const crate = { id: 'C', x: 0, y: 0, z: 0, coins: 1, yaw: 0 }
  const pickup = { id: 'P', buff: 'B02', x: 0, y: 0, z: 0, age: 9 }
  let ct = 1.22, pt = 9
  s.crates.rayHit = () => ({ crate, t: ct })
  s.crates.rayHitPickup = () => (pt < 9 ? { pickup, t: pt } : null)
  s.fixedStep(STEP_SEC, mkInput())
  assert.equal(s.aimCrate, null, 'A-26 箱子在草面后 0.22 m 不算对准（233 原规则 0.25）')
  ct = 1.19
  s.fixedStep(STEP_SEC, mkInput())
  assert.equal(s.aimCrate, crate)
  pt = 1.22
  s.fixedStep(STEP_SEC, mkInput())
  assert.equal(s.aimPickup, null, 'A-26 气泡容差 0.2')
  pt = 1.19
  s.fixedStep(STEP_SEC, mkInput())
  assert.equal(s.aimPickup, pickup)
}

// ---------------------------------------------------------------- A-28 技能树画布（skilltree.lua:9、:18、:99-109，data/siege.lua:17-20）
{
  assert.equal(SKILL_TREE.canvasH, 925)
  const wind = SKILL_TREE.groups.find(g => g.id === 'wind')
  assert.equal(wind.name, '暴风科技')
  assert.equal(wind.w, 520)
  assert.equal(SKILL_TREE.groups.find(g => g.id === 'siege').y, 600)
  const pos = id => { const n = SKILL_TREE.nodes.find(x => x.id === id); return [n.x, n.y] }
  assert.deepEqual([pos('T06'), pos('W01'), pos('W02')], [[12, 852], [185, 852], [358, 852]])
  assert.deepEqual([pos('S01'), pos('S02')], [[752, 644], [960, 644]])
  // 价格与前置不变
  assert.deepEqual(SKILL_TREE.nodes.find(n => n.id === 'W01').cost, [90, 130, 180])
}

// ---------------------------------------------------------------- A-54 大炸弹吃 A08、A04（animals.lua:79-100）
{
  // Lua 实跑：dofile(game/animals.lua):throwBomb
  const LUA = [
    [{ gene: true, backoff: 2 }, { blastU: 520, blastR: 3.85, eatSec: 0.49 }],
    [{ gene: false, backoff: 0 }, { blastU: 260, blastR: 2.2, eatSec: 0.35 }],
    [{ gene: true, backoff: 1 }, { blastU: 390, blastR: 3.3, eatSec: 0.49 }],
  ]
  const an = new Animals(new GrassGrid(), 7)
  for (const [lo, want] of LUA) {
    const a = an.throwBomb({ owned: [], best: undefined, extra: 0, stampede: 0, red: false, homing: false, free: false, ...lo }, 0, 1.65, 0, 1, 0, 0, null)
    assert.ok(near(a.blastU, want.blastU, 1e-6) && near(a.blastR, want.blastR, 1e-6) && near(a.eatSec, want.eatSec, 1e-6),
      `A-54 炸弹 gene=${lo.gene} backoff=${lo.backoff}: ${a.blastU}/${a.blastR}/${a.eatSec}`)
    assert.equal(a.scale, 1)
    assert.equal(a.eatR, 0.1)
    assert.equal(a.rateU, 0)
    assert.equal(a.warnSec, 0.6)
  }
}

// ---------------------------------------------------------------- A-55 剩余草量（session.lua:264-267）
{
  const m = new GameSession({ levelId: 'straw_monster', seed: 91 })
  // 稻草怪控制器（A-36）提供 groundTicks：只算地面草，不含身体
  assert.equal(typeof m.monster.groundTicks, 'number')
  assert.equal(m.displayRemaining(), m.monster.groundTicks * HAY_CFG.strawPerTick)
  assert.ok(m.displayRemaining() < m.grid.remaining * HAY_CFG.strawPerTick, '不含身体草量')
  m.monster.groundTicks = 1234
  assert.equal(m.displayRemaining(), 1234 * HAY_CFG.strawPerTick, 'A-55 稻草怪只算地面草')
  const d = new GameSession({ levelId: 'disaster_v1', seed: 92 })
  assert.equal(d.displayRemaining(), (d.disaster.hay.original + d.disaster.hay.live) * HAY_CFG.strawPerTick, 'A-55 救灾 = 原始草 + 灾草')
}

// ---------------------------------------------------------------- 存档兼容：旧快照没有 firstCoinAt / farTime
{
  const s = new GameSession({ levelId: 'barn_main', seed: 101 })
  s.loot.coins.push({ id: 'Z', value: 2, kind: 'copper', x: -20, y: 0, z: 6, bornAt: 0, farTime: 3 })
  s.stats.firstCoinAt = 2
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  const r1 = GameSession.fromSnapshot(snap)
  assert.equal(r1.stats.firstCoinAt, 2)
  assert.equal(r1.loot.coins.find(c => c.id === 'Z').farTime, 3)
  delete snap.stats.firstCoinAt
  for (const c of snap.loot.coins) delete c.farTime
  const r2 = GameSession.fromSnapshot(snap)
  assert.equal(r2.stats.firstCoinAt, undefined)
  for (let i = 0; i < 5; i++) r2.frame(STEP_SEC, mkInput())
  assert.equal(r2.state, 'playing')
}

console.log('PASS taptap/core（A-05/14/19/20/21/22/23/24/25/26/27/28/49/54/55）')
