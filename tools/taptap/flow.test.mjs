// 抖音版（TAPTAP_RULES）flow 条目：广告武器礼包、补给自动弹出、主页 / 结算 / 无尽卡等流程界面。
// 数值与文案对照 TapTap Lua（大海捞针/TapTap/maker工程/scripts/）。
// 1) 局内规则：loadTapTap 加载 session / config / adweapons / Ads；
// 2) Boot 流程：同 tools/test-iap-flow.mjs，只替换引擎与渲染边界；
// 3) 界面：DomUi 跑在 minidom 上（同抖音小游戏），只断言按钮与文字。
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { loadTapTap, mkInput } from './_load.mjs'

// ---------------------------------------------------------------- 1. 局内规则
const S = await loadTapTap([
  './assets/scripts/game/config.ts',
  './assets/scripts/game/session.ts',
  './assets/scripts/game/adweapons.ts',
  './assets/scripts/game/rogue_tower.ts',
  './assets/scripts/Ads.ts',
])
const { GameSession, TOOLS, STEP_SEC, AD_WEAPON_OFFERS, RogueTowerRun, newAdRewardRequest, mechaTrial, stormTrial } = S
const stepFor = (s, sec) => {
  const out = []
  for (let i = 0, n = Math.round(sec / STEP_SEC); i < n; i++) {
    s.fixedStep(STEP_SEC, mkInput())
    out.push(...s.popEvents())
  }
  return out
}
const unlocks = evs => evs.filter(e => e.type === 'AdWeaponUnlocked').map(e => e.id)

// A-03：T07 是独立工具（LUA/game/config.lua:339），不进金币商店
{
  const t07 = TOOLS.find(t => t.id === 'T07')
  assert.ok(t07, 'TAPTAP_RULES 下 TOOLS 里有 T07')
  assert.deepEqual([t07.name, t07.rateUPerSec, t07.radiusM, t07.rangeM, t07.cadence, t07.fire, t07.adOnly], ['超载蓝焰', 216, 1.55, 7.15, null, true, true])
  assert.equal(TOOLS.indexOf(t07), 7, '数字键 8 = T07（LUA/app/Hud.lua:509 「1-8 切换工具」）')
  assert.deepEqual(AD_WEAPON_OFFERS.map(o => [o.id, o.toolId, o.unlockSec]), [['ad_vacuum', 'T06', 60], ['ad_blue_flame', 'T07', 180]])
  assert.deepEqual(AD_WEAPON_OFFERS[0].bonusItems, [{ id: 'W01', level: 1 }])
}

