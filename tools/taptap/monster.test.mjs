// 稻草怪（A-36～A-41）在 TAPTAP_RULES 下按 TapTap game/strawmonster.lua / strawfall.lua / strawroute.lua 的规则。
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { loadTapTap, mkInput } from './_load.mjs'

const ENTRIES = [
  './assets/scripts/game/session.ts', './assets/scripts/game/taptap_monster.ts',
  './assets/scripts/game/modes.ts', './assets/scripts/game/config.ts', './assets/scripts/platform.ts',
]
const m = await loadTapTap(ENTRIES)
const { GameSession, TapTapMonsterController, MonsterController, MONSTER_DATA: CFG, STEP_SEC, tapTapMonsterToast } = m
assert.equal(m.TAPTAP_RULES, true)

const run = (s, n = 1, patch = {}) => { for (let i = 0; i < n; i++) s.frame(STEP_SEC, mkInput(patch)) }
const put = (p, x, y, z) => { p.x = p.prevX = x; p.y = p.prevY = y; p.z = p.prevZ = z; p.vx = p.vy = p.vz = 0 }
const lookAt = (p, tx, ty, tz) => {
  const [ox, oy, oz] = p.eye()
  const dx = tx - ox, dy = ty - oy, dz = tz - oz
  p.yaw = (Math.atan2(dx, dz) * 180) / Math.PI
  p.pitch = (-Math.asin(dy / Math.hypot(dx, dy, dz)) * 180) / Math.PI
}
const sumMass = mo => { let t = 0; for (let c = 0; c < mo.L.n; c++) t += mo.amount[c]; return t }
const fresh = (seed = 7) => {
  const s = new GameSession({ levelId: 'straw_monster', seed })
  s.popEvents()
  return [s, s.monster]
}
/** 挖空 (x,z) 周围一圈地面草（走 session.clear，和玩家清草同一路径）。 */
const dig = (s, x, z, r = 1.5) => {
  for (let y = 4; y >= 0; y -= 0.5) for (let dx = -r; dx <= r; dx += 0.5) for (let dz = -r; dz <= r; dz += 0.5) s.clear(x + dx, y, z + dz, 0.8, 1e6, undefined, 'fire')
}
const groundCellAt = (mo, x, z, j = 1) => {
  const g = mo.g
  const [i, , k] = g.cellOf(x, 0, z)
  return mo.ids[g.idx(i, j, k)]
}

