// 抖音版（TAPTAP_RULES）：暴风掘金季、寻宝仓、海草塔落点（A-29、A-48、A-50～A-53）。
// 数值对照 TapTap：LUA/game/treasure.lua、LUA/game/storm.lua、LUA/game/rogue_tower.lua。
import assert from 'node:assert/strict'
import { loadTapTap } from './_load.mjs'

const m = await loadTapTap([
  './assets/scripts/platform.ts',
  './assets/scripts/game/config.ts',
  './assets/scripts/game/session.ts',
  './assets/scripts/game/storm_season.ts',
  './assets/scripts/game/rogue_tower.ts',
  './assets/scripts/game/rogue_cards.ts',
  './assets/scripts/game/relics.ts',
])
const { GameSession, StormSystem, TreasureHunt, RogueBuild, rogueFloorSpec, HAY_CFG, SKILL_TREE, RELIC_BY_ID } = m
assert.equal(m.TAPTAP_RULES, true)

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps
const noEmit = () => {}

/** 物件所在的草柱是否满足 TapTap 的候选条件（草柱高 ≥ minH 且第 1 层有草）。 */
const inPile = (g, x, z, minH) => {
  const [i, , k] = g.cellOf(x, 0, z)
  return i >= 2 && i <= g.nx - 3 && k >= 2 && k <= g.nz - 3 && g.colH[i + g.nx * k] * g.cs >= minH && g.get(i, 1, k) > 0
}
/** 候选草柱里最高的格数：旧 bug 把它当 z 用，z 只会落在 [z0, z0 + (maxH + 1) * cs] 这条带里。 */
const maxCandH = (g, minH) => {
  let maxH = 0
  for (let k = 2; k <= g.nz - 3; k++) {
    for (let i = 2; i <= g.nx - 3; i++) {
      const h = g.colH[i + g.nx * k]
      if (h * g.cs >= minH && g.get(i, 1, k) > 0) maxH = Math.max(maxH, h)
    }
  }
  return maxH
}

// ---------- A-48 寻宝仓奇物 / 废铁落点（treasure.lua:77、:97 用格子 k 做 z） ----------
for (const seed of [20261208, 7, 99]) {
  const s = new GameSession({ levelId: 'treasure_main', seed })
  const g = s.grid
  const items = [...s.treasure.curios, ...s.treasure.decoys]
  assert.equal(s.treasure.curios.length, 8)
  assert.equal(s.treasure.decoys.length, 6)
  for (const it of items) {
    assert.ok(inPile(g, it.x, it.z, 1.8), `A-48 ${it.id} 应落在草堆候选草柱上 (${it.x.toFixed(2)}, ${it.z.toFixed(2)})`)
  }
  const bandTop = g.z0 + (maxCandH(g, 1.8) + 1) * g.cs
  const outside = items.filter(it => it.z > bandTop).length
  assert.ok(outside >= 4, `A-48 物件不应挤在后墙一条带（z ≤ ${bandTop}）里，带外只有 ${outside} 个`)
  const zs = items.map(it => it.z)
  assert.ok(Math.max(...zs) - Math.min(...zs) >= 12, 'A-48 奇物 / 废铁应沿 z 方向铺开')
}

// ---------- A-29 海草塔假针 / 废铁落点（rogue_tower.lua:346、:359 用格子 k 做 z） ----------
for (const [floor, seed] of [[2, 777], [5, 31], [8, 777], [8, 4242]]) {
  const spec = rogueFloorSpec(floor, seed)
  const s = new GameSession({ levelId: spec.level.id, seed, rogueSpec: spec, rogueBuild: new RogueBuild() })
  const g = s.grid
  const rt = s.rogue
  const items = [...rt.fakeNeedles, ...rt.decoys]
  assert.ok(items.length > 0, `第 ${floor} 层应有废铁或假针`)
  assert.equal(rt.fakeNeedles.length, spec.fakeNeedleCount)
  assert.equal(rt.decoys.length, spec.decoyCount)
  const bandTop = g.z0 + (maxCandH(g, 1.1) + 1) * g.cs
  for (const it of items) {
    assert.ok(inPile(g, it.x, it.z, 1.1), `A-29 第 ${floor} 层 ${it.id} 应落在草堆里 (${it.x.toFixed(2)}, ${it.z.toFixed(2)})`)
    assert.ok(it.z > bandTop, `A-29 第 ${floor} 层 ${it.id} 不应在后墙带 z ≤ ${bandTop}`)
  }
}