// A-01：本局有效游玩满 60 / 180 秒各发一次解锁事件；暂停 / 商店不计时
{
  const s = new GameSession({ levelId: 'barn_main', seed: 7 })
  let v = s.adWeaponView()
  assert.equal(v.enabled, true)
  assert.deepEqual(v.offers.map(o => [o.state, o.waitSec]), [['locked', 60], ['locked', 180]])
  assert.equal(s.claimAdWeapon('ad_vacuum'), null, '没到 1 分钟不能领')

  s.playTime = 59.9
  s.state = 'shop'
  assert.equal(s.frame(1, mkInput()), 0)
  assert.equal(s.playTime, 59.9, '商店 / 暂停时不计游玩时间')
  s.state = 'playing'
  const ev60 = stepFor(s, 0.2)
  assert.deepEqual(unlocks(ev60), ['ad_vacuum'], '满 60 秒发一次 AdWeaponUnlocked')
  assert.equal(ev60.find(e => e.type === 'AdWeaponUnlocked').name, '飓风吸草器礼包')
  assert.deepEqual(unlocks(stepFor(s, 1)), [], '同一档只发一次')
  v = s.adWeaponView()
  assert.equal(v.status, 'ready')
  assert.equal(v.readyOffer.id, 'ad_vacuum')

  // 看完视频：本局永久拥有 T06 + W01 Lv1 并装备（LUA/game/adweapons.lua:127-146）
  const o = s.claimAdWeapon('ad_vacuum')
  assert.equal(o.id, 'ad_vacuum')
  assert.equal(s.eco.equipped, 'T06')
  assert.equal(s.eco.level('W01'), 1)
  assert.equal(s.eco.owned('T05'), false)
  assert.equal(s.adWeaponView().offers[0].state, 'owned')
  assert.equal(s.claimAdWeapon('ad_vacuum'), null, '每局 1 次')

  s.playTime = 179.9
  assert.deepEqual(unlocks(stepFor(s, 0.2)), ['ad_blue_flame'], '满 180 秒解锁超载蓝焰')
  assert.equal(s.adWeaponView().readyOffer.id, 'ad_blue_flame')

  // 回执失败回滚：礼包记录也一起回到领取前
  const rollback = s.captureRewardRollback()
  assert.ok(s.claimAdWeapon('ad_blue_flame'))
  rollback()
  assert.equal(s.eco.owned('T07'), false)
  assert.equal(s.adWeaponView().offers[1].state, 'ready')

  // A-03：领取蓝焰只给 T07，不送 T05；吃 F02（射程 7.15 + 0.5/级）
  assert.ok(s.claimAdWeapon('ad_blue_flame'))
  assert.equal(s.eco.equipped, 'T07')
  assert.equal(s.eco.owned('T05'), false, '领取超载蓝焰不送焚烧器 T05')
  let d = s.toolDef()
  assert.deepEqual([d.id, d.rateUPerSec, d.radiusM, d.rangeM, d.fire, d.mechaSkin], ['T07', 216, 1.55, 7.15, true, true])
  s.eco.levels.F02 = 2
  d = s.toolDef()
  assert.ok(Math.abs(d.rangeM - 8.15) < 1e-9, `F02 Lv2 射程 = 7.15 + 1.0，实际 ${d.rangeM}`)
  assert.ok(Math.abs(d.rateUPerSec - 216 * 1.24) < 1e-9)
  assert.ok(Math.abs(d.radiusM - 1.55 * 1.16) < 1e-9)
  // 等离子炮只在手持 T07 时可用（adweapons.lua:173-175），10 秒冷却
  assert.equal(s.plasmaAvailable(), true)
  assert.equal(s.firePlasmaCannon().ok, true)
  assert.equal(s.plasmaCooldown, 10)
  assert.equal(s.equip('T06'), true)
  assert.equal(s.plasmaAvailable(), false)
  assert.equal(s.adWeaponView().status, 'complete')

  // 存档记住本局领过的礼包；旧快照没有这个字段时按空记录读取
  const snap = JSON.parse(JSON.stringify(s.snapshot()))
  assert.deepEqual(snap.adWeapons, { claimed: ['ad_blue_flame', 'ad_vacuum'], notified: ['ad_blue_flame', 'ad_vacuum'] })
  const back = GameSession.fromSnapshot(snap)
  assert.deepEqual(back.adWeaponView().offers.map(x => [x.state, x.claimed]), [['owned', true], ['owned', true]])
  assert.equal(back.eco.owned('T07'), true)
  delete snap.adWeapons
  const old = GameSession.fromSnapshot(snap)
  assert.deepEqual(old.adWeapons.snapshot(), { claimed: [], notified: [] })
  assert.equal(old.adWeaponView().status, 'complete', '工具已在本局经济里：两档都算已拥有')
  assert.deepEqual(unlocks(stepFor(old, 0.1)), [], '已拥有的档到点不再弹')
}

// 已拥有对应工具（例如爆爽满配送的 T06）时，到点不弹该档（adweapons.lua:43-47、:158）
{
  const s = new GameSession({ levelId: 'farm_main', seed: 3 })
  s.eco.grant('T06')
  s.playTime = 200
  assert.deepEqual(unlocks(stepFor(s, 0.1)), ['ad_blue_flame'])
}

// A-02：教程、脱离草场、分钟救灾、无尽连闯、海草塔都不开放（LUA/game/adweapons.lua:12-17）
{
  const rr = new RogueTowerRun(11)
  const spec = rr.currentFloorSpec()
  const cases = [
    ['barn_test', new GameSession({ levelId: 'barn_test', seed: 1 })],
    ['escape_field', new GameSession({ levelId: 'escape_field', seed: 1 })],
    ['disaster_v1', new GameSession({ levelId: 'disaster_v1', seed: 1 })],
    ['E01', new GameSession({ levelId: 'E01', seed: 1 })],
    ['rogue', new GameSession({ levelId: spec.level.id, seed: 1, rogueSpec: spec, rogueBuild: rr.build })],
  ]
  for (const [name, s] of cases) {
    assert.equal(s.adWeaponView().enabled, false, `${name} 不开放广告武器`)
    s.playTime = 300
    assert.deepEqual(unlocks(stepFor(s, 0.1)), [], `${name} 到点也不弹`)
    s.playTime = 300
    assert.equal(s.claimAdWeapon('ad_vacuum'), null)
  }
  for (const [name, s] of cases.slice(2, 4)) {
    assert.equal(s.supportsMecha(), false, `${name}：旧的蓝焰试玩入口也关闭`)
    assert.equal(s.supportsStorm(), false, `${name}：旧的飓风试玩入口也关闭`)
  }
  assert.equal(new GameSession({ levelId: 'barn_boom', seed: 1 }).adWeaponView().enabled, true, '爆爽开放')
  assert.equal(new GameSession({ levelId: 'siege_classic', seed: 1 }).adWeaponView().enabled, true, '围攻开放')
}