// ---------- A-36 质量模型：身体 / 地面各 160 万刻度 ----------
{
  const [s, mo] = fresh()
  assert.ok(mo instanceof TapTapMonsterController, '开关打开时用 TapTap 规则的稻草怪')
  assert.ok(mo instanceof MonsterController)
  assert.equal(s.grid.mass, mo, '质量挂到 grid.mass（hay/grid.lua:358）')
  let body = 0, ground = 0
  for (const c of mo.L.bodyList) body += mo.L.capacity[c]
  for (const c of mo.L.groundList) ground += mo.L.capacity[c]
  assert.equal(body, 1600000, '身体 160 万刻度（data/straw_monster.lua:22）')
  assert.equal(ground, 1600000, '地面 160 万刻度')
  assert.equal(mo.bodyTicks, 1600000)
  assert.equal(mo.groundTicks, 1600000)
  assert.equal(s.grid.initialTicks, 3200000)
  assert.equal(s.grid.remaining, 3200000)
  assert.equal(mo.bodyRatio, 1)
  // 画面密度只是质量投影：任意非零质量都 ≥ solidMin+1。
  for (let c = 0; c < mo.L.n; c += 97) assert.equal(s.grid.D[mo.idxOf[c]], Math.max(s.grid.solidMin + 1, mo.L.cap[c]))

  // 打身体：同样预算清 5 倍质量，奖励只按 1/5（strawmonster.lua:287-321）。
  const torso = s.grid.removeSphere(4, 6.5, 0, 0.3, 100)
  assert.equal(torso.removed, 500, '打身体伤害 ×5')
  assert.equal(torso.reward, 100, '身体掉的草只给 1/5 金币')
  assert.equal(mo.bodyTicks, 1600000 - 500)
  assert.equal(mo.bodyRatio, (1600000 - 500) / 1600000, '身体比例按真实质量')
  // 打地面：1:1，全额奖励。
  const floor = s.grid.removeSphere(-8, 1, 3, 0.3, 100)
  assert.equal(floor.removed, 100)
  assert.equal(floor.reward, 100)
  assert.equal(mo.groundTicks, 1600000 - 100)
  assert.equal(s.grid.remaining, 3200000 - 600)
  assert.ok(Math.abs(s.grid.clearedRatio() - 600 / 3200000) < 1e-12)
  // session.clear 发金币用的就是质量奖励。
  const rewards = []
  const onRemoved = s.loot.onRemoved.bind(s.loot)
  s.loot.onRemoved = (r, ...rest) => { rewards.push(r); return onRemoved(r, ...rest) }
  const res = s.clear(4, 6.5, 0, 0.3, 40, undefined, 'fire')
  assert.equal(res.removed, 200)
  assert.deepEqual(rewards, [40])
  // 回填到地面的身体草（origin）仍然只给 1/5；余数留到下一次（rewardCarry）。
  const c = groundCellAt(mo, -6, -6, 1)
  assert.ok(c >= 0 && !mo.L.body[c])
  mo.rewardCarry = 0
  mo.origin[c] = mo.amount[c]
  const take = mo.amount[c]
  const out = mo.removeCandidates(Int32Array.of(mo.idxOf[c]), Float64Array.of(0), Int32Array.of(0), take)
  assert.equal(out.removed, take)
  assert.equal(out.reward, Math.floor(take / 5))
  assert.equal(mo.rewardCarry, take % 5)
  // 露针判定按真实质量（hay/grid.lua:551-554）。
  assert.equal(s.grid.sumInSphere(mo.L.x[c], mo.cellY(c), mo.L.z[c], 0.01), 0)
}

// ---------- A-36 停手：身体 ≤ 30%（strawmonster.lua:406） ----------
{
  const [s, mo] = fresh()
  const stopAt = Math.floor(1600000 * CFG.stopRatio)
  const drain = target => {
    for (const c of mo.L.bodyList) {
      if (mo.bodyTicks <= target) break
      const take = Math.min(mo.amount[c], mo.bodyTicks - target)
      mo.amount[c] -= take; mo.origin[c] -= take; mo.bodyTicks -= take; s.grid.remaining -= take
      mo.writeCell(c)
    }
    mo.measure()
  }
  drain(stopAt + 1)
  run(s, 1)
  assert.notEqual(mo.phase, 'defeated', '身体 30% 以上继续捣乱')
  drain(stopAt)
  run(s, 1)
  assert.equal(mo.phase, 'defeated', '身体 ≤30% 停手')
  const ev = s.popEvents().find(e => e.type === 'MonsterStopped')
  assert.equal(ev?.reason, 'body')
  assert.match(mo.guide().progressText, /^稻草人身体 30% · 身体 30% 时停手$/)
  assert.equal(tapTapMonsterToast(ev), '稻草人不再捣乱，继续寻找地面的针')
}

