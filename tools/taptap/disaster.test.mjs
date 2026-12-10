// 抖音版（TAPTAP_RULES）分钟救灾：A-04、A-42～A-47。数值对照 TapTap
// game/disaster.lua、game/disasterhay.lua、game/disasteraid.lua、data/disaster.lua。
import assert from 'node:assert/strict'
import { loadTapTap, mkInput } from './_load.mjs'

const m = await loadTapTap([
  './assets/scripts/game/session.ts',
  './assets/scripts/game/config.ts',
  './assets/scripts/game/disaster_taptap.ts',
  './assets/scripts/HayGeometry.ts',
])
const { GameSession, STEP_SEC, DISASTER_DATA, TapTapDisasterController, DISASTER_ALLOWED, HAY_CFG, grassGeometry } = m
const DM = HAY_CFG.densityMax

const put = (p, x, z, y = 0) => { p.x = p.prevX = x; p.y = p.prevY = y; p.z = p.prevZ = z; p.vx = p.vy = p.vz = 0; p.onGround = true }
const lookAt = (p, tx, ty, tz) => {
  const [ox, oy, oz] = p.eye()
  const dx = tx - ox, dy = ty - oy, dz = tz - oz
  p.yaw = (Math.atan2(dx, dz) * 180) / Math.PI
  p.pitch = (-Math.asin(dy / Math.hypot(dx, dy, dz)) * 180) / Math.PI
}
const step = (s, n = 1, extra = {}) => { for (let i = 0; i < n && s.state === 'playing'; i++) s.fixedStep(STEP_SEC, mkInput(extra)) }
const burn = (s, x0, x1, z0, z1, y1) => {
  for (let y = y1; y >= -0.2; y -= 0.9) for (let x = x0; x <= x1; x += 0.9) for (let z = z0; z <= z1; z += 0.9) s.clear(x, y, z, 1.0, 1e12, undefined, 'fire')
}
const fresh = (seed = 7) => {
  const s = new GameSession({ levelId: 'disaster_v1', seed })
  const d = s.disaster
  step(s, DISASTER_DATA.prepTicks) // 3 秒准备
  assert.equal(d.prep, 0)
  return { s, d, g: s.grid, hay: d.hay }
}
const coords = (g, id) => [id % g.nx, Math.floor(id / g.nx) % g.ny, Math.floor(id / (g.nx * g.ny))]
const centerOf = (g, id) => g.center(...coords(g, id))
/** 立即让某轮超时倒草（不推进时间），返回新组号。 */
const pourNow = (d, round, branch = 1, quotaDiv = 1) => {
  const r = DISASTER_DATA.rounds[round - 1]
  const before = d.hay.groups.length
  d.addPour(round, branch, Math.floor(r.quota / r.zones.length / quotaDiv), r.zones[branch - 1], r.seconds)
  const e = d.events[d.events.length - 1]
  e.actual += d.hay.pour(e, e.budget)
  e.attempted = e.budget; e.elapsed = e.duration; e.done = true; e.cells = []
  return before
}
const aimAtCell = (s, g, id, back = 1.6) => {
  const [x, y, z] = centerOf(g, id)
  const p = s.player
  put(p, x - back, z)
  lookAt(p, x, y, z)
  return [x, y, z]
}

// ---------------------------------------------------------------- 开关下用 TapTap 控制器，挂上来源记账
{
  const s = new GameSession({ levelId: 'disaster_v1', seed: 7 })
  assert.ok(s.disaster instanceof TapTapDisasterController, '开关下分钟救灾应使用 TapTapDisasterController')
  assert.equal(s.grid.provenance, s.disaster.hay, '灾草记账挂在 grid.provenance 上')
}