// A-01 / Ads.ts：两个广告位改成「本局永久 1 件」，quantity 固定 1
{
  assert.equal(newAdRewardRequest(mechaTrial, 1).quantity, 1)
  assert.equal(newAdRewardRequest(stormTrial, 1).quantity, 1)
  assert.throws(() => newAdRewardRequest(mechaTrial, 60))
  assert.throws(() => newAdRewardRequest(stormTrial, 60))
}

// ---------------------------------------------------------------- 2. Boot 流程（引擎、渲染换成桩）
let environment
const storage = {
  getItem(key) { return environment.values.get(key) ?? null },
  setItem(key, value) { environment.values.set(key, String(value)) },
  removeItem(key) { environment.values.delete(key) },
}
globalThis.__flowStorage = storage
globalThis.localStorage = storage
// 画布全是空操作（createRadialGradient 等也返回它自己），只有 measureText 给个近似宽度
const fakeCtx = new Proxy({}, {
  get: (t, k) => (k === 'measureText' ? (s => ({ width: String(s).length * 7 })) : k in t ? t[k] : () => fakeCtx),
  set: (t, k, v) => { t[k] = v; return true },
})
const fakeCanvas = () => ({ width: 8, height: 8, style: {}, getContext: () => fakeCtx, addEventListener() {}, removeEventListener() {} })
globalThis.document = { getElementById: () => null, createElement: () => fakeCanvas() }
globalThis.window = { crypto: webcrypto, innerWidth: 852, innerHeight: 393 }

async function loadBoot(tag = 'h5') {
  const compiled = await build({
    stdin: {
      contents: `export { Boot } from './assets/scripts/Boot.ts'`,
      resolveDir: resolve('.'),
      loader: 'ts',
    },
    bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2020',
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
    plugins: [{
      name: 'engine-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /^(cc|\.\/World|\.\/Sfx|\.\/ui\/DomUi|\.\/ui\/dom-env|\.\/ui\/MiniDomLayer)$/ }, args => ({ path: args.path, namespace: 'engine-boundary' }))
        builder.onLoad({ filter: /.*/, namespace: 'engine-boundary' }, args => ({
          loader: 'js',
          contents: args.path === 'cc'
            ? `export class Component { isValid = true }
               export const _decorator = { ccclass: () => value => value }
               export const sys = { localStorage: globalThis.__flowStorage, isMobile: true, platform: 'WEB', Platform: { WECHAT_GAME: 'WECHAT_GAME', BYTEDANCE_MINI_GAME: 'BYTEDANCE_MINI_GAME' } }
               export const director = { root: null }
               export const game = { on() {}, off() {}, canvas: null }
               export const Game = {}, ResolutionPolicy = { FIXED_HEIGHT: 1, FIXED_WIDTH: 2 }, screen = { devicePixelRatio: 1, windowSize: { width: 960, height: 540 } }, view = { on() {}, off() {}, setDesignResolutionSize() {} }`
            : args.path === './ui/dom-env'
            ? 'export const useMiniDom = false; export function getMiniDom() { return null }'
            : `export class ${args.path.split('/').pop()} {}`,
        }))
      },
    }],
  })
  // 末尾加标记：不同平台各自一份模块实例（data: URL 相同会命中模块缓存）
  const code = Buffer.concat([Buffer.from(compiled.outputFiles[0].contents), Buffer.from(`\n// ${tag}\n`)])
  return import('data:text/javascript;base64,' + code.toString('base64'))
}
const { Boot } = await loadBoot()