// ---------- A-36 草身坍落（strawfall.lua）：失去支撑分批下落，质量守恒，不穿人，可存档 ----------
{
  const [s, mo] = fresh()
  const L = mo.L
  let lowest = 99
  for (const c of L.bodyList) lowest = Math.min(lowest, L.cj[c])
  assert.equal(lowest, 8, '腿底在地面草堆上')
  // 把身体下方的地面草全部挖掉：身体不再有支撑。
  for (const c of L.groundList) {
    if (L.x[c] > -0.5 && L.x[c] < 8.5 && L.z[c] > -7 && L.z[c] < 7) {
      s.grid.remaining -= mo.amount[c]; mo.amount[c] = 0; mo.origin[c] = 0; mo.writeCell(c)
    }
  }
  mo.measure()
  const total = sumMass(mo)
  put(s.player, 4, 0, 0) // 站在身体正下方
  let maxWork = 0
  for (let i = 0; i < 400; i++) { run(s, 1); maxWork = Math.max(maxWork, mo.fall.work) }
  assert.ok(mo.fall.totalMoves > 0, '草身应该坍落')
  assert.ok(maxWork <= 1024, '每步工作量有上限')
  assert.equal(sumMass(mo), total, '坍落不改变质量')
  assert.equal(mo.bodyTicks, 1600000)
  let low = 99
  for (const c of L.bodyList) if (mo.amount[c] > 0) low = Math.min(low, mo.jOf[c])
  assert.equal(low, 0, '落到地面')
  const p = s.player
  assert.equal(s.grid.aabbSolid(p.x - 0.3, p.y + 0.05, p.z - 0.3, p.x + 0.3, p.y + 1.7, p.z + 0.3), false, '落草不穿人')
  for (let c = 0; c < L.n; c++) if (mo.amount[c] > 0) assert.equal(mo.ids[mo.idxOf[c]], c)
  // 读档：落点、质量、画面密度一致。
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  assert.ok(snap.monster.fall.length > 0)
  const back = GameSession.fromSnapshot(snap)
  const bm = back.monster
  for (let c = 0; c < L.n; c++) {
    assert.equal(bm.idxOf[c], mo.idxOf[c])
    assert.equal(bm.amount[c], mo.amount[c])
  }
  for (let i = 0; i < s.grid.count; i++) if (s.grid.D[i] !== back.grid.D[i]) assert.fail(`density mismatch at ${i}`)
  assert.equal(back.grid.remaining, s.grid.remaining)
}

// ---------- A-37 回填：从身体搬草（总量守恒），优先最近 15 秒挖过的点，安全规则，没空间就取消 ----------
{
  const [s, mo] = fresh()
  put(s.player, -15, 0, 0)
  run(s, Math.round(CFG.graceSec / STEP_SEC) + 2)
  assert.equal(mo.phase, 'idle', '地面满的时候没有地方回填')
  assert.equal(mo.idleDuration, CFG.retrySec, '找不到位置 5 秒后重试')
  dig(s, -6, 4)
  const total = mo.bodyTicks + mo.groundTicks
  const body0 = mo.bodyTicks
  run(s, Math.round(CFG.retrySec / STEP_SEC) + 1)
  assert.equal(mo.phase, 'refill_windup')
  const recent = mo.recent[mo.recent.length - 1]
  assert.deepEqual([mo.target.x, mo.target.z], [recent.x, recent.z], '目标是最近挖过的点')
  assert.ok(Math.hypot(mo.target.x + 6, mo.target.z - 4) < 2.5)
  run(s, Math.round((CFG.windupSec + CFG.channelSec) / STEP_SEC) + 2)
  assert.equal(mo.phase, 'idle')
  const ev = s.popEvents().find(e => e.type === 'MonsterRefilled')
  assert.ok(ev && ev.ticks > 0 && ev.ticks <= CFG.refillTicks, '一次最多回填 8 万刻度')
  assert.equal(mo.bodyTicks + mo.groundTicks, total, '回填总量守恒')
  assert.equal(body0 - mo.bodyTicks, ev.ticks, '回填的草来自身体')
  assert.equal(s.grid.remaining, total)
  assert.equal(sumMass(mo), total)
  assert.match(tapTapMonsterToast(ev), /^地面回填了 \d+\.\d 万根，来自稻草人的身体$/)
  // 安全规则（strawmonster.lua:323-333）。
  const c = groundCellAt(mo, -6, 4, 3)
  mo.amount[c] = 0; mo.writeCell(c)
  const n = s.needle
  const at = { x: mo.L.x[c], y: 0, z: mo.L.z[c] }
  put(s.player, at.x + 4, 0, at.z + 4)
  mo.route = null
  assert.equal(mo.safeFill(c, s.player, n), true)
  assert.equal(mo.safeFill(c, { x: at.x + 1.2, y: 0, z: at.z + 1.2 }, n), false, '玩家 2 米内不回填')
  assert.equal(mo.safeFill(c, { x: at.x + 3, y: 0, z: at.z + 0.5 }, n), false, '玩家回入口的走廊不回填')
  s.crates.list.push({ id: 'T', x: at.x + 0.5, y: 0.5, z: at.z, coins: 1 })
  assert.equal(mo.safeFill(c, s.player, n), false, '箱子 1 米内不回填')
  s.crates.list.pop()
  mo.route = new Uint8Array(s.grid.nx * s.grid.nz).fill(1)
  assert.equal(mo.safeFill(c, s.player, n), false, '回入口的通路不回填')
  mo.route = null
  const entranceCell = groundCellAt(mo, -13.5, 1.5, 0)
  mo.amount[entranceCell] = 0; mo.writeCell(entranceCell)
  assert.equal(mo.safeFill(entranceCell, { x: 10, y: 0, z: 10 }, n), false, '入口 3 米内 / x<-12 不回填')
  // 15 秒以前挖过的点不算「最近」。
  mo.recent = [{ x: -6, z: 4, t: mo.clock - 16 }]
  const pick = mo.chooseFill(s.player, n)
  assert.ok(pick && !(pick.x === -6 && pick.z === 4))
  // 预备结束时没有空间就取消（strawmonster.lua:421-423）。
  dig(s, 6, -9)
  mo.phase = 'idle'; mo.timer = 0; mo.idleDuration = 0.01
  mo.recent = [{ x: 6, z: -9, t: mo.clock }]
  run(s, 2)
  assert.equal(mo.phase, 'refill_windup')
  for (const g of mo.L.groundList) if (mo.amount[g] < mo.capacity[g]) { mo.amount[g] = mo.capacity[g]; mo.writeCell(g) }
  const fed = mo.fedTicks
  run(s, Math.round(CFG.windupSec / STEP_SEC) + 2)
  assert.equal(mo.phase, 'idle', '没有空间就取消回填')
  assert.equal(mo.fedTicks, fed)
}

