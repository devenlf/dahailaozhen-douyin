import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
  ROGUE_WEAPONS, ROGUE_SKILLS, ROGUE_BASES, ROGUE_INF_CARDS, ROGUE_MAX_LV,
  RogueBuild, RogueTowerRun, rogueFloorSpec, GameSession, ProfileStore,
  ROGUE_REVIVE_LIMIT, ROGUE_REVIVE_SEC, ROGUE_FIRE_TIERS, ROGUE_FIRE_WEAPON, ROGUE_INF_FLOOR,
  rogueGodDropChance, legacyChargeSpent, ROGUE_GOD_OFFER_MS, ROGUE_GOD_MIN_FLOOR,
  rogueWeaponUpgradePrice, rogueAttrUpgradePrice, rogueInfUpgradePrice, rogueDiscountedPrice, roguePriceMul, rogueTicketUsable,
  ROGUE_EVO_PRICE, ROGUE_RARITY_PRICE_MUL, ROGUE_MIDAS_ID, ROGUE_TICKETS_ON_WEAPONS,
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

/** Adds an owned god weapon without changing the held one (tests only). */
const addWeapon = (b, id, lv = 1) => {
  const held = b.activeWeapon
  b.pendingWeapons.push(id)
  b.unlockPendingWeapon(id)
  b.weapons[id].lv = lv
  if (held) b.activeWeapon = held
}

// 1. Roster & 6-level definitions integrity
assert.equal(ROGUE_MAX_LV, 6)
assert.equal(ROGUE_WEAPONS.length, 6)
assert.equal(ROGUE_SKILLS.length, 12)
assert.equal(ROGUE_BASES.length, 10)
assert.equal(ROGUE_INF_CARDS.length, 3)
for (const w of ROGUE_WEAPONS) assert.equal(w.levelDesc.length, 6, `${w.id} must have 6 levels`)
for (const s of ROGUE_SKILLS) assert.equal(s.levelDesc.length, 6, `${s.id} must have 6 levels`)
for (const b of ROGUE_BASES) assert.equal(b.levelDesc.length, 6, `${b.id} must have 6 levels`)


// 2. Fresh run: 火柴起步, no coins, no weapons; coins buy 打火机 → 喷灯, one video gives 喷火神器
{
  const rr = new RogueTowerRun(20261208)
  const b = rr.build
  assert.equal(rr.coins, 0, 'no opening coins any more')
  assert.equal(b.fireTier, 1)
  assert.deepEqual(b.weaponIds(), [])
  assert.equal(b.usesStarterTool(), true)
  assert.equal(b.starterTool(), 'T01')
  assert.deepEqual(ROGUE_FIRE_TIERS.map(t => t.tool), ['T01', 'T02', 'T03', ''])
  assert.deepEqual(ROGUE_FIRE_TIERS.map(t => t.coinCost), [undefined, 80, 240, undefined], 'only the fire god weapon is video-only')
  assert.equal(b.nextFireTier().name, '打火机')
  assert.equal(b.advanceFireTier().tool, 'T02')
  assert.equal(b.starterTool(), 'T02')
  assert.equal(b.advanceFireTier().tool, 'T03')
  assert.equal(b.usesStarterTool(), true)
  const last = b.advanceFireTier()
  assert.equal(last.tier, 4)
  assert.equal(b.usesStarterTool(), false)
  assert.equal(b.weaponId, ROGUE_FIRE_WEAPON)
  assert.equal(b.weaponLvOf(ROGUE_FIRE_WEAPON), 1, 'god weapons always start at Lv1')
  assert.equal(b.nextFireTier(), null)
  assert.equal(b.advanceFireTier(), null, 'no fifth step')
  // A chest-found weapon does not skip the supply, and the fire weapon from the supply is never doubled
  const c = new RogueBuild()
  c.pendingWeapons.push('RW_LASER')
  c.unlockPendingWeapon('RW_LASER')
  assert.equal(c.nextFireTier().tier, 2)
  c.fireTier = 3
  c.advanceFireTier()
  assert.equal(c.weaponId, ROGUE_FIRE_WEAPON, 'the supply hands the fire weapon over')
  assert.deepEqual(c.weaponIds(), ['RW_LASER', 'RW_INCIN'])
  // 1.0.16: the supply video jumps from any starter tool straight to the fire god weapon
  for (const tier of [1, 2, 3]) {
    const d = new RogueBuild()
    d.fireTier = tier
    assert.equal(d.unlockFireWeapon(), true, `tier ${tier}`)
    assert.equal(d.fireTier, 4)
    assert.equal(d.weaponId, ROGUE_FIRE_WEAPON)
    assert.equal(d.weaponLvOf(ROGUE_FIRE_WEAPON), 1)
    assert.equal(d.usesStarterTool(), false)
    assert.equal(d.nextFireTier(), null)
    assert.equal(d.unlockFireWeapon(), false, 'never granted twice')
  }
  const e = new RogueBuild()
  e.pendingWeapons.push('RW_LASER')
  e.unlockPendingWeapon('RW_LASER')
  e.weapons.RW_LASER.lv = 3
  e.unlockFireWeapon()
  assert.deepEqual(e.weaponIds(), ['RW_LASER', 'RW_INCIN'])
  assert.equal(e.weaponLvOf('RW_LASER'), 3, 'other god weapons untouched')
}

// 2b. In a floor the starter tool fires like the classic tool; supply steps swap it at once
{
  const rr = new RogueTowerRun(42)
  const spec = rr.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 42, ranked: true, rogueSpec: spec, rogueBuild: rr.build })
  assert.equal(s.rogueStarter(), true)
  assert.equal(s.eco.equipped, 'T01')
  assert.equal(s.toolDef().id, 'T01')
  assert.equal(s.toolDef().rogueKind, undefined)
  s.player.teleport(0, 0, -3.0, 0)
  s.player.pitch = 25
  for (let i = 0; i < 40; i++) s.frame(0.05, mkInput({ fireHeld: true, firePressed: true }))
  assert.ok(s.stats.removedTicks > 0, 'matches burn hay in the tower')
  rr.build.advanceFireTier()
  s.syncRogueStarterTool()
  assert.equal(s.toolDef().id, 'T02')
  rr.build.advanceFireTier()
  s.syncRogueStarterTool()
  assert.equal(s.toolDef().id, 'T03')
  const back = GameSession.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())))
  assert.equal(back.toolDef().id, 'T03', 'starter tool survives save/restore')
  rr.build.advanceFireTier()
  s.syncRogueStarterTool()
  assert.equal(s.rogueStarter(), false)
  assert.equal(s.toolDef().id, 'RW_INCIN')
  assert.equal(s.toolDef().rogueKind, 'fire')
}

