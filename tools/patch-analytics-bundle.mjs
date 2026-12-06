import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, transform } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourceZip = resolve(root, process.argv[2] || 'build/233/game-20261201-140400.zip')
const stageDir = resolve(root, process.argv[3] || 'build/web-mobile-analytics')
const baiduTongjiId = (process.env.BAIDU_TONGJI_ID ?? '68e2b499270de2c40bdc036265d8d687').trim()

assert.ok(/^[a-f0-9]{32}$/.test(baiduTongjiId), `Invalid Baidu Tongji siteId: ${baiduTongjiId}`)

function replaceOnce(text, target, replacement, label) {
  const first = text.indexOf(target)
  assert.ok(first >= 0, `Patch target not found: ${label}`)
  const second = text.indexOf(target, first + target.length)
  assert.equal(second, -1, `Patch target matched multiple times: ${label}`)
  return text.slice(0, first) + replacement + text.slice(first + target.length)
}

// 1. Freshly unpack base H5 bundle
try {
  execFileSync('chmod', ['-R', 'u+rwX', stageDir], { stdio: 'ignore' })
} catch {
  // ignore when stageDir does not exist yet
}
await rm(stageDir, { recursive: true, force: true })
await mkdir(stageDir, { recursive: true })
execFileSync('unzip', ['-q', sourceZip, '-d', stageDir], { stdio: 'inherit' })
execFileSync('chmod', ['-R', 'u+rwX', stageDir], { stdio: 'inherit' })

// 2. Inject Baidu Tongji async loader into index.html
const htmlPath = join(stageDir, 'index.html')
let html = await readFile(htmlPath, 'utf8')
assert.ok(html.includes('</head>'), 'index.html missing </head>')
const baiduSnippet =
  `<script id="baidu-tongji-sdk">var _hmt=_hmt||[];(function(){var hm=document.createElement("script");hm.src="https://hm.baidu.com/hm.js?${baiduTongjiId}";hm.async=true;var s=document.getElementsByTagName("script")[0];if(s&&s.parentNode){s.parentNode.insertBefore(hm,s);}else{document.head.appendChild(hm);}})();</script>`
if (!html.includes('id="baidu-tongji-sdk"')) {
  html = html.replace('</head>', `  ${baiduSnippet}\n</head>`)
}
await writeFile(htmlPath, html, 'utf8')

// 3. Compile Analytics.ts into Chrome 80 / Safari 15 IIFE helper
const compiledAnalytics = await build({
  entryPoints: [resolve(root, 'assets/scripts/Analytics.ts')],
  bundle: true,
  format: 'iife',
  globalName: '__dhlzAnalytics',
  target: ['chrome80', 'safari15'],
  write: false,
})
const analyticsCode = compiledAnalytics.outputFiles[0].text

// 4. Patch Boot.ts chunk inside assets/main/index.js
const mainJsPath = join(stageDir, 'assets/main/index.js')
const mainJs = await readFile(mainJsPath, 'utf8')
const bootStart = mainJs.indexOf('chunks:///_virtual/Boot.ts')
assert.ok(bootStart >= 0, 'Boot.ts chunk not found in assets/main/index.js')
const bootEnd = mainJs.indexOf('System.register(', bootStart + 10)
assert.ok(bootEnd > bootStart, 'Boot.ts chunk end boundary not found')

let bootChunk = mainJs.slice(bootStart, bootEnd)

// 4.1 loadAssets timing & error
bootChunk = replaceOnce(
  bootChunk,
  'return this.domUi.render(this.buildUiState(0, null)), e5.prev = 1, e5.next = 4, Promise.all([this.world.load(), this.sfx.load()]);',
  'return this._loadStartMs = Date.now(), this.domUi.render(this.buildUiState(0, null)), e5.prev = 1, e5.next = 4, Promise.all([this.world.load(), this.sfx.load()]);',
  'loadAssets start',
)
bootChunk = replaceOnce(
  bootChunk,
  'this.world.setMenuPose(), this.changePage("home", ""), e5.next = 16;',
  '__dhlzAnalytics.trackAssetsLoaded(Date.now() - (this._loadStartMs || Date.now())), this.world.setMenuPose(), this.changePage("home", ""), e5.next = 16;',
  'loadAssets success',
)
bootChunk = replaceOnce(
  bootChunk,
  'this.changePage("error", "\\u573A',
  '__dhlzAnalytics.trackAssetsError(), this.changePage("error", "\\u573A',
  'loadAssets error',
)