function newBoot(values) {
  environment = { values: new Map(values || []) }
  const boot = new Boot()
  boot.toasts = []
  boot.world = {
    reset() {}, setMenuPose() {}, handleEvents() { return [] },
    draw(r) { r.grid.dirty.clear() }, projectToScreen() { return { x: 0, y: 0, front: false } },
  }
  boot.sfx = { play() {}, stopAll() {}, setFlame() {} }
  boot.domUi = {
    invalidate() {}, dispose() {}, measureViewport() {}, syncViewportIfChanged() {}, render() {}, setSceneMode(m) { boot.sceneModeSet = m },
    touchPad: { consumePresses: () => null, movement: () => ({ x: 0, z: 0 }), fireHeld: () => false, jumpHeld: () => false, interactHeld: () => false },
  }
  boot.clearInputs = () => {}
  const showToast = boot.showToast.bind(boot)
  boot.showToast = (text, d) => { boot.toasts.push(text); showToast(text, d) }
  boot.loadPersistentState()
  boot.ads = { available: () => true, show: async () => 'completed' }
  return boot
}
const frames = (boot, sec, dt = 0.05) => { for (let t = 0; t < sec - 1e-9; t += dt) boot.update(dt) }

// A-01：到点自动暂停并弹出礼包；领取后本局永久拥有并存档；关掉回到游戏
{
  const boot = newBoot()
  boot.enterLevel('barn_main', true)
  assert.equal(boot.page, 'playing')
  boot.run.playTime = 59.9
  frames(boot, 0.3)
  assert.equal(boot.page, 'ad_weapon', '满 60 秒自动弹出礼包')
  assert.match(boot.notice, /飓风吸草器礼包/)
  const paused = boot.run.playTime
  frames(boot, 2)
  assert.equal(boot.run.playTime, paused, '弹框期间本局暂停')
  await boot.watchAdWeapon('ad_vacuum')
  assert.equal(boot.run.eco.equipped, 'T06')
  assert.deepEqual(boot.run.adRewards.lastAdReward && [boot.run.adRewards.lastAdReward.rewardCode, boot.run.adRewards.lastAdReward.quantity], ['storm-trial', 1])
  assert.equal(boot.page, 'ad_weapon', '领完留在弹框里')
  assert.match(boot.notice, /已永久解锁并装备「飓风吸草器礼包」/)
  const saved = JSON.parse(environment.values.get('needle-haystack.v2.save.barn_main'))
  assert.deepEqual(saved.adWeapons.claimed, ['ad_vacuum'], '存档记住本局已领取的礼包')
  boot.closeAdWeapon()
  assert.equal(boot.page, 'playing')
  // 之后也能从右上角入口 / V 键再打开（暂停菜单里也行）
  assert.equal(boot.openAdWeapon('', false), true)
  assert.equal(boot.page, 'ad_weapon')
  boot.closeAdWeapon()
  boot.page = 'pause'
  assert.equal(boot.openAdWeapon('', false), true)
  boot.closeAdWeapon()
  assert.equal(boot.page, 'pause')
  // 不在游玩中（暂停、商店）到点不打断，只提示
  boot.page = 'playing'
  boot.run.playTime = 179.95
  boot.run.state = 'playing'
  boot.page = 'pause'
  assert.equal(boot.openAdWeapon('x', true), false)
  boot.page = 'playing'
  frames(boot, 0.2)
  assert.equal(boot.page, 'ad_weapon', '满 180 秒自动弹出超载蓝焰')
  await boot.watchAdWeapon('ad_blue_flame')
  assert.equal(boot.run.eco.equipped, 'T07')
  assert.equal(boot.run.eco.owned('T05'), false)
  assert.equal(boot.run.adRewards.lastAdReward.rewardCode, 'mecha-trial')
  // 旧的 60 秒试玩入口在抖音版不可用
  boot.page = 'shop'
  await boot.watchMechaTrial()
  await boot.watchStormTrial()
  assert.equal(boot.run.mechaTrialSec, 0)
  assert.equal(boot.run.stormTrialSec, 0)
}

// A-02：分钟救灾里不弹、入口打不开
{
  const boot = newBoot()
  boot.enterLevel('disaster_v1', true)
  boot.page = 'playing'
  assert.equal(boot.openAdWeapon('', false), false)
}

// B-04：试玩结束事件不再弹内购 / 试玩提示
{
  const boot = newBoot()
  boot.enterLevel('barn_main', true)
  boot.run.events.push({ type: 'StormTrialEnded' }, { type: 'MechaTrialEnded' })
  frames(boot, 0.05)
  assert.equal(boot.toasts.filter(t => /试玩已结束|¥/.test(t)).length, 0)
}