// ---------- A-50 / A-51 寻宝仓：地面金币、落地、瞄准球、拾取高度、废铁爆炸 ----------
{
  const s = new GameSession({ levelId: 'treasure_main', seed: 20261208 })
  const g = s.grid
  const th = s.treasure
  const dmax = HAY_CFG.densityMax
  const p = s.player
  // 从上往下挖开物件所在的草柱（所在格及以上清空）
  const expose = item => {
    const [ci, cj, ck] = item.cell
    for (let j = cj; j < g.ny; j++) g.D[g.idx(ci, j, ck)] = 0
  }
  const awayRay = [0, 100, 0, 0, 1, 0] // 从高空朝上，什么都瞄不到
  const park = () => { p.x = 60; p.y = 0; p.z = 60 }
  park()

  // 露出后落到支撑面（treasure.lua:188 supportY(x, y + 0.35, z)）
  const c = th.curios[0]
  expose(c)
  const yBefore = c.y
  const wantY = g.supportY(c.x, yBefore + 0.35, c.z)
  const ev = []
  assert.equal(th.step(...awayRay, undefined, false, false, e => ev.push(e)), false)
  assert.equal(c.state, 'exposed')
  assert.ok(near(c.y, wantY), `A-51 奇物露出后应落到 supportY：${c.y} vs ${wantY}`)
  assert.ok(c.y < yBefore, 'A-51 奇物露出后应下落')
  assert.ok(ev.some(e => e.type === 'CurioExposed' && near(e.y, wantY)))
  // 露出后每步继续跟随支撑面（treasure.lua:193）：脚下草被清掉后继续下落
  const [ci, , ck] = g.cellOf(c.x, c.y, c.z)
  for (let j = 0; j < g.ny; j++) g.D[g.idx(ci, j, ck)] = 0
  th.step(...awayRay, undefined, false, false, noEmit)
  assert.ok(near(c.y, g.supportY(c.x, wantY + 0.25, c.z)), 'A-51 已露出的奇物每步跟随支撑面')
  assert.ok(c.y < wantY)

  // 瞄准判定球：奇物球心 y+0.2、半径 0.48（treasure.lua:134）
  const cy = c.y + 0.2
  th.step(c.x - 2, cy + 0.47, c.z, 1, 0, 0, undefined, false, false, noEmit)
  assert.ok(th.aim && th.aim.kind === 'curio' && th.aim.item === c, 'A-51 偏 0.47 米应瞄中奇物（半径 0.48）')
  assert.ok(near(th.aim.t, 2), 'A-51 返回球心在射线上的投影距离')
  th.step(c.x - 2, cy + 0.49, c.z, 1, 0, 0, undefined, false, false, noEmit)
  assert.equal(th.aim, null, 'A-51 偏 0.49 米不应瞄中')
  // 距离上限 = min(3.0, 草面距离 + 0.35)（treasure.lua:129-130）
  th.step(c.x - 2, cy, c.z, 1, 0, 0, 1.0, false, false, noEmit)
  assert.equal(th.aim, null, 'A-51 奇物在草面后 0.35 米以外不应瞄中')
  th.step(c.x - 2, cy, c.z, 1, 0, 0, 1.7, false, false, noEmit)
  assert.ok(th.aim && th.aim.kind === 'curio')

  // A-50 瞄准 + 按键拾取：金币掉在地上，不直接入账（treasure.lua:153-154）
  const bal0 = s.eco.balance
  const ev2 = []
  assert.equal(th.step(c.x - 2, cy, c.z, 1, 0, 0, undefined, true, false, e => ev2.push(e)), true)
  assert.equal(c.state, 'collected')
  const want = Math.round(RELIC_BY_ID[c.relicId].coins * s.boomCoinMul())
  const coin = s.loot.coins.find(k => k.id === 'TR_' + c.id)
  assert.ok(coin, 'A-50 奇物应掉一团地面金币')
  assert.equal(coin.value, want)
  assert.ok(near(coin.x, c.x) && near(coin.z, c.z))
  assert.equal(s.eco.balance, bal0, 'A-50 奇物金币不直接入账')
  assert.equal(ev2.find(e => e.type === 'RelicFound').coins, want)

  // 走近自动拾取：高度差按脚底 |c.y - p.y| ≤ 1.5（treasure.lua:216）
  const c2 = th.curios[1]
  expose(c2)
  th.step(...awayRay, undefined, false, false, noEmit)
  assert.equal(c2.state, 'exposed')
  p.x = c2.x + 0.5; p.z = c2.z; p.y = c2.y - 1.6
  assert.equal(th.step(...awayRay, undefined, false, false, noEmit), false, 'A-51 高度差 1.6 米不自动拾取')
  assert.equal(c2.state, 'exposed')
  p.y = c2.y + 1.6
  assert.equal(th.step(...awayRay, undefined, false, false, noEmit), false)
  p.y = c2.y - 1.4
  assert.equal(th.step(...awayRay, undefined, false, false, noEmit), true, 'A-51 高度差 1.4 米自动拾取')
  assert.equal(c2.state, 'collected')
  assert.ok(s.loot.coins.some(k => k.id === 'TR_' + c2.id))
  park()

  // 废铁：瞄准球心 y+0.18、半径 0.45（treasure.lua:140）
  const d = th.decoys[0]
  expose(d)
  th.step(...awayRay, undefined, false, false, noEmit)
  assert.equal(d.state, 'exposed')
  const dy = d.y + 0.18
  th.step(d.x - 2, dy - 0.44, d.z, 1, 0, 0, undefined, false, false, noEmit)
  assert.ok(th.aim && th.aim.kind === 'decoy' && th.aim.item === d, 'A-51 废铁球心 y+0.18，下偏 0.44 米应瞄中')
  th.step(d.x - 2, dy - 0.46, d.z, 1, 0, 0, undefined, false, false, noEmit)
  assert.equal(th.aim, null, 'A-51 废铁半径 0.45')

  // 废铁爆炸：中心 y+0.4、法线 (0,-1,0)（treasure.lua:171）；金币掉地上（:172-173）
  const calls = []
  const origClear = s.clear.bind(s)
  s.clear = (...a) => { calls.push(a); return origClear(...a) }
  const bal1 = s.eco.balance
  assert.equal(th.step(d.x - 2, dy, d.z, 1, 0, 0, undefined, false, true, noEmit), true)
  s.clear = origClear
  assert.equal(d.state, 'cleared')
  assert.deepEqual(calls[0], [d.x, d.y + 0.4, d.z, TreasureHunt.DECOY_BLAST_R, TreasureHunt.DECOY_BLAST_U * dmax, undefined, 'blast', 0, -1, 0])
  const dcoin = s.loot.coins.find(k => k.id === 'TD_' + d.id)
  assert.ok(dcoin, 'A-50 废铁应掉地面金币')
  assert.equal(dcoin.value, Math.round(12 * s.boomCoinMul()))
  assert.equal(s.eco.balance, bal1, 'A-50 废铁金币不直接入账')
}