// ---------------------------------------------------------------- A-45 场地准备与放针（disasterhay.lua:72-114）
for (const seed of [7, 99, 20261028]) {
  const s = new GameSession({ levelId: 'disaster_v1', seed })
  const d = s.disaster, g = s.grid, hay = d.hay, n = s.needle
  assert.equal(g.remaining, 20000 * DM, `${seed}: 总量精确到 20000 U`)
  assert.equal(g.initialTicks, g.remaining)
  assert.equal(hay.original, g.remaining)
  assert.equal(n.y, 0.375)
  assert.equal(n.state, 'buried')
  assert.ok(n.initialSum > 1, '针开局必须埋在草里')
  const ax = Math.abs(n.x), az = Math.abs(n.z)
  assert.ok(ax >= 10.625 - 1e-9 && ax <= 11.625 + 1e-9 && Math.abs(((ax - 10.625) / 0.25) % 1) < 1e-9, `${seed}: 针 x 在 ±(10.625～11.625)`)
  assert.ok(az >= 2.625 - 1e-9 && az <= 4.625 + 1e-9 && Math.abs(((az - 2.625) / 0.25) % 1) < 1e-9, `${seed}: 针 z 在 ±(2.625～4.625)`)
  const sign = n.x < 0 ? -1 : 1
  assert.deepEqual(hay.path, [Math.min(sign * 15, n.x - sign * 0.75), Math.max(sign * 15, n.x - sign * 0.75)])
  // 取针通道：1.75 m 宽、1.25 m 以上全部清空。
  for (const id of hay.box(hay.path[0], hay.path[1], 1.25, 5, n.z - 0.875, n.z + 0.875)) assert.equal(g.D[id], 0, '取针通道 1.25 m 以上要清空')
  // 保护区：外圈走道、展示台 2.25 m、设备 1.25 m 内没有草。
  for (let id = 0; id < g.count; id++) {
    if (!g.D[id]) continue
    const [x, , z] = centerOf(g, id)
    assert.ok(Math.abs(x) < 14.125 && Math.abs(z) < 8.125, '外圈走道不能有草')
    assert.ok((x - s.stand.x) ** 2 + (z - s.stand.z) ** 2 >= 2.25 ** 2, '展示台周围不能有草')
    for (const dv of Object.values(DISASTER_DATA.devices)) assert.ok((x - dv.x) ** 2 + (z - dv.z) ** 2 >= 1.25 ** 2, '设备操作圈不能有草')
  }
  // 开局赠送（disaster.lua:22-23）
  for (const id of ['T01', 'T02', 'T03', 'C01', 'A01']) assert.ok(s.eco.owned(id), `开局赠送 ${id}`)
  assert.equal(s.eco.equipped, 'T03')
  assert.equal(s.eco.balance, 20)
}

// ---------------------------------------------------------------- A-44 设备缠草堆（3×1.5×2 m，350～500 U，≥95% 完成，瞄准辅助）
{
  const { s, d, g, hay } = fresh(7)
  for (const c of DISASTER_DATA.clumps) {
    const box = hay.clumps[c.id]
    assert.equal(box.ids.length, 12 * 6 * 8, `${c.id}: 3 m × 1.5 m × 2 m = 576 格`)
    assert.equal(box.initial, c.U * DM)
    assert.equal(box.ids.reduce((a, id) => a + g.D[id], 0), c.U * DM, `${c.id}: 装 ${c.U} U`)
    assert.ok(c.U >= 250 && c.U <= 500)
  }
  assert.equal(d.ready('subL'), false)
  assert.equal(d.requirement('subL'), '先清白色标记缠草')
  // 瞄准辅助：缠草堆只剩角上一格时，准星穿过盒子也会锁到这一格（disasterhay.lua:131-154）。
  const ids = hay.clumps.valveL.ids
  const keep = ids.filter(id => g.D[id] > 0).pop()
  for (const id of ids) if (id !== keep) hay.set(id, 0)
  const c = DISASTER_DATA.clumps.find(x => x.id === 'valveL')
  put(s.player, c.x, c.z - 2.2)
  lookAt(s.player, c.x, 0.6, c.z)
  const [ox, oy, oz] = s.player.eye(), [dx, dy, dz] = s.player.forward()
  const raw = s.raycast(ox, oy, oz, dx, dy, dz, 6.5)
  assert.ok(!raw || raw.idx !== keep, '原始射线打不到剩下的那一格')
  const aided = d.taskAim(ox, oy, oz, dx, dy, dz, 6.5, raw)
  assert.equal(aided?.idx, keep, '瞄准辅助锁定缠草堆里剩下的草')
  // ≥95% 算完成：剩下的缠草直接扫掉、不计入原始草，也不发金币。
  assert.ok(hay.clumpFraction('valveL') >= 0.95)
  const orig = hay.original, left = g.D[keep]
  step(s, 1)
  assert.equal(d.tasks[0].clumps.valveL, true, '清掉 ≥95% 后缠草任务完成')
  assert.equal(g.D[keep], 0, '完成后剩余缠草被扫掉')
  assert.equal(hay.original, orig - left)
  // 未到 95% 不算完成
  const ids2 = hay.clumps.valveR.ids
  for (let i = 0; i < Math.floor(ids2.length * 0.9); i++) if (g.D[ids2[i]]) hay.set(ids2[i], 0)
  const frac = hay.clumpFraction('valveR')
  step(s, 1)
  assert.equal(Boolean(d.tasks[0].clumps.valveR), frac >= 0.95)
}