// A-06：脱离草场进场自动弹一次补给，打开即记 supplyShown；之后读档不再弹
{
  const boot = newBoot()
  boot.enterLevel('escape_field', true)
  assert.equal(boot.page, 'boost')
  assert.equal(boot.run.escape.supplyShown, true)
  boot.backToHome()
  boot.enterLevel('escape_field', false)
  assert.equal(boot.page, 'playing', 'supplyShown 已存档：读档不再自动弹')
  // 手动打开补给页也记 supplyShown（LUA/app/Game.lua:845）
  const b2 = newBoot()
  b2.enterLevel('escape_field', true)
  b2.run.escape.supplyShown = false
  b2.page = 'playing'
  b2.openBonusModal()
  assert.equal(b2.run.escape.supplyShown, true)
}

// A-07：爆爽三步没领完，读档进入也自动弹补给
{
  const boot = newBoot()
  boot.enterLevel('barn_boom', true)
  assert.equal(boot.page, 'boost')
  boot.backToHome()
  boot.enterLevel('barn_boom', false)
  assert.equal(boot.page, 'boost', '读档进入同样弹出')
}

// A-11：进入已通关的存档直接继续清理（围攻、脱离草场除外）
{
  const boot = newBoot()
  boot.enterLevel('barn_main', true)
  boot.run.onSuccess()
  assert.equal(boot.saveCurrent(), true)
  boot.backToHome()
  boot.enterLevel('barn_main', false)
  assert.equal(boot.page, 'playing')
  assert.equal(boot.run.state, 'playing')
  assert.equal(boot.run.postClear, true)
  boot.enterLevel('siege_classic', true)
  boot.run.onSuccess()
  boot.saveCurrent()
  boot.backToHome()
  boot.enterLevel('siege_classic', false)
  assert.equal(boot.page, 'result', '围攻通关存档仍看结算')
}

// A-09：「教程已通关」是持久标记：老存档补记一次，通关时记下
{
  const tutSave = JSON.stringify({ state: 'result', needle: { state: 'placed' } })
  const boot = newBoot([['needle-haystack.v2.save.barn_test', tutSave]])
  assert.equal(boot.settings.tutorialCleared, true)
  assert.equal(JSON.parse(environment.values.get('needle-haystack.v2.settings')).tutorialCleared, true)
  const fresh = newBoot()
  assert.equal(Boolean(fresh.settings.tutorialCleared), false)
  fresh.enterLevel('barn_test', true)
  fresh.run.guide.finishIntro()
  fresh.page = 'playing'
  fresh.run.onSuccess()
  frames(fresh, 0.05)
  assert.equal(fresh.page, 'result')
  assert.equal(fresh.settings.tutorialCleared, true, '教程通关后写入设置')
}

// A-12：结算页「爆爽玩法」「经典玩法」「去经典模式」回主页并打开对应模式的选场景
{
  const boot = newBoot()
  boot.enterLevel('barn_boom', true)
  boot.run.onSuccess()
  boot.page = 'result'
  boot.guideToMode('classic')
  assert.equal(boot.page, 'scenes')
  assert.equal(boot.sceneModeSet, 'classic')
  assert.equal(boot.run, null)
}

// A-13：无尽介绍卡 / 关间卡开商店并回到卡片；失败卡「重新开始」新开一局
{
  const boot = newBoot()
  boot.startEndless(true)
  assert.equal(boot.page, 'endless')
  boot.openShop()
  assert.equal(boot.page, 'shop')
  assert.equal(boot.run.state, 'playing', '从卡片进商店不改关卡状态')
  boot.closeShop()
  assert.equal(boot.page, 'endless')
  assert.equal(boot.endlessRun.status, 'intro')
  const oldRun = boot.endlessRun
  boot.endlessRun.begin()
  boot.endlessRun.onTimeUp(boot.run)
  assert.equal(boot.endlessRun.status, 'failed')
  boot.restartEndlessRun()
  assert.notEqual(boot.endlessRun, oldRun)
  assert.equal(boot.endlessRun.status, 'intro')
  assert.equal(boot.endlessRun.index, 1)
  assert.equal(boot.page, 'endless')
}