// ---------- A-38 移针 ----------
{
  const [s, mo] = fresh(11)
  const n = s.needle
  put(s.player, -15, 0, 0)
  const far = { x: -15, y: 0, z: 0 }
  assert.equal(mo.mayMove(n, far), false, '开局 60 秒内不移针')
  mo.clock = CFG.moveGraceSec
  assert.equal(mo.mayMove(n, far), true)
  assert.equal(mo.mayMove(n, { x: n.x + 2, y: 0, z: n.z + 2 }), false, '针离玩家 3 米内不移针')
  // 地面满（没有回填位置）→ 必然选移针。
  mo.phase = 'idle'; mo.timer = 0; mo.idleDuration = 0.01
  const old = { x: n.x, y: n.y, z: n.z }
  run(s, 1)
  assert.equal(mo.phase, 'move_windup')
  assert.equal(s.popEvents().find(e => e.type === 'MonsterWindup')?.action, 'move')
  run(s, Math.round(CFG.moveWindupSec / STEP_SEC) + 1)
  const moved = s.popEvents().find(e => e.type === 'NeedleMoved')
  assert.ok(moved, '预备 4 秒后移针')
  assert.equal(tapTapMonsterToast(moved), '针被挪走了！留意地面的亮光')
  const d = Math.hypot(n.x - old.x, n.z - old.z)
  assert.ok(d >= 3 && d <= 6, `新位置离原针 3～6 米（${d}）`)
  assert.ok(Math.hypot(n.x - s.player.x, n.z - s.player.z) > 3, '离玩家 3 米以上')
  assert.ok(mo.outsideBody(n.x, n.z), '在身体投影之外')
  assert.ok(mo.groundPoint(n.x, n.y, n.z), '新针位入口可达、避开木架和箱子')
  for (let k = 1; k <= 11; k++) assert.ok(mo.groundPoint(old.x + (n.x - old.x) * k / 12, 0.375, old.z + (n.z - old.z) * k / 12), '移动路径可达')
  assert.ok(n.y === 0.375 || n.y === 0.625)
  assert.equal(n.state, 'buried')
  assert.equal(mo.moveCount, 1)
  assert.deepEqual(mo.moveHistory[0], old)
  assert.ok(mo.trail && mo.trail.left > 1.9, '移针后 2 秒地面亮光')
  assert.equal(mo.mayMove(n, far), false, '冷却 60 秒')
  mo.clock = mo.lastMove + CFG.moveCooldown
  assert.equal(mo.mayMove(n, far), true)
  // 避开历史针位 3 米。
  for (const c of mo.needleCells) {
    if (Math.hypot(mo.L.x[c] - old.x, mo.L.z[c] - old.z) < 3) assert.equal(mo.needleCandidate(c, n, far, true), false)
  }
  // 预备结束时再校验一次：玩家走到新针位旁边就作废。
  mo.phase = 'idle'; mo.timer = 0; mo.idleDuration = 0.01
  run(s, 1)
  assert.equal(mo.phase, 'move_windup')
  const cand = mo.candidate
  put(s.player, cand.x + 1, 0, cand.z + 1)
  run(s, Math.round(CFG.moveWindupSec / STEP_SEC) + 1)
  assert.equal(s.popEvents().find(e => e.type === 'NeedleMoved'), undefined, '玩家 3 米内取消移针')
  assert.equal(mo.moveCount, 1)
  assert.equal(mo.phase, 'idle')
  // 回填和移针都可选时 30% 选移针（strawmonster.lua:418）。
  put(s.player, -15, 0, 0)
  dig(s, 8, 9)
  mo.clock = mo.lastMove + CFG.moveCooldown
  for (const [roll, want] of [[0.29, 'move_windup'], [0.31, 'refill_windup']]) {
    mo.phase = 'idle'; mo.timer = 0; mo.idleDuration = 0.01
    mo.recent = [{ x: 8, z: 9, t: mo.clock }]
    const f = mo.trng.float
    mo.trng.float = () => roll
    run(s, 1)
    mo.trng.float = f
    assert.equal(mo.phase, want)
  }
  // 最多移两次。
  mo.moveCount = CFG.maxMoves
  assert.equal(mo.mayMove(n, far), false)
}

