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
  ROGUE_START_COINS, rogueChargeBaseReq, normalizeRogueDraft, ROGUE_AD_REROLL_LIMIT, ROGUE_REVIVE_LIMIT, ROGUE_REVIVE_SEC,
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
  let evoSeen = 0, evoCard = null
  for (let seed = 1; seed <= 60; seed++) {
    const bossOpts = rr.build.makeGrowthOptions(10, seed, true)
    assert.ok(bossOpts.some(o => o.badge.startsWith('👑 Boss 保底')), 'Boss draw always carries a guaranteed high-quality card')
    const evo = bossOpts.find(o => o.kind === 'weapon_evo')
    if (evo) { evoSeen++; evoCard = evo }
  }
  assert.ok(evoSeen >= 40, `ready super evolution shows up in most Boss draws (${evoSeen}/60)`)
  rr.build.applyOption(evoCard)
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

// 6. One 3-choice per floor (Boss floors guarantee a high-quality card) + snapshot + Profile best floor
{
  const rr = new RogueTowerRun(20261208)
  rr.startOpeningDraft()
  rr.pickDraftOption(0)
  rr.pickDraftOption(0)
  const d4 = rr.onFloorClear(60, 0)
  assert.equal(d4.phase, 'floor_clear')
  assert.equal(d4.drawsLeft, 1, 'normal floor: one draw')
  assert.equal(d4.isBossReward, false)
  assert.equal(rr.pickDraftOption(0).status, 'ready')
  rr.floor = 5
  const bossDraft = rr.onFloorClear(88, 0)
  assert.equal(rr.floor, 6)
  assert.equal(rr.clearedFloors, 5)
  assert.equal(bossDraft.phase, 'floor_clear', 'no separate new-weapon draw any more')
  assert.equal(bossDraft.drawsLeft, 1, 'Boss floor: still one draw')
  assert.equal(bossDraft.isBossReward, true)
  assert.equal(bossDraft.options.length, 3)
  assert.ok(bossDraft.options.some(o => o.badge.startsWith('👑 Boss 保底') && RogueBuild.isPremium(o)), 'Boss guarantees a high-quality card')
  assert.equal(typeof rr.activateBossDoublePick, 'undefined', '三选二 removed')
  assert.equal(rr.pickDraftOption(0).status, 'ready')

  const restored = RogueTowerRun.fromSnapshot(JSON.parse(JSON.stringify(rr.snapshot())))
  assert.equal(restored.floor, 6)
  assert.equal(restored.clearedFloors, 5)
  assert.equal(restored.build.weaponId, rr.build.weaponId)

  const prof = new ProfileStore({ getItem: () => null, setItem() {} })
  assert.equal(prof.recordRogueFloor(5), true)
  assert.equal(prof.data.counters.rogueBestFloor, 5)
  assert.equal(prof.recordRogueFloor(3), false)
  assert.equal(prof.data.counters.rogueBestFloor, 5)
}