// A-08：海草塔视频当场失败后 60 秒内按「视频不可用」处理（面板露出金币兜底、续时隐藏）
{
  const boot = newBoot()
  boot.startRogueTower(true)
  assert.equal(boot.page, 'rogue_panel')
  let shows = 0
  boot.ads = { available: () => true, show: async () => { shows++; return 'failed' } }
  await boot.watchRogueFireSupply()
  assert.equal(shows, 1)
  assert.equal(boot.rogueAdDown(), true)
  assert.equal(boot.buildUiState(0, null).rogueAdAvailable, false)
  assert.equal(boot.buildUiState(0, null).adAvailable, false)
  await boot.watchRogueFireSupply()
  assert.equal(shows, 1, '窗口内不再调起视频')
  assert.match(boot.notice, /视频暂不可用/)
  boot.time += 60.5
  assert.equal(boot.rogueAdDown(), false)
  assert.equal(boot.buildUiState(0, null).rogueAdAvailable, true)
  // 看完没看完（dismissed）不算不可用
  boot.ads = { available: () => true, show: async () => 'dismissed' }
  await boot.watchRogueFireSupply()
  assert.equal(boot.rogueAdDown(), false)
}

// A-18：海草塔放针后先展示 1.6 秒再进整备面板
{
  const boot = newBoot()
  boot.startRogueTower(true)
  boot.enterRogueFloor()
  assert.equal(boot.page, 'playing')
  boot.run.onSuccess()
  frames(boot, 1.0)
  assert.equal(boot.page, 'playing', '1.6 秒内仍在局内')
  assert.equal(boot.rogueRun.floor, 1)
  assert.equal(JSON.parse(environment.values.get('needle-haystack.v2.rogue')).stage.state, 'result', '先存成功状态')
  frames(boot, 0.7)
  assert.equal(boot.page, 'rogue_panel')
  assert.equal(boot.rogueRun.floor, 2)
}

// B-02：没开内购的平台（抖音）「免广告直接领」恒为 false
{
  const boot = newBoot()
  Object.defineProperty(boot.iap, 'hasAdFreePass', { get: () => true })
  assert.equal(boot.hasAdFreePass(), true, '开内购的平台照常')
  globalThis.tt = { getSystemInfoSync: () => ({}) }
  const { Boot: DouyinBoot } = await loadBoot('douyin')
  delete globalThis.tt
  environment = { values: new Map() }
  const dy = new DouyinBoot()
  Object.defineProperty(dy.iap, 'hasAdFreePass', { get: () => true })
  assert.equal(dy.hasAdFreePass(), false, 'IAP_ENABLED 为 false 时兜底')
}

// ---------------------------------------------------------------- 3. 界面（DomUi 在 minidom 上渲染）
globalThis.location = { search: '?minidom=1' }
globalThis.Image = class { constructor() { this.width = 0; this.height = 0 } }
globalThis.innerWidth = 852
globalThis.innerHeight = 393
const uiBundle = await build({
  stdin: {
    contents: `export { DomUi } from './assets/scripts/ui/DomUi.ts'
               export { GameSession } from './assets/scripts/game/session.ts'
               export { EndlessRun } from './assets/scripts/game/modes.ts'
               export { RogueTowerRun } from './assets/scripts/game/rogue_tower.ts'`,
    resolveDir: resolve('.'),
    loader: 'ts',
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
  plugins: [{
    name: 'ui-boundaries',
    setup(b) {
      b.onResolve({ filter: /^cc$/ }, () => ({ path: 'cc', namespace: 'stub' }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ loader: 'js', contents: "export const sys = { platform: 'WEB', Platform: { WECHAT_GAME: 'W', BYTEDANCE_MINI_GAME: 'B' } }" }))
    },
  }],
})
const UI = await import('data:text/javascript;base64,' + Buffer.from(uiBundle.outputFiles[0].contents).toString('base64'))
const calls = []
const cb = new Proxy({}, { get: (_t, k) => (...args) => { calls.push([k, ...args]) } })
const ui = new UI.DomUi(cb)
const doc = globalThis.__minidom.doc
const texts = () => doc.querySelectorAll('button').map(b => (b.textContent || '').trim())
const click = text => {
  const btn = doc.querySelectorAll('button').find(b => (b.textContent || '').trim() === text)
  assert.ok(btn, `找不到按钮「${text}」：${texts().join(' | ')}`)
  btn.dispatchEvent({ type: 'click', bubbles: true, stopPropagation() {}, preventDefault() {} })
}
const fakeProfile = (best = 0) => ({ data: { counters: { rogueBestFloor: best } }, version: best, unseenCount: () => 0, equippedTitle: () => null })
const baseState = {
  page: 'home', mobile: true,
  settings: { sound: true, tutorial: true, compactHud: false, invertY: false, sensitivity: 5, cameraDistance: 1, layout: 'auto', renderMode: 'standard' },
  notice: '', adAvailable: true, adWaiting: false, adFreeOwned: false,
  iapStatus: 'ready', iapPending: false, iapNotice: '', iapRecovery: 'none',
  saves: {}, endlessSave: null, endlessRun: null, run: null, profile: fakeProfile(),
  shownStraws: 0, guideCard: null, worldTags: [], dt: 0,
}
const render = patch => { ui.invalidate(); ui.render({ ...baseState, ...patch }) }