// 3b. Chest god weapons: never the fire one, one per floor at most, pity raises the chance, video unlocks
{
  assert.equal(rogueGodDropChance(0), 0.12)
  assert.ok(rogueGodDropChance(3) > rogueGodDropChance(2))
  assert.equal(rogueGodDropChance(6), 1, 'guaranteed by the 7th crate in a row')
  const b = new RogueBuild()
  assert.equal(b.godDropPool().includes(ROGUE_FIRE_WEAPON), false)
  assert.equal(b.godDropPool().length, 5)
  // 前三层宝箱不开神装，也不累计保底；第 4 层起才可能开出
  assert.equal(ROGUE_GOD_MIN_FLOOR, 4)
  for (const f of [1, 2, 3]) assert.equal(b.rollGodDrop(f, 0, 0), null, `floor ${f}: no god weapon from crates`)
  assert.equal(b.godDry, 0, 'floors 1-3 do not raise the pity counter')
  assert.deepEqual(b.pendingWeapons, [])
  assert.equal(b.rollGodDrop(4, 0.99, 0), null)
  assert.equal(b.godDry, 1, 'a dry crate raises the pity counter')
  const id = b.rollGodDrop(4, 0.0, 0.5)
  assert.ok(id && id !== ROGUE_FIRE_WEAPON)
  assert.deepEqual(b.pendingWeapons, [id])
  assert.equal(b.ownsWeapon(id), false, 'dropped weapons are locked until the video')
  assert.equal(b.godDry, 0)
  assert.equal(b.rollGodDrop(4, 0.0, 0.5), null, 'one drop per floor')
  assert.equal(b.godDropPool().includes(id), false, 'pending weapons never drop twice')
  const id2 = b.rollGodDrop(5, 0.0, 0.0)
  assert.ok(id2 && id2 !== id)
  assert.equal(b.unlockPendingWeapon('RW_NOPE'), false)
  assert.equal(b.unlockPendingWeapon(id), true)
  assert.equal(b.weaponId, id, 'the unlocked weapon goes straight to hand')
  assert.equal(b.weaponLvOf(id), 1)
  assert.equal(b.unlockPendingWeapon(id), false, 'cannot unlock twice')
  assert.deepEqual(b.pendingWeapons, [id2])
  // The offer lasts 5 minutes, then the weapon goes back to the drop pool
  const t = new RogueBuild()
  const tid = t.rollGodDrop(4, 0, 0, 1000)
  assert.equal(ROGUE_GOD_OFFER_MS, 300000)
  assert.equal(t.pendingUntil[tid], 1000 + ROGUE_GOD_OFFER_MS)
  assert.equal(t.pendingLeftMs(tid, 1000 + ROGUE_GOD_OFFER_MS - 1), 1)
  assert.deepEqual(t.expirePending(1000 + ROGUE_GOD_OFFER_MS - 1), [])
  assert.deepEqual(t.expirePending(1000 + ROGUE_GOD_OFFER_MS), [tid])
  assert.deepEqual(t.pendingWeapons, [])
  assert.equal(t.godDropPool().includes(tid), true, 'expired offers can drop again')
  const t2 = t.rollGodDrop(5, 0, 0, 5000)
  assert.equal(t.unlockPendingWeapon(t2, 5000 + ROGUE_GOD_OFFER_MS + 1), false, 'too late to unlock')
  assert.equal(t.ownsWeapon(t2), false)
  const t3 = t.rollGodDrop(6, 0, 0, 9000)
  assert.equal(t.unlockPendingWeapon(t3, 9000 + 60000), true)
  const saved = RogueBuild.fromSnapshot({ ...t.snapshot(), pendingWeapons: ['RW_LASER'], pendingUntil: { RW_LASER: Date.now() + 10 * ROGUE_GOD_OFFER_MS } })
  assert.ok(saved.pendingLeftMs('RW_LASER') <= ROGUE_GOD_OFFER_MS, 'a forged far-future deadline is capped at 5 minutes')

  // Pity: with an unlucky roll every time, a drop still comes by the 7th crate
  const p = new RogueBuild()
  let crates = 0
  while (!p.rollGodDrop(7, 0.97, 0.1)) crates++
  assert.equal(crates, 6)
  // Pool empties once everything is owned or pending
  const full = new RogueBuild()
  for (const w of ROGUE_WEAPONS) if (w.id !== ROGUE_FIRE_WEAPON) full.pendingWeapons.push(w.id)
  assert.equal(full.rollGodDrop(9, 0, 0), null)

  // In a live floor: opening crates rolls the drop and emits an event (timer crates never do)
  const rr = new RogueTowerRun(5150)
  {
    // 第 1 层：保底拉满也开不出神装
    const spec1 = rr.currentFloorSpec()
    const s1 = new GameSession({ levelId: spec1.level.id, seed: 5150, ranked: true, rogueSpec: spec1, rogueBuild: rr.build })
    rr.build.godDry = 6
    for (const c of s1.crates.list.filter(c => !c.timer)) s1.openCrate(c)
    assert.ok(!s1.popEvents().some(e => e.type === 'RogueGodDrop'), 'floor 1 crates never open a god weapon')
    assert.deepEqual(rr.build.pendingWeapons, [])
  }
  rr.floor = 4
  const spec = rr.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 5150, ranked: true, rogueSpec: spec, rogueBuild: rr.build })
  rr.build.godDry = 6
  const timer = s.crates.list.find(c => c.timer)
  if (timer) {
    s.openCrate(timer)
    assert.equal(rr.build.pendingWeapons.length, 0, 'hourglass crates never drop god weapons')
  }
  const crate = s.crates.list.find(c => !c.timer)
  assert.ok(crate, 'floor has a normal crate')
  s.openCrate(crate)
  const ev = s.popEvents().find(e => e.type === 'RogueGodDrop')
  assert.ok(ev && rr.build.pendingWeapons.includes(ev.weaponId))
  const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())))
  assert.deepEqual(restored.rogue.build.pendingWeapons, rr.build.pendingWeapons, 'pending weapons survive save/restore')
  assert.equal(restored.rogue.build.godFloor, 4)
}