// 7. Coins → charge bar: every full bar consumes its cost, levels give passive power/speed and better cards
{
  assert.equal(ROGUE_START_COINS, 100)
  const rr = new RogueTowerRun(20261210)
  assert.equal(rr.coins, 100, 'fresh run starts with 100 coins')
  assert.equal(rr.build.chargeLv, 1)
  assert.equal(rogueChargeBaseReq(1), 100)
  assert.ok(rogueChargeBaseReq(2) > rogueChargeBaseReq(1) && rogueChargeBaseReq(10) > rogueChargeBaseReq(9), 'each level needs more coins')
  const r0 = rr.build.chargeUp(rr.coins)
  assert.deepEqual(r0, { gained: 1, left: 0 }, 'opening 100 coins → Lv2 right away')
  assert.equal(rr.build.chargeLv, 2)
  // Several levels at once, leftover stays in the bar
  const before = rr.build.chargeLv
  const r1 = rr.build.chargeUp(rogueChargeBaseReq(2) + rogueChargeBaseReq(3) + 7)
  assert.equal(r1.gained, 2)
  assert.equal(r1.left, 7)
  assert.equal(rr.build.chargeLv, before + 2)
  assert.deepEqual(rr.build.chargeUp(3), { gained: 0, left: 3 })

  // Passive bonus: power +4%/Lv, move +1.5%/Lv (capped)
  rr.startOpeningDraft()
  rr.pickDraftOption(0)
  const lowB = new RogueBuild()
  lowB.applyOption({ kind: 'weapon_pick', id: 'RW_INCIN' })
  const lo = lowB.computeStats()
  lowB.chargeLv = 11
  const hi = lowB.computeStats()
  assert.ok(Math.abs(hi.rateMul / lo.rateMul - 1.4) < 1e-9, 'Lv11 = +40% power')
  assert.ok(Math.abs(hi.moveSpeedMul / lo.moveSpeedMul - 1.15) < 1e-9, 'Lv11 = +15% move speed')
  lowB.chargeLv = 99
  assert.ok(Math.abs(lowB.computeStats().moveSpeedMul / lo.moveSpeedMul - 1.3) < 1e-9, 'move bonus capped at +30%')

  // 点石成金 lowers the bar (Lv3 -10%, Lv6 -20%)
  const mb = new RogueBuild()
  assert.equal(mb.chargeReq(), 100)
  mb.bases.RB_MIDAS = 3
  assert.equal(mb.chargeReq(), 90)
  mb.bases.RB_MIDAS = 6
  assert.equal(mb.chargeReq(), 80)

  // Higher charge level → high-quality cards more often
  const q = new RogueBuild()
  q.applyOption({ kind: 'weapon_pick', id: 'RW_INCIN' })
  q.applyOption({ kind: 'weapon_pick', id: 'RW_LASER' })
  const premCount = lv => {
    q.chargeLv = lv
    let n = 0
    for (let seed = 1; seed <= 300; seed++) n += q.makeGrowthOptions(6, seed, false).filter(o => RogueBuild.isPremium(o)).length
    return n
  }
  assert.ok(premCount(15) > premCount(1), 'charge level raises high-quality odds')

  // Persistence + legacy saves
  const snap = JSON.parse(JSON.stringify(rr.snapshot()))
  const back = RogueTowerRun.fromSnapshot(snap)
  assert.equal(back.build.chargeLv, rr.build.chargeLv)
  const legacyRun = RogueTowerRun.fromSnapshot({ seed: 5, floor: 3, coins: 40, build: { weaponId: 'RW_INCIN', weaponLv: 2, skills: {}, bases: {}, inf: {} } })
  assert.equal(legacyRun.build.chargeLv, 1, 'older saves start at Lv1')
  assert.equal(legacyRun.coins, 40, 'restored runs keep their own coins (no extra 100)')

  // Old (1.0.9) drafts: coin-reroll fields are migrated to the ad counter
  const old = normalizeRogueDraft({ phase: 'floor_clear', floor: 3, drawsLeft: 1, picksRemaining: 1, isBossReward: false, options: [], rerollCount: 2, freeRerollsLeft: 1, adRerollUsed: true, doubleUsedThisDraft: false })
  assert.equal(old.adRerollsUsed, 1)
  assert.equal('rerollCount' in old, false)
  assert.equal('adRerollUsed' in old, false)
}