// A-09 / A-10 / A-15：主页
{
  render({})
  let t = texts()
  assert.ok(t.includes('无尽挑战'), 'A-09：教程没通关也有无尽挑战')
  assert.ok(t.includes('爆爽模式 · 选择场景'), 'A-10：爆爽主按钮文案')
  assert.ok(!t.includes('选场景'), 'A-10：去掉副按钮')
  assert.ok(t.indexOf('新手教程 · 3 分钟上手') < t.indexOf('🏰 无尽海草塔 · 肉鸽无限闯关'), '教程没通关时置顶')
  calls.length = 0
  click('爆爽模式 · 选择场景')
  assert.deepEqual(calls.map(c => c[0]).filter(k => k !== 'onUiClickSfx'), ['onStartBoomScenes'])
  render({ settings: { ...baseState.settings, tutorialCleared: true }, profile: fakeProfile(12) })
  t = texts()
  assert.ok(t.includes('七关无尽挑战') && t.includes('重玩教程'), '通关后：无尽 + 重玩教程放最后')
  assert.ok(t.indexOf('🏰 无尽海草塔 · 最高第 12 层') >= 0, 'A-15：没有存档时显示最高层')
  assert.ok(t.indexOf('重玩教程') > t.indexOf('经典模式 · 选择场景'))
  render({ settings: { ...baseState.settings, tutorialCleared: true }, rogueSave: { floor: 5 }, profile: fakeProfile(12) })
  assert.ok(texts().includes('🏰 继续无尽海草塔 · 第 5 层'))
}

// A-17：场景卡状态行
{
  ui.setSceneMode('classic')
  const snapOf = extra => ({ playTime: 125, grid: { initialTicks: 1000 }, stats: { removedTicks: 123 }, needle: { state: 'buried' }, ...extra })
  render({ page: 'scenes', saves: { barn_main: snapOf({}), escape_field: snapOf({ escape: { count: 9 } }), siege_classic: snapOf({ siege: { wave: 2 }, countdown: { elapsed: 1300 } }), disaster_v1: snapOf({ disaster: { round: 3 } }), treasure_main: snapOf({ treasure: { foundCount: 2, curios: new Array(8) } }) } })
  const all = () => (doc.body.textContent || '')
  const seen = []
  for (let page = 0; page < 8; page++) {
    seen.push(all())
    const next = doc.querySelectorAll('button').find(b => (b.textContent || '').includes('下一页'))
    if (!next) break
    next.dispatchEvent({ type: 'click', bubbles: true, stopPropagation() {}, preventDefault() {} })
    ui.render({ ...baseState, page: 'scenes', saves: { barn_main: snapOf({}), escape_field: snapOf({ escape: { count: 9 } }), siege_classic: snapOf({ siege: { wave: 2 }, countdown: { elapsed: 1300 } }), disaster_v1: snapOf({ disaster: { round: 3 } }), treasure_main: snapOf({ treasure: { foundCount: 2, curios: new Array(8) } }) } })
  }
  const text = seen.join('\n')
  for (const want of ['已清理 12.3% · 02:05', '零件 9/64 · 02:05', '第2/5轮 · 找针用时01:05 · 02:05', '第3轮 · 寻找针 · 02:05', '奇物 2/8 · 12.3% · 02:05']) {
    assert.ok(text.includes(want), `A-17 状态行缺少「${want}」`)
  }
}

