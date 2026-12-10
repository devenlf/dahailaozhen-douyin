// 抖音版（TAPTAP_RULES）脱离草场 / 稻草人围攻：A-30～A-35，数值对照 TapTap Lua。
import assert from 'node:assert/strict'
import { loadTapTap, mkInput } from './_load.mjs'

const T = await loadTapTap([
  './assets/scripts/platform.ts',
  './assets/scripts/game/config.ts',
  './assets/scripts/game/session.ts',
  './assets/scripts/game/modes.ts',
])
const { GameSession, ESCAPE_DATA, SIEGE_DATA, STEP_SEC } = T
assert.equal(T.TAPTAP_RULES, true)

const put = (p, x, z, yaw = 0, y = 0) => {
  p.x = p.prevX = x; p.y = p.prevY = y; p.z = p.prevZ = z
  p.vx = p.vy = p.vz = 0; p.yaw = yaw; p.pitch = 0
}
const lookAt = (p, tx, ty, tz) => {
  const [ox, oy, oz] = p.eye()
  const dx = tx - ox, dy = ty - oy, dz = tz - oz
  p.yaw = (Math.atan2(dx, dz) * 180) / Math.PI
  p.pitch = (-Math.asin(dy / Math.hypot(dx, dy, dz)) * 180) / Math.PI
}

// ==================== A-30 定位器（LUA/game/escapesearch.lua） ====================
{
  const s = new GameSession({ levelId: 'escape_field', seed: 7 })
  const e = s.escape, p = s.player, n = s.needle
  const sig = () => { e.searchRefresh = 0; e.updateSearch(0); return e.detector }

  // 档名（escapesearch.lua:6）与零件进度文案（escape.lua:316-322）。
  assert.equal(e.progressText(), '0/10 · 喷灯')
  s.eco.grant('T03')
  assert.equal(e.progressText(), '0/10 · 冷热感应')

  // 0～9 件：16 米外没有信号；16 米内只有微弱脉冲，信号 1 格，文案按 playTime 每 0.5 秒交替。
  put(p, n.x - 16.5, n.z)
  assert.equal(sig(), null)
  put(p, n.x - 10, n.z)
  s.playTime = 0
  assert.equal(sig().band, 1)
  assert.equal(e.detector.text, '金针 · 微弱脉冲')
  s.playTime = 0.5
  assert.equal(sig().text, '金针 · 感应中')

  // ≥10 件：只报信号变强 / 变弱（距离变化 ≥ 0.25 米才更新），1 格。
  e.count = 10
  assert.deepEqual([sig().band, e.detector.text], [1, '移动探测'])
  put(p, n.x - 9.8, n.z)
  assert.equal(sig().text, '移动探测', '变化不足 0.25 米不更新')
  put(p, n.x - 9.7, n.z)
  assert.equal(sig().text, '信号变强')
  put(p, n.x - 10.5, n.z)
  assert.equal(sig().text, '信号变弱')

  // 每 0.25 秒刷新一次（escapesearch.lua:67-69）。
  put(p, n.x - 5, n.z)
  e.updateSearch(0.1)
  assert.equal(e.detector.text, '信号变弱', '0.25 秒内不刷新')
  e.updateSearch(0.2)
  assert.equal(e.detector.text, '信号变强')

  // ≥20 件：四个方向（90° 一档），不分距离，1 格；始终指金针。
  e.count = 20
  put(p, n.x, n.z - 6, 0)
  assert.deepEqual([sig().band, e.detector.text], [1, '金针 · 前方'])
  put(p, n.x - 4, n.z - 4, 0) // 针在右前 45°：四向取「右侧」
  assert.equal(sig().text, '金针 · 右侧')
  put(p, n.x + 6, n.z, 0)
  assert.equal(sig().text, '金针 · 左侧')

  // ≥35 件：八个方向 + 距离档；信号格 2/5/10 米分档。
  e.count = 35
  put(p, n.x - 3, n.z - 3, 0)
  assert.deepEqual([sig().band, e.detector.text], [3, '金针 · 右前 · 5米内'])
  put(p, n.x, n.z + 1.5, 0)
  assert.deepEqual([sig().band, e.detector.text], [4, '金针 · 身后 · 2米内'])
  put(p, n.x, n.z - 8, 0)
  assert.deepEqual([sig().band, e.detector.text], [2, '金针 · 前方 · 10米内'])
  put(p, n.x + 12, n.z, 0)
  assert.deepEqual([sig().band, e.detector.text], [1, '金针 · 左侧 · 10米外'])
  assert.equal(e.detector.ring, undefined)

  // ≥50 件：5 米内准星对着针所在的草堆时出锁定环（12～34 像素，对准针时最小）。
  e.count = 50
  put(p, n.x - 4, n.z, 90)
  lookAt(p, n.x, n.y, n.z)
  assert.equal(sig().text, '金针 · 前方 · 5米内 · 目标草面')
  assert.equal(e.detector.ring, 12)
  p.pitch = -8 // 抬高视线偏离金针：仍对着针堆，锁定环变大
  sig()
  assert.ok(e.detector.ring > 12 && e.detector.ring <= 34, `ring ${e.detector.ring}`)
  p.yaw = -90 // 背对针堆：没有锁定环
  assert.equal(sig().ring, undefined)
  assert.equal(e.detector.text, '金针 · 身后 · 5米内')
  put(p, n.x - 6, n.z, 90)
  lookAt(p, n.x, n.y, n.z)
  assert.equal(sig().ring, undefined, '5 米外不出锁定环')

  // 拿到针后改指出口（2 格）；针状态变化时立即刷新，不等 0.25 秒。
  put(p, 0, 0, 90)
  e.searchRefresh = 0.2
  n.state = 'picked'
  e.updateSearch(0.01)
  assert.deepEqual([e.detector.band, e.detector.text], [2, '撤离出口 · 前方'])
  put(p, ESCAPE_DATA.exit.x - 10, 10, 90) // 出口在右前 45°（出口目标 z = 0）
  assert.equal(sig().text, '撤离出口 · 右前')
}