// ---------------------------------------------------------------- A-46 商店白名单（data/disaster.lua:8-10，disaster.lua:26-29）
{
  const { s, d } = fresh(7)
  for (const id of ['T06', 'W01', 'W02', 'M04', 'X01', 'X02', 'M03']) {
    assert.ok(s.eco.disabled.has(id), `${id} 在救灾局不能买`)
  }
  for (const id of DISASTER_ALLOWED) if (id !== 'M03' && s.eco.nodeOf(id)) assert.ok(!s.eco.disabled.has(id), `${id} 应能买`)
  s.eco.credit(100000)
  s.eco.grant('T05')
  assert.equal(s.purchase('T06').ok, false, '飓风吸草器不能买')
  assert.equal(s.purchase('X01').ok, false)
  assert.equal(s.purchase('M03').ok, false, 'M03 第 7 轮前不能买')
  // 推进到第 7 轮：M03 开放并赠送
  step(s, 6 * DISASTER_DATA.roundTicks)
  assert.equal(d.round, 7)
  assert.ok(!s.eco.disabled.has('M03'))
  assert.ok(s.eco.owned('M03'), '第 7 轮赠送金属探测器')
  assert.ok(s.eco.disabled.has('M04'), 'M04 始终不能买')
}

// ---------------------------------------------------------------- A-47 交互距离 2.5 m、朝向 > 0.65、安全点、补修文案
{
  const { s, d } = fresh(7)
  const dev = DISASTER_DATA.devices.subR // (2, -9)
  const p = s.player
  const eyeY = p.eye()[1]
  const at = dist => { put(p, dev.x, dev.z + Math.sqrt(Math.max(0, dist ** 2 - (eyeY - 1.1) ** 2))); lookAt(p, dev.x, 1.1, dev.z); return d.findFocus() }
  assert.equal(at(2.45)?.id, 'subR', '2.45 m 内能操作')
  assert.equal(at(2.6), null, '超过 2.5 m 不能操作（233 是 2.6 m）')
  at(2.0)
  p.yaw += 52 // dot ≈ cos(52°)·… < 0.65
  assert.equal(d.findFocus(), null, '朝向点积不足 0.65 时不能操作')
  // 外圈走道上更新安全点（disaster.lua:205-207）
  put(p, 15.2, 3)
  step(s, 1)
  assert.equal(p.safePoint.x, 15.2)
  assert.equal(d.safe.x, 15.2)
  // 第 1 轮超时：之后补修不补发奖励
  step(s, DISASTER_DATA.roundTicks - d.ticks)
  assert.equal(d.round, 2)
  assert.equal(d.tasks[0].status, 'failed')
  assert.match(d.message, /抢修超时：超时新增2000万干燥蓬松草。已有草会继续保留/)
  d.tasks[0].clumps.valveL = true
  const bal = s.eco.balance
  put(p, -12, -7.4); lookAt(p, -12, 1.1, -9)
  step(s, 41, { interactHeld: true })
  assert.equal(d.tasks[0].parts.subL, true)
  assert.equal(d.message, '补修完成（不补发奖励）：西输草分阀')
  assert.equal(s.eco.balance, bal, '补修不补发奖励')
}