// 6. Upgrade panel: every item has its own price chain, free upgrades first, locks and max levels
{
  // Price chains (before the 点石成金 discount)
  assert.deepEqual([1, 2, 3, 4, 5].map(rogueWeaponUpgradePrice), [150, 225, 340, 505, 760], 'weapon Lv n→n+1 = round5(150 × 1.5^(n−1))')
  assert.equal(ROGUE_EVO_PRICE, 1140, 'evolution continues the weapon chain: round5(150 × 1.5^5)')
  const chain = (rarity, id) => [0, 1, 2, 3, 4, 5].map(lv => rogueAttrUpgradePrice(rarity, lv, id))
  assert.deepEqual(chain('rare'), [30, 45, 70, 100, 150, 230])
  assert.deepEqual(chain('epic'), [40, 60, 90, 130, 195, 295])
  assert.deepEqual(chain('legend'), [50, 70, 110, 160, 245, 365])
  assert.equal(ROGUE_MIDAS_ID, 'RB_MIDAS')
  assert.deepEqual(chain('legend', ROGUE_MIDAS_ID), [95, 145, 215, 325, 485, 730], '点石成金 ×3.2')
  assert.deepEqual(chain('common'), chain('rare'), 'unused common rarity prices like rare (×1)')
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(rogueInfUpgradePrice), [400, 600, 900, 1350, 2025, 3040, 4555, 6835])
  for (const d of [...ROGUE_BASES, ...ROGUE_SKILLS]) assert.ok(ROGUE_RARITY_PRICE_MUL[d.rarity] > 0, `${d.id} has a priced rarity`)
  assert.deepEqual([0, 2, 3, 5, 6].map(roguePriceMul), [1, 1, 0.9, 0.9, 0.8])
  assert.equal(rogueDiscountedPrice(1, 0.8), 5, 'never below 5')
  assert.equal(rogueDiscountedPrice(625, 0.9), 565, '562.5 rounds half up to 565')

  const b = new RogueBuild()
  const gods = b.godPanel()
  assert.deepEqual(gods.map(g => g.def.id), ROGUE_WEAPONS.map(w => w.id))
  assert.ok(gods.every(g => g.status === 'locked' && g.item === null), 'no god weapon unlocked → nothing to upgrade there')
  const attrs = b.attributePanel(1)
  assert.equal(attrs.length, 22, '10 attributes + 6 general skills + 6 key skills, one list')
  assert.deepEqual(attrs.slice(0, 10).map(i => i.kind), Array(10).fill('base'), 'attributes first')
  assert.ok(attrs.every(i => i.kind === 'skill' || i.kind === 'base'))
  const keys = attrs.filter(i => ROGUE_WEAPONS.some(w => w.evoSkill === i.id))
  assert.equal(keys.length, 6)
  assert.ok(keys.every(i => /^需解锁/.test(i.locked)), 'key skills stay visible but greyed until their weapon is unlocked')
  assert.ok(attrs.filter(i => !keys.includes(i)).every(i => !i.locked))
  assert.equal(b.attributePanel(ROGUE_INF_FLOOR).length, 25, 'infinite breakthroughs from floor 16')
  assert.equal(b.findUpgrade('i:RI_POWER', 3), null)

  // Coins: each item charges its own price; buying one never changes another item's price
  assert.equal(b.cheapestUpgradePrice(1), 30)
  assert.deepEqual(
    Object.fromEntries(attrs.map(i => [i.id, i.price])),
    Object.fromEntries([...ROGUE_BASES, ...ROGUE_SKILLS].map(d => [d.id, rogueAttrUpgradePrice(d.rarity, 0, d.id)])),
    'every attribute / skill starts at its rarity price',
  )
  assert.deepEqual(b.buyUpgrade('b:RB_SPRINT', 1, 29), { ok: false, cost: 30, free: false, item: b.findUpgrade('b:RB_SPRINT', 1) })
  const r1 = b.buyUpgrade('b:RB_SPRINT', 1, 30)
  assert.equal(r1.ok, true)
  assert.equal(r1.cost, 30)
  assert.equal(b.baseLv('RB_SPRINT'), 1)
  assert.equal(b.upgradesBought, 1, 'coin upgrades are still counted (statistic only)')
  assert.equal(b.findUpgrade('b:RB_SPRINT', 1).price, 45, 'the bought item gets 50% dearer')
  assert.equal(b.findUpgrade('b:RB_STAMINA', 1).price, 30, 'other items keep their own price')
  assert.equal(b.findUpgrade('b:RB_ANCHOR', 1).price, 40, 'epic')
  assert.equal(b.findUpgrade('b:RB_NEEDLE_EYE', 1).price, 50, 'legend')
  assert.equal(b.findUpgrade('b:RB_MIDAS', 1).price, 95, '点石成金 has its own chain')
  // Free tickets are used first and do not change prices
  b.freeTickets = 1
  const r2 = b.buyUpgrade('s:RS_HASTE', 1, 0)
  assert.deepEqual([r2.ok, r2.free, r2.cost], [true, true, 0])
  assert.equal(b.freeTickets, 0)
  assert.equal(b.upgradesBought, 1, 'free upgrades are not counted')
  assert.equal(b.findUpgrade('s:RS_HASTE', 1).price, 45, 'next level of the item, same chain')
  // Max level
  b.bases.RB_TIME = ROGUE_MAX_LV
  assert.equal(b.findUpgrade('b:RB_TIME', 1).maxed, true)
  assert.equal(b.buyUpgrade('b:RB_TIME', 1, 99999).ok, false)
  // Key skill of a locked weapon cannot be bought by key
  assert.ok(b.findUpgrade('s:RS_FUSION', 1).locked)
  assert.equal(b.buyUpgrade('s:RS_FUSION', 1, 99999).ok, false)
  assert.equal(b.buyUpgrade('w:RW_LASER', 1, 99999).ok, false, 'locked weapon has no level upgrade')
  assert.equal(b.buyUpgrade('x:whatever', 1, 99999).ok, false)

  // Unlocked weapon: level 1 → 6, key skill, then super evolution
  b.pendingWeapons.push('RW_LASER')
  b.unlockPendingWeapon('RW_LASER')
  const laser = b.godPanel().find(g => g.def.id === 'RW_LASER')
  assert.equal(laser.status, 'owned')
  assert.equal(laser.item.key, 'w:RW_LASER', 'an unlocked god weapon has a single upgrade button')
  assert.equal(b.findUpgrade('s:RS_FUSION', 1).locked, undefined, 'its key skill unlocks in the attribute list')
  const laserPrices = []
  for (let lv = 2; lv <= ROGUE_MAX_LV; lv++) {
    const it = b.findUpgrade('w:RW_LASER', 1)
    assert.equal(it.kind, 'weapon_up')
    assert.equal(it.toLv, lv)
    laserPrices.push(it.price)
    assert.equal(b.buyUpgrade('w:RW_LASER', 1, it.price - 1).ok, false, 'one coin short')
    const r = b.buyUpgrade('w:RW_LASER', 1, it.price)
    assert.deepEqual([r.ok, r.cost], [true, it.price])
    assert.equal(b.weaponLvOf('RW_LASER'), lv, 'one level per upgrade')
  }
  assert.deepEqual(laserPrices, [150, 225, 340, 505, 760], 'weapon price rises 50% per level')
  const evoBefore = b.findUpgrade('w:RW_LASER', 1)
  assert.equal(evoBefore.kind, 'weapon_evo')
  assert.ok(evoBefore.locked, 'evolution needs the key skill')
  assert.equal(evoBefore.price, 1140, 'evolution price shown even while locked')
  assert.equal(b.buyUpgrade('w:RW_LASER', 1, 1e9).ok, false, 'locked evolution cannot be bought')
  assert.equal(b.buyUpgrade('s:RS_FUSION', 1, 1e9).ok, true)
  assert.equal(b.findUpgrade('w:RW_LASER', 1).locked, undefined)
  assert.deepEqual(b.buyUpgrade('w:RW_LASER', 1, 1139), { ok: false, cost: 1140, free: false, item: b.findUpgrade('w:RW_LASER', 1) })
  const evo = b.buyUpgrade('w:RW_LASER', 1, 1140)
  assert.deepEqual([evo.ok, evo.cost], [true, 1140])
  assert.equal(b.weaponEvoOf('RW_LASER'), true)
  assert.equal(b.findUpgrade('w:RW_LASER', 1).maxed, true)
  assert.equal(b.findUpgrade('w:RW_LASER', 1).price, 0, 'nothing left to pay for')

  // RI_SLOW caps at Lv5; each infinite card has its own chain
  const m = new RogueBuild()
  m.inf.RI_SLOW = 5
  assert.equal(m.findUpgrade('i:RI_SLOW', 20).maxed, true)
  assert.equal(m.findUpgrade('i:RI_POWER', 20).price, 400)
  const ri = m.buyUpgrade('i:RI_POWER', 20, 400)
  assert.deepEqual([ri.ok, ri.cost], [true, 400])
  assert.equal(m.infLv('RI_POWER'), 1)
  assert.equal(m.findUpgrade('i:RI_POWER', 20).price, 600)
  assert.equal(m.findUpgrade('i:RI_TIME', 20).price, 400, 'other infinite cards keep their own price')
  m.inf.RI_TIME = 5
  assert.equal(m.findUpgrade('i:RI_TIME', 20).price, 3040)

  // One rewarded free upgrade per floor
  const a = new RogueBuild()
  assert.equal(a.claimAdFreeUpgrade(3), true)
  assert.equal(a.freeTickets, 1)
  assert.equal(a.canClaimAdFreeUpgrade(3), false)
  assert.equal(a.claimAdFreeUpgrade(3), false)
  assert.equal(a.canClaimAdFreeUpgrade(4), true)
}