// 8. Rewarded-video reroll: 5 per 3-choice draw, never costs coins; time extension: 5 per run, +60s each
{
  assert.equal(ROGUE_AD_REROLL_LIMIT, 5)
  assert.equal(ROGUE_REVIVE_LIMIT, 5)
  assert.equal(ROGUE_REVIVE_SEC, 60)
  const rr = new RogueTowerRun(77)
  rr.startOpeningDraft()
  assert.equal(rr.adRerollsLeft(), 5)
  for (let i = 0; i < 5; i++) assert.equal(rr.rerollDraft(), true, `reroll #${i + 1}`)
  assert.equal(rr.rerollDraft(), false, '6th reroll on the same draw is refused')
  assert.equal(rr.pendingDraft.adRerollsUsed, 5)
  assert.equal(rr.coins, 100)
  rr.pickDraftOption(0)
  assert.equal(rr.adRerollsLeft(), 5, 'each new draw gets its own 5 rerolls')
  // Revives: counted per run, survive save/restore, not reset by floor clears
  assert.equal(rr.revivesLeft(), 5)
  rr.revivesUsed = 3
  rr.pickDraftOption(0)
  rr.onFloorClear(60, 0)
  assert.equal(rr.revivesLeft(), 2, 'floor clear does not refill extensions')
  const rb = RogueTowerRun.fromSnapshot(JSON.parse(JSON.stringify(rr.snapshot())))
  assert.equal(rb.revivesLeft(), 2)
  rr.revivesUsed = 5
  assert.equal(rr.revivesLeft(), 0)
  rr.pendingDraft = null
  rr.startOpeningDraft()
  // A 1.0.11 save still sitting on a Boss「新武器」draw with ≤3 weapons left: reroll only reshuffles → blocked
  rr.pickDraftOption(0)
  rr.pickDraftOption(0)
  for (const w of rr.build.unownedWeapons().slice(0, 2)) rr.build.applyOption({ kind: 'weapon_pick', id: w.id })
  rr.pendingDraft = normalizeRogueDraft({ phase: 'weapon_unlock', floor: 6, drawsLeft: 2, picksRemaining: 1, isBossReward: false, options: rr.build.makeNewWeaponOptions(1), adRerollsUsed: 0, doubleUsedThisDraft: false })
  assert.equal(rr.draftRerollUseful(), false)
  assert.equal(rr.rerollDraft(), false)
  assert.equal(rr.pickDraftOption(0).status, 'draft', 'legacy draw still resolves into the Boss growth draw')
  assert.equal(rr.pendingDraft.isBossReward, true)
}

// 9. One shared random pool: weapons, skills and attributes mixed; locked weapons stay locked
{
  const b = new RogueBuild()
  b.applyOption({ kind: 'weapon_pick', id: 'RW_ANIMAL' })
  const kinds = new Set()
  let early = 0
  const lockedKeys = ROGUE_WEAPONS.filter(w => w.id !== 'RW_ANIMAL').map(w => w.evoSkill)
  for (let seed = 1; seed <= 300; seed++) {
    const opts = b.makeGrowthOptions(4, seed, seed % 5 === 0)
    assert.equal(new Set(opts.map(o => o.id)).size, opts.length, 'no duplicate cards in a draw')
    for (const o of opts) {
      kinds.add(o.kind)
      if (o.kind === 'skill') assert.ok(lockedKeys.indexOf(o.id) < 0, `locked key ${o.id} offered`)
      if (o.kind === 'weapon_up') assert.equal(o.id, 'RW_ANIMAL', 'only unlocked weapons get level cards')
    }
    if (b.makeGrowthOptions(1, seed, false).some(o => o.kind === 'weapon_pick')) early++
  }
  for (const k of ['weapon_up', 'weapon_pick', 'skill', 'base']) assert.ok(kinds.has(k), `pool mixes ${k}`)
  assert.equal(early, 0, 'no new weapons on Floor 1')

  // Everything maxed → infinite breakthroughs; capped RI_SLOW never offered
  const mx = new RogueBuild()
  mx.applyOption({ kind: 'weapon_pick', id: 'RW_INCIN' })
  mx.weapons.RW_INCIN.lv = ROGUE_MAX_LV
  mx.weapons.RW_INCIN.evo = true
  for (const w of ROGUE_WEAPONS) mx.applyOption({ kind: 'weapon_pick', id: w.id })
  for (const id of mx.weaponIds()) { mx.weapons[id].lv = ROGUE_MAX_LV; mx.weapons[id].evo = true }
  for (const x of ROGUE_SKILLS) mx.skills[x.id] = ROGUE_MAX_LV
  for (const x of ROGUE_BASES) mx.bases[x.id] = ROGUE_MAX_LV
  mx.inf.RI_SLOW = 5
  for (let seed = 1; seed < 40; seed++) {
    const opts = mx.makeGrowthOptions(20, seed, seed % 2 === 0)
    assert.ok(opts.length >= 2 && opts.every(o => o.kind === 'infinite'))
    assert.ok(!opts.some(o => o.id === 'RI_SLOW'), 'capped RI_SLOW not offered')
  }
}