// 4.2 changePage virtual pageview
bootChunk = replaceOnce(
  bootChunk,
  'o2.changePage = function(e3, t2) {\n        void 0 === t2 && (t2 = this.notice), this.page = e3, this.notice = t2, this.clearInputs(), this.domUi.invalidate(), this.domUi.render(this.buildUiState(0, this.currentGuideCard(0)));\n      }',
  'o2.changePage = function(e3, t2) {\n        void 0 === t2 && (t2 = this.notice), this.page = e3, this.notice = t2, this.clearInputs(), ("home" === e3 || "scenes" === e3 || "shop" === e3 || "endless" === e3 || "leaderboard" === e3 || "saves" === e3 ? __dhlzAnalytics.trackPage("/" + e3) : ("playing" === e3 || "result" === e3) && __dhlzAnalytics.trackPage("/" + e3 + "/" + ((this.run && this.run.levelId) || "unknown"))), this.domUi.invalidate(), this.domUi.render(this.buildUiState(0, this.currentGuideCard(0)));\n      }',
  'changePage',
)

// 4.3 enterLevel
bootChunk = replaceOnce(
  bootChunk,
  'this.shownStraws = s2.displayRemaining(), this.nextCountRefresh = 0, this.saveCurrent(), null != (n2 = s2.guide)',
  'this.shownStraws = s2.displayRemaining(), this.nextCountRefresh = 0, this.saveCurrent(), __dhlzAnalytics.trackLevelStart(e3, r2), null != (n2 = s2.guide)',
  'enterLevel',
)

// 4.4 startEndless (restored & fresh)
bootChunk = replaceOnce(
  bootChunk,
  'this.shownStraws = n2.displayRemaining(), this.nextCountRefresh = 0, void this.changePage("playing" === t2.status ? "playing" : "endless", "");',
  'this.shownStraws = n2.displayRemaining(), this.nextCountRefresh = 0, __dhlzAnalytics.trackLevelStart("endless_" + t2.levelId(), true), void this.changePage("playing" === t2.status ? "playing" : "endless", "");',
  'startEndless restored',
)
bootChunk = replaceOnce(
  bootChunk,
  'this.shownStraws = a3.displayRemaining(), this.nextCountRefresh = 0, this.saveEndless(), this.changePage("endless", "");',
  'this.shownStraws = a3.displayRemaining(), this.nextCountRefresh = 0, this.saveEndless(), __dhlzAnalytics.trackLevelStart("endless_" + r2.levelId(1), false), this.changePage("endless", "");',
  'startEndless fresh',
)

// 4.5 advanceEndlessStage
bootChunk = replaceOnce(
  bootChunk,
  'var t2 = new A({ levelId: this.endlessRun.levelId(), seed: this.endlessRun.levelSeed(), carry: e3, ranked: this.endlessRun.ranks() });\n            t2.adSource = this.endlessRun, this.run = t2, this.world.reset(), this.shownStraws = t2.displayRemaining(), this.nextCountRefresh = 0, this.saveEndless(), this.changePage("endless", "");',
  'var t2 = new A({ levelId: this.endlessRun.levelId(), seed: this.endlessRun.levelSeed(), carry: e3, ranked: this.endlessRun.ranks() });\n            t2.adSource = this.endlessRun, this.run = t2, this.world.reset(), this.shownStraws = t2.displayRemaining(), this.nextCountRefresh = 0, this.saveEndless(), __dhlzAnalytics.trackLevelStart("endless_" + this.endlessRun.levelId(), false), this.changePage("endless", "");',
  'advanceEndlessStage',
)

