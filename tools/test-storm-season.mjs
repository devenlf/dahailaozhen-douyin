import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/game/config'
      export * from './assets/scripts/game/session'
      export * from './assets/scripts/game/relics'
      export * from './assets/scripts/game/storm_season'
    `,
    resolveDir: resolve('.'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})

const {
  GameSession, RelicStore, RELIC_LIST, RELIC_CATEGORIES,
  DAILY_MUTATORS, dailySpec, dailyDateKey, SKILL_TREE, TOOLS,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

// 1. Verify T06 Hurricane Vacuum, W01/W02 wind branch, and M04 Sonar Filter
assert.ok(TOOLS.some(t => t.id === 'T06' && t.wind === true))
for (const id of ['T06', 'W01', 'W02', 'M04']) {
  assert.ok(SKILL_TREE.nodes.some(n => n.id === id), `Missing skill node ${id}`)
}

// 2. Verify Treasure Hunt (treasure_main & treasure_boom): 8 curios + 6 decoys + M04 sonar filter + relic unlock
{
  const s = new GameSession({ levelId: 'treasure_main', seed: 20261208 })
  assert.equal(s.venue.id, 'grand')
  assert.ok(s.treasure, 'treasure_main must create TreasureHunt')
  assert.equal(s.treasure.curios.length, 8)
  assert.equal(s.treasure.decoys.length, 6)

  // Detector without M04 gets mixed metallic signal (includes decoys)
  const dec = s.treasure.decoys[0]
  const sigNoFilter = s.treasure.detectorSignal(dec.x + 0.5, 0, dec.z, false)
  assert.ok(sigNoFilter && sigNoFilter.filtered === false && sigNoFilter.kind === 'mixed')

  // Detector with M04 ignores decoys and identifies curio vs needle accurately
  const cur = s.treasure.curios[0]
  const sigCurio = s.treasure.detectorSignal(cur.x + 0.5, 0, cur.z, true)
  assert.ok(sigCurio && sigCurio.filtered === true)
  assert.equal(sigCurio.kind, 'curio')

  const sigNeedle = s.treasure.detectorSignal(s.needle.x + 0.2, 0, s.needle.z, true)
  assert.ok(sigNeedle && sigNeedle.filtered === true)
  assert.equal(sigNeedle.kind, 'needle')

  // Expose & collect curio + blast decoy
  const events = []
  cur.state = 'exposed'
  const coinsBefore = s.eco.balance
  assert.equal(s.treasure.collectCurio(cur, e => events.push(e)), true)
  assert.equal(s.treasure.foundCount, 1)
  assert.ok(s.eco.balance > coinsBefore)
  const foundEv = events.find(e => e.type === 'RelicFound')
  assert.ok(foundEv && foundEv.relicId === cur.relicId)

  dec.state = 'exposed'
  assert.equal(s.treasure.clearDecoy(dec, e => events.push(e)), true)
  assert.equal(s.treasure.decoyCleared, 1)
  assert.ok(events.some(e => e.type === 'DecoyBlasted'))

  // Snapshot roundtrip preserves treasure state
  const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())))
  assert.equal(restored.treasure.foundCount, 1)
  assert.equal(restored.treasure.decoyCleared, 1)
  assert.equal(restored.treasure.curios.length, 8)
}

// 3. Verify RelicStore persistence & curator titles (24 relics across 4 categories)
{
  assert.equal(RELIC_LIST.length, 24)
  assert.equal(RELIC_CATEGORIES.length, 4)
  const mem = new Map()
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }
  const store = new RelicStore(storage)
  assert.equal(store.count(), 0)
  const u1 = store.unlock('R01', 1000)
  assert.ok(u1 && u1.isNew && u1.count === 1)
  const u2 = store.unlock('R01', 2000)
  assert.ok(u2 && !u2.isNew && u2.count === 2)
  for (const r of RELIC_LIST) store.unlock(r.id, 3000)
  assert.equal(store.count(), 24)
  assert.ok(store.summary().title.includes('传奇馆长'))

  const reloaded = new RelicStore(storage)
  assert.equal(reloaded.count(), 24)
}

// 4. Verify Daily Challenge deterministic seed + 6 mutators
{
  assert.equal(DAILY_MUTATORS.length, 6)
  const sp1 = dailySpec(20261208)
  const sp2 = dailySpec(20261208)
  assert.equal(sp1.seed, sp2.seed)
  assert.equal(sp1.mutatorId, sp2.mutatorId)
  assert.ok(dailyDateKey() >= 20260101)

  const ds = new GameSession({ levelId: 'daily_challenge', seed: sp1.seed, dateKey: sp1.dateKey })
  assert.equal(ds.daily.dateKey, 20261208)
  assert.equal(ds.daily.mutatorId, sp1.mutatorId)
  assert.equal(ds.eco.equipped, sp1.mutator.equip)
  const snap = JSON.parse(JSON.stringify(ds.snapshot()))
  const restored = GameSession.fromSnapshot(snap)
  assert.equal(restored.daily.dateKey, 20261208)
  assert.equal(restored.daily.mutatorId, sp1.mutatorId)
}

// 5. Verify StormSystem (Ember Combo + Charge Tornado + Vacuum Pull) & Storm Trial (60s) + Permanent Entitlement
{
  const s = new GameSession({ levelId: 'barn_main', seed: 12345 })
  assert.equal(s.eco.owned('T06'), false)
  assert.equal(s.activateStormTrial(60), true)
  assert.equal(s.isStormActive(), true)
  assert.equal(s.eco.equipped, 'T06')
  assert.equal(s.eco.owned('W01'), true)
  assert.equal(s.activateStormTrial(60), false, 'trial limited to once per run')

  // Ember combo: fire hit followed by wind hit spawns a tornado immediately
  s.storm.recordFireHit(0, 1, 0)
  s.storm.onWindHit({ x: 0.5, y: 1, z: 0.5 }, 1, 0, 100, 1)
  assert.equal(s.storm.list.length, 1)
  assert.equal(s.storm.list[0].reason, 'combo')
  const beforeRem = s.grid.remaining
  s.storm.update(0.5, (x, y, z, r, t, src) => s.clear(x, y, z, r, t, undefined, src).removed)
  assert.ok(s.grid.remaining < beforeRem, 'fire tornado must clear hay')

  // Trial expiry revokes temporary T06/W01 and restores previous tool
  s.stormTrialSec = 0.02
  s.fixedStep(0.05, { moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false, fireHeld: false, firePressed: false, interactPressed: false, interactHeld: false, cannonPressed: false, plasmaPressed: false, pickRadius: 0.14 })
  assert.equal(s.stormTrialSec, 0)
  assert.equal(s.eco.owned('T06'), false)
  assert.equal(s.eco.owned('W01'), false)
  assert.equal(s.eco.equipped, 'T00')

  // Permanent entitlement grants T06 + W01 and equips when unlocked
  s.syncPermanentStorm(true, true)
  assert.equal(s.isStormActive(), true)
  assert.equal(s.eco.owned('T06'), true)
  assert.equal(s.eco.owned('W01'), true)
  assert.equal(s.eco.equipped, 'T06')
}

console.log('PASS 1.1 Storm Relics: treasure hunt, M04 sonar filter, 24 relics museum, daily challenge, fire tornado & storm trial/IAP')