// ---------------------------------------------------------------- A-42 超时倒灾草（disaster.lua:154-174，disasterhay.lua:157-206、309-316）
{
  const { s, d, g, hay } = fresh(7)
  step(s, DISASTER_DATA.roundTicks - d.ticks) // 第 1 轮超时
  assert.equal(d.failures, 1)
  assert.equal(d.events.length, 1)
  const e = d.events[0]
  assert.equal(e.budget, 2000 * DM, '第 1 轮配额 2000 U')
  assert.equal(e.duration, 4 * 20, '4 秒倒完')
  const grp = hay.groups[e.group]
  assert.equal(grp.kind, 1)
  assert.deepEqual([grp.x, grp.z], [-10, -8.8], '处理点在最近的外圈走道上')
  step(s, 40)
  assert.equal(e.attempted, Math.floor(e.budget * 40 / 80), '按时间逐步倒')
  assert.ok(e.actual > 0 && e.actual <= e.attempted)
  step(s, 40)
  assert.equal(e.done, true)
  assert.equal(e.actual, e.budget)
  assert.equal(grp.live, e.budget)
  assert.equal(hay.live, e.budget)
  // 灾草都在区域内、在原有草柱顶上，每列最多 6 层；保护区内不倒。
  const rect = DISASTER_DATA.rounds[0].zones[0]
  const cols = new Map()
  for (const id of grp.ids) {
    const [x, y, z] = centerOf(g, id)
    assert.ok(x >= rect[0] && x <= rect[1] && z >= rect[2] && z <= rect[3], '灾草倒在区域内')
    assert.ok(!hay.protectedAt(x, y, z, false), '保护区不倒灾草')
    const [i, j, k] = coords(g, id)
    const key = i + ',' + k
    const c = cols.get(key) || { lo: 99, hi: -1 }
    c.lo = Math.min(c.lo, j); c.hi = Math.max(c.hi, j); cols.set(key, c)
    // 堆在草柱顶上；下面一格要么有草，要么是保护格（地板碰撞盒外扩 0.13 m 后会盖住最底层，与 TapTap 相同）。
    const below = g.center(i, j - 1, k)
    assert.ok(j === 0 || g.D[g.idx(i, j - 1, k)] > 0 || hay.protectedAt(below[0], below[1], below[2], false), '灾草堆在草柱顶上')
  }
  for (const c of cols.values()) assert.ok(c.hi - c.lo < 6, '每列最多 6 层')
  // 层数规则：飞絮草 8 层、湿泥草 3 层、其余 6 层；顶上两层（压实草捆和铁丝缠草除外）按列跳空。
  const layers = (kind, r) => {
    const out = new Map()
    for (const id of hay.candidates(r, kind)) {
      const [i, j, k] = coords(g, id)
      const key = i + ',' + k
      const c = out.get(key) || { lo: 99, hi: -1, n: 0 }
      c.lo = Math.min(c.lo, j); c.hi = Math.max(c.hi, j); c.n++; out.set(key, c)
    }
    return Math.max(...[...out.values()].map(c => c.hi - c.lo + 1))
  }
  const zone = [-6, 6, -4, 4]
  assert.equal(layers(3, zone), 8)
  assert.equal(layers(5, zone), 3)
  assert.equal(layers(1, zone), 6)
  assert.equal(layers(7, zone), 6)
  assert.ok(hay.candidates(zone, 1).length < hay.candidates(zone, 7).length, '顶上两层按 (i+k)%3 跳空')
  // 灾草不给金币、不影响清理进度。
  const pct = s.clearedPercent()
  const id0 = grp.ids[Math.floor(grp.ids.length / 2)]
  const [cx, cy, cz] = centerOf(g, id0)
  const res = g.removeSphere(cx, cy, cz, 0.3, 200, id0)
  assert.ok(res.removed > 0)
  assert.equal(res.reward, 0, '清灾草不给金币')
  assert.equal(s.clearedPercent(), pct, '清理进度只按原始草算')
  // 渲染：灾草按种类着色（干燥蓬松草 1, .88, .38），普通草不变。
  const chunkOf = id => { const [i, j, k] = coords(g, id); return g.chunkId(Math.floor(i / g.chunk), Math.floor(j / g.chunk), Math.floor(k / g.chunk)) }
  const geo = grassGeometry(g, chunkOf(grp.ids[grp.ids.length - 1]))
  let tinted = 0
  for (let v = 0; v < geo.colors.length; v += 4) if (geo.colors[v + 2] < geo.colors[v] * 0.6) tinted++
  assert.ok(tinted > 0, '灾草表面按种类着色')
  hay.groups[0].kind = 7 // 临时改成铁丝缠草（灰绿），颜色跟着变
  const geo7 = grassGeometry(g, chunkOf(grp.ids[grp.ids.length - 1]))
  assert.notDeepEqual(Array.from(geo7.colors), Array.from(geo.colors))
  hay.groups[0].kind = 1
  // 原始草照常给金币
  const plain = [...Array(g.count).keys()].find(id => g.D[id] === DM && !hay.added[id] && centerOf(g, id)[0] > 0 && centerOf(g, id)[2] > -4 && centerOf(g, id)[2] < 0)
  const [px, py, pz] = centerOf(g, plain)
  const res2 = g.removeSphere(px, py, pz, 0.01, 5, plain)
  assert.equal(res2.reward, 5, '原始草照常计奖励')
}
{
  // 第 2 轮：修好的一侧不倒（disaster.lua:169-171）
  const { s, d, hay } = fresh(7)
  step(s, DISASTER_DATA.roundTicks - d.ticks)
  assert.equal(d.round, 2)
  d.tasks[1].clumps.brakeL = true
  const p = s.player
  put(p, -14.2, -1.6); lookAt(p, -15, 1.1, 0)
  step(s, 41, { interactHeld: true })
  assert.equal(d.tasks[1].parts.brakeL, true, '修好西草仓制动')
  assert.equal(d.tasks[1].reward, 30, '部分完成按 floor(60/2) 发奖')
  step(s, 2 * DISASTER_DATA.roundTicks - d.ticks)
  const r2 = hay.groups.filter(g => g.kind === 2)
  assert.equal(r2.length, 1, '只倒没修好的那一侧')
  assert.equal(r2[0].branch, 2)
  assert.equal(r2[0].initial, 2500 * DM, '每侧配额 5000/2 U')
}
{
  // 第 6 轮：留 20% 在 12 秒后回长（disaster.lua:158，disasterhay.lua:309-316）
  const { s, d, hay } = fresh(7)
  step(s, 6 * DISASTER_DATA.roundTicks - d.ticks)
  assert.equal(d.round, 7)
  const r6 = hay.groups.filter(g => g.kind === 6)
  assert.equal(r6.length, 2)
  const per = Math.floor(70000 / 2) * DM
  for (const g of r6) {
    assert.equal(g.reserve, Math.floor(per * 0.2), '再生青草预留 20%')
    assert.ok(g.live <= per - g.reserve)
  }
  const before = r6.map(g => g.live)
  step(s, 239 - r6[0].age)
  assert.equal(r6[0].reserve, Math.floor(per * 0.2), '12 秒前不回长')
  step(s, 2)
  r6.forEach((g, i) => {
    assert.equal(g.reserve, 0)
    assert.ok(g.live > before[i], '12 秒后回长')
  })
}