// ---------- A-39 打断：只有火系 1 秒 / 动物 0.65 米内或轨迹穿过弱点；草和静态物会遮挡 ----------
{
  const [s, mo] = fresh()
  const w = CFG.weakpoint
  assert.equal(mo.weakRay(w.x, 9, w.z, 0, -1, 0, 20), null, '没在动作时弱点不亮')
  mo.beginAction('refill', { x: -8, y: 0.1, z: 0 })
  assert.equal(mo.weakRay(w.x, 9, w.z, 0, -1, 0, 20), 9 - w.y - CFG.weakpointRadius)
  assert.equal(mo.weakRay(w.x, 1.5, w.z, 0, 1, 0, 20), null, '草挡住')
  s.grid.supportBoxes.push([w.x - 0.5, 7, w.z - 0.5, w.x + 0.5, 7.2, w.z + 0.5])
  assert.equal(mo.weakRay(w.x, 9, w.z, 0, -1, 0, 20), null, '静态物挡住')
  s.grid.supportBoxes.pop()
  // 喷火命中 1 秒打断；离开 0.3 秒内不回落。
  for (let i = 0; i < 10; i++) mo.fireStep(STEP_SEC, true, w.x, 9, w.z, 0, -1, 0, 20)
  assert.ok(Math.abs(mo.fireCharge - 0.5) < 1e-9)
  for (let i = 0; i < 6; i++) mo.fireStep(STEP_SEC, false, w.x, 9, w.z, 0, -1, 0, 20)
  assert.ok(Math.abs(mo.fireCharge - 0.5) < 1e-9, '0.3 秒宽限')
  mo.fireStep(STEP_SEC, false, w.x, 9, w.z, 0, -1, 0, 20)
  assert.ok(mo.fireCharge < 0.5)
  for (let i = 0; i < 30 && mo.phase !== 'stunned'; i++) mo.fireStep(STEP_SEC, true, w.x, 9, w.z, 0, -1, 0, 20)
  assert.equal(mo.phase, 'stunned')
  assert.equal(s.popEvents().filter(e => e.type === 'MonsterInterrupted').length, 1)
  // 动物：0.65 米内才算；本步飞行轨迹穿过弱点也算，并在弱点处爆炸。
  const animal = patch => ({ kind: 'A01', phase: 'eat', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ...patch })
  mo.beginAction('refill', { x: -8, y: 0.1, z: 0 })
  assert.equal(mo.animalCheck(animal({ x: w.x + 0.7, y: w.y, z: w.z })), false, '0.7 米不算（233 是 1.0 米）')
  assert.equal(mo.animalCheck(animal({ kind: 'BOMB', x: w.x, y: w.y, z: w.z })), false, '炸弹不算')
  const near = animal({ x: w.x + 0.6, y: w.y, z: w.z })
  assert.equal(mo.animalCheck(near), true)
  assert.deepEqual([near.x, near.y, near.z], [w.x, w.y, w.z])
  assert.equal(mo.phase, 'stunned')
  mo.beginAction('move', { x: -8, y: 0.375, z: 0, idx: 0 })
  const slow = animal({ phase: 'fly', x: w.x - 2, y: w.y, z: w.z, vx: 10 })
  assert.equal(mo.animalCheck(slow), false, '本步飞不到弱点')
  const fast = animal({ phase: 'fly', x: w.x - 2, y: w.y, z: w.z, vx: 60 })
  assert.equal(mo.animalCheck(fast), true, '本步轨迹穿过弱点')
  assert.equal(mo.phase, 'stunned')
  // 整局里：飓风吸草器（风系）对准亮手不打断，火焰喷射器 1 秒打断。
  const [s2, mo2] = fresh()
  const p = s2.player
  const px = -3, pz = 0
  put(p, px, s2.grid.supportY(px, 10, pz), pz)
  for (const [tool, want] of [['T06', 'refill_windup'], ['T04', 'stunned']]) {
    s2.eco.grant(tool); s2.eco.equip(tool); s2.tools.sync()
    run(s2, 6)
    mo2.beginAction('refill', { x: -8, y: 0.1, z: 0 })
    put(p, px, s2.grid.supportY(px, 10, pz), pz)
    lookAt(p, w.x, w.y, w.z)
    assert.ok(mo2.weakRay(...p.eye(), ...p.forward(), 7) !== null, '视线能看到亮手')
    for (let i = 0; i < 30; i++) { lookAt(p, w.x, w.y, w.z); run(s2, 1, { fireHeld: true }) }
    assert.equal(mo2.phase, want, `${tool} 打断判定`)
  }
  assert.equal(tapTapMonsterToast({ type: 'MonsterInterrupted' }), '打断成功！8 秒内不会捣乱')
}