// 4.6 finishEndlessRun
bootChunk = replaceOnce(
  bootChunk,
  'if (this.endlessRun) {\n          if (this.endlessRun.ranks() && this.endlessRun.cleared > 0) {\n            var e3 = this.endlessRun.result();\n            this.leaderboard.recordEndless(e3.cleared, e3.ms);\n          }\n          this.endlessRun.finish();\n        }',
  'if (this.endlessRun) {\n          var e3 = this.endlessRun.result();\n          __dhlzAnalytics.trackEndlessFinish(e3.cleared, e3.ms);\n          if (this.endlessRun.ranks() && this.endlessRun.cleared > 0) {\n            this.leaderboard.recordEndless(e3.cleared, e3.ms);\n          }\n          this.endlessRun.finish();\n        }',
  'finishEndlessRun',
)

// 4.7 buyOrEquipSkill
bootChunk = replaceOnce(
  bootChunk,
  'n2.ok ? (t2 && this.run.equip(e3), this.sfx.play("confirm"), this.saveCurrent(), this.notice = "", this.domUi.invalidate())',
  'n2.ok ? (t2 && this.run.equip(e3), this.sfx.play("confirm"), this.saveCurrent(), __dhlzAnalytics.trackSkillBuy(e3, this.run.levelId), this.notice = "", this.domUi.invalidate())',
  'buyOrEquipSkill',
)

// 4.8 cancelActiveAd
bootChunk = replaceOnce(
  bootChunk,
  'this.activeReward && (this.activeReward = null, null == (e3 = (t2 = this.ads).cancel) || e3.call(t2), this.notice = "\\u5DF2\\u53D6\\u6D88\\u7B49\\u5F85\\u6FC0\\u52B1\\u89C6\\u9891\\u3002", this.domUi.invalidate());',
  'if (this.activeReward) { var _ar = this.activeReward; this.activeReward = null; null == (e3 = (t2 = this.ads).cancel) || e3.call(t2); __dhlzAnalytics.trackAd("cancel", _ar.rewardCode, _ar.quantity); this.notice = "\\u5DF2\\u53D6\\u6D88\\u7B49\\u5F85\\u6FC0\\u52B1\\u89C6\\u9891\\u3002"; this.domUi.invalidate(); }',
  'cancelActiveAd',
)

// 4.9 runRewardedAdFlow (request / complete / fail / dismiss)
bootChunk = replaceOnce(
  bootChunk,
  'return this.activeReward = u2, this.sfx.stopAll(), this.clearInputs(), this.notice = "", this.domUi.invalidate(), e5.next = 23, this.ads.show(u2.rewardCode);',
  'return this.activeReward = u2, this.sfx.stopAll(), this.clearInputs(), this.notice = "", this.domUi.invalidate(), __dhlzAnalytics.trackAd("request", t2, n2), e5.next = 23, this.ads.show(u2.rewardCode);',
  'runRewardedAdFlow request',
)
bootChunk = replaceOnce(
  bootChunk,
  'if (this.sfx.play("confirm"), this.showToast(i2, 3.5), this.notice = i2, !a3) {',
  'if (__dhlzAnalytics.trackAd("complete", t2, n2), this.sfx.play("confirm"), this.showToast(i2, 3.5), this.notice = i2, !a3) {',
  'runRewardedAdFlow complete',
)
bootChunk = replaceOnce(
  bootChunk,
  'e5.prev = 42, e5.t1 = e5.catch(28), this.notice = "\\u5956\\u52B1\\u4FDD\\u5B58\\u5931\\u8D25\\uFF0C\\u672C\\u6B21\\u5956\\u52B1\\u672A\\u53D1\\u653E\\u3002";',
  'e5.prev = 42, e5.t1 = e5.catch(28), __dhlzAnalytics.trackAd("fail", t2, n2), this.notice = "\\u5956\\u52B1\\u4FDD\\u5B58\\u5931\\u8D25\\uFF0C\\u672C\\u6B21\\u5956\\u52B1\\u672A\\u53D1\\u653E\\u3002";',
  'runRewardedAdFlow save fail',
)
bootChunk = replaceOnce(
  bootChunk,
  'this.notice = "dismissed" === l2 ? "\\u6FC0\\u52B1\\u89C6\\u9891\\u672A\\u5B8C\\u6574\\u89C2\\u770B\\uFF0C\\u672A\\u53D1\\u653E\\u5956\\u52B1\\u3002" : "\\u6FC0\\u52B1\\u89C6\\u9891\\u6682\\u65F6\\u4E0D\\u53EF\\u7528\\uFF0C\\u8BF7\\u7A0D\\u540E\\u518D\\u8BD5\\u3002";',
  '__dhlzAnalytics.trackAd("dismissed" === l2 ? "dismiss" : "fail", t2, n2), this.notice = "dismissed" === l2 ? "\\u6FC0\\u52B1\\u89C6\\u9891\\u672A\\u5B8C\\u6574\\u89C2\\u770B\\uFF0C\\u672A\\u53D1\\u653E\\u5956\\u52B1\\u3002" : "\\u6FC0\\u52B1\\u89C6\\u9891\\u6682\\u65F6\\u4E0D\\u53EF\\u7528\\uFF0C\\u8BF7\\u7A0D\\u540E\\u518D\\u8BD5\\u3002";',
  'runRewardedAdFlow dismiss/fail',
)

