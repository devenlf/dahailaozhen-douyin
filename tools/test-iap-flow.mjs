import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { resolve } from 'node:path'
import { mock } from 'node:test'
import { build } from 'esbuild'

// Execute the production Boot/Iap integration. Only engine/rendering and the
// native SDK boundary are replaced; no payment or entitlement logic is copied.
let environment
const storage = {
  getItem(key) { return environment.values.get(key) ?? null },
  setItem(key, value) {
    // The local records/titles profile has its own throttled writer (covered by its own block below);
    // keep it out of the level-save/reward write accounting these tests assert on.
    if (key === 'needle-haystack.v2.profile') environment.profileWrite?.(key, value)
    else environment.beforeWrite?.(key, value)
    if (environment.failWrites) throw new Error('QuotaExceededError')
    environment.values.set(key, String(value))
  },
  removeItem(key) { environment.values.delete(key) },
}
globalThis.__iapFlowStorage = storage
globalThis.localStorage = storage
globalThis.document = { getElementById: () => null }

const compiled = await build({
  stdin: {
    contents: `
      export { Boot } from './assets/scripts/Boot.ts'
      export { GameSession } from './assets/scripts/game/session.ts'
      export { EndlessRun } from './assets/scripts/game/modes.ts'
      export { RogueTowerRun } from './assets/scripts/game/rogue_tower.ts'
      export { ROGUE_TICKETS_ON_WEAPONS } from './assets/scripts/game/rogue_cards.ts'
    `,
    resolveDir: resolve('.'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
  target: 'es2020',
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
  plugins: [{
    name: 'engine-boundaries',
    setup(builder) {
      builder.onResolve({ filter: /^(cc|\.\/World|\.\/Sfx|\.\/ui\/DomUi|\.\/ui\/dom-env|\.\/ui\/MiniDomLayer)$/ }, args => ({
        path: args.path,
        namespace: 'engine-boundary',
      }))
      builder.onLoad({ filter: /.*/, namespace: 'engine-boundary' }, args => ({
        loader: 'js',
        contents: args.path === 'cc'
          ? `export class Component { isValid = true }
             export const _decorator = { ccclass: () => value => value }
             export const sys = { localStorage: globalThis.__iapFlowStorage, isMobile: false, platform: 'WEB', Platform: { WECHAT_GAME: 'WECHAT_GAME', BYTEDANCE_MINI_GAME: 'BYTEDANCE_MINI_GAME' } }
             export const director = { root: null }
             export const game = { on() {}, off() {}, canvas: null }
             export const Game = {}, ResolutionPolicy = { FIXED_HEIGHT: 1, FIXED_WIDTH: 2 }, screen = { devicePixelRatio: 1, windowSize: { width: 960, height: 540 } }, view = { on() {}, off() {}, setDesignResolutionSize() {} }`
          : args.path === './World'
          ? 'export class World {}'
          : args.path === './Sfx'
          ? 'export class Sfx {}'
          : args.path === './ui/dom-env'
          ? 'export const useMiniDom = false; export function getMiniDom() { return null }'
          : args.path === './ui/MiniDomLayer'
          ? 'export class MiniDomLayer {}'
          : 'export class DomUi {}',
      }))
    },
  }],
})
const { Boot, GameSession, EndlessRun, RogueTowerRun, ROGUE_TICKETS_ON_WEAPONS } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].contents).toString('base64'))

function newEnvironment() {
  environment = {
    values: new Map(),
    failWrites: false,
    uid: 'flow_user_a',
    calls: [],
    pay: async () => 0,
  }
  const current = environment
  globalThis.window = {
    crypto: webcrypto,
    H5MetaApi: {
      async init() {},
      async login() { return { uid: current.uid } },
      pay(info) {
        current.calls.push({ ...info })
        return current.pay(info)
      },
    },
  }
  return current
}

function newBoot() {
  const boot = new Boot()
  boot.domUi = { invalidate() {}, dispose() {}, measureViewport() {}, render() {} }
  boot.sfx = { play() {}, stopAll() {} }
  boot.clearInputs = () => {}
  boot.showToast = () => {}
  boot.loadPersistentState()
  return boot
}

async function drainUntil(predicate, explanation) {
  for (let index = 0; index < 100 && !predicate(); index++) await Promise.resolve()
  assert.ok(predicate(), explanation)
}

// Storage unavailable before ordering must never open the native payment panel.
{
  const env = newEnvironment()
  env.failWrites = true
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 0, 'do not charge when the pending order cannot be saved')
  assert.equal(boot.hasAdFreePass(), false)
  assert.equal(boot.iapPending, false)
}

// Once the native SDK confirms payment, a failed local write is a delivery
// retry, never a second payment. This reproduces the original double-charge bug.
{
  const env = newEnvironment()
  env.pay = async () => { env.failWrites = true; return { code: 0 } }
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 1)
  assert.equal(boot.iap.recovery, 'saving')
  assert.equal(boot.hasAdFreePass(), false)
  env.failWrites = false
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 1, 'retrying delivery must not call pay again')
  assert.equal(boot.hasAdFreePass(), true)
  const restored = newBoot()
  assert.equal(restored.hasAdFreePass(), false, 'an unverified user cannot use cached ownership')
  await restored.iap.ensureReady()
  assert.equal(restored.hasAdFreePass(), true)
}

// Unknown native results remain locked across a full Boot/client recreation.
// A rejected bridge call is equally ambiguous about whether money was charged.
for (const outcome of [undefined, '0', { code: '0' }, 'reject']) {
  const env = newEnvironment()
  env.pay = async () => {
    if (outcome === 'reject') throw new Error('native bridge disconnected')
    return outcome
  }
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 1)
  assert.equal(boot.hasAdFreePass(), false)
  assert.equal(boot.iap.recovery, 'unresolved')
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 1, 'ambiguous payment cannot be replaced by a new order')
  const reloaded = newBoot()
  await reloaded.buyAdFreePass()
  assert.equal(env.calls.length, 1, 'reloading must not remove an unresolved payment lock')
  assert.equal(reloaded.iap.recovery, 'unresolved')
}

// Ownership is restored only for the authenticated account that bought it.
{
  const env = newEnvironment()
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.equal(boot.hasAdFreePass(), true)
  env.uid = 'flow_user_b'
  await boot.iap.ensureReady(true)
  assert.equal(boot.hasAdFreePass(), false)
  env.uid = 'flow_user_a'
  await boot.iap.ensureReady(true)
  assert.equal(boot.hasAdFreePass(), true)
  assert.equal(env.calls.length, 1)
}

// Definitive failure and cancellation can be retried, unlike unknown results.
for (const code of [8, 10]) {
  const env = newEnvironment()
  env.pay = async () => ({ code })
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.equal(boot.hasAdFreePass(), false)
  assert.equal(boot.iap.recovery, 'none')
  env.pay = async () => 0
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 2)
  assert.notEqual(env.calls[0].cpOrderId, env.calls[1].cpOrderId)
  assert.equal(boot.hasAdFreePass(), true)
}

// Host foregrounding may happen before the native purchase Promise settles.
// Revalidate the resumed account before showing a receipt from the old account.
{
  const env = newEnvironment()
  let finishPayment
  env.pay = () => new Promise(resolve => { finishPayment = resolve })
  const boot = newBoot()
  const purchase = boot.buyAdFreePass()
  await drainUntil(() => Boolean(finishPayment), 'native payment should start before returning to the host')
  env.uid = 'flow_user_b'
  boot.onShow()
  finishPayment(0)
  await purchase
  assert.equal(boot.iap.uid, 'flow_user_b', 'foreground login refresh must be queued while payment is pending')
  assert.equal(boot.hasAdFreePass(), false)
  assert.ok(!/支付成功|已生效|已开通/.test(boot.iapNotice), 'B must not see the successful receipt belonging to A')
  env.uid = 'flow_user_a'
  await boot.refreshIap(false, true)
  assert.equal(boot.hasAdFreePass(), true, 'A still owns the receipt delivered during the account switch')
}

// UI feedback is user-scoped too: do not leave A's receipt or unresolved order
// number visible after silently refreshing the account to B.
for (const result of [0, undefined]) {
  const env = newEnvironment()
  env.pay = async () => result
  const boot = newBoot()
  await boot.buyAdFreePass()
  const oldNotice = boot.iapNotice
  assert.ok(oldNotice)
  env.uid = 'flow_user_b'
  await boot.refreshIap(false, true)
  assert.equal(boot.iap.uid, 'flow_user_b')
  assert.equal(boot.hasAdFreePass(), false)
  assert.equal(boot.iapNotice, '', 'silent account switch must clear the prior purchase feedback')
  assert.notEqual(boot.notice, oldNotice, 'general game feedback must not retain A\'s purchase notice')
  assert.ok(!boot.iapNotice.includes(env.calls[0].cpOrderId))
  env.uid = 'flow_user_a'
  await boot.refreshIap(false, true)
  assert.equal(boot.hasAdFreePass(), result === 0)
  assert.equal(boot.iap.recovery, result === 0 ? 'none' : 'unresolved')
}

// Duplicate clicks while the native panel is open do not create another order;
// a success belonging to A must not grant B ownership after an account change.
{
  const env = newEnvironment()
  let finishPayment
  env.pay = () => new Promise(resolve => { finishPayment = resolve })
  const firstBoot = newBoot()
  const purchase = firstBoot.buyAdFreePass()
  await drainUntil(() => Boolean(finishPayment), 'first native payment should start')
  await firstBoot.buyAdFreePass()
  assert.equal(env.calls.length, 1)
  env.uid = 'flow_user_b'
  await firstBoot.iap.ensureReady(true)
  assert.equal(firstBoot.iap.uid, 'flow_user_b')
  assert.equal(firstBoot.hasAdFreePass(), false)
  const secondBoot = newBoot()
  await secondBoot.iap.ensureReady()
  assert.equal(secondBoot.hasAdFreePass(), false)
  finishPayment(0)
  await purchase
  assert.equal(firstBoot.hasAdFreePass(), false, 'the pending client must also retain B account isolation')
  assert.equal(secondBoot.hasAdFreePass(), false, 'late A payment cannot grant the active B account')
  env.uid = 'flow_user_a'
  await secondBoot.iap.ensureReady(true)
  assert.equal(secondBoot.hasAdFreePass(), true)
}