// ---------------------------------------------------------------- A-43 七种灾草的特性、整体倍率、按 E 处理点、设备中和
{
  const { s, d, g, hay } = fresh(7)
  const zoneOf = k => [[-6, -2, -4, 0], [-6, -2, 0, 4], [-2, 2, -4, 0], [-2, 2, 0, 4], [2, 6, -4, 0], [2, 6, 0, 4], [-10, -6, -4, 0]][k - 1]
  const cellOf = {}
  for (let k = 1; k <= 7; k++) {
    d.addPour(k, 1, 300, zoneOf(k), 1)
    const e = d.events[d.events.length - 1]
    e.actual += hay.pour(e, e.budget); e.done = true; e.cells = []
    cellOf[k] = hay.groups[e.group].ids[0]
    assert.equal(hay.groups[e.group].kind, k)
  }
  const atk = (k, src, ticks = 1000) => {
    const [x, y, z] = centerOf(g, cellOf[k])
    return hay.attack(x, y, z, 1, ticks, src)
  }
  d.round = 1
  d.ticks = 20 // 带电草：20 % 40 >= 12，处于可清理窗口
  assert.equal(atk(1, 'hand'), 1000)
  assert.equal(atk(1, 'fire'), 2000, '干燥草被喷火 ×2')
  assert.equal(hay.groups[hay.groups.findIndex(x => x.kind === 1)].burning, 100, '并引燃')
  assert.equal(atk(2, 'fire'), 200, '压实草捆被喷火只 ×0.2')
  assert.equal(atk(2, 'hand'), 650)
  assert.equal(atk(3, 'fire'), 2000, '飞絮草：火焰 ×2')
  assert.equal(hay.attackR, 1.5, '飞絮草：火焰范围 ×1.5')
  assert.equal(atk(3, 'hand'), 500)
  assert.equal(atk(4, 'fire'), 800, '带电草 ×0.8')
  d.ticks = 45 // 45 % 40 = 5 < 12
  assert.equal(atk(4, 'fire'), 0, '带电草每 2 秒有 0.6 秒无效')
  d.ticks = 20
  assert.equal(atk(5, 'hand'), 2500, '湿泥草：徒手切割 ×2.5')
  assert.equal(atk(5, 'fire', 1000), 0, '湿泥草要先烘干')
  const g5 = hay.groups.find(x => x.kind === 5)
  atk(5, 'fire', 90 * DM)
  assert.equal(g5.state, 1, '累计 90 U 火焰后烘干')
  assert.equal(atk(5, 'fire'), 1000)
  assert.equal(atk(6, 'fire'), 1000)
  assert.equal(atk(7, 'fire'), 120, '铁丝缠草被喷火 ×0.12')
  assert.equal(atk(7, 'hand'), 500)
  assert.equal(atk(7, 'blast'), 3000, '大炮破网后 ×3')
  assert.equal(atk(2, 'animal'), 3000, '大炮破捆后 ×3')
  // 整体倍率：灾草清草量每轮 ×(1 + 0.22 × (轮次 − 1))；普通草不变。
  d.round = 4
  assert.equal(atk(6, 'hand'), Math.floor(1000 * (1 + 0.22 * 3)))
  const plain = [...Array(g.count).keys()].find(id => g.D[id] > 0 && !hay.added[id])
  const [px, py, pz] = centerOf(g, plain)
  assert.equal(hay.attack(px, py, pz, 1, 1000, 'hand'), 1000, '原始草不吃灾草倍率')
  d.round = 1
  // 干燥草燃烧：每 10 tick 削减 8%
  const g1 = hay.groups.find(x => x.kind === 1)
  const dens = () => g1.ids.reduce((a, id) => a + hay.added[id], 0)
  const d1 = dens()
  for (let i = 0; i < 10; i++) hay.update()
  assert.equal(g1.burning, 90)
  assert.ok(dens() < d1, '燃烧中的干燥草每 10 tick 削减 8%')
}
{
  // 按 E 处理点：按住 2 秒，削减 30% / 50% / 75%，首次 +8 金币；铁丝缠草要拆两道扣。
  const { s, d, hay } = fresh(7)
  const p = s.player
  const cases = [[1, 0.3], [2, 0.5], [3, 0.75], [7, 0.5]]
  for (const [kind] of cases) pourNow(d, kind)
  for (const [kind, cut] of cases) {
    const gi = hay.groups.findIndex(x => x.kind === kind)
    const grp = hay.groups[gi]
    const ctl = hay.controls().find(c => c.group === gi)
    assert.equal(ctl.hold, 2)
    assert.equal(ctl.name, DISASTER_DATA.kinds[kind - 1].action + (kind === 7 ? ' 0/2' : ''))
    const live = grp.live
    const bal = s.eco.balance
    const ops = kind === 7 ? 2 : 1
    for (let o = 0; o < ops; o++) {
      put(p, grp.x + (grp.x > 0 ? -0.2 : 0.2), grp.z + (Math.abs(grp.z) > 8 ? -Math.sign(grp.z) * 1.6 : 1.6))
      lookAt(p, grp.x, 1.1, grp.z)
      step(s, 1)
      assert.equal(d.focus?.group, gi, `能对准 ${kind} 号灾草的处理点`)
      step(s, 39, { interactHeld: true })
      assert.equal(grp.state, o, '按住不满 2 秒不生效')
      step(s, 1, { interactHeld: true })
      if (o < ops - 1) {
        assert.equal(grp.state, o + 1)
        assert.equal(grp.live, live, '铁丝缠草拆完第一道扣还不削减')
        assert.equal(d.message, '已处理：拆铁丝扣 0/2')
      }
    }
    assert.equal(grp.state, ops)
    assert.ok(Math.abs((live - grp.live) / live - cut) < 0.08, `${kind} 号灾草削减 ${cut * 100}%`)
    assert.equal(s.eco.balance, bal + 8, '首次处理 +8 金币')
    assert.equal(hay.controls().some(c => c.group === gi), false, '处理完处理点消失')
  }
}
{
  // 修好设备自动中和（disaster.lua:138-140）：第 1 轮补修完成后干燥草被中和（削减 30%、不再有处理点）。
  const { s, d, hay } = fresh(7)
  step(s, DISASTER_DATA.roundTicks - d.ticks + 80)
  const g1 = hay.groups[0]
  assert.equal(g1.kind, 1)
  const live = g1.live
  d.tasks[0].clumps.valveL = d.tasks[0].clumps.valveR = true
  d.tasks[0].parts.subL = d.tasks[0].parts.subR = true
  const p = s.player
  put(p, 7, -7.4); lookAt(p, 7, 1.1, -9)
  step(s, 41, { interactHeld: true })
  assert.equal(d.tasks[0].parts.valve, true)
  assert.equal(g1.state, 1, '修好设备后自动中和')
  assert.ok(g1.live < live)
  assert.equal(hay.controls().length, 0)
}