// ---------- A-40 专用初始放针 ----------
for (const seed of [1, 7, 20261205, 424242]) {
  const [s, mo] = fresh(seed)
  const n = s.needle
  assert.ok(n.y === 0.375 || n.y === 0.625, '只放在地面第 1、2 层')
  assert.ok(mo.outsideBody(n.x, n.z), '避开身体投影（外扩 1 米）与木架')
  assert.ok(mo.staticFree(n.x, n.z), '避开静态物')
  const [i, , k] = s.grid.cellOf(n.x, 0, n.z)
  assert.equal(mo.reachable[i + s.grid.nx * k], 1, '从入口走得到')
  assert.equal(n.state, 'buried')
  assert.ok(n.initialSum > 0)
  for (const cr of s.crates.list) assert.ok((cr.x - n.x) ** 2 + (cr.z - n.z) ** 2 >= 4, '固定箱避开针')
}

// ---------- A-41 读档后 1 秒预警；存档往返；233 旧档兼容 ----------
{
  const [s, mo] = fresh()
  dig(s, -6, 4)
  mo.phase = 'idle'; mo.timer = 0; mo.idleDuration = 0.01
  put(s.player, -15, 0, 0)
  run(s, 3)
  assert.equal(mo.phase, 'refill_windup')
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  assert.equal(snap.monster.ruleVersion, 2)
  const back = GameSession.fromSnapshot(snap)
  const bm = back.monster
  assert.ok(bm instanceof TapTapMonsterController)
  assert.equal(bm.phase, 'refill_windup')
  assert.equal(bm.resumeWarning, 1, '读档时怪物正在动作，先给 1 秒预警')
  assert.deepEqual(bm.target, mo.target)
  assert.equal(bm.trng.s, mo.trng.s)
  assert.equal(bm.bodyTicks, mo.bodyTicks)
  assert.equal(bm.groundTicks, mo.groundTicks)
  assert.equal(back.grid.remaining, s.grid.remaining)
  for (let i = 0; i < s.grid.count; i++) if (s.grid.D[i] !== back.grid.D[i]) assert.fail(`density mismatch at ${i}`)
  const t0 = bm.timer
  run(back, Math.round(0.95 / STEP_SEC))
  assert.equal(bm.timer, t0, '预警期间动作不推进')
  assert.match(bm.guide().progressText, /动作 \d\.\d秒/)
  run(back, 3)
  assert.ok(bm.timer > t0)
  // 不在动作中读档：没有预警。
  const idle = fresh()[0]
  assert.equal(GameSession.fromSnapshot(JSON.parse(JSON.stringify(idle.snapshot()))).monster.resumeWarning, 0)

  // 233 规则存的旧档（monster 只有 phase/timer/clock/moveCount/lastMove）：密度即质量，保留进度，不补草。
  const legacy = JSON.parse(JSON.stringify(snap))
  legacy.monster = { phase: 'idle', timer: 3, clock: 75, moveCount: 1, lastMove: 70 }
  const old = GameSession.fromSnapshot(legacy)
  const om = old.monster
  assert.equal(om.legacy, true)
  let capBody = 0
  for (const c of om.L.bodyList) capBody += om.L.cap[c]
  assert.equal(om.bodyInitial, capBody)
  assert.equal(om.capacity[om.L.bodyList[0]], om.L.cap[om.L.bodyList[0]])
  assert.equal(old.grid.remaining, om.bodyTicks + om.groundTicks)
  assert.equal(om.clock, 75)
  assert.equal(om.moveCount, 1)
  assert.equal(om.resumeWarning, 0)
  run(old, 5)
  // 损坏的质量流不让读档失败。
  const broken = JSON.parse(JSON.stringify(snap))
  broken.monster.mass = 'AAAA'
  assert.equal(GameSession.fromSnapshot(broken).monster.legacy, true)
}