// Destroying a Cocos component while a native payment is open must not discard
// the receipt: the client persists it before any view-lifetime check.
{
  const env = newEnvironment()
  let finishPayment
  env.pay = () => new Promise(resolve => { finishPayment = resolve })
  const boot = newBoot()
  const purchase = boot.buyAdFreePass()
  await drainUntil(() => Boolean(finishPayment), 'native payment should start before component teardown')
  boot.onDestroy()
  boot.isValid = false
  finishPayment({ code: 0 })
  await purchase
  const restored = newBoot()
  await restored.iap.ensureReady()
  assert.equal(restored.hasAdFreePass(), true, 'view teardown must not discard successful delivery')
  assert.equal(env.calls.length, 1)
}

// Drive production payment timeout timers virtually; no real 30s/120s waits.
// A late successful callback must still deliver exactly that original order.
{
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const env = newEnvironment()
    let finishPayment
    env.pay = () => new Promise(resolve => { finishPayment = resolve })
    const boot = newBoot()
    const purchase = boot.buyAdFreePass()
    await drainUntil(() => Boolean(finishPayment), 'native payment should start before timeout')
    mock.timers.tick(10 * 60 * 1000)
    await purchase
    assert.equal(boot.iapPending, false)
    assert.equal(boot.iap.recovery, 'unresolved')
    await boot.buyAdFreePass()
    assert.equal(env.calls.length, 1, 'a timeout does not authorize a second charge')
    const unresolvedNotice = boot.iapNotice
    finishPayment(0)
    await drainUntil(() => boot.hasAdFreePass(), 'late success must grant the original paid order')
    await drainUntil(() => boot.iapNotice !== unresolvedNotice, 'late success must also refresh the Boot purchase feedback')
    assert.equal(boot.iap.recovery, 'none')
    assert.equal(env.calls.length, 1)
  } finally {
    mock.timers.reset()
  }
}

// Native initialization and login can both stop responding. Recover after the
// auth deadline and ignore old auth replies once a new account is established.
for (const phase of ['init', 'login']) {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const env = newEnvironment()
    let finishAuth
    window.H5MetaApi[phase] = () => new Promise(resolve => { finishAuth = resolve })
    const boot = newBoot()
    const purchase = boot.buyAdFreePass()
    await drainUntil(() => Boolean(finishAuth), `native ${phase} should be waiting`)
    mock.timers.tick(15000)
    await purchase
    assert.equal(env.calls.length, 0)
    assert.equal(boot.iapPending, false)
    assert.equal(boot.iap.isPending, false)
    assert.equal(boot.iap.uid, '')
    assert.notEqual(boot.iap.readyStatus, 'ready')
    assert.equal(boot.hasAdFreePass(), false)

    env.uid = 'flow_user_b'
    window.H5MetaApi.init = async () => {}
    window.H5MetaApi.login = async () => ({ uid: env.uid })
    await boot.refreshIap(false, true)
    assert.equal(boot.iap.uid, 'flow_user_b')
    finishAuth(phase === 'login' ? { uid: 'flow_user_a' } : undefined)
    for (let index = 0; index < 20; index++) await Promise.resolve()
    assert.equal(boot.iap.uid, 'flow_user_b', `late ${phase} must not revive stale account A`)
    assert.equal(boot.iap.readyStatus, 'ready')
    assert.equal(env.calls.length, 0)
  } finally {
    mock.timers.reset()
  }
}

// A paid receipt must not become silent when the host resumes and its extra
// account-sync login fails. Keep the receipt, explain recovery, and never charge
// again when the same account reconnects.
for (const failure of ['reject', 'timeout']) {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const env = newEnvironment()
    let finishPayment
    let resyncStarted = false
    env.pay = () => new Promise(resolve => { finishPayment = resolve })
    const boot = newBoot()
    const purchase = boot.buyAdFreePass()
    await drainUntil(() => Boolean(finishPayment), 'native payment should start before the host resumes')
    window.H5MetaApi.login = () => {
      resyncStarted = true
      return failure === 'reject' ? Promise.reject(new Error('temporary login outage')) : new Promise(() => {})
    }
    boot.onShow()
    finishPayment(0)
    await drainUntil(() => resyncStarted, 'successful payment should attempt the queued account sync')
    if (failure === 'timeout') mock.timers.tick(15000)
    await purchase
    assert.equal(env.calls.length, 1)
    assert.equal(boot.iap.uid, '')
    assert.equal(boot.hasAdFreePass(), false, 'failed account verification must not authorize an unverified user')
    assert.match(boot.iapNotice, /支付已成功/)
    assert.match(boot.iapNotice, /账号同步/)
    assert.match(boot.iapNotice, /重试连接/)
    assert.equal(boot.notice, boot.iapNotice, 'the recovery explanation must also be visible outside the home dialog')
    assert.ok([...env.values.values()].some(raw => {
      const state = JSON.parse(raw)
      return state.adFreeUid === env.uid && state.adFreePermanent === true
    }), 'the paid receipt must already be durable despite the login failure')

    if (failure === 'reject') {
      // Another return from the host must not clear the known paid status when
      // account synchronization is still unavailable.
      boot.onShow()
      await drainUntil(() => /支付已成功/.test(boot.iapNotice), 'repeated host resume must restore the paid/sync notice')
      assert.match(boot.iapNotice, /账号同步/)
      assert.equal(boot.notice, boot.iapNotice)
      assert.equal(boot.iap.uid, '')
      assert.equal(env.calls.length, 1)

      // The still-unverified user may press the purchase entry again. Login
      // failure must preserve the successful receipt's recovery explanation.
      await boot.buyAdFreePass()
      assert.match(boot.iapNotice, /支付已成功/)
      assert.match(boot.iapNotice, /账号同步/)
      assert.match(boot.iapNotice, /重试连接/)
      assert.equal(boot.notice, boot.iapNotice)
      assert.equal(env.calls.length, 1, 'account-sync retries must not start another payment')
      assert.equal(boot.hasAdFreePass(), false)
    }

    window.H5MetaApi.login = async () => ({ uid: env.uid })
    await boot.refreshIap(true)
    assert.equal(boot.hasAdFreePass(), true)
    assert.equal(env.calls.length, 1)
  } finally {
    mock.timers.reset()
  }
}

// Explicitly closing the purchase dialog clears one-off failure/cancel text,
// while an unfinished payment or delivery recovery message must survive it.
for (const code of [8, 10]) {
  const env = newEnvironment()
  env.pay = async () => code
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.ok(boot.iapNotice)
  assert.equal(boot.iap.recovery, 'none')
  boot.closeAdFreeDialog()
  assert.equal(boot.iapNotice, '')
  assert.equal(boot.notice, '')
}
for (const recovery of ['saving', 'unresolved']) {
  const env = newEnvironment()
  env.pay = async () => {
    if (recovery === 'saving') { env.failWrites = true; return 0 }
    return undefined
  }
  const boot = newBoot()
  await boot.buyAdFreePass()
  const notice = boot.iapNotice
  assert.equal(boot.iap.recovery, recovery)
  boot.closeAdFreeDialog()
  assert.equal(boot.iapNotice, notice)
}

const clone = value => JSON.parse(JSON.stringify(value))
const ENDLESS_SAVE = 'needle-haystack.v2.endless'

function setupReward(boot, name) {
  let run
  let claim
  if (name.startsWith('endless-')) {
    const endless = new EndlessRun(20261202, true)
    run = new GameSession({ levelId: endless.levelId(), seed: endless.levelSeed(), ranked: true })
    endless.begin()
    endless.checkpoint = run.eco.snapshot()
    run.adSource = endless
    boot.endlessRun = endless
    if (name === 'endless-revive') {
      run.state = 'timeup'
      run.countdown.left = 0
      endless.onTimeUp(run)
      boot.page = 'endless'
      claim = () => boot.watchEndlessRevive()
    } else {
      boot.page = 'shop'
      run.state = 'shop'
      claim = () => boot.watchCoinSupport()
    }
  } else {
    const levelId = name.startsWith('disaster-') ? 'disaster_v1'
      : name.startsWith('boom-') ? 'barn_boom'
      : name === 'escape-supply' ? 'escape_field' : 'barn_main'
    run = new GameSession({ levelId, seed: 20261202, ranked: true })
    boot.page = levelId === 'barn_main' ? 'shop' : 'boost'
    if (levelId === 'barn_main') {
      run.state = 'shop'
      claim = () => boot.watchCoinSupport()
    } else if (name === 'boom-step-last') {
      run.boom.applyStep(run.eco)
      run.boom.applyStep(run.eco)
      claim = () => boot.watchBoomOrEscapeStep()
    } else if (name === 'boom-firepower') {
      for (let step = 0; step < 3; step++) run.boom.applyStep(run.eco)
      run.applyPerks()
      run.tools.sync()
      claim = () => boot.watchFirepower('B03')
    } else if (name.startsWith('disaster-')) {
      boot.page = 'reward'
      if (name === 'disaster-supply') run.cannon.charges = 0
      claim = () => boot.watchDisasterAid(name.slice('disaster-'.length))
    } else if (name === 'mecha-trial') {
      run.state = 'shop'
      claim = () => boot.watchMechaTrial()
    } else {
      claim = () => boot.watchBoomOrEscapeStep()
    }
  }
  boot.run = run
  return { run, claim }
}