// 拾取零件后升级文案用 TapTap 档名，并立即刷新定位器（escape.lua:259-275）。
{
  const s = new GameSession({ levelId: 'escape_field', seed: 7 })
  const e = s.escape, p = s.player
  const pt = ESCAPE_DATA.points[0]
  e.count = 10 - pt.amount
  e.searchRefresh = 1
  put(p, pt.x, pt.z)
  const events = []
  e.collectNear(ev => events.push(ev))
  assert.equal(events.length, 1, '应拾到零件')
  assert.equal(events[0].upgrade, '喷灯 · 定位器冷热感应')
  assert.equal(e.searchRefresh, 0)
}

// ==================== A-31 判定容差（LUA/game/escape.lua:257、:291、:297、:299） ====================
{
  const s = new GameSession({ levelId: 'escape_field', seed: 7 })
  const e = s.escape, p = s.player
  const pt = ESCAPE_DATA.points[0]
  const events = []
  put(p, pt.x, pt.z, 0, pt.y + 1.05)
  e.collectNear(ev => events.push(ev))
  assert.equal(events.length, 0, '高度差 1.05 米不拾取（233 为 1.1）')
  put(p, pt.x, pt.z, 0, pt.y + 0.95)
  e.collectNear(ev => events.push(ev))
  assert.equal(events.length, 1, '高度差 0.95 米拾取')

  // 检查点：|Δz| < 1.5（233 为 1.8）。
  e.checkpoint = 1
  const cp = ESCAPE_DATA.checkpoints[2]
  put(p, cp.x + 0.2, cp.z + 1.6)
  e.afterMove(cp.x - 0.3, cp.z + 1.6)
  assert.equal(e.checkpoint, 1, '|Δz| = 1.6 不算到达检查点')
  put(p, cp.x + 0.2, cp.z + 1.4)
  e.afterMove(cp.x - 0.3, cp.z + 1.4)
  assert.equal(e.checkpoint, 2)

  // 出口：单帧位移 < 1 且 y < 2（233 为 1.5、2.2）。
  const ex = ESCAPE_DATA.exit
  put(p, ex.x + 0.4, 0)
  assert.equal(e.afterMove(ex.x - 0.5, 0), true)
  put(p, ex.x + 0.4, 0)
  assert.equal(e.afterMove(ex.x - 0.7, 0), false, '单帧位移 1.1 米不算出口')
  put(p, ex.x + 0.4, 0, 0, 2.1)
  assert.equal(e.afterMove(ex.x - 0.5, 0), false, 'y = 2.1 不算出口')
}