// 10. Multi-weapon: pick up, switch, evolve a backup weapon, save/restore, in-floor switch keeps cooldown
{
  const b = new RogueBuild()
  b.applyOption({ kind: 'weapon_pick', id: 'RW_INCIN' })
  b.applyOption({ kind: 'weapon_pick', id: 'RW_LASER' })
  assert.equal(b.weaponId, 'RW_INCIN', 'held weapon never changes on its own')
  assert.equal(b.weaponLvOf('RW_INCIN'), 1)
  assert.equal(b.weaponLvOf('RW_LASER'), 2, 'later weapons start at Lv2')
  b.applyOption({ kind: 'weapon_up', id: 'RW_LASER', toLv: 3 })
  assert.equal(b.weaponLvOf('RW_LASER'), 3)
  assert.equal(b.weaponLvOf('RW_INCIN'), 1, 'upgrade applies only to the targeted weapon')
  b.weapons.RW_LASER.lv = 6
  b.skills[ROGUE_WEAPONS.find(w => w.id === 'RW_LASER').evoSkill] = 1
  assert.equal(b.canEvolveWeapon('RW_LASER'), true)
  assert.equal(b.canEvolveWeapon(), false, 'held incinerator is not ready')
  let evo = null
  for (let seed = 1; seed < 30 && !evo; seed++) evo = b.makeGrowthOptions(7, seed, false).find(o => o.kind === 'weapon_evo')
  assert.ok(evo && evo.id === 'RW_LASER', 'evolution card offered for the backup weapon')
  b.applyOption(evo)
  assert.equal(b.weaponEvoOf('RW_LASER'), true)
  assert.equal(b.weaponEvo, false)
  assert.equal(b.makeOpeningSkillOptions(1)[0].rarity, 'epic', 'key skill of an owned weapon shows as paired')
  assert.equal(b.switchWeapon('RW_LASER'), true)
  assert.equal(b.computeStats().weaponDef.id, 'RW_LASER')
  assert.equal(b.switchWeapon('RW_LASER'), false, 'already held')
  assert.equal(b.switchWeapon('RW_NOPE'), false)
  const back = RogueBuild.fromSnapshot(JSON.parse(JSON.stringify(b.snapshot())))
  assert.deepEqual(back.weaponIds(), b.weaponIds())
  assert.equal(back.weaponId, 'RW_LASER')
  assert.equal(back.weaponEvoOf('RW_LASER'), true)

  const pb = new RogueBuild({ paidMecha: true })
  pb.applyOption({ kind: 'weapon_pick', id: 'RW_INCIN' })
  pb.applyOption({ kind: 'weapon_pick', id: 'RW_PLASMA' })
  assert.equal(pb.weaponLvOf('RW_PLASMA'), 3, 'paid flagship obtained later starts one level higher')
  const legacy = RogueBuild.fromSnapshot({ weaponId: 'RW_VACUUM', weaponLv: 4, weaponEvo: false, skills: {}, bases: {}, inf: {} })
  assert.deepEqual(legacy.weaponIds(), ['RW_VACUUM'])
  assert.equal(legacy.weaponLv, 4)

  // In-floor: the floor shares the tower build — switching follows, charge level applies at once
  const rr = new RogueTowerRun(31)
  rr.startOpeningDraft()
  rr.pickDraftOption(0)
  rr.pickDraftOption(0)
  const held = rr.build.weaponId
  const extra = rr.build.unownedWeapons()[0].id
  rr.build.applyOption({ kind: 'weapon_pick', id: extra })
  const spec = rr.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 3, ranked: true, rogueSpec: spec, rogueBuild: rr.build })
  assert.equal(s.toolDef().id, held)
  const rate0 = s.toolDef().rateUPerSec
  rr.build.chargeUp(rogueChargeBaseReq(1))
  assert.ok(s.toolDef().rateUPerSec > rate0, 'charge level-up raises the held weapon power mid-floor')
  s.rogue.weaponCd = 0.8
  assert.equal(s.switchRogueWeapon(extra), true)
  assert.equal(s.toolDef().id, extra)
  assert.ok(s.tools.switchTimer > 0)
  assert.equal(s.rogue.weaponCd, 0.8, 'weapon switch keeps the remaining cooldown')
  assert.equal(s.switchRogueWeapon('RW_NOT_OWNED'), false)
  const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())))
  assert.equal(restored.toolDef().id, extra, 'held weapon survives save/restore')
  assert.equal(restored.rogue.build.chargeLv, rr.build.chargeLv)
}