// 6b. Two weapons have independent chains; 点石成金 discounts weapons, attributes and infinite cards alike
{
  const b = new RogueBuild()
  b.unlockFireWeapon()
  addWeapon(b, 'RW_LASER')
  for (const want of [150, 225, 340]) assert.equal(b.buyUpgrade('w:RW_INCIN', 1, 1e9).cost, want)
  assert.equal(b.findUpgrade('w:RW_INCIN', 1).price, 505)
  assert.equal(b.findUpgrade('w:RW_LASER', 1).price, 150, 'the second weapon starts its own chain')
  assert.equal(b.buyUpgrade('w:RW_LASER', 1, 1e9).cost, 150)
  assert.equal(b.findUpgrade('w:RW_LASER', 1).price, 225)
  assert.equal(b.findUpgrade('w:RW_INCIN', 1).price, 505, 'unchanged by the other weapon')
  assert.equal(b.upgradesBought, 4)

  const priceOf = (m, key, floor = 20) => m.findUpgrade(key, floor).price
  const d = new RogueBuild()
  d.unlockFireWeapon()
  d.bases.RB_SPRINT = 2
  d.inf.RI_POWER = 2
  const evoB = new RogueBuild()
  evoB.unlockFireWeapon()
  evoB.weapons.RW_INCIN.lv = ROGUE_MAX_LV
  evoB.skills.RS_DUAL = 1
  const table = {}
  for (const midas of [0, 3, 6]) {
    d.bases.RB_MIDAS = midas
    evoB.bases.RB_MIDAS = midas
    assert.equal(d.computeStats().priceMul, roguePriceMul(midas))
    table[midas] = [priceOf(d, 'w:RW_INCIN'), priceOf(evoB, 'w:RW_INCIN'), priceOf(d, 'b:RB_SPRINT'), priceOf(d, 's:RS_PIERCE'), priceOf(d, 'i:RI_POWER')]
  }
  assert.deepEqual(table[0], [150, 1140, 70, 40, 900])
  assert.deepEqual(table[3], [135, 1025, 65, 35, 810], '点石成金 Lv3: ×0.9 on every kind')
  assert.deepEqual(table[6], [120, 910, 55, 30, 720], '点石成金 Lv6: ×0.8 on every kind')
  d.bases.RB_MIDAS = 3
  assert.equal(priceOf(d, 'b:RB_MIDAS'), 295, '点石成金 Lv3→4 itself: 325 × 0.9')
}