// Simulate the second save failing only after an ad-free reward is actually
// applied. Roll back every reward side effect, including grid edits, revive
// counts, tool upgrades, event queues, buffs, and the in-memory save cache.
for (const name of [
  'coin-support', 'boom-step-first', 'boom-step-last', 'boom-firepower',
  'escape-supply', 'endless-coins', 'endless-revive',
  'disaster-supply', 'disaster-rush', 'disaster-clear',
]) {
  const env = newEnvironment()
  const boot = newBoot()
  await boot.buyAdFreePass()
  const { run, claim } = setupReward(boot, name)
  const sessionBefore = clone(run.snapshot())
  const endlessBefore = boot.endlessRun ? clone(boot.endlessRun.snapshot()) : null
  const pageBefore = boot.page
  const runStateBefore = run.state
  const eventsBefore = clone(run.events)
  const crateEventsBefore = clone(run.crates.events)
  const buffMaxBefore = { ...run.crates.buffMax }
  let writes = 0
  let appliedAtFailure = false
  env.beforeWrite = () => {
    writes++
    if (writes === 2) {
      appliedAtFailure = JSON.stringify(run.snapshot()) !== JSON.stringify(sessionBefore)
        || (boot.endlessRun && JSON.stringify(boot.endlessRun.snapshot()) !== JSON.stringify(endlessBefore))
      throw new Error('QuotaExceededError')
    }
  }
  await claim()
  assert.equal(writes, 2, `${name}: expected a preflight save and the failing reward save`)
  assert.ok(appliedAtFailure, `${name}: failure must occur after the reward, not during save preflight`)
  assert.strictEqual(boot.run, run, `${name}: rollback must retain the live session and its subsystem references`)
  assert.deepEqual(run.snapshot(), sessionBefore, `${name}: saved gameplay state must roll back`)
  assert.equal(run.state, runStateBefore, `${name}: transient shop/timeup state must also roll back`)
  assert.deepEqual(run.events, eventsBefore, `${name}: reward events must roll back`)
  assert.deepEqual(run.crates.events, crateEventsBefore, `${name}: buff events must roll back`)
  assert.deepEqual(run.crates.buffMax, buffMaxBefore, `${name}: visual buff maximum must roll back`)
  assert.equal(boot.page, pageBefore, `${name}: do not navigate after a failed reward save`)
  assert.match(boot.notice, /保存失败/)
  if (boot.endlessRun) {
    assert.deepEqual(boot.endlessRun.snapshot(), endlessBefore, `${name}: revive/coin availability must roll back`)
    const saved = JSON.parse(env.values.get(ENDLESS_SAVE))
    assert.deepEqual(saved.stage, sessionBefore, `${name}: stage and endless data must be saved together`)
    const { stage, ...savedEndless } = saved
    assert.deepEqual(savedEndless, endlessBefore)
    assert.deepEqual(boot.endlessSave, saved, `${name}: cached endless save must describe the persisted state`)
  } else {
    const saved = JSON.parse(env.values.get(`needle-haystack.v2.save.${run.levelId}`))
    assert.deepEqual(saved, sessionBefore)
    assert.deepEqual(boot.saves[run.levelId], saved, `${name}: cached save must describe the persisted state`)
  }
}

// Rewarded-video grants use the same rollback contract as ad-free grants, and
// include the receipt in the one authoritative gameplay/endless snapshot write.
for (const name of [
  'coin-support', 'boom-step-first', 'boom-step-last', 'boom-firepower',
  'escape-supply', 'endless-coins', 'endless-revive',
  'disaster-supply', 'disaster-rush', 'disaster-clear', 'mecha-trial',
]) {
  const env = newEnvironment()
  const boot = newBoot()
  const { run, claim } = setupReward(boot, name)
  const before = clone(run.snapshot())
  const endlessBefore = boot.endlessRun ? clone(boot.endlessRun.snapshot()) : null
  const beforeEvents = clone(run.events)
  let sdkCalls = 0, writes = 0
  boot.ads = { available: () => true, show: async () => { sdkCalls++; return 'completed' } }
  env.beforeWrite = () => {
    writes++
    if (writes === 2) {
      assert.ok(run.adRewards.lastAdReward, `${name}: receipt must be included before the reward save`)
      throw new Error('QuotaExceededError')
    }
  }
  await claim()
  assert.equal(sdkCalls, 1)
  assert.equal(writes, 2, `${name}: failed reward snapshot must not attempt a compatibility-index write`)
  assert.deepEqual(run.snapshot(), before, `${name}: video reward and receipt must both roll back`)
  assert.deepEqual(run.events, beforeEvents)
  if (boot.endlessRun) assert.deepEqual(boot.endlessRun.snapshot(), endlessBefore)
  const stored = JSON.parse(env.values.get(boot.endlessRun ? ENDLESS_SAVE : `needle-haystack.v2.save.${run.levelId}`))
  assert.deepEqual(boot.endlessRun ? stored.stage : stored, before)
  assert.match(boot.notice, /未发放/)
  assert.equal(window._hmt.filter(row => row[1] === 'ad' && row[2] === 'ad_complete').length, 0)
}

// A failed preflight never opens an ad. An optional legacy-index failure after
// successful atomic delivery must keep the reward, receipt, success UI and event.
{
  const env = newEnvironment()
  const boot = newBoot()
  const { run, claim } = setupReward(boot, 'coin-support')
  let sdkCalls = 0
  boot.ads = { available: () => true, show: async () => { sdkCalls++; return 'completed' } }
  env.failWrites = true
  await claim()
  assert.equal(sdkCalls, 0)
  assert.equal(run.eco.balance, 0)
  assert.deepEqual(run.adRewards, {})
}
for (const name of ['coin-support', 'endless-coins', 'boom-step-first', 'endless-revive']) {
  const env = newEnvironment()
  const boot = newBoot()
  const { run, claim } = setupReward(boot, name)
  boot.changePage = page => { boot.page = page }
  boot.ads = { available: () => true, show: async () => 'completed' }
  let legacyWriteFailed = false
  env.beforeWrite = key => {
    if (key === 'needle-haystack.v2.adledger') {
      legacyWriteFailed = true
      throw new Error('Legacy index unavailable')
    }
  }
  await claim()
  assert.equal(legacyWriteFailed, true)
  assert.ok(run.adRewards.lastAdReward)
  const stored = JSON.parse(env.values.get(boot.endlessRun ? ENDLESS_SAVE : `needle-haystack.v2.save.${run.levelId}`))
  const restored = GameSession.fromSnapshot(boot.endlessRun ? stored.stage : stored)
  assert.deepEqual(restored.adRewards, run.adRewards)
  assert.deepEqual(restored.eco.snapshot(), run.eco.snapshot())
  assert.ok(!/保存失败|未发放/.test(boot.notice))
  assert.equal(window._hmt.filter(row => row[1] === 'ad' && row[2] === 'ad_complete').length, 1)
  assert.equal(window._hmt.filter(row => row[1] === 'ad' && row[2] === 'ad_fail').length, 0)
}

// Retain receipts older than the 32-item compatibility index. Restarting and
// receiving the same request ID must not show another ad or grant coins again.
{
  const env = newEnvironment()
  const boot = newBoot()
  const { run, claim } = setupReward(boot, 'coin-support')
  boot.ads = { available: () => true, show: async () => 'completed' }
  await claim()
  const firstId = run.adRewards.lastAdReward.requestId
  for (let index = 0; index < 35; index++) await claim()
  assert.equal(run.adRewards.grantedAdIds.length, 36)
  assert.ok(!boot.adLedger.grantedAdIds.includes(firstId))
  const restoredBoot = newBoot()
  restoredBoot.run = GameSession.fromSnapshot(JSON.parse(env.values.get(`needle-haystack.v2.save.${run.levelId}`)))
  const before = restoredBoot.run.eco.balance
  let sdkCalls = 0
  restoredBoot.ads = { available: () => true, show: async () => { sdkCalls++; return 'completed' } }
  window.crypto = { getRandomValues(bytes) {
    for (let index = 0; index < bytes.length; index++) bytes[index] = parseInt(firstId.slice(index * 2, index * 2 + 2), 16)
    return bytes
  } }
  await restoredBoot.watchCoinSupport()
  assert.equal(sdkCalls, 0)
  assert.equal(restoredBoot.run.eco.balance, before)
  assert.match(restoredBoot.notice, /已经领取/)
}
{
  const env = newEnvironment()
  const duplicateId = '12'.repeat(16)
  env.values.set('needle-haystack.v2.adledger', JSON.stringify({ grantedAdIds: [duplicateId] }))
  window.crypto = { getRandomValues(bytes) { bytes.fill(0x12); return bytes } }
  const boot = newBoot()
  const { run, claim } = setupReward(boot, 'coin-support')
  boot.ads = { available: () => true, show: async () => { throw new Error('legacy duplicate must be blocked') } }
  await claim()
  assert.equal(run.eco.balance, 0)
  assert.deepEqual(run.adRewards, {})
  assert.match(boot.notice, /已经领取/)
}

// Existing installations have separate endless/stage keys. Both layouts must
// restore the same run, and the next save must use one combined atomic record.
for (const format of ['split', 'combined']) {
  const env = newEnvironment()
  const endless = new EndlessRun(20261202, true)
  const run = new GameSession({ levelId: endless.levelId(), seed: endless.levelSeed(), ranked: true })
  run.adSource = endless
  run.eco.credit(123)
  endless.begin()
  endless.onTimeUp(run)
  run.state = 'timeup'
  run.countdown.left = 0
  const runSnapshot = run.snapshot()
  const endlessSnapshot = endless.snapshot()
  env.values.set(ENDLESS_SAVE, JSON.stringify(format === 'combined'
    ? { ...endlessSnapshot, stage: runSnapshot } : endlessSnapshot))
  if (format === 'split') env.values.set('needle-haystack.v2.endless.stage', JSON.stringify(runSnapshot))

  const boot = newBoot()
  boot.funnel.start(storage)
  boot.world = { reset() {} }
  boot.changePage = page => { boot.page = page }
  boot.startEndless(false)
  assert.equal(boot.run.levelId, run.levelId)
  assert.equal(boot.run.eco.balance, 123)
  assert.equal(boot.run.countdown.left, 0)
  assert.equal(boot.run.state, 'timeup')
  assert.equal(boot.endlessRun.canRevive(), true)
  assert.equal(boot.run.adSource, boot.endlessRun)
  assert.equal(boot.saveCurrent(), true)
  const stored = JSON.parse(env.values.get(ENDLESS_SAVE))
  assert.equal(stored.stage.economy.balance, 123)
  assert.equal(stored.stage.countdown.left, 0)
  assert.equal(stored.status, 'failed')
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_open_failed').length, 1)
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_failed').length, 0)
}