// ==================== 围攻：回填 / 记账 / 移针 / 细节（LUA/game/siege.lua、siegehay.lua） ====================
const W1 = SIEGE_DATA.classic.waves[0] * 20

// A-35：波次计时 elapsed + 1、提示 100 tick、第 5 轮北路偏移 ±2 米、支撑物挡住所有命中。
{
  const s = new GameSession({ levelId: 'siege_classic', seed: 7 })
  const sg = s.siege
  s.countdown.elapsed = W1 - 2
  s.frame(STEP_SEC, mkInput())
  assert.equal(sg.wave, 0)
  const before = s.countdown.elapsed
  s.frame(STEP_SEC, mkInput())
  assert.equal(sg.wave, 1, 'elapsed + 1 到点即出第 1 轮（siege.lua:153）')
  assert.equal(sg.messageUntil, before + 100, '提示 100 tick（siege.lua:25）')

  const s5 = new GameSession({ levelId: 'siege_classic', seed: 7 })
  s5.siege.spawnWave(5)
  const north = s5.siege.runners.filter(r => r.lane === 1)
  assert.deepEqual(north.map(r => [r.x, r.z, r.tx, r.tz]), [[2, 66, 2, 18], [-2, 66, -2, 18]])

  const p = s.player
  put(p, -26, -2, 90)
  const [ox, oy, oz] = p.eye()
  assert.ok(s.raycast(ox, oy, oz, 1, -0.15, 0, 12), '无遮挡时应命中主草堆')
  s.grid.supportBoxes.push([-25.5, 0, -3, -25.2, 4, -1])
  assert.equal(s.raycast(ox, oy, oz, 1, -0.15, 0, 12), null, '支撑物挡住主草堆命中（siege.lua:42-46）')
}

// A-32 / A-33 / A-34：撞入后按距离分批回填、来源记账、移针。
const arriveRunner = (s, px = 6, pz = 12) => {
  const sg = s.siege
  put(s.player, px, pz)
  sg.spawnWave(1)
  const a = sg.runners[sg.runners.length - 1]
  a.x = a.tx; a.z = a.tz + 0.005
  sg.arrive(a)
  return a
}
const colOf = (g, id) => [id % g.nx, Math.floor(id / g.nx) % g.ny, Math.floor(id / (g.nx * g.ny))]