// 6c. hasAffordableUpgrade / cheapestUpgradePrice follow the cheapest purchasable item
{
  const h = new RogueBuild()
  assert.equal(h.cheapestUpgradePrice(1), 30)
  assert.equal(h.hasAffordableUpgrade(1, 29), false)
  assert.equal(h.hasAffordableUpgrade(1, 30), true)
  // Max every rare item: the cheapest is now an epic one (locked key skills never count)
  for (const d of ROGUE_BASES) if (d.rarity === 'rare') h.bases[d.id] = ROGUE_MAX_LV
  for (const d of ROGUE_SKILLS) if (d.rarity === 'rare') h.skills[d.id] = ROGUE_MAX_LV
  assert.equal(h.cheapestUpgradePrice(1), 40)
  assert.equal(h.hasAffordableUpgrade(1, 39), false)
  assert.equal(h.hasAffordableUpgrade(1, 40), true)
  h.freeTickets = 1
  assert.equal(h.canUseTicket(1), true)
  assert.equal(h.hasAffordableUpgrade(1, 0), true, 'a usable ticket counts')
  // Nothing purchasable at all → no price, never affordable, tickets do not help
  const full = new RogueBuild()
  for (const d of ROGUE_BASES) full.bases[d.id] = ROGUE_MAX_LV
  for (const d of ROGUE_SKILLS) full.skills[d.id] = ROGUE_MAX_LV
  full.freeTickets = 3
  assert.equal(full.cheapestUpgradePrice(1), null)
  assert.equal(full.canUseTicket(1), false)
  assert.equal(full.hasAffordableUpgrade(1, 1e9), false)
  assert.equal(full.cheapestUpgradePrice(ROGUE_INF_FLOOR), 320, 'infinite cards from floor 16 (400 × 点石成金 Lv6)')
  assert.equal(full.hasAffordableUpgrade(ROGUE_INF_FLOOR, 0), true)
}