// Resuming the break after a cleared endless stage and advancing is continuation,
// not a fresh active run followed by an invented early-exit event.
{
  const env = newEnvironment()
  const endless = new EndlessRun(20261202, true)
  const run = new GameSession({ levelId: endless.levelId(), seed: endless.levelSeed(), ranked: true })
  run.adSource = endless
  endless.begin()
  run.needle.state = 'picked'
  run.placeNeedle()
  endless.onCleared(run)
  assert.equal(endless.status, 'break')
  env.values.set(ENDLESS_SAVE, JSON.stringify({ ...endless.snapshot(), stage: run.snapshot() }))
  const boot = newBoot()
  boot.funnel.start(storage)
  boot.world = { reset() {} }
  boot.changePage = page => { boot.page = page }
  boot.startEndless(false)
  boot.advanceEndlessStage()
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_open_completed').length, 1)
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_exit').length, 0)
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_complete').length, 0)
}
{
  newEnvironment()
  const boot = newBoot()
  const run = new GameSession({ levelId: 'disaster_v1', seed: 20261202 })
  run.state = 'timeup'
  boot.saves.disaster_v1 = run.snapshot()
  boot.funnel.start(storage)
  boot.world = { reset() {}, setMenuPose() {} }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('disaster_v1', false)
  boot.backToHome()
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_open_failed').length, 1)
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_exit_failed').length, 1)
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_failed').length, 0)
  assert.equal(window._hmt.filter(row => row[1] === 'flow' && row[2] === 'run_exit').length, 0)
}

// Standalone mecha purchase, ad-free upgrade, bundle gift, retroactive gift, toggle and 60s trial
{
  const env = newEnvironment()
  const boot = newBoot()
  boot.world = { reset() {}, setMenuPose() {} }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('barn_main', true)
  const baseRun = new GameSession({ levelId: 'barn_main', seed: 42 })
  baseRun.eco.credit(999999)
  for (const id of ['T01', 'T02', 'T03', 'T04', 'T05']) baseRun.purchase(id)
  baseRun.equip('T05')
  const baseDef = baseRun.toolDef()

  assert.equal(boot.hasMechaSkin(), false)
  assert.equal(boot.hasAdFreePass(), false)
  assert.equal(boot.run.eco.equipped, 'T00')

  // Buy the standalone mecha skin.
  await boot.buyMechaSkin()
  assert.equal(env.calls.length, 1)
  assert.equal(env.calls[0].productCode, 'mecha_blue_flame')
  assert.equal(env.calls[0].price, 290)
  assert.equal(boot.hasMechaSkin(), true)
  assert.equal(boot.hasAdFreePass(), false, 'standalone mecha purchase must not grant ad-free pass')
  assert.equal(boot.run.eco.equipped, 'T05', 'unlocking mecha auto-equips T05 in active run')
  const mechaDef = boot.run.toolDef()
  assert.equal(mechaDef.mechaSkin, true)
  assert.ok(Math.abs(mechaDef.rateUPerSec - baseDef.rateUPerSec * 1.2) < 1e-6)
  assert.ok(Math.abs(mechaDef.radiusM - baseDef.radiusM * 1.15) < 1e-6)
  assert.ok(Math.abs(mechaDef.rangeM - baseDef.rangeM * 1.1) < 1e-6)

  // Duplicate buyMechaSkin() must not call pay() again
  await boot.buyMechaSkin()
  assert.equal(env.calls.length, 1)

  // Toggle appearance off & back on
  boot.toggleMechaSkin(false)
  assert.equal(boot.hasMechaSkin(), true)
  assert.equal(boot.run.isMechaActive(), false)
  assert.equal(Boolean(boot.run.toolDef().mechaSkin), false)
  assert.equal(boot.run.plasmaAvailable(), false)
  boot.toggleMechaSkin(true)
  assert.equal(boot.run.isMechaActive(), true)
  assert.equal(boot.run.toolDef().mechaSkin, true)
  assert.equal(boot.run.plasmaAvailable(), true)

  // Fire Overload Plasma Cannon (10s CD): launches orb, latches onto hay surface for 0.5s arming, then blasts crater
  const remBeforePlasma = boot.run.grid.remaining
  const shot1 = boot.run.firePlasmaCannon()
  assert.equal(shot1.ok, true)
  assert.equal(boot.run.plasmaCooldown, 10)
  const shot2 = boot.run.firePlasmaCannon()
  assert.equal(shot2.ok, false)
  assert.equal(shot2.wait, 10)
  const blankPlasmaIn = {
    moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false,
    fireHeld: false, firePressed: false, interactPressed: false, interactHeld: false,
    cannonPressed: false, plasmaPressed: false, pickRadius: 0.14,
  }
  // Step until orb latches onto hay surface (within ~0.4s flight), verify 0.5s surface arming before boom
  let latchedSeen = false
  for (let i = 0; i < 8; i++) {
    boot.run.frame(0.05, blankPlasmaIn)
    if (boot.run.plasmaOrbs.some(o => o.phase === 'arming')) {
      latchedSeen = true
      break
    }
  }
  assert.equal(latchedSeen, true, 'plasma orb must latch onto hay surface in arming phase')
  const earlyEvents = boot.run.popEvents()
  assert.equal(earlyEvents.filter(e => e.type === 'PlasmaLatched').length, 1, 'must emit PlasmaLatched on hay contact')
  assert.equal(earlyEvents.filter(e => e.type === 'PlasmaBoom').length, 0, 'must wait 0.5s on surface before PlasmaBoom')

  // Advance past the 0.5s overload countdown -> must detonate and carve large hay crater
  for (let i = 0; i < 16; i++) boot.run.frame(0.05, blankPlasmaIn)
  const pBooms = boot.run.popEvents().filter(e => e.type === 'PlasmaBoom')
  assert.equal(pBooms.length, 1, 'plasma orb must detonate after 0.5s and emit PlasmaBoom')
  assert.ok(boot.run.grid.remaining < remBeforePlasma - 40, 'plasma cannon blast must clear a large hay crater')
  assert.ok(boot.run.plasmaCooldown > 8.5 && boot.run.plasmaCooldown <= 9.3)
  for (let i = 0; i < 95; i++) boot.run.frame(0.1, blankPlasmaIn)
  assert.equal(boot.run.plasmaCooldown, 0, 'plasma cannon must be ready again after 10s cooldown')

  // Player who bought the standalone weapon can still buy the ad-free pass.
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 2)
  assert.equal(env.calls[1].productCode, 'ad_free_permanent')
  assert.equal(env.calls[1].price, 490)
  assert.equal(boot.hasAdFreePass(), true)
  assert.equal(boot.hasMechaSkin(), true)
}
{
  // Buying the ad-free pass gifts BOTH super weapons immediately and blocks duplicate purchase.
  const env = newEnvironment()
  const boot = newBoot()
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 1)
  assert.equal(env.calls[0].price, 490)
  assert.equal(boot.hasAdFreePass(), true)
  assert.equal(boot.hasMechaSkin(), true)
  assert.equal(boot.hasStormVacuum(), true)
  await boot.buyMechaSkin()
  await boot.buyStormVacuum()
  assert.equal(env.calls.length, 1, 'ad-free pass owner must not be charged for either gifted weapon')
}
{
  // Retroactive gift for existing v1.0.4 ¥4.9 owners whose saved record lacked mechaBlueFlame & stormVacuum
  const env = newEnvironment()
  env.values.set(
    `needle-haystack.v2.iap.${encodeURIComponent(env.uid)}`,
    JSON.stringify({ adFreePermanent: true, adFreeUid: env.uid, adFreeOrderId: 'legacy_v104_order' }),
  )
  const boot = newBoot()
  await boot.iap.ensureReady()
  assert.equal(boot.hasAdFreePass(), true)
  assert.equal(boot.hasMechaSkin(), true, 'historical ¥4.9 owners retroactively receive mecha skin')
  assert.equal(boot.hasStormVacuum(), true, 'historical ¥4.9 owners retroactively receive storm vacuum')
}
{
  // Standalone ¥2.9 Storm Vacuum SKU grants only stormVacuum, activates T06+W01 on enterLevel, supports toggle, and still allows buying Ad-Free
  const env = newEnvironment()
  const boot = newBoot()
  boot.world = { reset() {}, setMenuPose() {} }
  boot.changePage = page => { boot.page = page }
  await boot.buyStormVacuum()
  assert.equal(env.calls.length, 1)
  assert.equal(env.calls[0].productCode, 'storm_vacuum')
  assert.equal(env.calls[0].price, 290)
  assert.equal(boot.hasStormVacuum(), true)
  assert.equal(boot.hasMechaSkin(), false)
  assert.equal(boot.hasAdFreePass(), false)

  boot.enterLevel('treasure_main', true)
  assert.equal(boot.run.isStormActive(), true)
  assert.equal(boot.run.eco.owned('T06'), true)
  assert.equal(boot.run.eco.owned('W01'), true)
  boot.toggleStormVacuum(false)
  assert.equal(boot.run.isStormActive(), false)
  boot.toggleStormVacuum(true)
  assert.equal(boot.run.isStormActive(), true)

  // Duplicate buyStormVacuum must not invoke pay() again
  await boot.buyStormVacuum()
  assert.equal(env.calls.length, 1)

  // Storm owner can still upgrade to Ad-Free Pass and receive Mecha as well
  await boot.buyAdFreePass()
  assert.equal(env.calls.length, 2)
  assert.equal(env.calls[1].productCode, 'ad_free_permanent')
  assert.equal(boot.hasAdFreePass(), true)
  assert.equal(boot.hasMechaSkin(), true)
  assert.equal(boot.hasStormVacuum(), true)
}
{
  // 60s storm-trial rewarded ad grants temporary T06+W01, blocks second trial, and cleanly reverts on expiry
  newEnvironment()
  const boot = newBoot()
  boot.world = { reset() {}, setMenuPose() {} }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('barn_main', true)
  assert.equal(boot.run.eco.equipped, 'T00')
  let adShown = 0
  boot.ads = { available: () => true, show: async () => { adShown++; return 'completed' } }
  boot.page = 'shop'
  boot.run.state = 'shop'
  await boot.watchStormTrial()
  assert.equal(adShown, 1)
  assert.equal(boot.page, 'playing')
  assert.equal(boot.run.isStormActive(), true)
  assert.equal(boot.run.eco.equipped, 'T06')
  assert.equal(boot.run.eco.owned('W01'), true)
  assert.equal(boot.run.stormTrialUsed, true)
  assert.equal(boot.run.stormTrialSec, 60)

  // Second storm trial in same run is rejected without calling ad SDK
  await boot.watchStormTrial()
  assert.equal(adShown, 1)

  const blankInput = {
    moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false,
    fireHeld: false, firePressed: false, interactPressed: false, interactHeld: false,
    cannonPressed: false, pickRadius: 0.14,
  }
  for (let i = 0; i < 601; i++) boot.run.frame(0.1, blankInput)
  const endedEvents = boot.run.popEvents().filter(e => e.type === 'StormTrialEnded')
  assert.equal(endedEvents.length, 1)
  assert.equal(boot.run.isStormActive(), false)
  assert.equal(boot.run.eco.owned('T06'), false)
  assert.equal(boot.run.eco.owned('W01'), false)
  assert.equal(boot.run.eco.equipped, 'T00')
}
{
  // 60s ad trial grants temporary T05 + mechaSkin, blocks second trial, and cleanly reverts on expiry
  newEnvironment()
  const boot = newBoot()
  boot.world = { reset() {}, setMenuPose() {} }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('barn_main', true)
  assert.equal(boot.run.eco.equipped, 'T00')
  let adShown = 0
  boot.ads = { available: () => true, show: async () => { adShown++; return 'completed' } }
  boot.page = 'shop'
  boot.run.state = 'shop'
  await boot.watchMechaTrial()
  assert.equal(adShown, 1)
  assert.equal(boot.page, 'playing')
  assert.equal(boot.run.isMechaActive(), true)
  assert.equal(boot.run.eco.equipped, 'T05')
  assert.equal(boot.run.mechaTrialUsed, true)
  assert.equal(boot.run.mechaTrialSec, 60)

  // Second trial in the same run is rejected without calling ad SDK
  await boot.watchMechaTrial()
  assert.equal(adShown, 1)

  // Advance 60.1s -> trial expires, emits MechaTrialEnded, and reverts temporary T05 back to T00
  const blankInput = {
    moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false,
    fireHeld: false, firePressed: false, interactPressed: false, interactHeld: false,
    cannonPressed: false, pickRadius: 0.14,
  }
  for (let i = 0; i < 601; i++) boot.run.frame(0.1, blankInput)
  const endedEvents = boot.run.popEvents().filter(e => e.type === 'MechaTrialEnded')
  assert.equal(endedEvents.length, 1)
  assert.equal(boot.run.isMechaActive(), false)
  assert.equal(boot.run.eco.owned('T05'), false)
  assert.equal(boot.run.eco.equipped, 'T00')
}

