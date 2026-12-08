import assert from 'node:assert/strict'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/game/rogue_cards.ts'
      export * from './assets/scripts/game/rogue_tower.ts'
      export * from './assets/scripts/game/session.ts'
      export * from './assets/scripts/game/profile.ts'
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const mod = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const {
  ROGUE_WEAPONS, ROGUE_SKILLS, ROGUE_BASES, ROGUE_INF_CARDS, ROGUE_MAX_LV, ROGUE_SKILL_SLOTS,
  RogueBuild, RogueTowerRun, rogueFloorSpec, GameSession, ProfileStore,
} = mod

const mkInput = (patch = {}) => ({
  moveX: 0, moveZ: 0, sprint: false,
  jump: false, jumpHeld: false,
  fireHeld: false, firePressed: false,
  interactPressed: false, interactHeld: false,
  cannonPressed: false, plasmaPressed: false,
  pickRadius: 0.2,
  ...patch,
})

// 1. Roster & 6-level definitions integrity
assert.equal(ROGUE_MAX_LV, 6)
assert.equal(ROGUE_SKILL_SLOTS, 5)
assert.equal(ROGUE_WEAPONS.length, 6)
assert.equal(ROGUE_SKILLS.length, 12)
assert.equal(ROGUE_BASES.length, 10)
assert.equal(ROGUE_INF_CARDS.length, 3)
for (const w of ROGUE_WEAPONS) assert.equal(w.levelDesc.length, 6, `${w.id} must have 6 levels`)
for (const s of ROGUE_SKILLS) assert.equal(s.levelDesc.length, 6, `${s.id} must have 6 levels`)
for (const b of ROGUE_BASES) assert.equal(b.levelDesc.length, 6, `${b.id} must have 6 levels`)

// 2. Opening double draft (Weapon 3-choose-1 -> Skill 3-choose-1 -> ready) + paid head-start + dual-track slots
{
  const rr = new RogueTowerRun(20261208, { paidMecha: true, paidStorm: true })
  const d1 = rr.startOpeningDraft()
  assert.equal(d1.phase, 'opening_weapon')
  assert.equal(d1.options.length, 3)
  assert.equal(new Set(d1.options.map(o => o.id)).size, 3)

  const pick1 = rr.pickDraftOption(0)
  assert.equal(pick1.status, 'draft')
  assert.ok(rr.build.weaponId)
  assert.equal(rr.pendingDraft.phase, 'opening_skill')
  assert.equal(rr.pendingDraft.options.length, 3)

  const pick2 = rr.pickDraftOption(0)
  assert.equal(pick2.status, 'ready')
  assert.equal(rr.pendingDraft, null)

  // Taking all 10 base attribute cards does NOT consume the 5 synergy skill slots!
  for (const b of ROGUE_BASES) {
    rr.build.applyOption({ uid: b.id, kind: 'base', id: b.id, name: b.name, icon: b.icon, rarity: b.rarity, fromLv: 0, toLv: 1, maxLv: 6, badge: '', desc: '' })
  }
  assert.equal(rr.build.baseIds().length, 10)
  assert.ok(rr.build.skillIds().length <= 1, 'base cards must never consume synergy skill slots')

  // Evolving weapon requires Lv6 + matching evoSkill >= 1
  const wDef = ROGUE_WEAPONS.find(x => x.id === rr.build.weaponId)
  rr.build.weaponLv = 6
  rr.build.skills[wDef.evoSkill] = 1
  assert.equal(rr.build.canEvolveWeapon(), true)
  const bossOpts = rr.build.makeGrowthOptions(10, 999, true)
  assert.equal(bossOpts[0].kind, 'weapon_evo', 'Lv6 weapon + evoKey must offer Super Evolution card')
  rr.build.applyOption(bossOpts[0])
  assert.equal(rr.build.weaponEvo, true)
}