// 6d. Free tickets under both values of ROGUE_TICKETS_ON_WEAPONS: the shipped bundle plus a second bundle
//     built from the same source with only that constant flipped.
{
  const flagRe = /export const ROGUE_TICKETS_ON_WEAPONS: boolean = (true|false)/
  const shipped = (await readFile('assets/scripts/game/rogue_cards.ts', 'utf8')).match(flagRe)
  assert.ok(shipped, 'flag constant found')
  const shippedOn = shipped[1] === 'true'
  assert.equal(ROGUE_TICKETS_ON_WEAPONS, shippedOn)
  const flipped = await build({
    stdin: { contents: `export * from './assets/scripts/game/rogue_cards.ts'`, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    plugins: [{
      name: 'flip-tickets-on-weapons',
      setup(pb) {
        pb.onLoad({ filter: /rogue_cards\.ts$/ }, async args => ({
          contents: (await readFile(args.path, 'utf8')).replace(flagRe, `export const ROGUE_TICKETS_ON_WEAPONS: boolean = ${!shippedOn}`),
          loader: 'ts',
        }))
      },
    }],
  })
  const flippedMod = await import('data:text/javascript;base64,' + Buffer.from(flipped.outputFiles[0].contents).toString('base64'))
  assert.equal(flippedMod.ROGUE_TICKETS_ON_WEAPONS, !shippedOn)
  assert.equal(rogueTicketUsable('weapon_up', false), false)
  assert.equal(rogueTicketUsable('weapon_evo', false), false)
  assert.equal(rogueTicketUsable('base', false), true)
  assert.equal(rogueTicketUsable('weapon_evo', true), true)

  for (const [M, onWeapons] of [[mod, shippedOn], [flippedMod, !shippedOn]]) {
    const tag = `ticketsOnWeapons=${onWeapons}`
    const t = new M.RogueBuild()
    t.unlockFireWeapon()
    assert.equal(t.findUpgrade('w:RW_INCIN', 1).ticketOk, onWeapons, tag)
    for (const key of ['b:RB_SPRINT', 's:RS_HASTE', 'i:RI_POWER']) assert.equal(t.findUpgrade(key, ROGUE_INF_FLOOR).ticketOk, true, `${tag} ${key}`)
    // Weapon level with a ticket and no coins
    t.freeTickets = 2
    const w0 = t.buyUpgrade('w:RW_INCIN', 1, 0)
    if (onWeapons) {
      assert.deepEqual([w0.ok, w0.free, w0.cost, t.freeTickets, t.weaponLvOf('RW_INCIN')], [true, true, 0, 1, 2], tag)
    } else {
      assert.deepEqual([w0.ok, w0.free, w0.cost, t.freeTickets, t.weaponLvOf('RW_INCIN')], [false, false, 150, 2, 1], `${tag}: weapons always cost coins`)
      const w1 = t.buyUpgrade('w:RW_INCIN', 1, 150)
      assert.deepEqual([w1.ok, w1.free, w1.cost, t.freeTickets, t.weaponLvOf('RW_INCIN')], [true, false, 150, 2, 2], `${tag}: coins spent, tickets kept`)
      t.freeTickets = 1
    }
    // Attributes, skills and infinite cards take the ticket first in both modes
    const a = t.buyUpgrade('b:RB_SPRINT', 1, 1e9)
    assert.deepEqual([a.ok, a.free, a.cost, t.freeTickets], [true, true, 0, 0], tag)
    t.freeTickets = 1
    const inf = t.buyUpgrade('i:RI_POWER', ROGUE_INF_FLOOR, 0)
    assert.deepEqual([inf.ok, inf.free, t.freeTickets], [true, true, 0], tag)
    // Evolution with a ticket and no coins
    t.weapons.RW_INCIN.lv = ROGUE_MAX_LV
    t.skills.RS_DUAL = 1
    t.freeTickets = 1
    assert.equal(t.findUpgrade('w:RW_INCIN', 1).ticketOk, onWeapons, tag)
    const e = t.buyUpgrade('w:RW_INCIN', 1, 0)
    assert.deepEqual([e.ok, e.free, e.cost, t.weaponEvoOf('RW_INCIN'), t.freeTickets], onWeapons ? [true, true, 0, true, 0] : [false, false, 1140, false, 1], tag)
    // Only weapons left to buy: a ticket counts for affordability only when it can pay for a weapon
    const w = new M.RogueBuild()
    w.unlockFireWeapon()
    for (const d of M.ROGUE_BASES) w.bases[d.id] = ROGUE_MAX_LV
    for (const d of M.ROGUE_SKILLS) w.skills[d.id] = ROGUE_MAX_LV
    w.freeTickets = 1
    assert.equal(w.cheapestUpgradePrice(1), 120, `${tag}: 150 × 点石成金 Lv6`)
    assert.equal(w.canUseTicket(1), onWeapons, tag)
    assert.equal(w.hasAffordableUpgrade(1, 0), onWeapons, tag)
    assert.equal(w.hasAffordableUpgrade(1, 119), onWeapons, tag)
    assert.equal(w.hasAffordableUpgrade(1, 120), true, tag)
  }
}

// 6e. Saves from the old global-counter pricing load with upgradesBought intact; prices come from item levels
{
  const oldSnap = {
    weaponId: 'RW_LASER', weaponLv: 3, weaponEvo: false,
    weapons: { RW_INCIN: { lv: 6, evo: false }, RW_LASER: { lv: 3, evo: false } }, weaponOrder: ['RW_INCIN', 'RW_LASER'],
    skills: { RS_HASTE: 2, RS_DUAL: 1 }, bases: { RB_MIDAS: 3, RB_SPRINT: 1 }, inf: { RI_POWER: 2 },
    fireTier: 4, pendingWeapons: [], pendingUntil: {}, godDry: 1, godFloor: 0, upgradesBought: 37, freeTickets: 0, adFreeFloor: 17,
  }
  const old = RogueBuild.fromSnapshot(JSON.parse(JSON.stringify(oldSnap)))
  assert.equal(old.upgradesBought, 37)
  assert.equal(RogueBuild.fromSnapshot(JSON.parse(JSON.stringify(old.snapshot()))).upgradesBought, 37, 'still saved')
  const prices = keys => keys.map(k => old.findUpgrade(k, 17).price)
  const keys = ['w:RW_INCIN', 'w:RW_LASER', 's:RS_HASTE', 'b:RB_SPRINT', 'b:RB_MIDAS', 'i:RI_POWER']
  assert.deepEqual(prices(keys), [1025, 305, 65, 40, 295, 810], 'levels × 点石成金 Lv3 discount')
  const fresh = RogueBuild.fromSnapshot({ ...JSON.parse(JSON.stringify(oldSnap)), upgradesBought: 0 })
  assert.deepEqual(keys.map(k => fresh.findUpgrade(k, 17).price), prices(keys), 'the old counter has no effect on prices')
  const bought = old.buyUpgrade('w:RW_LASER', 17, 305)
  assert.deepEqual([bought.ok, bought.cost, old.upgradesBought], [true, 305, 38])
}

// 6f. Price table (compare by eye with the Lua port's tests/rogue_cards_test.lua output)
{
  const rows = []
  for (const [label, mul] of [['x1.0', 1], ['x0.9', 0.9], ['x0.8', 0.8]]) {
    const d = p => rogueDiscountedPrice(p, mul)
    rows.push(`weapon   ${label}: ${[1, 2, 3, 4, 5].map(lv => d(rogueWeaponUpgradePrice(lv))).join(' ')} | evo ${d(ROGUE_EVO_PRICE)}`)
    for (const [name, rarity, id] of [['rare    ', 'rare'], ['epic    ', 'epic'], ['legend  ', 'legend'], ['点石成金', 'legend', ROGUE_MIDAS_ID]]) {
      rows.push(`${name} ${label}: ${[0, 1, 2, 3, 4, 5].map(lv => d(rogueAttrUpgradePrice(rarity, lv, id))).join(' ')}`)
    }
    rows.push(`无限突破 ${label}: ${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(lv => d(rogueInfUpgradePrice(lv))).join(' ')}`)
  }
  // In game 点石成金 discounts its own later levels
  const self = new RogueBuild()
  const own = []
  for (let lv = 0; lv < ROGUE_MAX_LV; lv++) {
    self.bases.RB_MIDAS = lv
    own.push(self.findUpgrade('b:RB_MIDAS', 1).price)
  }
  rows.push(`点石成金 in game: ${own.join(' ')}`)
  console.log(rows.map(r => `[rogue price] ${r}`).join('\n'))
}

// 7. Floor clear carries coins, Boss floors give a free upgrade, everything round-trips the save
{
  const rr = new RogueTowerRun(20261210)
  rr.build.advanceFireTier()
  rr.build.pendingWeapons.push('RW_THUNDER')
  rr.build.pendingUntil.RW_THUNDER = Date.now() + 60000
  rr.build.godDry = 2
  rr.build.upgradesBought = 4
  rr.build.adFreeFloor = 1
  assert.deepEqual(rr.onFloorClear(60, 123), { bossReward: false })
  assert.equal(rr.floor, 2)
  assert.equal(rr.coins, 123)
  assert.equal(rr.build.freeTickets, 0)
  rr.floor = 5
  assert.deepEqual(rr.onFloorClear(88, 10), { bossReward: true })
  assert.equal(rr.floor, 6)
  assert.equal(rr.clearedFloors, 5)
  assert.equal(rr.build.freeTickets, 1, 'Boss floor → one free upgrade')
  assert.equal(rr.pendingDraft, undefined, 'no 3-choice any more')
  const back = RogueTowerRun.fromSnapshot(JSON.parse(JSON.stringify(rr.snapshot())))
  assert.deepEqual(back.build.snapshot(), rr.build.snapshot())
  assert.equal(back.coins, 10)
  // A tampered save cannot own the fire weapon as "pending" or duplicate entries
  const snap = rr.snapshot()
  snap.build.pendingWeapons = ['RW_INCIN', 'RW_THUNDER', 'RW_THUNDER', 'RW_NOPE']
  assert.deepEqual(RogueTowerRun.fromSnapshot(snap).build.pendingWeapons, ['RW_THUNDER'])

  const prof = new ProfileStore({ getItem: () => null, setItem() {} })
  assert.equal(prof.recordRogueFloor(5), true)
  assert.equal(prof.data.counters.rogueBestFloor, 5)
  assert.equal(prof.recordRogueFloor(3), false)
  assert.equal(prof.data.counters.rogueBestFloor, 5)
}

// 8. ≤1.0.14 saves: drafted weapons stay, charge levels and an open 3-choice become free upgrades
{
  assert.equal(ROGUE_REVIVE_LIMIT, 5)
  assert.equal(ROGUE_REVIVE_SEC, 60)
  const old = {
    seed: 9, floor: 4, clearedFloors: 3, totalMs: 1000, coins: 77, reviveUsed: false, revivesUsed: 2, doubleUsed: false, draftSeq: 9,
    build: { weaponId: 'RW_LASER', weaponLv: 3, weaponEvo: false, weapons: { RW_LASER: { lv: 3, evo: false }, RW_PLASMA: { lv: 1, evo: false } }, weaponOrder: ['RW_LASER', 'RW_PLASMA'], skills: { RS_FUSION: 2 }, bases: { RB_SPRINT: 1 }, inf: {}, chargeLv: 5 },
    pendingDraft: { phase: 'floor_clear', floor: 4, drawsLeft: 1, picksRemaining: 1, isBossReward: false, options: [], rerollsUsed: 1, doubleUsedThisDraft: false },
    adRewards: { grantedAdIds: ['x'] }, stage: null,
  }
  const rr = RogueTowerRun.fromSnapshot(JSON.parse(JSON.stringify(old)))
  assert.deepEqual(rr.build.weaponIds(), ['RW_LASER', 'RW_PLASMA'])
  assert.equal(rr.build.weaponId, 'RW_LASER')
  assert.equal(rr.build.weaponLvOf('RW_LASER'), 3)
  assert.equal(rr.build.skillLv('RS_FUSION'), 2)
  assert.equal(rr.build.freeTickets, 4 + 1, 'charge Lv5 → 4 free upgrades, open 3-choice → 1 more')
  assert.equal(rr.build.fireTier, 3, 'weapons already drafted: only the fire god weapon step is left')
  assert.equal(rr.build.usesStarterTool(), false)
  assert.equal(rr.coins, 77)
  assert.equal(rr.revivesLeft(), 3)
  assert.equal(rr.snapshot().pendingDraft, undefined)
  // Saving once makes the migration permanent (no double grant on the next load)
  const again = RogueTowerRun.fromSnapshot(JSON.parse(JSON.stringify(rr.snapshot())))
  assert.equal(again.build.freeTickets, 5)
  // Fire weapon already drafted → supply complete; brand-new pre-1.0.15 opening → 火柴起步
  assert.equal(RogueBuild.fromSnapshot({ weaponId: 'RW_INCIN', weaponLv: 2, skills: {}, bases: {}, inf: {} }).fireTier, 4)
  const empty = RogueTowerRun.fromSnapshot({ seed: 3, floor: 1, build: { weaponId: null, weaponLv: 0, weaponEvo: false, skills: {}, bases: {}, inf: {}, chargeLv: 2 }, pendingDraft: { phase: 'opening_weapon', options: [] } })
  assert.equal(empty.build.fireTier, 1)
  assert.equal(empty.build.freeTickets, 2)
  assert.equal(empty.build.usesStarterTool(), true)
  assert.ok(legacyChargeSpent(5) > legacyChargeSpent(4))
  // In-floor old save: the newer build inside the stage snapshot wins
  const rr2 = new RogueTowerRun(77)
  rr2.build.advanceFireTier()
  const spec = rr2.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 3, ranked: true, rogueSpec: spec, rogueBuild: rr2.build })
  rr2.build.bases.RB_TIME = 2
  const full = rr2.snapshot(s.snapshot())
  full.build.bases = {}
  assert.equal(RogueTowerRun.fromSnapshot(JSON.parse(JSON.stringify(full))).build.baseLv('RB_TIME'), 2)
}