// Continuous storage failure during Boot.update must back off exponentially
// (no per-frame RLE/JSON/setItem storm past 5.0s or 8.5s), preserve wantSave,
// keep lifecycle/manual/reward writes immediate, and recover cleanly once storage heals.
{
  const env = newEnvironment()
  const boot = newBoot()
  boot.world = {
    reset() {},
    setMenuPose() {},
    handleEvents() { return [] },
    draw(r) { r.grid.dirty.clear() },
    projectToScreen() { return { x: 0, y: 0, front: false } },
  }
  boot.sfx = { play() {}, stopAll() {}, setFlame() {} }
  boot.domUi = {
    invalidate() {},
    dispose() {},
    measureViewport() {},
    syncViewportIfChanged() {},
    render() {},
    touchPad: {
      consumePresses: () => null,
      movement: () => ({ x: 0, z: 0 }),
      fireHeld: () => false,
      jumpHeld: () => false,
      interactHeld: () => false,
    },
  }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('barn_main', true)
  if (boot.run.guide?.needsIntro()) {
    boot.run.guide.finishIntro()
    boot.run.wantSave = true
    assert.equal(boot.saveCurrent(), true)
  }
  boot.page = 'playing'
  assert.equal(boot.run.wantSave, false)

  // Dirty gameplay state and count both RLE snapshots and storage write attempts
  boot.run.eco.credit(500)
  assert.equal(boot.run.purchase('T01').ok, true)
  assert.equal(boot.run.wantSave, true)

  let snapshotCalls = 0
  const origSnapshot = boot.run.snapshot.bind(boot.run)
  boot.run.snapshot = () => {
    snapshotCalls++
    return origSnapshot()
  }
  let writeAttempts = 0
  env.beforeWrite = () => { writeAttempts++ }
  env.failWrites = true

  // Step 1,500 quiet frames (25.0s at 60fps), crossing 5.0s quiet-frame and 8.5s thresholds.
  // Backoff schedule: attempt #1 at ~5.0s (+5s -> 10.0s), attempt #2 at ~10.0s (+10s -> 20.0s),
  // attempt #3 at ~20.0s (+20s -> 40.0s). Total across 1,500 frames MUST be 3, never ~1,200.
  for (let frame = 0; frame < 1500; frame++) {
    boot.update(1 / 60)
    assert.equal(boot.run.wantSave, true, 'unsaved flag must remain true while storage is failing')
  }
  assert.equal(writeAttempts, 3, `expected 3 backed-off quiet autosave attempts across 1500 frames, got ${writeAttempts}`)
  assert.equal(snapshotCalls, 3, `expected 3 RLE snapshot encodings across 1500 frames, got ${snapshotCalls}`)
  assert.equal(boot.autoSaveFailCount, 3)
  assert.ok(boot.autoSaveRetryAt > boot.time + 10, 'next autosave retry should be backed off into ~40s window')

  // Lifecycle (onHide/pause) and manual (buyOrEquipSkill) saves must still attempt immediate writes during backoff
  boot.onHide()
  assert.equal(writeAttempts, 4, 'onHide/pauseGame must immediately attempt save despite autosave backoff')
  assert.equal(boot.run.wantSave, true)
  boot.hidden = false
  boot.page = 'playing'

  boot.buyOrEquipSkill('T01')
  assert.equal(writeAttempts, 5, 'manual tool equip must immediately attempt save despite autosave backoff')
  assert.equal(boot.run.wantSave, true)

  // Rewarded-ad transaction preflight must also check storage immediately (never deferred by backoff)
  let adShown = 0
  boot.ads = { available: () => true, show: async () => { adShown++; return 'completed' } }
  await boot.watchMechaTrial()
  assert.equal(writeAttempts, 6, 'rewarded-ad preflight must immediately attempt storage write')
  assert.equal(adShown, 0, 'ad SDK must not open when preflight save fails')
  assert.equal(boot.run.wantSave, true)

  // Accumulate more player progress while storage was down, then heal storage!
  boot.run.eco.credit(777)
  const expectedBalanceAfterHeal = boot.run.eco.balance
  env.failWrites = false

  // Advance past real autoSaveRetryAt (~40.0s):
  // Autosave must automatically retry once, succeed, persist latest state, and reset backoff.
  while (boot.time <= boot.autoSaveRetryAt + 0.5 && boot.autoSaveRetryAt >= 0) {
    boot.update(1 / 60)
  }
  for (let frame = 0; frame < 5; frame++) boot.update(1 / 60)
  assert.equal(writeAttempts, 7, 'autosave must perform exactly 1 recovery write when backoff expires')
  assert.equal(boot.run.wantSave, false, 'wantSave must clear once recovery autosave succeeds')
  assert.equal(boot.autoSaveFailCount, 0, 'backoff counter must reset after recovery')
  assert.equal(boot.autoSaveRetryAt, -1, 'backoff timestamp must reset after recovery')

  const persistedAfterHeal = JSON.parse(env.values.get('needle-haystack.v2.save.barn_main'))
  assert.equal(persistedAfterHeal.economy.balance, expectedBalanceAfterHeal, 'recovered save must include balance earned during outage')
  assert.equal(persistedAfterHeal.economy.levels.T01, 1, 'recovered save must include purchased tool')

  // Subsequent normal gameplay save must run on standard 5.0s quiet-frame cadence (no leftover backoff)
  boot.run.eco.credit(123)
  boot.run.wantSave = true
  for (let frame = 0; frame < 310; frame++) {
    boot.update(1 / 60)
  }
  assert.equal(writeAttempts, 8, 'post-recovery autosave must resume normal 5s cadence')
  assert.equal(boot.run.wantSave, false)
  const persistedSecond = JSON.parse(env.values.get('needle-haystack.v2.save.barn_main'))
  assert.equal(persistedSecond.economy.balance, expectedBalanceAfterHeal + 123)
}