// ---------- A-52 飓风吸草器吸金币（storm.lua:109-120） ----------
{
  const s = new GameSession({ levelId: 'barn_main', seed: 1 })
  const mk = x => ({ id: 'c' + x, value: 1, kind: 'copper', x, y: 0, z: 0, bornAt: 0 })
  const coins = [mk(12.1), mk(12.2), mk(2.0), mk(0.9)]
  s.storm.pullPickupsAndCoins(0.1, 0, 0, 0, [], coins, 9.0)
  assert.ok(near(coins[0].x, 12.1 - 0.95), 'A-52 12.15 米内的金币以 9.5 米/秒飞来')
  assert.equal(coins[1].x, 12.2, 'A-52 超过 9 × 1.35 = 12.15 米不吸')
  assert.ok(near(coins[2].x, 2.0 - 0.95))
  assert.equal(coins[3].x, 0.9, 'A-52 1 米内不再拉')
  const c = mk(1.2)
  s.storm.pullPickupsAndCoins(1.0, 0, 0, 0, [], [c], 9.0)
  assert.ok(near(c.x, 0.5), 'A-52 金币停在离玩家 0.5 米处')
  const lvl = mk(14.8)
  s.storm.pullPickupsAndCoins(0.1, 0, 0, 0, [], [lvl], 11.0)
  assert.ok(near(lvl.x, 14.8 - 0.95), 'A-52 半径随 magnetR 等级加成 ×1.35')
  const none = mk(5)
  s.storm.pullPickupsAndCoins(0.1, 0, 0, 0, [], [none], undefined)
  assert.equal(none.x, 5, 'A-52 没有 magnetR 时不吸金币')
}