// A-01：礼包弹框 / HUD 入口 / 商店里不再有「试玩 60s」
{
  const run = new UI.GameSession({ levelId: 'barn_main', seed: 5 })
  run.playTime = 61
  render({ page: 'ad_weapon', run })
  let t = texts()
  assert.ok(t.includes('看广告领取'), t.join('|'))
  assert.ok(t.some(x => /01:59 后解锁/.test(x)), "蓝焰档显示倒计时（AdWeaponView.lua fmtWait）")
  assert.ok(t.includes('回到游戏'))
  calls.length = 0
  click('看广告领取')
  assert.deepEqual(calls.find(c => c[0] === 'onWatchAdWeapon'), ['onWatchAdWeapon', 'ad_vacuum'])
  run.claimAdWeapon('ad_vacuum')
  render({ page: 'ad_weapon', run })
  assert.ok(texts().includes('已永久解锁'))

  const fresh = new UI.GameSession({ levelId: 'barn_main', seed: 6 })
  fresh.playTime = 61
  render({ page: 'playing', run: fresh })
  const entry = doc.querySelectorAll('button').find(b => /免费领 · 龙卷风/.test(b.textContent || ''))
  assert.ok(entry && entry.style.display !== 'none', 'HUD 右上角出现礼包入口')
  render({ page: 'shop', run: fresh })
  assert.ok(!texts().some(x => /试玩/.test(x)), '商店顶栏不再出现「试玩 60s」')
}

// A-12：结算页按钮与统计
{
  const tut = new UI.GameSession({ levelId: 'barn_test', seed: 1 })
  tut.onSuccess()
  render({ page: 'result', run: tut })
  assert.deepEqual(texts(), ['爆爽玩法 · 火焰喷射器开局', '经典玩法 · 十亿根干草', '继续清理', '重玩教程', '返回菜单'])
  assert.match(doc.body.textContent, /新手教程完成！/)
  calls.length = 0
  click('爆爽玩法 · 火焰喷射器开局')
  assert.deepEqual(calls.find(c => c[0] === 'onGuideToMode'), ['onGuideToMode', 'boom'])
  const boom = new UI.GameSession({ levelId: 'barn_boom', seed: 1 })
  boom.stats.animalsFired = 3
  boom.stats.cratesOpened = 4
  boom.onSuccess()
  render({ page: 'result', run: boom })
  assert.deepEqual(texts(), ['继续清理', '再来一局', '去经典模式', '返回菜单'])
  const body = doc.body.textContent
  for (const want of ['爆爽通关！', '用时', '清理比例', '金币总收入', '（购买 0 次）', '最高工具', '火柴', '发射动物 3', '开箱 4']) {
    assert.ok(body.includes(want), `结算统计缺少「${want}」`)
  }
  const classic = new UI.GameSession({ levelId: 'barn_main', seed: 1 })
  classic.onSuccess()
  render({ page: 'result', run: classic })
  assert.deepEqual(texts(), ['继续清理', '再来一局', '返回菜单'])
  assert.match(doc.body.textContent, /找到针了！/)
}

// A-13：无尽各卡片按钮
{
  const er = new UI.EndlessRun(9, true)
  const st = new UI.GameSession({ levelId: er.levelId(1), seed: 1 })
  st.adSource = er
  render({ page: 'endless', endlessRun: er, run: st })
  assert.deepEqual(texts(), ['开始本关计时', '商店', '保存并回主页'])
  er.status = 'break'
  render({ page: 'endless', endlessRun: er, run: st })
  assert.deepEqual(texts(), ['进入下一关', '商店', '保存并回主页'])
  er.status = 'failed'
  er.reviveUsed = true
  render({ page: 'endless', endlessRun: er, run: st })
  assert.ok(texts().includes('重新开始'), texts().join('|'))
  calls.length = 0
  click('重新开始')
  assert.ok(calls.some(c => c[0] === 'onEndlessRestart'))
  er.status = 'complete'
  render({ page: 'endless', endlessRun: er, run: st })
  assert.deepEqual(texts(), ['继续清理', '再来一局', '返回主页'])
}

// A-16：整备面板进入按钮用文字箭头
{
  const rr = new UI.RogueTowerRun(3)
  render({ page: 'rogue_panel', rogueRun: rr, rogueWallet: 0, rogueAdAvailable: true })
  assert.ok(texts().includes('进入第 1 层 →'), texts().join('|'))
  assert.ok(!texts().some(x => x.includes('▶')))
}

ui.dispose()
console.log('PASS taptap/flow')