// ---------- 开关关闭：233 原样（原 MonsterController，不挂质量） ----------
{
  globalThis.__TAPTAP_RULES__ = false
  const bundle = await build({
    // 内容与上面的包不同，import() 才会重新执行 platform.ts（开关在加载时读取）。
    stdin: { contents: 'export const RULES_VARIANT = "off"\n' + ENTRIES.map(p => `export * from ${JSON.stringify(p)}`).join('\n'), resolveDir: process.cwd(), loader: 'ts' },
    bundle: true, format: 'esm', platform: 'node', write: false,
  })
  const off = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
  assert.equal(off.TAPTAP_RULES, false)
  const s = new off.GameSession({ levelId: 'straw_monster', seed: 7 })
  assert.equal(s.monster.constructor, off.MonsterController)
  assert.equal(s.grid.mass, null)
  assert.equal(off.tapTapMonsterToast({ type: 'NeedleMoved' }), null)
  globalThis.__TAPTAP_RULES__ = true
}

// ---------- 端到端：开关下从开局打到通关 ----------
{
  const [s, mo] = fresh(20261205)
  const p = s.player
  const seen = new Set()
  const step = (n = 1, patch = {}) => { for (let i = 0; i < n; i++) { run(s, 1, patch); for (const e of s.popEvents()) seen.add(e.type) } }
  assert.equal(s.eco.equipped, 'T04', '开局工具同 TapTap')
  // 1. 前 70 秒在针外围 3～4 米烧出一圈坑，怪物醒来后会往坑里回填；第一次动作用喷火器打断。
  // 2. 之后直接烧针所在的位置（期间针可能被挪走，跟着新位置烧），直到针露出。
  let interrupted = false
  for (let sec = 0; sec < 400 && s.needle.state === 'buried'; sec++) {
    const n = s.needle
    put(p, -15, 0, 0)
    if (sec < 70) {
      const ang = sec * 0.7
      s.clear(n.x + Math.sin(ang) * 3.5, 0.9, n.z + Math.cos(ang) * 3.5, 1.0, 1200, undefined, 'fire')
    } else {
      const ang = sec * 0.9
      s.clear(n.x + Math.sin(ang) * 1.2, 0.9, n.z + Math.cos(ang) * 1.2, 1.0, 1200, undefined, 'fire')
      if (sec % 3 === 0) s.clear(n.x, 0.8, n.z, 0.9, 900, undefined, 'fire')
    }
    if (mo.active() && !interrupted) {
      const w = CFG.weakpoint
      put(p, -3, s.grid.supportY(-3, 10, 0), 0)
      for (let i = 0; i < 30 && mo.active(); i++) { lookAt(p, w.x, w.y, w.z); step(1, { fireHeld: true }) }
      interrupted = mo.phase === 'stunned'
      put(p, -15, 0, 0)
    }
    step(Math.round(1 / STEP_SEC))
  }
  assert.ok(seen.has('MonsterWindup'), '怪物有动作')
  assert.ok(interrupted && seen.has('MonsterInterrupted'), '喷火打断了一次')
  assert.ok(seen.has('MonsterRefilled') && mo.fedTicks > 0, '怪物把身体上的草回填到地面')
  assert.equal(s.needle.state, 'exposed', '清开地面后针露出')
  assert.equal(mo.bodyTicks + mo.groundTicks, s.grid.remaining, '全程质量守恒')
  // 3. 清出站脚的地方，拿针、送回展示台。
  const n = s.needle
  dig(s, n.x, n.z, 1.5)
  step(2)
  let ok = false
  for (const rad of [1.0, 1.4, 1.8, 0.7]) {
    for (let k = 0; k < 16 && !ok; k++) {
      const a = (k / 16) * Math.PI * 2, x = n.x + Math.sin(a) * rad, z = n.z + Math.cos(a) * rad
      if (p.blocked(x, 0, z)) continue
      put(p, x, 0, z); lookAt(p, n.x, n.y, n.z)
      if (n.canPick(...p.eye(), ...p.forward(), 0.24)) ok = true
    }
    if (ok) break
  }
  assert.ok(ok, '针旁边有地方站')
  step(1, { interactPressed: true })
  assert.equal(n.state, 'picked')
  step(1)
  assert.equal(mo.phase, 'defeated', '拿到针后停手')
  assert.ok(seen.has('MonsterStopped'))
  const st = s.stand
  put(p, st.x + 0.8, 0, st.z + 0.8); lookAt(p, st.x, st.size[1] * 0.8, st.z)
  step(1, { interactPressed: true })
  assert.equal(s.state, 'result', '把针放上展示台通关')
  assert.ok(s.eco.earned > 0, '清草拿到金币')
}

console.log('PASS taptap/monster (A-36 质量/伤害/奖励/停手/坍落, A-37 回填, A-38 移针, A-39 打断, A-40 放针, A-41 读档预警, 旧档兼容, 开关关闭, 开局到通关)')