// ---------- A-53 烈焰龙卷（storm.lua:124-187） ----------
{
  const s = new GameSession({ levelId: 'treasure_main', seed: 5 })
  const g = s.grid
  const walls = s.venue.walls
  const dmax = HAY_CFG.densityMax
  const tk = SKILL_TREE.wind.tornado
  const spd = tk.speed
  g.D.fill(0)
  const zero = () => 0

  // 0.45 秒才转向：0.44 秒内保持出生方向
  {
    const st = new StormSystem(g, 1, walls)
    const t = st.spawnTornado(0, 0, 0, 1, 0, 1, 'charge')
    const [i, , k] = g.cellOf(t.x + 0.707 * 2.6, 0.5, t.z + 0.707 * 2.6)
    g.D[g.idx(i, 1, k)] = 10
    st.update(0.44, zero)
    assert.ok(near(t.vx, spd) && near(t.vz, 0), 'A-53 不到 0.45 秒不转向')
    g.D[g.idx(i, 1, k)] = 0
  }
  // 8 个方向、2.6 米探测，按 0.55 : 0.45 混合
  {
    const st = new StormSystem(g, 1, walls)
    const t = st.spawnTornado(0, 0, 0, 1, 0, 1, 'charge')
    const [i, , k] = g.cellOf(t.x + 0.707 * 2.6, 0.5, t.z + 0.707 * 2.6)
    g.D[g.idx(i, 1, k)] = 10
    st.update(0.45, zero)
    const nx = 0.55 + 0.707 * 0.45, nz = 0.707 * 0.45, nl = Math.hypot(nx, nz)
    assert.ok(near(t.vx, nx / nl * spd) && near(t.vz, nz / nl * spd), `A-53 0.45 秒时转向 45° 方向 2.6 米处的草：${t.vx},${t.vz}`)
    assert.ok(near(t.x, 0.45 * nx / nl * spd), '先转向再移动')
    g.D[g.idx(i, 1, k)] = 0
  }
  // 两层清草 65% / 35%，高度 +0.75 / +2.10，半径 ×1 / ×0.85，来源 'tornado'
  {
    const st = new StormSystem(g, 1, walls)
    const t = st.spawnTornado(0, 0, 0, 1, 0, 1, 'charge')
    st.popEvents()
    const calls = []
    st.update(0.1, (x, y, z, r, ticks, src) => { calls.push({ x, y, z, r, ticks, src }); return 3 })
    const ticks = Math.floor(t.rateU * 0.1 * dmax)
    const low = Math.max(1, Math.floor(ticks * 0.65))
    assert.equal(calls.length, 2)
    assert.deepEqual(calls.map(c => c.src), ['tornado', 'tornado'], "A-53 来源标记为 'tornado'")
    assert.equal(calls[0].ticks, low)
    assert.equal(calls[1].ticks, Math.max(1, ticks - low))
    assert.ok(near(calls[0].y, t.y + 0.75) && near(calls[1].y, t.y + 2.10))
    assert.ok(near(calls[0].r, t.radiusM) && near(calls[1].r, t.radiusM * 0.85))
    const hr = st.popEvents().find(e => e.type === 'HayRemoved')
    assert.ok(hr && hr.fx === 'tornado' && hr.removedDensity === 6 && near(hr.y, t.y + 1.0))
  }
  // 离墙 1.0 米反弹；到时的这一帧仍清草再消失
  {
    const st = new StormSystem(g, 1, walls)
    const t = st.spawnTornado(walls.x1 - 1.05, 0, 0, 1, 0, 1, 'charge')
    st.update(0.1, zero)
    assert.ok(near(t.x, walls.x1 - 1.0) && t.vx < 0, 'A-53 离墙 1.0 米反弹')
    t.age = t.duration - 0.01
    st.popEvents()
    let cleared = 0
    st.update(0.05, () => { cleared++; return 0 })
    assert.equal(cleared, 2, 'A-53 最后一帧照常清草')
    assert.equal(st.list.length, 0)
    assert.ok(st.popEvents().some(e => e.type === 'TornadoEnded'))
  }
  // 经 session.clear：龙卷不按火焰算（不留围攻焦痕），仍计入「用火烧掉」称号统计
  {
    const hs = new GameSession({ levelId: 'treasure_main', seed: 5 })
    const [hx, hy, hz] = hs.grid.center(Math.floor(hs.grid.nx / 2), 2, Math.floor(hs.grid.nz / 2))
    const f0 = hs.stats.fireTicks || 0
    const { removed } = hs.clear(hx, hy, hz, 1.0, 400, undefined, 'tornado', 0, -1, 0)
    assert.ok(removed > 0)
    assert.equal((hs.stats.fireTicks || 0) - f0, removed)

    const ss = new GameSession({ levelId: 'siege_classic', seed: 3 })
    ss.siege.spawnWave(1)
    const a = ss.siege.runners[0]
    ss.clear(a.x, 1.2, a.z, 1.8, 2000, undefined, 'tornado', 0, -1, 0)
    assert.ok(a.removed > 0, '龙卷应能打散稻草人')
    assert.equal(ss.siege.scorch.size, 0, "A-53 'tornado' 不在稻草人身上留焦痕（siege.lua:75 只认 fire/aura/blast）")
    ss.clear(a.x, 1.2, a.z, 1.8, 2000, undefined, 'fire', 0, -1, 0)
    assert.ok(ss.siege.scorch.size > 0, '对照：火焰会留焦痕')
  }
}

console.log('PASS taptap/storm')