// 11. Floor-1 tip explains the charge bar (never the main-mode shop)
{
  const rr = new RogueTowerRun(808)
  rr.startOpeningDraft()
  rr.pickDraftOption(0)
  rr.pickDraftOption(0)
  const spec = rr.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 4, ranked: true, rogueSpec: spec, rogueBuild: rr.build })
  if (s.tutorial) {
    s.stats.removedTicks = 1
    s.eco.balance = 0
    const tip = s.tutorial.update(true) || ''
    assert.ok(!/商店/.test(tip), 'no main-mode shop hint in the tower')
    assert.match(tip, /充能/)
    s.eco.balance = 40
    assert.ok(!/充能/.test(s.tutorial.update(true) || ''), 'tip hides once coins start flowing')
  }
}

// 12. Review fixes (1.0.12): pointless refresh blocked, Boss guarantee never empty, needle tips win over the charge tip
{
  const rr = new RogueTowerRun(4040)
  rr.startOpeningDraft()
  rr.pickDraftOption(0)
  rr.pickDraftOption(0)
  rr.onFloorClear(60, 0)
  assert.equal(rr.draftRerollUseful(), true, 'normal pool → refresh useful')
  const b = rr.build
  for (const w of ROGUE_WEAPONS) b.applyOption({ kind: 'weapon_pick', id: w.id })
  for (const id of b.weaponIds()) { b.weapons[id].lv = ROGUE_MAX_LV; b.weapons[id].evo = true }
  for (const x of ROGUE_SKILLS) b.skills[x.id] = ROGUE_MAX_LV
  for (const x of ROGUE_BASES) b.bases[x.id] = ROGUE_MAX_LV
  assert.equal(rr.draftRerollUseful(), false, 'everything maxed → refresh would return the same cards')
  assert.equal(rr.rerollDraft(), false)
  // Boss guarantee falls back to an infinite breakthrough
  const boss = b.makeGrowthOptions(20, 3, true)
  assert.ok(boss[0].badge.startsWith('👑 Boss 保底') && boss[0].kind === 'infinite')

  // Floor-1 charge tip never hides the needle instructions
  const r2 = new RogueTowerRun(808)
  r2.startOpeningDraft()
  r2.pickDraftOption(0)
  r2.pickDraftOption(0)
  const spec = r2.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 4, ranked: true, rogueSpec: spec, rogueBuild: r2.build })
  if (s.tutorial) {
    s.stats.removedTicks = 1
    s.eco.balance = 0
    s.needle.state = 'exposed'
    assert.ok(!/充能/.test(s.tutorial.update(true) || ''), 'exposed needle tip wins')
    s.needle.state = 'picked'
    assert.match(s.tutorial.update(true) || '', /金针/)
  }
}

console.log('PASS 无尽海草塔 (Rogue Tower): 6 weapons (all ownable, switchable) (incl. 1-3s delayed laser), 12 skills, 10 base cards, 6 levels + EVO, moving hay/needle, boss shell, dual needle & persistence')