// Dedicated busy-frame (quietFrame === false, waited >= 8.5s) autosave backoff & recovery regression:
// When continuous firing / dirty chunks prevent quiet frames, autosave waits 8.5s, backs off
// on failure (~8.5s -> ~13.5s -> ~23.5s -> ~43.5s), and recovers cleanly once storage heals.
{
  const env = newEnvironment()
  const boot = newBoot()
  boot.world = {
    reset() {},
    setMenuPose() {},
    handleEvents() { return [] },
    draw() { /* leave grid.dirty non-empty to keep quietFrame === false */ },
    projectToScreen() { return { x: 0, y: 0, front: false } },
  }
  boot.sfx = { play() {}, stopAll() {}, setFlame() {} }
  boot.domUi = {
    invalidate() {},
    dispose() {},
    measureViewport() {},
    syncViewportIfChanged() {},
    render() {},
    touchPad: {
      consumePresses: () => null,
      movement: () => ({ x: 0, z: 0 }),
      fireHeld: () => false,
      jumpHeld: () => false,
      interactHeld: () => false,
    },
  }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('barn_main', true)
  if (boot.run.guide?.needsIntro()) {
    boot.run.guide.finishIntro()
    boot.run.wantSave = true
    assert.equal(boot.saveCurrent(), true)
  }
  boot.page = 'playing'
  boot.pcAutoFire = true
  boot.run.eco.credit(321)
  boot.run.wantSave = true

  let busyWrites = 0
  let busySnapshots = 0
  const origSnap = boot.run.snapshot.bind(boot.run)
  boot.run.snapshot = () => {
    busySnapshots++
    return origSnap()
  }
  env.beforeWrite = () => { busyWrites++ }
  env.failWrites = true

  // Before 8.5s (480 frames = 8.0s), busy frames must NOT attempt autosave even past 5.0s
  for (let frame = 0; frame < 480; frame++) boot.update(1 / 60)
  assert.equal(busyWrites, 0, 'busy frames must defer autosave until waited >= 8.5s')

  // Continue through 1,620 total frames (27.0s): attempts at ~8.5s, ~13.5s, ~23.5s -> next retry ~43.5s
  for (let frame = 480; frame < 1620; frame++) {
    boot.update(1 / 60)
    assert.equal(boot.run.wantSave, true)
  }
  assert.equal(busyWrites, 3, `expected 3 backed-off busy autosave attempts across 27s, got ${busyWrites}`)
  assert.equal(busySnapshots, 3)
  assert.equal(boot.autoSaveFailCount, 3)
  assert.ok(boot.autoSaveRetryAt > 42 && boot.autoSaveRetryAt < 45, `expected retryAt near 43.5s, got ${boot.autoSaveRetryAt}`)

  // Heal storage while still busy and step past retryAt (~43.5s)
  boot.run.eco.credit(654)
  const minExpectedBalance = boot.run.eco.balance
  env.failWrites = false
  const targetTime = boot.autoSaveRetryAt + 0.25
  while (boot.time < targetTime) {
    boot.update(1 / 60)
  }
  assert.equal(busyWrites, 4, 'busy-frame autosave must recover with 1 write once retryAt is reached')
  assert.equal(boot.run.wantSave, false)
  assert.equal(boot.autoSaveFailCount, 0)
  assert.equal(boot.autoSaveRetryAt, -1)
  const persistedBusy = JSON.parse(env.values.get('needle-haystack.v2.save.barn_main'))
  assert.equal(persistedBusy.economy.balance, boot.run.eco.balance)
  assert.ok(persistedBusy.economy.balance >= minExpectedBalance)
}

// 60Hz & 120Hz short-tap fixed-step input edge preservation, non-repeat on slow frames,
// and pause/shop/level-switch edge clearing (GameSession.frame + Boot.update PC & Mobile).
{
  const mkInput = (patch = {}) => ({
    moveX: 0, moveZ: 0, sprint: false,
    jump: false, jumpHeld: false,
    fireHeld: false, firePressed: false,
    interactPressed: false, interactHeld: false,
    cannonPressed: false, plasmaPressed: false,
    pickRadius: 0.14,
    ...patch,
  })

  // 1. Exact standalone GameSession.frame reproducer at 60Hz (1/60s) and 120Hz (1/120s)
  for (const [hz, totalFrames] of [[60, 8], [120, 15]]) {
    const dt = 1 / hz
    const s = new GameSession({ levelId: 'barn_main', seed: 20261203, ranked: true })
    s.eco.credit(50000)
    for (const tid of ['T01', 'T02', 'T03', 'T04', 'T05']) s.purchase(tid)
    s.equip('T05')
    s.mechaActive = true
    assert.equal(s.plasmaAvailable(), true)

    const firstSteps = s.frame(dt, mkInput({ plasmaPressed: true }))
    assert.equal(firstSteps, 0, `${hz}Hz first display frame should have steps=0`)
    for (let f = 1; f < totalFrames; f++) {
      s.frame(dt, mkInput({ plasmaPressed: false }))
    }
    const fired = s.popEvents().filter(e => e.type === 'PlasmaFired')
    assert.equal(fired.length, 1, `${hz}Hz single-frame plasma tap must fire exactly once`)
    assert.ok(s.plasmaCooldown > 9.7, `${hz}Hz plasma cooldown must start (~10s), got ${s.plasmaCooldown}`)
  }

  // 2. Multi-step hitch frame (dt = 0.12s -> 2 fixed steps in 1 display frame) must never double-fire
  {
    const s = new GameSession({ levelId: 'barn_main', seed: 20261203, ranked: true })
    s.eco.credit(50000)
    for (const tid of ['T01', 'T02', 'T03', 'T04', 'T05', 'A01', 'M01']) s.purchase(tid)
    s.equip('T00') // hand tool with discrete swing on firePressed
    s.tools.switchTimer = 0
    const chargesBefore = s.cannon.charges
    const steps = s.frame(0.12, mkInput({
      firePressed: true,
      cannonPressed: true,
      jump: true,
    }))
    assert.equal(steps, 2)
    const evs = s.popEvents()
    assert.equal(evs.filter(e => e.type === 'Swing').length, 1, 'discrete tool must swing only once across multi-step hitch')
    assert.equal(evs.filter(e => e.type === 'Jump').length, 1, 'jump edge must trigger only once across multi-step hitch')
    assert.equal(s.cannon.charges, chargesBefore - 1, 'cannon must consume only 1 charge across multi-step hitch')

    s.equip('T05')
    s.mechaActive = true
    s.tools.switchTimer = 0
    const pSteps = s.frame(0.12, mkInput({ plasmaPressed: true }))
    assert.equal(pSteps, 2)
    assert.equal(s.popEvents().filter(e => e.type === 'PlasmaFired').length, 1, 'plasma must fire only once across multi-step hitch')
  }

  // 3. Full Boot.update short-tap (PC KeyR/right-click & Mobile TouchPad) at 60Hz and 120Hz + pause/shop/level-switch clearing
  for (const [hz, mobileMode] of [[60, false], [120, false], [60, true], [120, true]]) {
    newEnvironment()
    const boot = newBoot()
    // Restore real Boot.prototype.clearInputs so pause/shop/level-switch edge clearing is genuinely tested
    delete boot.clearInputs
    let padPlasma = false, padCannon = false, padJump = false, padFire = false, padInteract = false
    boot.settings.layout = mobileMode ? 'mobile' : 'pc'
    boot.world = {
      reset() {},
      setMenuPose() {},
      handleEvents() { return [] },
      draw(r) { r.grid.dirty.clear() },
      projectToScreen() { return { x: 0, y: 0, front: false } },
    }
    boot.sfx = { play() {}, stopAll() {}, setFlame() {} }
    boot.domUi = {
      invalidate() {},
      dispose() {},
      measureViewport() {},
      syncViewportIfChanged() {},
      render() {},
      touchPad: {
        resetTouches() {
          padPlasma = padCannon = padJump = padFire = padInteract = false
        },
        consumePresses() {
          const out = {
            jump: padJump,
            interact: padInteract,
            cannon: padCannon,
            plasma: padPlasma,
            fire: padFire,
            lookX: 0,
            lookY: 0,
          }
          padPlasma = padCannon = padJump = padFire = padInteract = false
          return out
        },
        movement: () => ({ x: 0, z: 0 }),
        fireHeld: () => false,
        jumpHeld: () => false,
        interactHeld: () => false,
      },
    }
    await boot.buyMechaSkin()
    boot.enterLevel('barn_main', true)
    if (boot.run.guide?.needsIntro()) {
      boot.run.guide.finishIntro()
      boot.page = 'playing'
    }
    boot.run.eco.credit(50000)
    for (const tid of ['T01', 'T02', 'T03', 'T04', 'A01', 'M01']) boot.run.purchase(tid)
    boot.run.equip('T05')
    assert.equal(boot.run.plasmaAvailable(), true)

    const dt = 1 / hz
    const framesToStep = hz === 60 ? 8 : 15

    // 3a. Pause right after a steps=0 frame must discard buffered plasma/cannon/jump/fire edges (never leak after resume)
    if (mobileMode) {
      padPlasma = true
      padCannon = true
      padJump = true
    } else {
      boot.pressedPlasma = true
      boot.pressedCannon = true
      boot.pressedJump = true
    }
    boot.update(dt) // steps = 0 (acc = 1/60 or 1/120 < 0.05)
    assert.equal(boot.run.plasmaCooldown, 0, 'frame 1 (steps=0) has not stepped yet')
    const cannonBeforePause = boot.run.cannon.charges
    boot.pauseGame()
    boot.resumeGame()
    for (let f = 0; f < framesToStep; f++) boot.update(dt)
    assert.equal(boot.run.plasmaCooldown, 0, `${hz}Hz mobile=${mobileMode}: buffered plasma must NOT fire across pause/resume`)
    assert.equal(boot.run.cannon.charges, cannonBeforePause, `${hz}Hz mobile=${mobileMode}: buffered cannon must NOT fire across pause/resume`)

    // 3b. Open/close shop right after a steps=0 frame must also discard buffered edges
    if (mobileMode) padPlasma = true
    else boot.pressedPlasma = true
    boot.update(dt) // steps = 0
    boot.openShop()
    boot.closeShop()
    for (let f = 0; f < framesToStep; f++) boot.update(dt)
    assert.equal(boot.run.plasmaCooldown, 0, `${hz}Hz mobile=${mobileMode}: buffered plasma must NOT fire across shop open/close`)

    // 3c. Normal single-frame short tap during playing MUST fire once within the next 20Hz fixed step!
    if (mobileMode) {
      padPlasma = true
      padCannon = true
    } else {
      boot.pressedPlasma = true
      boot.pressedCannon = true
    }
    boot.update(dt) // frame 1: steps = 0, tap released before frame 2!
    for (let f = 1; f < framesToStep; f++) boot.update(dt)
    assert.ok(boot.run.plasmaCooldown > 9.7, `${hz}Hz mobile=${mobileMode}: short tap must fire plasma cannon`)
    assert.equal(boot.run.cannon.charges, cannonBeforePause - 1, `${hz}Hz mobile=${mobileMode}: short tap must fire 1 animal cannon charge`)
  }
}