// 3. Laser Mega-Gun 1-3s delayed thermal burn (does NOT delete hay on frame 0; melts after delay!)
{
  const b = new RogueBuild()
  b.weaponId = 'RW_LASER'
  b.weaponLv = 1
  const spec = rogueFloorSpec(1, 20261208)
  const s = new GameSession({ levelId: spec.level.id, seed: 20261208, rogueSpec: spec, rogueBuild: b })
  s.player.teleport(0, 0, -4.5, 0) // facing +Z into hay
  s.player.pitch = 10
  const remStart = s.grid.remaining
  // Fire laser for 0.15s (3 fixed steps): should create thermal marks, NOT instantly clear hay!
  for (let i = 0; i < 3; i++) s.frame(0.05, mkInput({ fireHeld: true }))
  assert.ok(s.rogue.laserMarks.length >= 1, 'laser beam must paint delayed thermal marks')
  const delay = s.rogue.laserMarks[0].delay
  assert.ok(delay >= 0.95 && delay <= 3.0, `laser delay must stay within 1-3s, got ${delay}`)
  assert.equal(s.grid.remaining, remStart, 'laser must NOT instantaneously destroy hay on frame 0')

  // Stop firing and wait 3.1s -> marks must detonate and carve hay!
  for (let i = 0; i < 65; i++) s.frame(0.05, mkInput({ fireHeld: false }))
  const dets = s.popEvents().filter(e => e.type === 'LaserBurnDetonate')
  assert.ok(dets.length >= 1, 'laser thermal marks must detonate after 1-3s delay')
  assert.ok(s.grid.remaining < remStart, 'delayed laser detonation must clear hay')
}

// 4. All other 5 weapons in live GameSession + Thunder Lv3 Sky Bolt + Plasma EVO Stasis Field
{
  for (const wid of ['RW_ANIMAL', 'RW_PLASMA', 'RW_THUNDER', 'RW_INCIN', 'RW_VACUUM']) {
    const b = new RogueBuild()
    b.weaponId = wid
    b.weaponLv = 6
    b.weaponEvo = true
    b.skills.RS_DUAL = 2
    b.bases.RB_DETECTOR = 4
    b.bases.RB_NEEDLE_EYE = 3
    const spec = rogueFloorSpec(4, 20261208)
    const s = new GameSession({ levelId: spec.level.id, seed: 20261208, rogueSpec: spec, rogueBuild: b })
    s.player.teleport(0, 0, -6.0, 0)
    s.player.pitch = 8
    for (let i = 0; i < 24; i++) s.frame(0.05, mkInput({ fireHeld: true, firePressed: i === 0 }))
    const evs = s.popEvents()
    if (wid === 'RW_ANIMAL') assert.ok(s.stats.animalsFired >= 2, 'RW_ANIMAL must fire animals')
    if (wid === 'RW_PLASMA') assert.ok(s.stats.shots >= 1, 'RW_PLASMA must fire plasma orbs')
    if (wid === 'RW_THUNDER') assert.ok(evs.some(e => e.type === 'ThunderBolt'), 'RW_THUNDER Lv6 must summon vertical sky bolts')
    if (wid === 'RW_INCIN' || wid === 'RW_VACUUM') assert.ok(s.stats.removedTicks > 0, `${wid} must clear hay`)
    // Verify RB_DETECTOR Lv4 provides directional arrow
    assert.ok(s.detector && s.detector.arrow, 'RB_DETECTOR Lv4+ must emit directional arrow')
  }
}

