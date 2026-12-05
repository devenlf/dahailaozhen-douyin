import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/game/config'
      export * from './assets/scripts/game/grid'
      export * from './assets/scripts/game/session'
      export * from './assets/scripts/game/modes'
    `,
    resolveDir: resolve('.'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const {
  GameSession, EndlessRun, LEVELS, SCENES, SKILL_TREE, STEP_SEC, ESCAPE_DATA,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

// 1. Verify all 6 scenes & all major levels instantiate cleanly with non-empty hay & valid snapshot roundtrip
assert.equal(SCENES.length, 6)
for (const levelId of [
  'barn_test', 'barn_main', 'barn_boom',
  'farm_main', 'farm_boom',
  'escape_field', 'siege_classic', 'siege_boom',
  'disaster_v1', 'straw_monster',
  'E01', 'E04', 'E07',
]) {
  assert.ok(LEVELS[levelId], `Missing level ${levelId}`)
  const s = new GameSession({ levelId, seed: 20261028, ranked: true })
  assert.ok(s.grid.remaining > 0, `${levelId} should generate hay`)
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  const restored = GameSession.fromSnapshot(snap)
  assert.equal(restored.grid.remaining, s.grid.remaining, `${levelId} RLE restore mismatch`)
  assert.equal(restored.needle.x, s.needle.x)
  assert.equal(restored.needle.z, s.needle.z)
}

// 2. Verify Boom 3-step progression + 30s Firepower + 120s cooldown
const boom = new GameSession({ levelId: 'barn_boom', seed: 42 })
assert.equal(boom.eco.equipped, 'T01')
assert.ok(boom.crates.list.length >= 12)
const st1 = boom.boom.applyStep(boom.eco)
assert.equal(st1.id, 'flame')
assert.equal(boom.eco.equipped, 'T04')
assert.equal(boom.boomCoinMul(), 1)
const st2 = boom.boom.applyStep(boom.eco)
assert.equal(st2.id, 'coins')
assert.equal(boom.boomCoinMul(), 2)
const st3 = boom.boom.applyStep(boom.eco)
assert.equal(st3.id, 'all')
assert.equal(boom.eco.equipped, 'T05')
assert.equal(boom.boom.complete(), true)
assert.equal(boom.boom.claimFirepower(), true)
boom.crates.addBuff('B03', 30)
assert.equal(boom.crates.hasBuff('B03'), true)
assert.equal(boom.boom.fireCooldown, 120)
assert.equal(boom.boom.claimFirepower(), false)

// 3. Verify Skill Tree purchases (28 nodes) & Animal Cannon firing
const tut = new GameSession({ levelId: 'barn_test', seed: 7 })
assert.equal(tut.guide.needsIntro(), true)
tut.guide.finishIntro()
assert.ok(tut.guide.update(0.05)?.id === 'g_walk')
assert.equal(SKILL_TREE.nodes.length >= 28, true)
tut.eco.credit(2000)
assert.equal(tut.purchase('T01').ok, true)
assert.equal(tut.purchase('T02').ok, true)
assert.equal(tut.purchase('A01').ok, true)
assert.equal(tut.cannonReady(), true)
const shot = tut.fireCannon()
assert.equal(shot.ok, true)
assert.ok(tut.animals.list.length >= 1)

// 4. Verify Endless 7-stage progression & revive
const endless = new EndlessRun(20261028, true)
const e1 = new GameSession({ levelId: endless.levelId(1), seed: endless.levelSeed(1, 0), ranked: true })
e1.adSource = endless
endless.begin()
assert.equal(endless.status, 'playing')
endless.onTimeUp(e1)
assert.equal(endless.status, 'failed')
assert.equal(endless.canRevive(), true)
assert.equal(endless.revive(e1), true)
assert.equal(endless.status, 'playing')
assert.equal(endless.canRevive(), false)
e1.needle.state = 'picked'
e1.placeNeedle()
assert.equal(e1.state, 'result')
endless.onCleared(e1)
assert.equal(endless.status, 'break')
const carry = endless.advanceStage(e1)
assert.ok(carry)
assert.equal(endless.index, 2)

// 5. Verify Escape, Siege, Monster, and Disaster step execution without runtime errors
for (const lid of ['escape_field', 'siege_classic', 'straw_monster', 'disaster_v1']) {
  const m = new GameSession({ levelId: lid, seed: 99 })
  for (let i = 0; i < 20; i++) {
    m.frame(STEP_SEC, { moveX: 0, moveZ: 1, fireHeld: true, firePressed: i === 0 })
  }
}

// 6. Every level is winnable through the real frame() path: burn the hay, walk up to the needle,
//    pick it, then return it (stand / escape exit / disaster repairs + seal). Guards "burned 100%,
//    game never ends" reports.
const idle = () => ({ moveX: 0, moveZ: 0, pickRadius: 0.24 })
const run = (s, n = 1, extra = {}) => { for (let i = 0; i < n; i++) s.frame(STEP_SEC, { ...idle(), ...extra }) }
const put = (p, x, z) => { p.x = p.prevX = x; p.y = p.prevY = 0; p.z = p.prevZ = z; p.vx = p.vy = p.vz = 0 }
const lookAt = (p, tx, ty, tz) => {
  const [ox, oy, oz] = p.eye()
  const dx = tx - ox, dy = ty - oy, dz = tz - oz
  p.yaw = (Math.atan2(dx, dz) * 180) / Math.PI
  p.pitch = (-Math.asin(dy / Math.hypot(dx, dy, dz)) * 180) / Math.PI
}
const burn = (s, x0, x1, z0, z1, y1) => {
  for (let y = y1; y >= -0.2; y -= 0.9) for (let x = x0; x <= x1; x += 0.9) for (let z = z0; z <= z1; z += 0.9) s.clear(x, y, z, 1.0, 1e12, undefined, 'fire')
}
const burnAll = s => { const g = s.grid; burn(s, g.x0, g.x0 + g.nx * g.cs, g.z0, g.z0 + g.nz * g.cs, g.y0 + g.ny * g.cs) }
const reach = (s, x, z, ty) => {
  const p = s.player
  for (const rad of [0.9, 1.2, 1.6, 2.0, 0.6]) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, px = x + Math.sin(a) * rad, pz = z + Math.cos(a) * rad
    if (p.blocked(px, 0, pz)) continue
    put(p, px, pz); lookAt(p, x, ty, z)
    if (s.grid.segmentClear(...p.eye(), x, ty, z)) return true
  }
  return false
}
const pick = s => {
  const n = s.needle
  assert.ok(reach(s, n.x, n.z, n.y), `${s.levelId}: no free spot next to the needle`)
  lookAt(s.player, n.x, n.y, n.z)
  run(s, 1, { interactPressed: true })
  assert.equal(n.state, 'picked', `${s.levelId}: needle must be pickable once exposed`)
}
const place = s => {
  const st = s.stand
  put(s.player, st.x + 0.8, st.z + 0.8); lookAt(s.player, st.x, st.size[1] * 0.8, st.z)
  run(s, 1, { interactPressed: true })
}
{
  for (const levelId of Object.keys(LEVELS)) {
    if (levelId === 'escape_field' || levelId === 'disaster_v1') continue
    for (const seed of [7, 20261205]) {
      const s = new GameSession({ levelId, seed })
      s.guide?.finishIntro()
      run(s, 2)
      burnAll(s)
      run(s, 2)
      assert.equal(s.needle.state, 'exposed', `${levelId}/${seed}: clearing all hay must expose the needle`)
      pick(s)
      place(s)
      assert.equal(s.state, 'result', `${levelId}/${seed}: returning the needle must clear the level`)
    }
  }
  // Escape: carry the needle across the exit line.
  {
    const s = new GameSession({ levelId: 'escape_field', seed: 7 })
    burn(s, s.needle.x - 3, s.needle.x + 3, s.needle.z - 3, s.needle.z + 3, 3)
    run(s, 2)
    pick(s)
    const ex = ESCAPE_DATA.exit
    put(s.player, ex.x - 0.6, (ex.z0 + ex.z1) / 2); s.player.yaw = 90; s.player.pitch = 0
    for (let i = 0; i < 40 && s.state === 'playing'; i++) run(s, 1, { moveZ: 1 })
    assert.equal(s.state, 'result', 'escape: leaving the field with the needle must clear the level')
  }
  // Disaster: repair every round (clumps first), recover the needle, seal in round 7.
  {
    const s = new GameSession({ levelId: 'disaster_v1', seed: 7 })
    const d = s.disaster
    for (let guard = 0; s.state === 'playing' && guard < 4000; guard++) {
      const o = d.nextObjective()
      if (o && o.clump) { burn(s, o.x - 1.6, o.x + 1.6, o.z - 1.6, o.z + 1.6, 3); run(s, 1); continue }
      if (o) {
        assert.ok(d.ready(o.id), `disaster: ${o.id} not ready (${d.requirement(o.id)})`)
        assert.ok(reach(s, o.x, o.z, 1.1), `disaster: cannot reach ${o.id}`)
        for (let i = 0; i < Math.ceil(o.hold / STEP_SEC) + 6 && !d.tasks[o.round - 1].parts[o.id]; i++) run(s, 1, { interactHeld: true })
        assert.ok(d.tasks[o.round - 1].parts[o.id], `disaster: holding E must complete ${o.id}`)
        continue
      }
      if (s.needle.state === 'buried') { burn(s, s.needle.x - 1.5, s.needle.x + 1.5, s.needle.z - 1.5, s.needle.z + 1.5, 3); run(s, 1) }
      if (s.needle.state === 'exposed') pick(s)
      if (s.needle.state === 'picked') place(s)
      run(s, 20)
    }
    assert.equal(s.state, 'result', 'disaster: repairs + seal + needle must clear the level')
    assert.equal(d.result?.win, true)
  }
}

// 7. Needle guidance (Maker views.needleGoal): direction/distance once it matters, and 100% only at zero.
{
  const s = new GameSession({ levelId: 'barn_main', seed: 7 })
  s.guide?.finishIntro()
  const p = s.player, n = s.needle
  assert.equal(s.needleGoal(), null, 'no needle guidance at the start')
  // 99% cleared but needle still under crumbs: point at it.
  const g = s.grid
  for (let i = 0; i < g.count && g.remaining > g.initialTicks * 0.0095; i++) {
    const [ci, cj, ck] = [i % g.nx, Math.floor(i / g.nx) % g.ny, Math.floor(i / (g.nx * g.ny))]
    const [x, y, z] = g.center(ci, cj, ck)
    if (Math.hypot(x - n.x, y - n.y, z - n.z) < 0.6) continue
    g.remaining -= g.D[i]; g.D[i] = 0
  }
  assert.ok(s.clearedPercent() >= 99 && s.clearedPercent() < 99.9)
  assert.equal(n.state, 'buried')
  put(p, n.x - 6, n.z); p.yaw = 0
  let goal = s.needleGoal()
  assert.equal(goal.kind, 'needle')
  assert.match(goal.text, /^草已基本清空，继续找针 · 右侧 6 米$/)
  // Exposed: same guidance, facing it -> 前方; within 2.5 m -> look down.
  burn(s, n.x - 1.2, n.x + 1.2, n.z - 1.2, n.z + 1.2, 6)
  run(s, 1)
  assert.equal(n.state, 'exposed')
  put(p, n.x, n.z - 2); p.yaw = 0; p.pitch = 0
  run(s, 1)
  goal = s.needleGoal()
  assert.match(goal.text, /寻找已露出的金针 · 前方 2 米 · 低头查看地面|对准金针并拾取/)
  // Carrying: back to the stand, with direction (stand behind -> 身后).
  n.state = 'picked'
  put(p, s.stand.x, s.stand.z + 10); p.yaw = 0
  goal = s.needleGoal()
  assert.equal(goal.kind, 'stand')
  assert.equal(goal.text, '把针送回入口展示台 · 身后 10 米')
  put(p, s.stand.x + 1, s.stand.z)
  assert.equal(s.needleGoal().text, '展示台就在这里，把针放上去')
  // Disaster keeps its own guide; escape points at the field objective / exit.
  assert.equal(new GameSession({ levelId: 'disaster_v1', seed: 7 }).needleGoal(), null)
  assert.equal(new GameSession({ levelId: 'escape_field', seed: 7 }).needleGoal().kind, null)
}

console.log('PASS all 6 scenes, 13 levels, every level winnable end to end, needle guidance, RLE snapshots, boom/endless/escape/siege/monster/disaster, skill tree & animal cannon')