// Level clear must always reach the result page: even if effects throw on the clearing frame,
// or the run was already 'result' before this frame (resume from pause / restored save).
{
  newEnvironment()
  const boot = newBoot()
  let effectsThrow = true
  boot.world = {
    reset() {},
    setMenuPose() {},
    handleEvents() { if (effectsThrow) throw new Error('effects boom'); return [] },
    draw() {},
    projectToScreen() { return { x: 0, y: 0, front: false } },
  }
  boot.sfx = { play() {}, stopAll() {}, setFlame() {} }
  boot.domUi = {
    invalidate() {}, dispose() {}, measureViewport() {}, syncViewportIfChanged() {}, render() {},
    touchPad: {
      consumePresses: () => null, movement: () => ({ x: 0, z: 0 }),
      fireHeld: () => false, jumpHeld: () => false, interactHeld: () => false,
    },
  }
  boot.changePage = page => { boot.page = page }
  let wins = 0
  const origWin = boot.recordProfileClear.bind(boot)
  boot.recordProfileClear = run => { wins++; return origWin(run) }
  const origError = console.error
  console.error = () => {}
  try {
    // A. Clearing frame whose effects throw still switches to the result page.
    boot.enterLevel('barn_main', true)
    boot.run.guide?.finishIntro()
    boot.page = 'playing'
    const run = boot.run
    const origFrame = run.frame.bind(run)
    let clearNow = true
    run.frame = (dt, input) => {
      const steps = origFrame(dt, input)
      if (clearNow) { clearNow = false; run.onSuccess() }
      return steps
    }
    boot.update(1 / 60)
    assert.equal(run.state, 'result')
    assert.equal(boot.page, 'result', 'effects error on the clearing frame must not block the result page')
    assert.equal(wins, 1)

    // B. Already 'result' before the frame (e.g. resumed from pause): self-heal, no double record.
    boot.page = 'playing'
    boot.update(1 / 60)
    assert.equal(boot.page, 'result', 'a cleared run left on the playing page must switch to result')
    assert.equal(wins, 1, 'self-heal must not record the same clear twice')

    // C. Post-clear exploration then a new clear records again.
    effectsThrow = false
    run.continueAfterClear()
    boot.page = 'playing'
    boot.update(1 / 60)
    assert.equal(boot.page, 'playing')
    clearNow = true
    boot.update(1 / 60)
    assert.equal(boot.page, 'result')
    assert.equal(wins, 2, 'a later clear after continueAfterClear is recorded again')
    assert.equal(boot.profile.data.best.barn_main.clears, 1, 'my records count the same run only once')
    assert.equal(boot.profile.data.recent.length, 1, 'one recent entry for one run')
  } finally {
    console.error = origError
  }
}

// My records profile: imported once at load, written at most every 30 s while playing,
// and backed off (never per frame) while storage keeps failing.
{
  const env = newEnvironment()
  env.values.set('needle-haystack.v2.leaderboard', JSON.stringify({ classic: [{ ms: 600000 }], endless: [], siege_classic: [], siege_boom: [] }))
  const boot = newBoot()
  assert.equal(boot.profile.data.best.barn_main.clears, 1, 'old leaderboard imported into my records')
  assert.ok(boot.profile.isUnlocked('N01') && !boot.profile.isUnlocked('V02'), 'old rows give records, not speed titles')
  assert.ok(JSON.parse(env.values.get('needle-haystack.v2.profile')).migrated, 'import is persisted')
  boot.world = { reset() {}, setMenuPose() {}, handleEvents() { return [] }, draw() {}, projectToScreen() { return { x: 0, y: 0, front: false } } }
  boot.sfx = { play() {}, stopAll() {}, setFlame() {} }
  boot.domUi = {
    invalidate() {}, dispose() {}, measureViewport() {}, syncViewportIfChanged() {}, render() {},
    touchPad: { consumePresses: () => null, movement: () => ({ x: 0, z: 0 }), fireHeld: () => false, jumpHeld: () => false, interactHeld: () => false },
  }
  boot.changePage = page => { boot.page = page }
  boot.enterLevel('barn_main', true)
  boot.run.guide?.finishIntro()
  boot.page = 'playing'
  let profileWrites = 0
  env.profileWrite = () => { profileWrites++ }
  for (let frame = 0; frame < 60 * 65; frame++) boot.update(1 / 60)
  assert.equal(profileWrites, 2, `healthy storage: one profile write per 30 s of play, got ${profileWrites}`)
  assert.ok(boot.profile.data.counters.playSec > 60, 'play time is tracked')
  profileWrites = 0
  env.failWrites = true
  for (let frame = 0; frame < 60 * 60; frame++) boot.update(1 / 60)
  assert.ok(profileWrites >= 1 && profileWrites <= 3, `failing storage: backed-off profile writes, got ${profileWrites}`)
  assert.ok(boot.profile.dirty, 'unsaved progress stays pending')
  env.failWrites = false
}

// Exercise the same Boot actions as the tower's upgrade-panel buttons, with real reward saves.
const towerKey = 'needle-haystack.v2.rogue'
function towerPanel(boot) {
  const rr = new RogueTowerRun(1000)
  boot.rogueRun = rr
  boot.run = null
  boot.page = 'rogue_panel'
  boot.enterRogueFloor = () => { boot.page = 'playing' }
  return rr
}

// 开局火种补给：看 1 次视频直接领喷火神器；失败 / 没看完 / 存档失败都不发放，也不留下回执。
{
  const env = newEnvironment(), boot = newBoot()
  let ads = 0
  let available = false, result = 'completed'
  boot.ads = { available: () => available, show: async () => { ads++; return result } }
  const rr = towerPanel(boot)
  boot.saveRogue()
  const fresh = env.values.get(towerKey)
  await boot.watchRogueFireSupply()
  assert.equal(ads, 0, 'no SDK → no video')
  assert.equal(rr.build.fireTier, 1)
  available = true
  env.failWrites = true
  await boot.watchRogueFireSupply()
  assert.equal(ads, 0, 'failed preflight cannot open a video')
  env.failWrites = false
  for (result of ['dismissed', 'failed', 'unavailable']) {
    await boot.watchRogueFireSupply()
    assert.equal(boot.rogueRun.build.fireTier, 1, result)
    assert.equal(env.values.get(towerKey), fresh)
  }
  result = 'completed'
  env.beforeWrite = (key, value) => {
    if (key === towerKey && JSON.parse(value).adRewards.grantedAdIds.length) throw Error('quota')
  }
  await boot.watchRogueFireSupply()
  assert.equal(boot.rogueRun.build.fireTier, 1, 'reward rolled back when its save fails')
  assert.equal(boot.rogueRun.adRewards.grantedAdIds.length, 0)
  assert.equal(boot.activeReward, null)
  env.beforeWrite = undefined
  const before = ads
  await boot.watchRogueFireSupply()
  const snap = JSON.parse(env.values.get(towerKey))
  assert.equal(ads, before + 1)
  assert.equal(snap.build.fireTier, 4, 'one video goes from matches straight to the fire god weapon')
  assert.equal(snap.build.weaponId, 'RW_INCIN')
  assert.equal(boot.rogueRun.build.usesStarterTool(), false)
  assert.equal(snap.adRewards.grantedAdIds.length, 1, 'only one video for the fire god weapon')
  const calls = ads
  await boot.watchRogueFireSupply()
  assert.equal(ads, calls, 'supply finished')
}

// 已经用金币买到打火机 / 喷灯：同样只看 1 次视频直接换成喷火神器。
{
  newEnvironment()
  const boot = newBoot()
  let ads = 0
  boot.ads = { available: () => true, show: async () => { ads++; return 'completed' } }
  const rr = towerPanel(boot)
  rr.build.fireTier = 3
  await boot.watchRogueFireSupply()
  assert.equal(ads, 1)
  assert.equal(rr.build.fireTier, 4)
  assert.equal(rr.build.ownsWeapon('RW_INCIN'), true)
  assert.equal(rr.build.weaponId, 'RW_INCIN')
}