// ---------------------------------------------------------------- A-04 看视频支援（disasteraid.lua:2-44）
{
  const { s, d, hay } = fresh(7)
  let v = d.aidView()
  assert.equal(v.status, 'ready')
  assert.deepEqual(v.offers.map(o => o.id), ['supply', 'rush', 'haul'])
  assert.equal(v.offers[2].reason, '暂无灾草', '没有灾草时不能选灾草清运')
  assert.equal(v.offers[2].ready, false)
  assert.equal(d.applyAid('haul'), false)
  assert.equal(d.aidCount, 0)
  // 物资补给：+120 金币，大炮 +1（上限 3）
  s.cannon.charges = 1
  const bal = s.eco.balance
  assert.equal(d.applyAid('supply'), true)
  assert.equal(s.eco.balance, bal + 120)
  assert.equal(s.cannon.charges, 2, '大炮 +1 发，不是补满')
  // 冷却 30 秒（600 tick）
  v = d.aidView()
  assert.equal(v.status, 'cooldown')
  assert.equal(v.cooldownSec, 30)
  assert.equal(d.applyAid('rush'), false)
  step(s, 599)
  assert.equal(d.aidView().status, 'cooldown')
  step(s, 1)
  assert.equal(d.aidView().status, 'ready')
  // 抢修强化：30 秒移速 +25%、清草 +50%
  assert.equal(d.applyAid('rush'), true)
  assert.equal(d.aidRush, 600)
  step(s, 1)
  assert.equal(s.player.speedMul, 1.25)
  assert.equal(s.tools.multiplier, 1.5)
  step(s, 600)
  assert.equal(d.aidRush, 0)
  assert.equal(s.player.speedMul, 1)
  // 灾草清运：清走 40% 灾草，从玩家身边开始；可以回滚
  assert.equal(d.round, 2, '第 1 轮已超时倒草')
  pourNow(d, 3)
  pourNow(d, 7)
  const live = hay.live
  const p = s.player
  put(p, -10, -2)
  const rb = s.captureRewardRollback(true)
  const D0 = s.grid.D.slice()
  const mass0 = new Map(hay.cellMass)
  const lives0 = hay.groups.map(g => g.live)
  const dist = id => { const [x, y, z] = centerOf(s.grid, id); return (x - p.x) ** 2 + (y - p.y) ** 2 + (z - p.z) ** 2 }
  assert.equal(d.applyAid('haul'), true)
  const removed = live - hay.live
  assert.equal(removed, Math.floor(live * 0.4), '按质量清走 40%')
  let touched = 0, untouched = Infinity
  for (const [id, mass] of mass0) {
    if ((hay.cellMass.get(id) ?? 0) < mass) touched = Math.max(touched, dist(id))
    else untouched = Math.min(untouched, dist(id))
  }
  assert.ok(touched <= untouched + 1e-9, '从玩家身边开始清运')
  assert.ok(untouched < Infinity, '远处的灾草没动')
  assert.equal(hay.groups[0].live, 0, '身边的第 1 轮灾草先被清走')
  assert.ok(lives0[0] > 0)
  assert.match(d.message, /^已清运 \d+ 万根灾草$/)
  rb()
  assert.equal(hay.live, live, '广告回滚恢复灾草记账')
  assert.deepEqual(s.grid.D, D0)
  assert.equal(d.aidCount, 2)
  // 每项最多 2 次；总共 3 次
  d.aidNextTick = 0
  assert.equal(d.applyAid('supply'), true)
  v = d.aidView()
  assert.equal(v.offers[0].reason, '本项已领完')
  assert.equal(v.left, 0)
  assert.equal(v.status, 'closed', '总共 3 次')
  // 每项最多 2 次（新局单独验证）
  const t = fresh(9)
  t.d.applyAid('supply'); t.d.aidNextTick = 0
  t.d.applyAid('supply'); t.d.aidNextTick = 0
  assert.equal(t.d.aidView().offers[0].ready, false)
  assert.equal(t.d.applyAid('supply'), false, '同一项最多 2 次')
  assert.equal(t.d.aidView().status, 'ready')
}

