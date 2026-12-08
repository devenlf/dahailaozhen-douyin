import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { baiduBootstrap } from './analytics-bootstrap.mjs'

const js = await build({
  entryPoints: ['assets/scripts/Analytics.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const analytics = await import('data:text/javascript;base64,' + Buffer.from(js.outputFiles[0].contents).toString('base64'))

// 1. Safe no-op when window is absent (Node / non-DOM runtimes)
delete globalThis.window
analytics.resetAnalyticsState()
analytics.trackPage('/home')
analytics.trackEvent('gameplay', 'level_start', 'barn_main:new')
analytics.trackAd('request', 'coin-support', 50)

// 2. Auto-initializes window._hmt and records normalized, deduplicated pageviews + events
globalThis.window = {}
analytics.resetAnalyticsState()

analytics.trackPage('home')
analytics.trackPage('/home')
analytics.trackPage('/playing/barn_main')
analytics.trackPage('/playing/barn_main')
analytics.trackPage('/shop')

analytics.trackAssetsLoaded(1234.6)
analytics.trackAssetsError()
analytics.trackLevelStart('barn_main', false)
analytics.trackLevelStart('barn_boom', true)
analytics.trackNeedleExposed('barn_main')
analytics.trackLevelClear('barn_main', 87.4)
analytics.trackLevelTimeup('disaster_v1')
analytics.trackEndlessStageClear(3, 'E03')
analytics.trackEndlessFinish(3, 145600)
analytics.trackSkillBuy('T02', 'barn_main')
analytics.trackAd('request', 'coin-support', 50)
analytics.trackAd('complete', 'coin-support', 50)
analytics.trackAd('dismiss', 'boom-supply', 1)
analytics.trackAd('fail', 'endless-revive', 60)
analytics.trackAd('cancel', 'disaster-aid', 2)
analytics.trackAd('complete', 'mecha-trial', 60)
analytics.trackAd('complete', 'storm-trial', 60)
analytics.trackMechaSkinToggle(true)
analytics.trackMechaSkinToggle(false)
analytics.trackStormVacuumToggle(true)
analytics.trackStormVacuumToggle(false)

assert.deepEqual(globalThis.window._hmt, [
  ['_trackPageview', '/home'],
  ['_trackPageview', '/playing/barn_main'],
  ['_trackPageview', '/shop'],
  ['_trackEvent', 'lifecycle', 'assets_loaded', 'web-mobile', 1235],
  ['_trackEvent', 'lifecycle', 'assets_error', 'web-mobile'],
  ['_trackEvent', 'gameplay', 'level_start', 'barn_main:new'],
  ['_trackEvent', 'gameplay', 'level_start', 'barn_boom:resume'],
  ['_trackEvent', 'gameplay', 'needle_exposed', 'barn_main'],
  ['_trackEvent', 'gameplay', 'level_clear', 'barn_main', 87],
  ['_trackEvent', 'gameplay', 'level_timeup', 'disaster_v1'],
  ['_trackEvent', 'gameplay', 'endless_stage_clear', '3:E03', 3],
  ['_trackEvent', 'gameplay', 'endless_finish', 'stages_3', 146],
  ['_trackEvent', 'shop', 'skill_buy', 'T02@barn_main'],
  ['_trackEvent', 'ad', 'ad_request', 'coin-support', 50],
  ['_trackEvent', 'ad', 'ad_complete', 'coin-support', 50],
  ['_trackEvent', 'ad', 'ad_dismiss', 'boom-supply', 1],
  ['_trackEvent', 'ad', 'ad_fail', 'endless-revive', 60],
  ['_trackEvent', 'ad', 'ad_cancel', 'disaster-aid', 2],
  ['_trackEvent', 'ad', 'ad_complete', 'mecha-trial', 60],
  ['_trackEvent', 'ad', 'ad_complete', 'storm-trial', 60],
  ['_trackEvent', 'gameplay', 'mecha_skin_toggle', 'on'],
  ['_trackEvent', 'gameplay', 'mecha_skin_toggle', 'off'],
  ['_trackEvent', 'gameplay', 'storm_vacuum_toggle', 'on'],
  ['_trackEvent', 'gameplay', 'storm_vacuum_toggle', 'off'],
])

// 3. Preserves non-Array _hmt runtime object replaced by loaded hm.js
const runtimeEvents = []
const loadedHmtObj = {
  push(cmd) {
    runtimeEvents.push(cmd)
  },
}
globalThis.window = { _hmt: loadedHmtObj }
analytics.resetAnalyticsState()
analytics.trackPage('/scenes')
analytics.trackLevelStart('barn_boom', false)
assert.equal(globalThis.window._hmt, loadedHmtObj, 'must not overwrite loaded hm.js _hmt object')
assert.deepEqual(runtimeEvents, [
  ['_trackPageview', '/scenes'],
  ['_trackEvent', 'gameplay', 'level_start', 'barn_boom:new'],
])

// 4. Throwing _hmt.push never breaks gameplay
globalThis.window = {
  _hmt: {
    push() {
      throw new Error('blocked by adblocker')
    },
  },
}
analytics.resetAnalyticsState()
assert.doesNotThrow(() => {
  analytics.trackPage('/home')
  analytics.trackEvent('ad', 'ad_complete', 'coin-support', 100)
})

// 4. Verify build.mjs injects the configured Baidu Tongji siteId
const buildScript = await readFile('tools/build.mjs', 'utf8')
assert.ok(buildScript.includes('id="baidu-tongji-sdk"'), 'build.mjs must inject baidu-tongji-sdk')
assert.ok(buildScript.includes('68e2b499270de2c40bdc036265d8d687'), 'build.mjs must include the verified Baidu Tongji siteId')

// 5. Foreground timing, deduplicated milestones, tutorial steps and save resume.
globalThis.window = {}
analytics.resetAnalyticsState()
let now = 0
let reads = 0, writes = 0
const local = new Map()
const storage = {
  getItem(key) { reads++; return local.get(key) ?? null },
  setItem(key, value) { writes++; local.set(key, value) },
}
const funnel = new analytics.GameFunnel(() => now)
funnel.start(storage)
funnel.start(storage)
funnel.assetsReady(2500)
funnel.assetsReady(2500)
funnel.pageChanged('home')
funnel.pageChanged('home')
funnel.chooseMode('barn_test')
funnel.beginRun('barn_test', false)
funnel.pageChanged('playing')
now = 10000
funnel.milestone('first_move')
funnel.milestone('first_move')
funnel.milestone('first_action')
funnel.guide(['g_intro'], 'g_walk')
funnel.guide(['g_intro'], 'g_walk')
now = 15000
funnel.progress(26)
funnel.progress(26)
now = 20000
funnel.background()
funnel.background()
now = 140000
funnel.tick()
funnel.foreground()
funnel.foreground()
now = 150000
for (let index = 0; index < 10000; index++) funnel.tick()
funnel.progress(80)
funnel.outcome('complete')
funnel.outcome('complete')
funnel.leaveRun('home')
assert.equal(reads, 1, 'frame sampling must not read browser storage')
assert.equal(writes, 1, 'frame sampling must not write browser storage')
const events = () => window._hmt.filter(row => row[0] === '_trackEvent')
const matching = (category, action) => events().filter(row => row[1] === category && row[2] === action)
assert.equal(matching('flow', 'app_start').length, 1)
assert.deepEqual(matching('flow', 'app_start')[0], ['_trackEvent', 'flow', 'app_start', 'first'])
assert.equal(matching('flow', 'assets_ready').length, 1)
assert.equal(matching('flow', 'home_view').length, 1)
assert.equal(matching('gameplay_detail', 'first_move').length, 1)
assert.equal(matching('gameplay_detail', 'first_move')[0][4], 10)
assert.equal(matching('tutorial', 'step_complete').length, 1)
assert.equal(matching('tutorial', 'step_view').length, 1)
for (const percent of [10, 25, 50, 75]) assert.equal(matching('gameplay_detail', `progress_${percent}`).length, 1)
assert.equal(matching('flow', 'background').length, 1)
assert.equal(matching('flow', 'foreground').length, 1)
assert.equal(matching('flow', 'foreground')[0][4], 120, 'background duration is separate from active duration')
assert.equal(matching('flow', 'run_complete').length, 1)
assert.equal(matching('flow', 'run_complete')[0][4], 30, 'two minutes in background must not become play time')
assert.equal(matching('flow', 'active_30s').length, 1)
assert.equal(matching('flow', 'run_exit').length, 0, 'leaving a completed result is not early abandonment')

// A resumed save does not inflate conversions for progress already reached.
funnel.beginRun('barn_main', true, 60)
funnel.progress(60)
assert.equal(matching('gameplay_detail', 'progress_10').length, 1)
funnel.progress(75)
assert.equal(matching('gameplay_detail', 'progress_75').length, 2)
funnel.shopRejected('insufficient_coins')
funnel.shopRejected('insufficient_coins')
assert.equal(matching('gameplay_detail', 'shop_insufficient_coins').length, 1)
funnel.outcome('failed')
funnel.leaveRun('home')
assert.equal(matching('flow', 'run_exit_failed').length, 1)
assert.equal(matching('flow', 'run_exit').length, 0)

// Fixed action/placement pairs remain bounded and deduplicated without a shared
// cap that could drop a terminal result after retaining the attempt.
funnel.beginRun('barn_boom', false)
for (let repeat = 0; repeat < 100; repeat++) {
  for (const placement of ['coin-support', 'boom-supply', 'boom-firepower', 'escape-supply', 'endless-revive', 'disaster-aid']) {
    for (const stage of ['attempt', 'sdk_called', 'video_complete', 'granted', 'cancelled', 'dismissed', 'sdk_failed']) {
      funnel.reward(stage, placement, 4000)
    }
    funnel.rewardRejected('storage', placement)
  }
}
assert.equal(events().filter(row => row[1] === 'ad_flow').length, 48)
assert.equal(matching('ad_flow', 'granted').length, 6, 'every recorded placement must retain its grant terminal')
funnel.purchase('attempt', 'shop')
funnel.purchase('success', 'shop', 9000)
assert.equal(matching('iap_flow', 'attempt').length, 1)
assert.equal(matching('iap_flow', 'success').length, 1, 'prior ad details cannot exhaust the payment result budget')
funnel.pageHide()
funnel.pageHide()
assert.equal(matching('flow', 'page_leave').length, 1)
funnel.pageShow()
funnel.pageHide()
assert.equal(matching('flow', 'page_leave').length, 2, 'BFCache restore starts another observable page interval')

// UI rerenders cannot inflate view counts; dynamic strings never become labels.
for (let index = 0; index < 100; index++) analytics.trackUiFunnel('iap_entry_view', 'home')
assert.equal(matching('flow_ui', 'iap_entry_view').length, 1)
analytics.trackUiFunnel('iap_entry_click', 'uid=private-order-123')
analytics.trackUiFunnel('not-a-defined-action', 'home')
assert.ok(!JSON.stringify(events()).includes('private-order-123'))
assert.equal(matching('flow_ui', 'iap_entry_click')[0][3], 'other:first')
for (let index = 0; index < 100; index++) analytics.trackUiFunnel('iap_entry_click', 'home')
analytics.trackUiFunnel('iap_entry_view', 'endless')
assert.equal(matching('flow_ui', 'iap_entry_view').length, 2, 'real clicks must not consume the later exposure budget')
assert.equal(matching('flow_ui', 'iap_entry_click').length, 101)

// Opening a historical result/failed save is not a new outcome or active run.
funnel.leaveRun('home')
const exitsBeforeCompletedSave = matching('flow', 'run_exit').length
funnel.beginRun('E01', true, 100, [], 'result')
funnel.beginRun('E02', false)
assert.equal(matching('flow', 'run_open_completed').length, 1)
assert.equal(matching('flow', 'run_exit').length, exitsBeforeCompletedSave)
funnel.leaveRun('home')
const failuresBeforeOpen = matching('flow', 'run_failed').length
const failedExitsBeforeOpen = matching('flow', 'run_exit_failed').length
funnel.beginRun('disaster_v1', true, 20, [], 'timeup')
funnel.leaveRun('home')
assert.equal(matching('flow', 'run_open_failed').length, 1)
assert.equal(matching('flow', 'run_failed').length, failuresBeforeOpen)
assert.equal(matching('flow', 'run_exit_failed').length, failedExitsBeforeOpen + 1)

const returning = new analytics.GameFunnel(() => now)
returning.start(storage)
assert.equal(matching('flow', 'app_start').at(-1)[3], 'returning')
const blockedStorage = new analytics.GameFunnel(() => now)
assert.doesNotThrow(() => blockedStorage.start({ getItem() { throw new Error('blocked') }, setItem() {} }))
assert.equal(matching('flow', 'app_start').at(-1)[3], 'unknown')

// 6. Exercise the production Boot transaction boundaries, not only helpers.
const bootBundle = await build({
  stdin: { contents: "export { Boot } from './assets/scripts/Boot'; export { GameSession } from './assets/scripts/game/session'", resolveDir: resolve('.') },
  bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2020',
  tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
  plugins: [{ name: 'analytics-engine-boundaries', setup(builder) {
    builder.onResolve({ filter: /^(cc|\.\/World|\.\/Sfx|\.\/ui\/DomUi|\.\/ui\/dom-env|\.\/ui\/MiniDomLayer)$/ }, args => ({ path: args.path, namespace: 'analytics-stub' }))
    builder.onLoad({ filter: /.*/, namespace: 'analytics-stub' }, args => ({ loader: 'js', contents:
      args.path === 'cc'
        ? 'export class Component { isValid=true }; export const _decorator={ccclass:()=>value=>value}; export const sys={localStorage:globalThis.__analyticsTestStorage}; export const director={}; export const game={on(){},off(){}}; export const Game={},ResolutionPolicy={},screen={},view={on(){},off(){},setDesignResolutionSize(){}};'
        : args.path === './World' ? 'export class World {}' : args.path === './Sfx' ? 'export class Sfx {}'
        : args.path === './ui/dom-env' ? 'export const useMiniDom = false; export function getMiniDom() { return null }'
        : args.path === './ui/MiniDomLayer' ? 'export class MiniDomLayer {}' : 'export class DomUi {}',
    }))
  } }],
})
const bootData = new Map()
globalThis.__analyticsTestStorage = {
  getItem: key => bootData.get(key) ?? null,
  setItem: (key, value) => bootData.set(key, value),
  removeItem: key => bootData.delete(key),
}
globalThis.localStorage = globalThis.__analyticsTestStorage
globalThis.window = { crypto: webcrypto }
const { Boot, GameSession } = await import('data:text/javascript;base64,' + Buffer.from(bootBundle.outputFiles[0].contents).toString('base64'))
const boot = new Boot()
boot.domUi = { invalidate() {}, dispose() {} }
boot.sfx = { play() {}, stopAll() {} }
boot.clearInputs = () => {}
boot.showToast = () => {}
boot.saveCurrent = () => true
boot.run = new GameSession({ levelId: 'barn_main', seed: 1 })
boot.page = 'shop'
boot.funnel.start(globalThis.__analyticsTestStorage)
boot.funnel.beginRun('barn_main', false)
boot.funnel.pageChanged('shop')
boot.ads = { available: () => true, show: async () => 'completed' }
await boot.watchCoinSupport()
await boot.watchCoinSupport()
assert.equal(matching('ad', 'ad_complete').length, 2, 'legacy ad totals must still count each grant')
assert.equal(matching('ad_flow', 'sdk_called').length, 1, 'detailed placement path is sampled once per run')
assert.equal(matching('ad_flow', 'video_complete').length, 1)
assert.equal(matching('ad_flow', 'granted').length, 1)
boot.ads = { available: () => false, show: async () => { throw new Error('unavailable SDK must not be called') } }
await boot.watchCoinSupport()
assert.equal(matching('ad_flow', 'reject_unavailable').length, 1)
const privateOutcome = { kind: 'unknown', uid: 'private-player-id', cpOrderId: 'private-order-id', message: 'private-error-text' }
boot.iap = { purchase: async () => privateOutcome, uid: privateOutcome.uid }
await boot.buyAdFreePass()
boot.showIapOutcome(privateOutcome)
assert.equal(matching('iap', 'iap_unknown').length, 1, 'redrawing purchase feedback cannot duplicate the result event')
assert.equal(matching('iap_flow', 'attempt').length, 1)
assert.equal(matching('iap_flow', 'unknown').length, 1)
assert.ok(!JSON.stringify(events()).match(/private-player-id|private-order-id|private-error-text/))
boot.onDestroy()

// 7. The pre-engine bootstrap reports startup failures at most once per type,
// does not transmit error details, and loads the verified statistics script async.
const handlers = new Map()
const inserted = []
const bootstrapWindow = { addEventListener: (name, callback) => handlers.set(name, callback) }
const bootstrapContext = {
  window: bootstrapWindow,
  document: {
    createElement: () => ({}),
    getElementsByTagName: () => [{ parentNode: { insertBefore: element => inserted.push(element) } }],
  },
}
runInNewContext(baiduBootstrap('68e2b499270de2c40bdc036265d8d687'), bootstrapContext)
assert.equal(inserted.length, 1)
assert.equal(inserted[0].async, true)
assert.equal(inserted[0].src, 'https://hm.baidu.com/hm.js?68e2b499270de2c40bdc036265d8d687')
for (let index = 0; index < 5; index++) {
  handlers.get('error')({ target: { tagName: 'SCRIPT', src: 'private-order-123' } })
  handlers.get('error')({ target: bootstrapWindow, message: 'sid=secret_session' })
  handlers.get('unhandledrejection')({ reason: new Error('token=secret_payment') })
}
const bootstrapEvents = JSON.parse(JSON.stringify(bootstrapContext._hmt))
assert.deepEqual(bootstrapEvents.map(row => row[2]), ['document_start', 'script_load_error', 'runtime_error', 'unhandled_rejection'])
assert.ok(!JSON.stringify(bootstrapEvents).match(/private-order|secret_session|secret_payment/))
assert.doesNotThrow(() => runInNewContext(baiduBootstrap('68e2b499270de2c40bdc036265d8d687'), {
  ...bootstrapContext, _hmt: { push() { throw new Error('blocked statistics') } },
}))
assert.throws(() => baiduBootstrap('invalid-site-id'))

console.log('PASS analytics compatibility, bounded funnels, milestones, foreground timing, resume semantics, privacy and pre-engine bootstrap')