// 宝箱神装解锁：一次只放一个视频；取消、换局后的迟到回调都不能发放。
{
  const env = newEnvironment(), boot = newBoot()
  const rr = towerPanel(boot)
  rr.build.pendingWeapons.push('RW_PLASMA')
  let finish, calls = 0
  boot.ads = { available: () => true, show: () => { calls++; return new Promise(r => { finish = r }) } }
  const pending = boot.watchRogueGodUnlock('RW_PLASMA')
  await boot.watchRogueGodUnlock('RW_PLASMA')
  await boot.watchRogueFreeUpgrade()
  assert.equal(calls, 1, 'one request at a time')
  boot.cancelActiveAd()
  finish('completed')
  await pending
  assert.equal(boot.rogueRun.build.ownsWeapon('RW_PLASMA'), false)
  const stale = boot.watchRogueGodUnlock('RW_PLASMA')
  const replacement = towerPanel(boot)
  replacement.build.pendingWeapons.push('RW_PLASMA')
  finish('completed')
  await stale
  assert.equal(boot.rogueRun, replacement)
  assert.equal(replacement.adRewards.grantedAdIds.length, 0)
  assert.equal(replacement.build.ownsWeapon('RW_PLASMA'), false)
  await boot.watchRogueGodUnlock('RW_LASER')
  assert.equal(calls, 2, 'a weapon that never dropped cannot be unlocked')
  // From the chest-drop popup: unlocking closes it and goes back where it was opened from
  boot.page = 'rogue_drop'
  boot.rogueDropReturn = 'rogue_panel'
  boot.rogueGodFocus = 'RW_PLASMA'
  const unlock = boot.watchRogueGodUnlock('RW_PLASMA')
  finish('completed')
  await unlock
  const snap = JSON.parse(env.values.get(towerKey))
  assert.equal(snap.build.weapons.RW_PLASMA.lv, 1)
  assert.equal(snap.build.weaponId, 'RW_PLASMA')
  assert.deepEqual(snap.build.pendingWeapons, [])
  assert.equal(snap.adRewards.grantedAdIds.length, 1)
  assert.equal(snap.pendingDraft, undefined)
  assert.equal(boot.rogueGodFocus, null, 'the popup closes')
  assert.equal(boot.page, 'rogue_panel')
  // Free upgrade: once per floor, then spent without coins (on weapons too while ROGUE_TICKETS_ON_WEAPONS is on)
  const free = boot.watchRogueFreeUpgrade()
  finish('completed')
  await free
  assert.equal(boot.rogueRun.build.freeTickets, 1)
  assert.match(boot.notice, ROGUE_TICKETS_ON_WEAPONS ? /，任选一项点「免费升级」/ : /在「属性」里任选一项/)
  await boot.watchRogueFreeUpgrade()
  assert.equal(calls, 4, 'second free upgrade on the same floor never opens a video')
  assert.equal(boot.rogueWallet(), 0)
  boot.buyRogueUpgrade('w:RW_PLASMA')
  if (ROGUE_TICKETS_ON_WEAPONS) {
    assert.equal(boot.rogueRun.build.weaponLvOf('RW_PLASMA'), 2)
    assert.equal(boot.rogueRun.build.freeTickets, 0)
  } else {
    assert.equal(boot.rogueRun.build.weaponLvOf('RW_PLASMA'), 1, 'weapons always cost coins')
    assert.equal(boot.notice, '金币不足，还差 150 金币')
    assert.equal(boot.rogueRun.build.freeTickets, 1)
    boot.buyRogueUpgrade('b:RB_SPRINT')
    assert.equal(boot.rogueRun.build.baseLv('RB_SPRINT'), 1)
    assert.equal(boot.rogueRun.build.freeTickets, 0)
  }
  assert.equal(boot.rogueRun.build.upgradesBought, 0)
}

// 塔内神装和外面的商品无关：机甲 / 飓风单品不再解锁塔里的神装；免广告卡只是免看视频。
for (const purchase of ['buyMechaSkin', 'buyStormVacuum', 'buyAdFreePass']) {
  const env = newEnvironment(), boot = newBoot()
  await boot[purchase]()
  let ads = 0
  boot.ads = { available: () => true, show: async () => { ads++; return 'dismissed' } }
  const rr = towerPanel(boot)
  rr.build.pendingWeapons.push('RW_PLASMA', 'RW_VACUUM')
  await boot.watchRogueGodUnlock('RW_PLASMA')
  await boot.watchRogueGodUnlock('RW_VACUUM')
  await boot.watchRogueFireSupply()
  await boot.watchRogueFreeUpgrade()
  const adFree = purchase === 'buyAdFreePass'
  assert.equal(ads, adFree ? 0 : 4)
  assert.equal(boot.rogueRun.build.ownsWeapon('RW_PLASMA'), adFree)
  assert.equal(boot.rogueRun.build.ownsWeapon('RW_VACUUM'), adFree, `${purchase} does not unlock tower weapons`)
  assert.equal(boot.rogueRun.build.fireTier, adFree ? 4 : 1)
  assert.equal(boot.rogueRun.build.ownsWeapon('RW_INCIN'), adFree, 'ad-free pass: the fire god weapon in one tap')
  assert.equal(boot.rogueRun.build.freeTickets, adFree ? 1 : 0)
  if (adFree) {
    env.uid = 'another_player'
    await boot.iap.ensureReady(true)
    const other = towerPanel(boot)
    other.build.pendingWeapons.push('RW_PLASMA')
    await boot.watchRogueGodUnlock('RW_PLASMA')
    assert.equal(other.build.ownsWeapon('RW_PLASMA'), false, 'previous account cannot waive the video')
  }
}

// 金币升级：层间花塔里带着的金币，局内花本层钱包；面板关闭后进入下一层。
{
  const env = newEnvironment(), boot = newBoot()
  boot.ads = { available: () => false, show: async () => { throw Error('coin upgrade opened SDK') } }
  const rr = towerPanel(boot)
  rr.coins = 120
  boot.buyRogueUpgrade('b:RB_SPRINT')
  assert.equal(rr.build.baseLv('RB_SPRINT'), 1)
  assert.equal(rr.coins, 90, 'rare Lv0→1 costs 30')
  boot.buyRogueUpgrade('b:RB_SPRINT')
  assert.equal(rr.build.baseLv('RB_SPRINT'), 2)
  assert.equal(rr.coins, 45, 'rare Lv1→2 costs 45')
  boot.buyRogueUpgrade('b:RB_SPRINT')
  assert.equal(rr.build.baseLv('RB_SPRINT'), 2, 'not enough coins')
  assert.equal(boot.notice, '金币不足，还差 25 金币', 'Lv2→3 costs 70')
  rr.coins = 100
  boot.buyRogueFireTier()
  assert.equal(rr.build.fireTier, 2, '打火机 can be bought with coins')
  assert.equal(rr.coins, 20)
  boot.buyRogueFireTier()
  assert.equal(rr.build.fireTier, 2, '喷灯 costs 240')
  assert.equal(JSON.parse(env.values.get(towerKey)).build.fireTier, 2, 'purchase saved')
  boot.closeRoguePanel()
  assert.equal(boot.page, 'playing', 'closing the between-floor panel enters the floor')

  // In-floor: coins come from the floor wallet, the panel pauses and returns to play
  const r2 = new RogueTowerRun(77)
  const spec = r2.currentFloorSpec()
  const s = new GameSession({ levelId: spec.level.id, seed: 7, ranked: true, rogueSpec: spec, rogueBuild: r2.build })
  boot.rogueRun = r2
  boot.run = s
  boot.page = 'playing'
  boot.changePage = (page, notice = '') => { boot.page = page; boot.notice = notice } // no 3D world in this harness
  s.eco.balance = 300
  boot.openRoguePanel()
  assert.equal(boot.page, 'rogue_panel')
  boot.buyRogueFireTier()
  boot.buyRogueUpgrade('b:RB_TIME')
  assert.equal(s.eco.balance, 300 - 80 - 40, '打火机 80 + 时间沙漏 (epic) Lv0→1 40')
  assert.equal(s.toolDef().id, 'T02', 'the floor holds the new starter tool at once')
  assert.equal(r2.build.baseLv('RB_TIME'), 1)
  boot.closeRoguePanel()
  assert.equal(boot.page, 'playing')

  // Chest drop popup: pauses the floor, closing leaves the offer for 5 minutes, then it expires
  r2.build.rollGodDrop(4, 0, 0)
  const dropped = r2.build.pendingWeapons[0]
  boot.openRogueGodOffer(dropped)
  assert.equal(boot.page, 'rogue_drop')
  assert.equal(boot.rogueGodFocus, dropped)
  boot.closeRogueGodOffer()
  assert.equal(boot.page, 'playing', 'closing returns to the floor')
  assert.equal(boot.rogueGodFocus, null)
  assert.deepEqual(r2.build.pendingWeapons, [dropped], 'the offer stays (HUD top button)')
  boot.openRogueGodOffer(dropped)
  assert.equal(boot.page, 'rogue_drop', 'the HUD button reopens it')
  r2.build.pendingUntil[dropped] = Date.now() - 1
  boot.nextRogueOfferCheck = 0
  boot.expireRogueOffers()
  assert.deepEqual(r2.build.pendingWeapons, [])
  assert.equal(boot.page, 'playing', 'an expired offer closes its popup')
  boot.openRogueGodOffer(dropped)
  assert.equal(boot.page, 'playing', 'expired offers cannot be reopened')
}

// 涨价后（免广告卡 ¥4.9、两把武器各 ¥2.9）：已购买的权益按账号与订单号保存，与价格无关，
// 重启后仍免广告并带两把武器，再点购买也不会重复扣费。
{
  const env = newEnvironment()
  const paid = newBoot()
  await paid.buyAdFreePass()
  const calls = env.calls.length
  const later = newBoot()
  await later.iap.ensureReady()
  assert.equal(later.hasAdFreePass(), true)
  assert.equal(later.hasMechaSkin(), true)
  assert.equal(later.hasStormVacuum(), true)
  await later.buyAdFreePass()
  await later.buyMechaSkin()
  await later.buyStormVacuum()
  assert.equal(env.calls.length, calls, 'owned accounts are never charged again')
}

console.log('PASS Boot/IAP recovery, account synchronization, dialog feedback, atomic ad-free rewards, order locks, late callbacks, autosave backoff/recovery and Mecha multi-SKU')
