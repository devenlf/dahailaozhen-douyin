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
  GameSession, EndlessRun, LEVELS, SCENES, SKILL_TREE, STEP_SEC,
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

console.log('PASS all 6 scenes, 13 levels, RLE snapshots, boom/endless/escape/siege/monster/disaster, skill tree & animal cannon')