{
  const s = new GameSession({ levelId: 'siege_classic', seed: 7 })
  const sg = s.siege, hay = sg.hay, g = s.grid, n = s.needle
  assert.equal(g.provenance, hay)
  assert.equal(hay.original, g.initialTicks)
  const pct0 = s.clearedPercent()
  const rem0 = g.remaining
  const needle0 = [n.x, n.z]

  const a = arriveRunner(s)
  assert.equal(a.state, 'arriving')
  assert.deepEqual(a.delivery.player, { x: 6, z: 12 })
  assert.equal(a.delivery.crates.length, s.crates.list.length)
  assert.equal(sg.damage(a.x, 1.6, a.z, 3, 4000, 'fire').bodyRemoved, 0, '回填中的稻草人不受伤害')

  // 一批只访问 128 列，每列至多一格（siege.lua:119、siegehay.lua:106）。
  s.detTimer = 1
  s.detector = { band: 1, dist: 9, kind: 'needle' }
  sg.workDeposits()
  assert.equal(a.delivery.index, 129)
  assert.ok(a.delivered > 0 && a.delivered <= 128 * 16, `first batch ${a.delivered}`)
  assert.equal(hay.delivered, a.delivered)
  assert.equal(hay.live, a.delivered)
  assert.equal(g.remaining, rem0 + a.delivered)
  assert.equal(a.left, SIEGE_DATA.bodyTicks - a.delivered)
  assert.equal(a.cells.reduce((x, v) => x + v, 0), a.left)

  // A-34：第一次真正入草就移针：离原针 3～8 米、离玩家 2 米以上，并清空探测器。
  assert.equal(sg.impacts, 1)
  assert.equal(sg.moves, 1)
  const moved = Math.hypot(n.x - needle0[0], n.z - needle0[1])
  assert.ok(moved >= 3 && moved <= 8, `needle moved ${moved}`)
  assert.ok(Math.hypot(n.x - s.player.x, n.z - s.player.z) > 2)
  assert.equal(n.state, 'buried')
  assert.equal(s.detector, null)
  assert.equal(s.detTimer, 0)
  assert.equal(sg.message, '稻草人撞入 · 针被撞走了！')

  // 全部回填：草身 32 万刻度一次不少（233 上限 9.6 万）。
  const plan = { ...a.delivery, crates: a.delivery.crates.slice() }
  sg.finishDeposits()
  assert.equal(a.state, 'merged')
  assert.equal(a.left, 0)
  assert.equal(a.delivered, SIEGE_DATA.bodyTicks)
  assert.equal(a.delivery, undefined)
  assert.equal(hay.delivered, 320000)
  assert.equal(hay.live, 320000)
  assert.equal(g.remaining, rem0 + 320000)
  assert.equal(sg.impacts, 1)
  assert.equal(sg.moves, 1, '同一只只移一次针')

  // A-33：清理进度只算原始草。
  assert.equal(hay.original, g.initialTicks)
  assert.equal(s.clearedPercent(), pct0)

  // 回填位置：按距离从近到远、只堆在柱顶，避开玩家 2 米、箱子 1 米和玩家通往外侧的 1.8 米通道。
  const area = SIEGE_DATA.area
  const blocked = (x, z) => {
    const pp = plan.player
    if ((x - pp.x) ** 2 + (z - pp.z) ** 2 < 4) return true
    for (const c of plan.crates) if ((x - c.x) ** 2 + (z - c.z) ** 2 < 1) return true
    if (area.x1 - Math.abs(pp.x) < area.z1 - Math.abs(pp.z)) return Math.abs(z - pp.z) < 0.9 && (pp.x >= 0 ? x >= pp.x : x <= pp.x)
    return Math.abs(x - pp.x) < 0.9 && (pp.z >= 0 ? z >= pp.z : z <= pp.z)
  }
  const cols = new Map()
  let addedSum = 0
  for (let id = 0; id < g.count; id++) {
    const v = hay.added[id]
    if (!v) continue
    addedSum += v
    const [i, j, k] = colOf(g, id)
    const [x, , z] = g.center(i, 0, k)
    assert.ok(!blocked(x, z), `backfill at protected column ${x},${z}`)
    assert.ok(x > area.x0 + 0.5 && x < area.x1 - 0.5 && z > area.z0 + 0.5 && z < area.z1 - 0.5)
    assert.ok(j === 0 || g.D[id - g.nx] > 0, '回填不悬空')
    assert.ok(j + 1 >= g.ny || g.D[id + g.nx] === 0 || hay.added[id + g.nx] > 0, '回填堆在柱顶')
    cols.set(i + g.nx * k, (x - a.tx) ** 2 + (z - a.tz) ** 2)
  }
  assert.equal(addedSum, 320000)
  let farthestFilled = 0
  for (const d of cols.values()) farthestFilled = Math.max(farthestFilled, d)
  let nearestEmpty = Infinity
  for (let k = 8; k <= g.nz - 9; k++) for (let i = 8; i <= g.nx - 9; i++) {
    const [x, , z] = g.center(i, 0, k)
    if (!(x > area.x0 + 0.5 && x < area.x1 - 0.5 && z > area.z0 + 0.5 && z < area.z1 - 0.5) || blocked(x, z)) continue
    if (!cols.has(i + g.nx * k)) nearestEmpty = Math.min(nearestEmpty, (x - a.tx) ** 2 + (z - a.tz) ** 2)
  }
  assert.ok(farthestFilled <= nearestEmpty, '按距离从近到远回填')

  // A-33：清掉回填草只给 1/5 金币，余数按 rewardCarry 结转；原始草全额（siegehay.lua:51-61）。
  // 回填加在柱顶草格上（围攻草堆单格最多 8 刻度，回填补满到 16），清理时先扣回填部分。
  const mixed = []
  for (let id = 0; id < g.count && mixed.length < 2; id++) {
    const v = hay.added[id]
    if (v >= 7 && g.D[id] > v) mixed.push(id)
  }
  assert.equal(mixed.length, 2)
  const removeCell = (id, budget) => {
    const [i, j, k] = colOf(g, id)
    return g.removeSphere(...g.center(i, j, k), 0.01, budget)
  }
  const [A, B] = mixed
  const va = hay.added[A], oa = g.D[A] - va, vb = hay.added[B], ob = g.D[B] - vb
  assert.equal(hay.rewardCarry, 0)
  let r = removeCell(A, va) // 只清掉回填部分
  assert.deepEqual([r.removed, r.reward, hay.rewardCarry], [va, Math.floor(va / 5), va % 5])
  assert.equal(hay.added[A], 0)
  assert.equal(hay.original, g.initialTicks, '清回填草不计入清理进度')
  assert.equal(s.clearedPercent(), pct0)
  r = removeCell(A, 1e9) // 剩下的原始草全额
  assert.deepEqual([r.removed, r.reward, hay.rewardCarry], [oa, oa, va % 5])
  assert.equal(hay.original, g.initialTicks - oa)
  const carry = va % 5
  r = removeCell(B, 1e9) // 混合格：原始草全额 + 回填草 1/5（带上次的余数）
  assert.deepEqual([r.removed, r.reward, hay.rewardCarry], [ob + vb, ob + Math.floor((vb + carry) / 5), (vb + carry) % 5])
  assert.equal(hay.original, g.initialTicks - oa - ob)
  assert.equal(hay.live, 320000 - va - vb)
  assert.equal(hay.removed, va + vb)
  assert.ok(Math.abs(g.clearedRatio() - (oa + ob) / g.initialTicks) < 1e-12, '进度按 original 计算')
  assert.equal(hay.original + hay.live, g.remaining, '原始草 + 回填草 = 网格剩余')

  // 清过的柱子作废列顶缓存，下一只稻草人照样堆到柱顶。
  const s2 = arriveRunner(s, -6, -12)
  sg.finishDeposits()
  assert.equal(s2.delivered, 320000)
  assert.equal(hay.original + hay.live, g.remaining)
}

