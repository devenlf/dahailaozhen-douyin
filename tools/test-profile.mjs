import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'esbuild'

// Local "my records" + title wall: title table, unlock rules, records, legacy import, storage and run tracking.
const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/game/config'
      export * from './assets/scripts/game/session'
      export * from './assets/scripts/game/profile'
    `,
    resolveDir: resolve('.'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const {
  GameSession, HAY_CFG, LOGIC_HZ,
  TITLE_DEFS, TITLE_BY_ID, TITLE_CATEGORIES, RECORD_MODES, SPEED_TARGETS, PROFILE_KEY,
  ProfileStore, RunTracker, emptyProfile, formatStraws,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const memStorage = () => {
  const m = new Map()
  return {
    map: m,
    writes: 0,
    fail: false,
    getItem(k) { return m.has(k) ? m.get(k) : null },
    setItem(k, v) { this.writes++; if (this.fail) throw new Error('QuotaExceededError'); m.set(k, String(v)) },
  }
}
const clear = (store, over = {}) => store.recordClear({
  mode: 'barn_main', runId: 'r' + Math.random(), ms: 50 * 60 * 1000, at: 1_800_000_000_000, hour: 14,
  needle: true, clearedPct: 80, ...over,
})

// 1. Title table: 70 unique titles, rarity mix as designed, every category used.
{
  assert.equal(TITLE_DEFS.length, 70)
  assert.equal(new Set(TITLE_DEFS.map(t => t.id)).size, 70, 'unique ids')
  assert.equal(new Set(TITLE_DEFS.map(t => t.name)).size, 70, 'unique names')
  const by = r => TITLE_DEFS.filter(t => t.rarity === r).length
  assert.deepEqual([by('common'), by('rare'), by('epic'), by('legend')], [16, 24, 21, 9])
  assert.equal(TITLE_DEFS.filter(t => t.hidden).length, 4)
  for (const c of TITLE_CATEGORIES) assert.ok(TITLE_DEFS.some(t => t.cat === c.id), `category ${c.id} used`)
  for (const t of TITLE_DEFS) {
    assert.ok(t.desc && t.name, t.id)
    if (t.hidden) assert.ok(t.hint, `${t.id} hidden title needs a hint`)
  }
  assert.equal(RECORD_MODES.length, 14)
  // Nothing unlocks on a fresh profile.
  const s = new ProfileStore(memStorage())
  assert.deepEqual(s.checkTitles(), [])
  for (const t of TITLE_DEFS) {
    const [cur, max] = s.titleProgress(t)
    assert.ok(cur < max, `${t.id} must start locked`)
  }
}

// 2. Every title is reachable: a maxed-out profile unlocks all 70 (meta titles included).
{
  const s = new ProfileStore(memStorage())
  const d = s.data
  Object.assign(d.counters, {
    needles: 300, hay: 1e11, fireHay: 1e10, animalHay: 1e9, playSec: 1e5, coins: 1e6, crates: 300,
    animals: 500, charges: 100, stampedes: 10, monsterInterrupts: 10,
    buffs: { B01: 1, B02: 10, B03: 1, B04: 1, B05: 10, B06: 10, B07: 30 },
  })
  for (const f of ['quick_return', 'full_clear', 'first_fire', 'own_T03', 'own_T04', 'own_T05', 'own_F01', 'own_J02', 'tree_max',
    'fired_A01', 'fired_A02', 'fired_A03', 'own_A08', 'siege_all', 'disaster_perfect', 'monster_stopped', 'endless_norevive',
    'run_coins_1000', 'eye50', 'eye20', 'clutch', 'night', 'dawn']) d.flags[f] = true
  for (const m of RECORD_MODES) d.best[m.id] = { clears: 1, bestMs: 60_000, lastAt: 1 }
  d.best.endless.bestStages = 7
  for (const m of RECORD_MODES) d.best[m.id].bestNoAidMs = 60_000
  for (let i = 0; i < 30; i++) d.days.push(`2026-11-${String(i + 1).padStart(2, '0')}`)
  const got = s.checkTitles()
  assert.equal(got.length, 70, `all titles reachable, got ${got.length}`)
  assert.ok(got.includes('X08') && got.includes('X09'))
}

// 3. Records: first clear, personal bests, de-duplication, recent list and one-shot flags.
{
  const s = new ProfileStore(memStorage())
  let out = clear(s, { runId: 'a', ms: 50 * 60 * 1000 })
  assert.ok(out.recorded && out.pb && out.prevBestMs === null)
  assert.equal(s.data.counters.needles, 1)
  assert.ok(out.titles.includes('N01'), '初次捞针 on the first needle')
  assert.equal(clear(s, { runId: 'a', ms: 1000 }).recorded, false, 'same run (reopened cleared save) counts once')
  out = clear(s, { runId: 'aid', ms: 20 * 60 * 1000, aided: true })
  assert.ok(out.pb, 'aided runs still count as personal bests on the records page')
  assert.ok(!s.isUnlocked('V02') && !s.isUnlocked('V03'), 'speed titles ignore runs that used 金币支援')
  out = clear(s, { runId: 'b', ms: 40 * 60 * 1000 })
  assert.ok(out.titles.includes('V02'), '谷仓快手 under 45 minutes without 金币支援')
  assert.ok(!s.isUnlocked('V03'))
  out = clear(s, { runId: 'c', ms: 44 * 60 * 1000 })
  assert.ok(out.recorded && !out.pb)
  assert.equal(s.data.best.barn_main.clears, 4)
  assert.equal(s.data.best.barn_main.bestMs, 20 * 60 * 1000)
  assert.equal(s.data.best.barn_main.bestNoAidMs, 40 * 60 * 1000)
  assert.equal(s.data.recent[0].ms, 44 * 60 * 1000, 'newest first')
  assert.ok(clear(s, { runId: 'fast', ms: 29 * 60 * 1000 }).titles.includes('V03'), '闪电捞针 under 30 minutes')
  for (let i = 0; i < 25; i++) clear(s, { runId: 'many' + i })
  assert.equal(s.data.recent.length, 20, 'recent list capped')
  assert.ok(s.isUnlocked('N02'), '10 needles')

  const f = new ProfileStore(memStorage())
  out = clear(f, { runId: 'n', hour: 3, quickReturnSec: 8, clearedPct: 100 })
  for (const id of ['X04', 'V07', 'H06']) assert.ok(out.titles.includes(id), id)
  assert.ok(!f.isUnlocked('X05'))
  assert.ok(clear(f, { runId: 'd', hour: 6 }).titles.includes('X05'))
  assert.equal(clear(f, { runId: 'e', mode: 'barn_test', clearedPct: 100, ms: (SPEED_TARGETS.tutorial - 1) * 1000 }).titles.includes('V01'), true)
  const g = new ProfileStore(memStorage())
  clear(g, { runId: 'escape', mode: 'escape_field', clearedPct: 100 })
  assert.ok(!g.data.flags.full_clear, '寸草不生 only counts in the barn/farm/monster fields')
  out = clear(g, { runId: 'siege', mode: 'siege_boom', intercepted: 15 })
  assert.ok(out.titles.includes('M04') && out.titles.includes('M05') && out.titles.includes('M03'))
  assert.equal(g.data.best.siege_boom.maxIntercept, 15)
  out = clear(g, { runId: 'dis', mode: 'disaster_v1', failures: 0 })
  assert.ok(out.titles.includes('M07') && out.titles.includes('M06'))
  assert.equal(g.data.recent[0].detail, '零失误')
}

// 4. Endless: furthest stage, full clears, no-revive flag, ranked-only and once per run+stage.
{
  const s = new ProfileStore(memStorage())
  assert.equal(s.recordEndless('e1', 3, 400_000, false, false).recorded, false, 'practice runs are not records')
  let out = s.recordEndless('e1', 3, 400_000, false, true)
  assert.ok(out.recorded && out.pb && out.titles.includes('M11'))
  assert.equal(s.recordEndless('e1', 3, 400_000, false, true).recorded, false)
  out = s.recordEndless('e2', 7, 24 * 60 * 1000, false, true)
  for (const id of ['M12', 'M13', 'V08']) assert.ok(out.titles.includes(id), id)
  assert.equal(s.data.best.endless.clears, 1)
  assert.equal(s.data.best.endless.bestStages, 7)
  const r = new ProfileStore(memStorage())
  r.recordEndless('e3', 7, 30 * 60 * 1000, true, true)
  assert.ok(r.isUnlocked('M12') && !r.isUnlocked('M13') && !r.isUnlocked('V08'), 'revived/slow full clears')

  // Invalid ms or stage counts are rejected BEFORE rememberRun without mutating best/titles/recent/dedupe.
  const g = new ProfileStore(null)
  const ok5 = g.recordEndless('a', 5, 600_000, false, true, 1_800_000_000_000)
  assert.equal(ok5.recorded, true)
  const snapBefore = JSON.stringify(g.data)
  const verBefore = g.version
  for (const [st, ms] of [
    [7, 0], [7, -100], [7, Number.NaN], [7, Number.POSITIVE_INFINITY], [7, Number.NEGATIVE_INFINITY],
    [0, 100_000], [-1, 100_000], [8, 100_000], [5.5, 100_000], [Number.NaN, 100_000], [Number.POSITIVE_INFINITY, 100_000],
  ]) {
    const bad = g.recordEndless('c', st, ms, false, true, 1_800_000_001_000)
    assert.equal(bad.recorded, false, `must reject stages=${st}, ms=${ms}`)
    assert.deepEqual(bad.titles, [])
    assert.equal(JSON.stringify(g.data), snapBefore, `must not mutate state for stages=${st}, ms=${ms}`)
    assert.equal(g.version, verBefore)
  }
  const retry = g.recordEndless('c', 7, 700_000, false, true, 1_800_000_002_000)
  assert.equal(retry.recorded, true, 'same runId c must still succeed after invalid attempt was rejected')
  assert.equal(retry.pb, true)
  assert.equal(g.data.best.endless.clears, 1)
  assert.equal(g.data.best.endless.bestStages, 7)
  assert.equal(g.data.best.endless.bestStageMs, 700_000)
  assert.equal(g.data.best.endless.bestMs, 700_000)
  assert.equal(g.recordEndless('c', 7, 700_000, false, true).recorded, false, 'dedupe still blocks valid repeat')
}

// 5. One-time import of the old local leaderboard and cleared saves.
{
  const s = new ProfileStore(memStorage())
  const legacy = {
    classic: [{ ms: 25 * 60 * 1000 }, { ms: 41 * 60 * 1000 }],
    endless: [{ stages: 7, ms: 26 * 60 * 1000 }, { stages: 4, ms: 9e5 }],
    siege_classic: [],
    siege_boom: [{ ms: 7e5 }],
  }
  const saves = {
    barn_test: { runId: 'barn_test-1', state: 'result', needle: { state: 'placed' }, stats: { success: { playTime: 150 } } },
    barn_boom: { runId: 'barn_boom-1', state: 'result', needle: { state: 'placed' }, chestBonus: { count: 2 }, stats: { success: { playTime: 100 } } },
    farm_main: { runId: 'farm_main-1', state: 'playing', needle: { state: 'buried' }, stats: { success: null } },
  }
  const got = s.migrate(legacy, saves)
  assert.equal(s.data.best.barn_main.clears, 2)
  assert.equal(s.data.best.barn_main.bestMs, 25 * 60 * 1000)
  assert.equal(s.data.best.barn_main.bestNoAidMs, undefined, 'old leaderboard rows cannot prove a run without 金币支援')
  assert.equal(s.data.best.barn_boom.bestMs, 100_000)
  assert.equal(s.data.best.barn_boom.bestNoAidMs, undefined, 'save shows 金币支援 was used')
  assert.equal(s.data.best.endless.bestStages, 7)
  assert.equal(s.data.best.endless.clears, 1)
  assert.equal(s.data.best.barn_test.bestMs, 150_000)
  assert.equal(s.data.best.farm_main, undefined, 'unfinished saves are not records')
  assert.equal(s.data.counters.needles, 2 + 1 + 7 + 4 + 1 + 1)
  for (const id of ['N01', 'N02', 'N06', 'V01', 'M03', 'M05', 'M11', 'M12']) assert.ok(got.includes(id), id)
  assert.ok(!got.includes('V02') && !got.includes('V03') && !got.includes('V04'), 'no speed titles without proof of an unaided run')
  assert.ok(!got.includes('M13'), 'old records cannot prove a no-revive run')
  assert.deepEqual(s.migrate(legacy, saves), [], 'import runs only once')
  assert.equal(s.recordClear({ mode: 'barn_test', runId: 'barn_test-1', ms: 1, at: 1, hour: 12, needle: true, clearedPct: 1 }).recorded, false,
    'reopening an imported cleared save does not count it again')
}

// 6. Storage: round trip, corrupted data, normalization, equip and seen state.
{
  const st = memStorage()
  const s = new ProfileStore(st)
  clear(s, { runId: 'x' })
  assert.ok(s.dirty)
  assert.equal(s.equip('N05'), false, 'cannot equip a locked title')
  assert.equal(s.equip('N01'), true)
  assert.equal(s.equippedTitle().name, '初次捞针')
  assert.equal(s.unseenCount(), 1)
  s.markSeen()
  assert.equal(s.unseenCount(), 0)
  s.markDay(new Date(2026, 11, 6, 10))
  s.markDay(new Date(2026, 11, 6, 23))
  s.markDay(new Date(2026, 11, 7, 1))
  assert.equal(s.data.days.length, 2, 'one entry per calendar day')
  assert.ok(s.save() && !s.dirty)
  const again = new ProfileStore(st)
  assert.deepEqual(again.data, s.data)
  st.map.set(PROFILE_KEY, '{not json')
  assert.deepEqual(new ProfileStore(st).data, emptyProfile())
  st.map.set(PROFILE_KEY, JSON.stringify({ titles: { N01: { at: 5, seen: false }, BOGUS: { at: 1 } }, equipped: 'BOGUS', counters: { hay: -5, needles: 'x' } }))
  const n = new ProfileStore(st)
  assert.deepEqual(Object.keys(n.data.titles), ['N01'])
  assert.equal(n.data.equipped, null)
  assert.equal(n.data.counters.hay, 0)
  assert.equal(n.data.counters.needles, 0)
  st.fail = true
  assert.equal(s.save(), false, 'failed writes report false and keep the profile dirty')
  assert.equal(formatStraws(12_345_678), '1234 万')
  assert.equal(formatStraws(3.2e9), '32 亿')
}

// 7. Run tracking against a real session: counts only growth, survives restore, ignores paid grants.
{
  const s = new ProfileStore(memStorage())
  const tr = new RunTracker(s)
  const run = new GameSession({ levelId: 'barn_main', seed: 7 })
  assert.deepEqual(tr.tick(run), [])
  run.stats.removedTicks += 20000
  run.stats.fireTicks += 400
  run.stats.animalTicks += 100
  run.stats.cratesOpened += 2
  run.stats.animalsFired += 3
  run.eco.credit(1500)
  run.playTime += 12
  const t1 = tr.tick(run)
  const per = HAY_CFG.strawPerTick
  assert.equal(s.data.counters.hay, 20000 * per)
  assert.equal(s.data.counters.fireHay, 400 * per)
  assert.equal(s.data.counters.animalHay, 100 * per)
  assert.equal(s.data.counters.crates, 2)
  assert.equal(s.data.counters.animals, 3)
  assert.equal(s.data.counters.coins, 1500)
  assert.ok(Math.abs(s.data.counters.playSec - 12) < 1e-9)
  for (const id of ['F01', 'G01', 'H01']) assert.ok(t1.includes(id), id)
  assert.deepEqual(tr.tick(run), [], 'no change -> nothing new')
  assert.equal(s.data.counters.hay, 20000 * per, "no double count")

  // A restored copy of the same run has the same stats: baseline resets, nothing is added again.
  const restored = GameSession.fromSnapshot(JSON.parse(JSON.stringify(run.snapshot())))
  tr.tick(restored)
  assert.equal(s.data.counters.hay, 20000 * per)
  assert.equal(s.data.counters.coins, 1500)

  // Skills earned in play count; the paid 超载蓝焰 trial grant of the incinerator does not.
  restored.eco.grant('T03')
  assert.ok(tr.tick(restored).includes('F02'))
  assert.ok(restored.activateMechaTrial(60))
  tr.tick(restored)
  assert.ok(!s.data.flags.own_T05, 'paid trial incinerator is not 焚烧大师')
  restored.eco.unlockAll()
  tr.tick(restored)
  assert.ok(s.data.flags.tree_max, 'every skill maxed in a classic level')
  const boom = new GameSession({ levelId: 'barn_boom', seed: 7 })
  const s2 = new ProfileStore(memStorage())
  const tr2 = new RunTracker(s2)
  tr2.tick(boom)
  boom.eco.unlockAll()
  tr2.tick(boom)
  assert.ok(!s2.data.flags.tree_max, 'boom mode hands out skills; it does not count for 十八般武艺')

  // Events: bubbles, cannon, charge, monster and lucky / clutch needle picks.
  for (let i = 0; i < 10; i++) tr.onEvents(restored, [{ type: 'BuffPicked', id: 'B02' }])
  tr.onEvents(restored, [
    { type: 'CannonFired', count: 6, stampede: true, best: 'A01' },
    { type: 'CannonFired', count: 6, stampede: true, best: 'A02', item: true },
    { type: 'ChargeStart' }, { type: 'MonsterInterrupted' }, { type: 'MonsterStopped' },
  ])
  assert.equal(s.data.counters.buffs.B02, 10)
  assert.equal(s.data.counters.stampedes, 1, 'duck-parade items are not 兽群奔袭')
  assert.ok(s.data.flags.fired_A01 && !s.data.flags.fired_A02)
  assert.equal(s.data.counters.charges, 1)
  assert.equal(tr.interrupts, 1)
  assert.ok(s.data.flags.monster_stopped)
  assert.ok(restored.clearedPercent() < 20)
  tr.onEvents(restored, [{ type: 'NeedleStateChanged', to: 'picked' }])
  assert.ok(s.data.flags.eye50 && s.data.flags.eye20)
  const newTitles = tr.tick(restored)
  for (const id of ['B03', 'A01', 'M10', 'X01', 'X02']) assert.ok(newTitles.includes(id), id)
  assert.ok(s.isUnlocked('F09') && !newTitles.includes('F09'), '十八般武艺 unlocked once, on the earlier tick')

  const tut = new ProfileStore(memStorage())
  const trT = new RunTracker(tut)
  const tutRun = new GameSession({ levelId: 'barn_test', seed: 7 })
  trT.onEvents(tutRun, [{ type: 'NeedleStateChanged', to: 'picked' }])
  assert.ok(!tut.data.flags.eye50, 'tutorial needle is guided, not a lucky find')

  const end = new GameSession({ levelId: 'E01', seed: 7 })
  const se = new ProfileStore(memStorage())
  const trE = new RunTracker(se)
  end.countdown.left = 2.5 * LOGIC_HZ
  trE.onEvents(end, [{ type: 'NeedleStateChanged', to: 'picked' }])
  assert.ok(se.data.flags.clutch, '绝境拿针 with under 3 seconds left')
}

console.log(`PASS records & title wall: ${TITLE_DEFS.length} titles all reachable, bests/dedupe/recent, endless, legacy import, storage, run tracking`)