// 4.10 update: NeedleStateChanged / result / timeup
bootChunk = replaceOnce(
  bootChunk,
  '"NeedleStateChanged" === M2.type && "exposed" === M2.to && this.showToast("\\u53EE\\uFF01\\u91D1\\u9488\\u5DF2\\u5728\\u8349\\u5806\\u4E2D\\u9732\\u51FA\\u91D1\\u8272\\u53CD\\u5149\\uFF01", 3.5);',
  '"NeedleStateChanged" === M2.type && "exposed" === M2.to && (__dhlzAnalytics.trackNeedleExposed(n2.levelId), this.showToast("\\u53EE\\uFF01\\u91D1\\u9488\\u5DF2\\u5728\\u8349\\u5806\\u4E2D\\u9732\\u51FA\\u91D1\\u8272\\u53CD\\u5149\\uFF01", 3.5));',
  'NeedleStateChanged exposed',
)
bootChunk = replaceOnce(
  bootChunk,
  'if (this.endlessRun.onCleared(n2), "complete" === this.endlessRun.status && this.endlessRun.ranks()) {',
  'if (this.endlessRun.onCleared(n2), __dhlzAnalytics.trackEndlessStageClear(this.endlessRun.cleared, n2.levelId), "complete" === this.endlessRun.status && this.endlessRun.ranks()) {',
  'endless stage clear',
)
bootChunk = replaceOnce(
  bootChunk,
  'return this.recordWinLeaderboard(n2), this.saveCurrent(), void this.changePage("result", "");',
  'return this.recordWinLeaderboard(n2), __dhlzAnalytics.trackLevelClear(n2.levelId, (n2.stats.success && n2.stats.success.playTime) || 0), this.saveCurrent(), void this.changePage("result", "");',
  'level clear',
)
bootChunk = replaceOnce(
  bootChunk,
  'if ("timeup" === n2.state && "timeup" !== P2) {\n              if (this.sfx.setFlame(false),',
  'if ("timeup" === n2.state && "timeup" !== P2) {\n              if (this.sfx.setFlame(false), __dhlzAnalytics.trackLevelTimeup(n2.levelId),',
  'level timeup',
)

const patchedMainJs = analyticsCode + '\n' + mainJs.slice(0, bootStart) + bootChunk + mainJs.slice(bootEnd)

// 5. Verify final JS parses cleanly and targets Chrome 80 / Safari 15
const verified = await transform(patchedMainJs, {
  loader: 'js',
  target: ['chrome80', 'safari15'],
  minify: false,
  legalComments: 'inline',
})
await writeFile(mainJsPath, verified.code, 'utf8')

console.log(`PASS patched ${stageDir} with Baidu Tongji (${baiduTongjiId}) and all 11 Boot.ts analytics hooks`)