// ---------------------------------------------------------------- 存档：灾草状态、倒草进度、支援次数都能读档继续
{
  const { s, d } = fresh(7)
  step(s, DISASTER_DATA.roundTicks - d.ticks) // 第 1 轮超时
  step(s, 30) // 倒草进行中
  d.applyAid('supply')
  assert.equal(d.events[0].done, false)
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  const back = GameSession.fromSnapshot(snap)
  const b = back.disaster
  assert.ok(b instanceof TapTapDisasterController)
  assert.equal(back.grid.provenance, b.hay)
  assert.deepEqual(b.snapshot(), d.snapshot(), '读档后救灾状态一致')
  assert.equal(b.hay.live, d.hay.live)
  assert.equal(back.clearedPercent(), s.clearedPercent())
  // 两边继续跑，结果一致（包括没倒完的灾草）
  for (const x of [s, back]) { x.player.x = 15; x.player.z = 0; step(x, 200) }
  assert.deepEqual(back.grid.D, s.grid.D, '读档后继续倒草，结果与不读档相同')
  assert.equal(b.hay.groups[0].live, d.hay.groups[0].live)
  assert.equal(b.aidCount, 1)
  assert.equal(b.aidUsed.supply, 1)
  // 233 旧存档（没有 hay / aid 字段）也能读：全部当原始草，支援次数保留
  const old = JSON.parse(JSON.stringify(snap))
  for (const k of ['hay', 'events', 'aid', 'safe', 'version']) delete old.disaster[k]
  old.disaster.aidCount = 2; old.disaster.aidCooldown = 100
  const legacy = GameSession.fromSnapshot(old)
  assert.equal(legacy.disaster.hay.live, 0)
  assert.equal(legacy.disaster.hay.original, legacy.grid.remaining)
  assert.equal(legacy.disaster.aidCount, 2)
  assert.equal(legacy.disaster.aidCooldown, 100)
  step(legacy, 5)
}