// 10. In-floor: the floor shares the tower build — panel upgrades and switching apply at once
{
  const rr = new RogueTowerRun(31)
  rr.build.fireTier = 3
  rr.build.advanceFireTier()
  addWeapon(rr.build, 'RW_LASER')
  const spec = rr.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 3, ranked: true, rogueSpec: spec, rogueBuild: rr.build })
  assert.equal(s.toolDef().id, 'RW_INCIN')
  const rate0 = s.toolDef().rateUPerSec
  assert.equal(rr.build.buyUpgrade('w:RW_INCIN', 1, 1e9).ok, true)
  assert.ok(s.toolDef().rateUPerSec > rate0, 'panel upgrade raises the held weapon power mid-floor')
  rr.build.buyUpgrade('b:RB_SPRINT', 1, 1e9)
  s.applyPerks()
  assert.ok(s.player.speedMul > 1)
  s.rogue.weaponCd = 0.8
  assert.equal(s.switchRogueWeapon('RW_LASER'), true)
  assert.equal(s.toolDef().id, 'RW_LASER')
  assert.ok(s.tools.switchTimer > 0)
  assert.equal(s.rogue.weaponCd, 0.8, 'weapon switch keeps the remaining cooldown')
  assert.equal(s.switchRogueWeapon('RW_NOT_OWNED'), false)
  const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(s.snapshot())))
  assert.equal(restored.toolDef().id, 'RW_LASER', 'held weapon survives save/restore')
  assert.equal(restored.rogue.build.weaponLvOf('RW_INCIN'), 2)
  assert.equal(restored.rogue.build.upgradesBought, rr.build.upgradesBought)
  // Rollback helper keeps the shared object
  const before = RogueBuild.fromSnapshot(rr.build.snapshot())
  rr.build.claimAdFreeUpgrade(1)
  rr.build.assign(before)
  assert.equal(rr.build.freeTickets, 0)
  assert.equal(s.rogue.build, rr.build)
}