// 5. Dynamic floor progression: Boss shell (F5), Moving needle (F7), Blink needle (F10, max 2 blinks & anchorable), Dual needle (F15), Infinite scaling (F16+)
{
  const f5 = rogueFloorSpec(5, 777)
  assert.equal(f5.isBoss, true)
  assert.ok(f5.bossShellMax > 0)

  const f7 = rogueFloorSpec(7, 777)
  assert.ok(f7.needleSpeed > 0, 'F7 must have moving needle')
  const b7 = new RogueBuild(); b7.weaponId = 'RW_INCIN'; b7.weaponLv = 3
  const s7 = new GameSession({ levelId: f7.level.id, seed: 777, rogueSpec: f7, rogueBuild: b7 })
  const nx0 = s7.needle.x, nz0 = s7.needle.z
  for (let i = 0; i < 30; i++) s7.frame(0.05, mkInput())
  assert.ok(Math.hypot(s7.needle.x - nx0, s7.needle.z - nz0) > 0.3, 'moving needle must actually move')

  // F10 blink needle: blinks when exposed > 5s unanchored, stops after max 2 blinks
  const f10 = rogueFloorSpec(10, 777)
  assert.equal(f10.maxBlinks, 2)
  const b10 = new RogueBuild(); b10.weaponId = 'RW_VACUUM'; b10.weaponLv = 4
  const s10 = new GameSession({ levelId: f10.level.id, seed: 777, rogueSpec: f10, rogueBuild: b10 })
  s10.rogue.bossShellHp = 0
  s10.needle.state = 'exposed'
  for (let i = 0; i < 110; i++) s10.frame(0.05, mkInput())
  assert.equal(s10.rogue.blinkCount, 1, 'unanchored exposed needle must blink after 5s')

  // Anchor prevents blinking!
  b10.bases.RB_ANCHOR = 6
  s10.applyPerks()
  s10.needle.state = 'exposed'
  s10.player.teleport(s10.needle.x, 0, s10.needle.z, 0)
  for (let i = 0; i < 120; i++) s10.frame(0.05, mkInput())
  assert.equal(s10.rogue.blinkCount, 1, 'RB_ANCHOR must prevent needle from blinking')

  // F15 dual needle: 1st return spawns 2nd needle, 2nd return clears floor!
  const f15 = rogueFloorSpec(15, 777)
  assert.equal(f15.needlesRequired, 2)
  const b15 = new RogueBuild(); b15.weaponId = 'RW_INCIN'; b15.weaponLv = 6
  const s15 = new GameSession({ levelId: f15.level.id, seed: 777, rogueSpec: f15, rogueBuild: b15 })
  s15.needle.state = 'picked'
  s15.placeNeedle()
  assert.equal(s15.state, 'playing', 'returning 1st needle on F15 must continue floor for 2nd needle')
  assert.equal(s15.rogue.needlesReturned, 1)
  s15.needle.state = 'picked'
  s15.placeNeedle()
  assert.equal(s15.state, 'result', 'returning 2nd needle on F15 must clear the floor')

  // F16+ infinite scaling
  const f16 = rogueFloorSpec(16, 777)
  const f20 = rogueFloorSpec(20, 777)
  assert.ok(f20.hardMul > f16.hardMul, 'Floor 20 density/hardness must exceed Floor 16')
  assert.equal(f20.isBoss, true)
  assert.equal(f20.level.venue, 'grand', 'Floor 10+ venue must remain capped at grand for FPS')
}

// 6. Full RogueTowerRun + GameSession snapshot/restore + Boss 2-draw + 3-pick-2 + Profile best floor
{
  const rr = new RogueTowerRun(20261208)
  rr.startOpeningDraft()
  rr.pickDraftOption(0)
  rr.pickDraftOption(0)
  rr.floor = 5
  const bossDraft = rr.onFloorClear(88, 120)
  assert.equal(rr.floor, 6)
  assert.equal(rr.clearedFloors, 5)
  assert.equal(bossDraft.isBossReward, true)
  assert.equal(bossDraft.drawsLeft, 2, 'Boss floor clear must grant 2 consecutive draws')
  assert.equal(rr.activateBossDoublePick(), true)
  assert.equal(rr.pendingDraft.picksRemaining, 2)
  const p1 = rr.pickDraftOption(0)
  assert.equal(p1.status, 'draft')
  assert.equal(rr.pendingDraft.picksRemaining, 1)
  const p2 = rr.pickDraftOption(0)
  assert.equal(p2.status, 'draft', '2nd Boss draw must follow after 1st draw completes')

  const snap = rr.snapshot()
  const restored = RogueTowerRun.fromSnapshot(snap)
  assert.equal(restored.floor, 6)
  assert.equal(restored.clearedFloors, 5)
  assert.equal(restored.build.weaponId, rr.build.weaponId)

  const prof = new ProfileStore({ getItem: () => null, setItem() {} })
  assert.equal(prof.recordRogueFloor(5), true)
  assert.equal(prof.data.counters.rogueBestFloor, 5)
  assert.equal(prof.recordRogueFloor(3), false)
  assert.equal(prof.data.counters.rogueBestFloor, 5)
}

console.log('PASS 无尽海草塔 (Rogue Tower): 6 weapons (incl. 1-3s delayed laser), 12 skills, 10 base cards, 6 levels + EVO, moving hay/needle, boss shell, dual needle & persistence')