// ---------------------------------------------------------------- 端到端：开关下 8 轮跑完
const reach = (s, x, z, ty) => {
  const p = s.player, d = s.disaster
  for (const rad of [0.9, 1.2, 1.6, 2.0, 0.6]) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, px = x + Math.sin(a) * rad, pz = z + Math.cos(a) * rad
    if (p.blocked(px, 0, pz)) continue
    put(p, px, pz); lookAt(p, x, ty, z)
    const eye = p.eye()
    if (s.grid.segmentClear(...eye, x, ty, z) && d.staticClear(...eye, x, ty, z)) return true
  }
  return false
}
const pick = s => {
  const n = s.needle
  assert.ok(reach(s, n.x, n.z, n.y), 'no free spot next to the needle')
  lookAt(s.player, n.x, n.y, n.z)
  step(s, 1, { interactPressed: true, pickRadius: 0.24 })
  assert.equal(n.state, 'picked')
}
const place = s => {
  const st = s.stand
  put(s.player, st.x + 0.8, st.z + 0.8); lookAt(s.player, st.x, st.size[1] * 0.8, st.z)
  step(s, 1, { interactPressed: true })
}
{
  // 全部按时抢修：第 7 轮封仓 + 针归位 → 三星通关
  const s = new GameSession({ levelId: 'disaster_v1', seed: 7 })
  const d = s.disaster
  let repairs = 0
  for (let guard = 0; s.state === 'playing' && guard < 4000; guard++) {
    const o = d.nextObjective()
    if (o && o.clump) { burn(s, o.x - 1.6, o.x + 1.6, o.z - 1.1, o.z + 1.1, 1.8); step(s, 1); continue }
    if (o) {
      assert.ok(d.ready(o.id), `${o.id} not ready (${d.requirement(o.id)})`)
      assert.ok(reach(s, o.x, o.z, 1.1), `cannot reach ${o.id}`)
      for (let i = 0; i < Math.ceil(o.hold * 20) + 6 && !d.tasks[o.round - 1].parts[o.id]; i++) step(s, 1, { interactHeld: true })
      assert.ok(d.tasks[o.round - 1].parts[o.id], `holding E must complete ${o.id}`)
      repairs++
      continue
    }
    if (s.needle.state === 'buried') { burn(s, s.needle.x - 1.5, s.needle.x + 1.5, s.needle.z - 1.5, s.needle.z + 1.5, 3); step(s, 1) }
    if (s.needle.state === 'exposed') pick(s)
    if (s.needle.state === 'picked') place(s)
    step(s, 20)
  }
  assert.equal(s.state, 'result', 'repairs + seal + needle must clear the level')
  assert.equal(d.result.win, true)
  assert.equal(d.failures, 0)
  assert.equal(d.result.stars, 3)
  assert.equal(d.hay.live, 0, '零失误不会有灾草')
  assert.ok(repairs >= 19)
  assert.equal(d.round, 7, '第 7 轮封仓 + 针归位即通关')
}
{
  // 一直不抢修：8 轮跑完、7 次超时倒灾草，时间到失败
  const s = new GameSession({ levelId: 'disaster_v1', seed: 20261205 })
  const d = s.disaster
  step(s, DISASTER_DATA.prepTicks + DISASTER_DATA.totalTicks + 10)
  assert.equal(s.state, 'timeup')
  assert.equal(d.done, true)
  assert.equal(d.failures, 7)
  assert.equal(d.result.win, false)
  assert.equal(d.result.stars, 0)
  assert.equal(new Set(d.hay.groups.map(g => g.kind)).size, 7, '7 种灾草都倒出来了')
  assert.ok(d.hay.live > 0 && d.hay.live <= 247000 * DM)
  assert.equal(d.hay.original, s.grid.initialTicks, '灾草不算进清理进度')
  assert.equal(s.clearedPercent(), 0)
  assert.equal(d.tasks[7].status, 'failed')
}

console.log('PASS taptap/disaster (A-04, A-42~A-47: 支援 / 超时倒灾草 / 七种灾草 / 缠草堆 / 场地与放针 / 白名单 / 交互，存档，8 轮端到端)')