// 11. Floor-1 tips point at the「升级」panel (never the main-mode shop); needle tips win
{
  const rr = new RogueTowerRun(808)
  const spec = rr.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 4, ranked: true, rogueSpec: spec, rogueBuild: rr.build })
  if (s.tutorial) {
    s.stats.removedTicks = 1
    s.eco.balance = 0
    const tip = s.tutorial.update(true) || ''
    assert.ok(!/商店|充能/.test(tip), 'no shop / charge-bar hint in the tower')
    assert.match(tip, /升级/)
    assert.match(tip, /看 1 次视频.*喷火神器/)
    s.needle.state = 'exposed'
    assert.ok(!/喷火神器/.test(s.tutorial.update(true) || ''), 'exposed needle tip wins')
    s.needle.state = 'buried'
    s.playTime = 10
    s.tutorial.update(true)
    s.eco.balance = 60
    assert.match(s.tutorial.update(true) || '', /金币够升级/)
    rr.build.upgradesBought = 1
    assert.ok(!/金币够升级/.test(s.tutorial.update(true) || ''), 'tip hides after the first upgrade')
  }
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
  assert.equal(f5.level.tip, '第 5 层 Boss 关！破除障碍找回金针，过关送 1 次免费升级！', 'boss tip names the real reward')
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

// After a switch, all six weapons resume their firing behavior once the delay expires.
for (const w of ROGUE_WEAPONS) {
  const b = new RogueBuild()
  b.weaponId = w.id === 'RW_INCIN' ? 'RW_VACUUM' : 'RW_INCIN'
  addWeapon(b, w.id)
  const spec = rogueFloorSpec(1, 31)
  const s = new GameSession({ levelId: spec.level.id, seed: 3, ranked: true, rogueSpec: spec, rogueBuild: b })
  assert.equal(s.switchRogueWeapon(w.id), true)
  const input = mkInput({ fireHeld: true })
  for (let i = 0; i < 6; i++) s.frame(1 / 60, input)
  assert.ok(s.tools.switchTimer > 0, w.id)
  assert.equal(s.tools.firing, false, w.id)
  assert.equal(s.rogue.weaponCd, 0, w.id)
  for (let i = 0; i < 12; i++) s.frame(1 / 60, input)
  assert.equal(s.tools.switchTimer, 0, w.id)
  if (w.kind === 'fire' || w.kind === 'wind' || w.kind === 'laser') {
    assert.equal(s.tools.firing, true, w.id)
    if (w.kind === 'laser') assert.ok(s.rogue.activeBeam)
  } else {
    const effect = w.kind === 'plasma' ? 'PlasmaFired' : w.kind === 'thunder' ? 'ThunderArc' : 'Swing'
    assert.ok(s.popEvents().some(e => e.type === effect), w.id)
  }
}

// The live projectile keeps its firing weapon's fuse, blast and evolution after switching.
{
  const spec = rogueFloorSpec(4, 31)
  const b = new RogueBuild()
  b.weaponId = 'RW_PLASMA'
  addWeapon(b, 'RW_VACUUM')
  const s = new GameSession({ levelId: spec.level.id, seed: 31, rogueSpec: spec, rogueBuild: b })
  let oldCadence = Infinity, oldBlast = 0, oldRange = 0, oldWind = 0
  for (let lv = 1; lv <= 6; lv++) {
    b.switchWeapon('RW_PLASMA'); b.weaponLv = lv
    const plasma = s.toolDef()
    assert.ok(plasma.cadence < oldCadence && plasma.radiusM > oldBlast)
    oldCadence = plasma.cadence; oldBlast = plasma.radiusM
    b.switchWeapon('RW_VACUUM'); b.weaponLv = lv
    const wind = s.toolDef()
    assert.ok(wind.rangeM > oldRange && wind.radiusM > oldWind)
    oldRange = wind.rangeM; oldWind = wind.radiusM
    if (lv === 1) assert.deepEqual([oldCadence, oldBlast, oldRange, oldWind], [1.45, 1.65, 7, 1.45])
  }
  const round2 = v => Math.round(v * 100) / 100
  assert.deepEqual([oldCadence, oldBlast, oldRange, oldWind].map(round2), [0.84, 2.57, 10.85, 2.90])
  b.switchWeapon('RW_PLASMA'); b.weaponEvo = true
  s.frame(0.05, mkInput({fireHeld: true, firePressed: true}))
  assert.equal(s.plasmaOrbs.length, 1)
  s.switchRogueWeapon('RW_VACUUM')
  for (let i = 0; i < 40 && s.plasmaOrbs[0]?.phase !== 'arming'; i++) s.frame(0.05, mkInput())
  assert.equal(s.plasmaOrbs[0].phase, 'arming')
  assert.equal(s.plasmaOrbs[0].armDuration, 0.35)
  const blasts = []
  const clear = s.clear.bind(s)
  s.clear = (...args) => { if (args[6] === 'blast') blasts.push(args[4]); return clear(...args) }
  for (let i = 0; i < 10 && s.plasmaOrbs.length; i++) s.frame(0.05, mkInput())
  assert.deepEqual(blasts, [840, 960, 660, 65, 65])
  assert.equal(s.rogue.plasmaFields.length, 1)
  assert.equal(s.rogue.delayedBlasts.length, 2)
  const classic = new GameSession({ levelId: 'barn_main', seed: 31 })
  const standard = []
  classic.clear = (...args) => { standard.push(args[4]); return { removed: 0, reach: 0 } }
  classic.detonatePlasmaOrb(0, 1, 0, 2.35)
  assert.deepEqual(standard, [140, 160, 110], 'classic mecha retains its original bonus shot')
}

console.log('PASS 无尽海草塔 (Rogue Tower): 火柴起步 + 一次视频直领喷火神器, 宝箱神装 (pity, video unlock), 升级面板 (per-item prices, free tickets on/off weapons, evolution), legacy migration, 6 weapons, floors & persistence')