// A-34：实际回填量为 0（已无处可填）不移针，草身散落在地；3～8 米内没有位置时退到任意 ≥3 米。
{
  const s = new GameSession({ levelId: 'siege_classic', seed: 7 })
  const sg = s.siege, g = s.grid, n = s.needle
  const a = arriveRunner(s)
  const needle0 = [n.x, n.z]
  a.delivery.round = g.ny + 1
  sg.workDeposits()
  assert.equal(a.state, 'fallen')
  assert.equal(a.left, SIEGE_DATA.bodyTicks)
  assert.deepEqual([sg.impacts, sg.moves, n.x, n.z], [0, 0, ...needle0])

  for (let k = 0; k < g.nz; k++) for (let i = 0; i < g.nx; i++) {
    const [x, , z] = g.center(i, 1, k)
    if ((x - n.x) ** 2 + (z - n.z) ** 2 <= 8.6 ** 2) g.D[g.idx(i, 1, k)] = 0
  }
  put(s.player, -30, -25)
  assert.equal(sg.moveNeedle(), true)
  const d = Math.hypot(n.x - needle0[0], n.z - needle0[1])
  assert.ok(d > 8, `fallback distance ${d}`)
}

// 回填进度存档读档：游标、来源记账、移针随机数都照 Lua 保存；旧存档缺字段给默认值。
{
  const s = new GameSession({ levelId: 'siege_classic', seed: 11 })
  const sg = s.siege
  const a = arriveRunner(s)
  sg.workDeposits()
  sg.workDeposits()
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  const sh = snap.siege.hay
  assert.equal(sh.encoding, 'delta')
  assert.deepEqual([sh.original, sh.live, sh.delivered, sh.removed, sh.rewardCarry], [s.grid.initialTicks, a.delivered, a.delivered, 0, 0])
  assert.equal(snap.siege.rng, sg.rng.s)
  assert.deepEqual(snap.siege.runners[0].delivery, { index: 257, round: 1, player: { x: 6, z: 12 }, crates: a.delivery.crates })

  const b = GameSession.fromSnapshot(JSON.parse(JSON.stringify(snap)))
  const bh = b.siege.hay
  assert.equal(b.grid.provenance, bh)
  assert.deepEqual(bh.snapshot(), sg.hay.snapshot())
  assert.ok(bh.added.every((v, i) => v === sg.hay.added[i]))
  const ra = b.siege.runners[0]
  assert.equal(ra.state, 'arriving')
  assert.deepEqual(ra.delivery, a.delivery)
  assert.equal(b.siege.rng.s, sg.rng.s)
  sg.finishDeposits()
  b.siege.finishDeposits()
  assert.equal(ra.state, 'merged')
  assert.equal(b.grid.encode(), s.grid.encode(), '读档后继续回填与不读档结果一致')
  assert.deepEqual(bh.snapshot(), sg.hay.snapshot())
  assert.equal(b.siege.impacts, 1)
  assert.equal(b.siege.moves, sg.moves)

  // 读档后的回填草仍按 1/5 结算。
  let id = bh.added.findIndex((v, i) => v === 16 && b.grid.D[i] === 16)
  const [i, j, k] = colOf(b.grid, id)
  const r = b.grid.removeSphere(...b.grid.center(i, j, k), 0.01, 1e9)
  assert.deepEqual([r.removed, r.reward], [16, 3])

  // 旧存档（没有 hay / rng）：网格里的草全部按原始草计。
  const legacy = JSON.parse(JSON.stringify(snap))
  delete legacy.siege.hay
  delete legacy.siege.rng
  const c = GameSession.fromSnapshot(legacy)
  assert.equal(c.siege.hay.original, c.grid.remaining)
  assert.equal(c.siege.hay.live, 0)
  assert.ok(Math.abs(c.clearedPercent() - Math.max(0, 1 - c.grid.remaining / c.grid.initialTicks) * 100) < 1e-9)
  c.siege.finishDeposits()
  assert.equal(c.siege.runners[0].state, 'merged')
  assert.equal(c.siege.hay.original + c.siege.hay.live, c.grid.remaining)
}

// 真实帧推进：撞入后几帧内回填完毕。
{
  const s = new GameSession({ levelId: 'siege_classic', seed: 3 })
  const sg = s.siege
  s.countdown.elapsed = W1 - 1
  s.frame(STEP_SEC, mkInput())
  const a = sg.runners[0]
  a.x = a.tx; a.z = a.tz + 0.005
  for (let i = 0; i < 400 && a.state !== 'merged'; i++) s.frame(STEP_SEC, mkInput())
  assert.equal(a.state, 'merged')
  assert.equal(sg.hay.delivered, 320000)
  assert.equal(sg.impacts, 1)
}

console.log('PASS taptap/escape-siege (A-30 定位器, A-31 容差, A-32 回填, A-33 记账, A-34 移针, A-35 细节, 回填存档)')
