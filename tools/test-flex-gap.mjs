// Optional browser regression: install Playwright locally or set
// PLAYWRIGHT_MODULE_PATH to its index.mjs; CHROME_EXECUTABLE may select Chrome.
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')
const bundle = await build({
  stdin: {
    contents: `
      export { DomUi, supportsFlexGap, LegacyFlexGapLayout } from './assets/scripts/ui/DomUi'
      export { GameSession } from './assets/scripts/game/session'
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, format: 'iife', globalName: 'GapTest', target: ['chrome80', 'safari15'],
})
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : {}),
})
try {
  const page = await browser.newPage({ viewport: { width: 852, height: 393 } })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  assert.equal(await page.evaluate(() => GapTest.supportsFlexGap()), true, 'Use a native flex-gap browser as the geometry reference')
  const cases = [
    ['row', ''], ['row-reverse', 'flex-direction:row-reverse;'],
    ['column', 'flex-direction:column;'], ['column-reverse', 'flex-direction:column-reverse;'],
    ['rtl', 'direction:rtl;'], ['rtl-reverse', 'direction:rtl;flex-direction:row-reverse;'],
    ['wrap', 'flex-wrap:wrap;'], ['wrap-reverse', 'flex-wrap:wrap-reverse;'],
    ['row-reverse-wrap', 'flex-direction:row-reverse;flex-wrap:wrap;'],
    ['column-wrap', 'flex-direction:column;flex-wrap:wrap;height:110px;'],
    ['column-wrap-reverse', 'flex-direction:column;flex-wrap:wrap-reverse;height:110px;'],
    ['grow', 'flex-wrap:wrap;'], ['center', 'flex-wrap:wrap;justify-content:center;'],
    ['space-between', 'flex-wrap:wrap;justify-content:space-between;'],
    ['margin', 'flex-wrap:wrap;'], ['fixed', 'flex-wrap:wrap;height:160px;'],
    ['padded', 'flex-wrap:wrap;padding:10px;border:2px solid;'],
    ['padded-fixed', 'flex-wrap:wrap;height:180px;padding:10px;border:2px solid;'],
    ['nested', 'flex-wrap:wrap;'], ['grid', 'display:grid;grid-template-columns:repeat(2,1fr);'],
  ]
  for (const [name, css] of cases) {
    const result = await page.evaluate(({ name, css }) => {
      const root = document.createElement('div')
      root.style.cssText = 'display:flex;width:180px;box-sizing:border-box;gap:11px 13px;' + css
      root.innerHTML = Array.from({ length: 5 }, (_, i) => {
        const extra = name === 'grow' ? 'flex-grow:1;' : name === 'margin' ? 'margin:2px 3px;' : ''
        return `<div style="width:50px;min-height:30px;flex-shrink:0;${extra}">${i}</div>`
      }).join('')
      if (name === 'nested') {
        root.firstElementChild.style.cssText += 'display:flex;flex-direction:column;gap:5px;'
        root.firstElementChild.innerHTML = '<span>a</span><span>b</span>'
      }
      document.body.appendChild(root)
      const elements = [root, ...root.querySelectorAll('*')]
      const rects = () => elements.map(element => {
        const r = element.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height]
      })
      const original = root.outerHTML
      const expected = rects()
      const delta = () => Math.max(...rects().flatMap((r, i) => r.map((v, j) => Math.abs(v - expected[i][j]))))
      const fallback = new GapTest.LegacyFlexGapLayout()
      fallback.refresh(root)
      const first = delta()
      const gridUnchanged = name !== 'grid' || root.outerHTML === original
      fallback.refresh(root)
      const repeat = delta()
      fallback.reset()
      const reset = delta()
      root.remove()
      return { first, repeat, reset, gridUnchanged }
    }, { name, css })
    assert.ok(result.first < 0.1 && result.repeat < 0.1 && result.reset < 0.1, `${name}: ${JSON.stringify(result)}`)
    assert.equal(result.gridUnchanged, true)
  }

  const uiResult = await page.evaluate(() => {
    const callbacks = new Proxy({}, { get: () => () => {} })
    const ui = new GapTest.DomUi(callbacks)
    const state = {
      page: 'home', mobile: true,
      settings: { sound: true, tutorial: true, compactHud: false, invertY: false, sensitivity: 5, cameraDistance: 1, layout: 'auto', renderMode: 'standard' },
      notice: '', adAvailable: false, adWaiting: false, adFreeOwned: false,
      iapStatus: 'ready', iapPending: false, iapNotice: '', iapRecovery: 'none',
      saves: {}, endlessSave: null, endlessRun: null, run: null, profile: null,
      shownStraws: 0, guideCard: null, worldTags: [], dt: 0,
    }
    const fallback = new GapTest.LegacyFlexGapLayout()
    const deltas = []
    for (const modal of [null, 'adfree', 'mecha', 'settings']) {
      ui.setHomeModal(modal)
      ui.render(state)
      const elements = [...ui.root.querySelectorAll('*')]
      const expected = elements.map(element => {
        const r = element.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height]
      })
      fallback.refresh(ui.root)
      deltas.push(Math.max(...elements.flatMap((element, i) => {
        const r = element.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height].map((v, j) => Math.abs(v - expected[i][j]))
      })))
      fallback.reset()
    }
    const viewsBefore = (window._hmt || []).filter(row => row[2] === 'iap_entry_view').length
    for (let i = 0; i < 20; i++) ui.render(state)
    const viewsAfter = (window._hmt || []).filter(row => row[2] === 'iap_entry_view').length
    ui.dispose()
    return { deltas, viewsBefore, viewsAfter }
  })
  assert.ok(uiResult.deltas.every(delta => delta < 0.1), `Actual Home/dialog geometry: ${JSON.stringify(uiResult)}`)
  assert.equal(uiResult.viewsBefore, 1)
  assert.equal(uiResult.viewsAfter, 1)

  // In-game playing HUD regression with LegacyFlexGapLayout enabled (covers initial build,
  // cached dirty-checked HUD frames where slotPreKey is unchanged, tool switches, buffs,
  // stamina/fuel bars, detector/notice/goal visibility, Plasma badge, PC & mobile layouts).
  const hudResult = await page.evaluate(() => {
    const callbacks = new Proxy({}, { get: () => () => {} })
    const buildHudSequence = (forceLegacyFlexGaps) => {
      const ui = new GapTest.DomUi(callbacks, { forceLegacyFlexGaps })
      const run = new GapTest.GameSession({ levelId: 'barn_boom', seed: 20261203 })
      run.syncPermanentMecha(true, true)
      run.eco.credit(5000)
      run.purchase('C01')
      run.purchase('J02')
      run.purchase('M03')

      const baseSettings = {
        sound: true, tutorial: true, compactHud: false, invertY: false,
        sensitivity: 5, cameraDistance: 1, layout: 'pc', renderMode: 'standard', mechaSkin: true,
      }
      const makeState = (overrides = {}) => ({
        page: 'playing',
        mobile: false,
        settings: { ...baseSettings, ...(overrides.settings || {}) },
        notice: overrides.notice ?? '',
        adAvailable: true,
        adWaiting: false,
        adFreeOwned: false,
        mechaOwned: true,
        mechaEnabled: true,
        iapStatus: 'ready',
        iapPending: false,
        iapNotice: '',
        iapRecovery: 'none',
        saves: {},
        endlessSave: null,
        endlessRun: null,
        run,
        profile: null,
        shownStraws: 998500000,
        guideCard: overrides.guideCard ?? null,
        worldTags: overrides.worldTags ?? [],
        dt: 1 / 60,
        ...overrides,
      })

      const snapRects = () => [...ui.root.querySelectorAll(':not([data-legacy-gap-wrap])')].map(el => {
        const r = el.getBoundingClientRect()
        return [r.x, r.y, r.width, r.height]
      })

      const snapshots = []
      // Phase 1: Initial PC HUD build + 5 cached steady-state frames (slotPreKey unchanged!)
      for (let f = 0; f < 6; f++) {
        ui.render(makeState({ shownStraws: 998500000 - f * 1200 }))
      }
      snapshots.push(snapRects())

      // Phase 2: Buffs + stamina + jetpack fuel + detector + toast notice + guide card appear
      run.crates.addBuff('B01', 15)
      run.crates.addBuff('B02', 20)
      run.player.stamina = run.player.staminaMax * 0.55
      run.player.jetFuel = run.player.jetFuelMax * 0.45
      run.detector = { band: 3, dist: 6.4 }
      run.firePlasmaCannon()
      for (let f = 0; f < 4; f++) {
        ui.render(makeState({
          notice: '蓝色沙漏生效：时间 +25 秒！',
          guideCard: { id: 'g_spray', index: 4, total: 12, title: '连续喷火', body: '按住左键清草', progress: 0.5, progressText: '5/10' },
        }))
      }
      snapshots.push(snapRects())

      // Phase 3: Tool switch (rebuilds slotsWrap) + compactHud toggle
      run.equip('T01')
      for (let f = 0; f < 3; f++) {
        ui.render(makeState({ settings: { ...baseSettings, compactHud: true } }))
      }
      snapshots.push(snapRects())

      // Phase 4: Mobile HUD layout + consecutive cached frames
      run.equip('T05')
      for (let f = 0; f < 4; f++) {
        ui.render(makeState({ mobile: true, settings: { ...baseSettings, layout: 'mobile' } }))
      }
      snapshots.push(snapRects())

      ui.dispose()
      return snapshots
    }

    const nativeSnaps = buildHudSequence(false)
    const legacySnaps = buildHudSequence(true)
    const phaseDeltas = nativeSnaps.map((expected, pIdx) => {
      const actual = legacySnaps[pIdx]
      if (actual.length !== expected.length) return 9999
      let maxD = 0
      for (let i = 0; i < expected.length; i++) {
        for (let j = 0; j < 4; j++) {
          const d = Math.abs(actual[i][j] - expected[i][j])
          if (d > maxD) maxD = d
        }
      }
      return maxD
    })
    return { phases: phaseDeltas.length, phaseDeltas }
  })
  assert.equal(hudResult.phases, 4)
  assert.ok(hudResult.phaseDeltas.every(d => d < 0.1), `In-game playing HUD legacy flex-gap geometry drift: ${JSON.stringify(hudResult)}`)

  // Mobile 568×320 TouchPadCanvas button overlap & hit-priority regression:
  // Equip blue-flame with both plasma & animal cannon active, verify zero visible-disc overlaps,
  // verify exact coordinate (471.52, 166.57) triggers plasma without toggling lockOn, and sweep all 6 visible discs.
  await page.setViewportSize({ width: 568, height: 320 })
  const touchPadCheck = await page.evaluate(() => {
    const { DomUi, GameSession } = GapTest
    const noop = () => {}
    const ui = new DomUi({
      onStartBoom: noop, onStartClassicScenes: noop, onStartBoomScenes: noop,
      onStartEndless: noop, onStartTutorial: noop, onSelectScene: noop, onCloseScenes: noop,
      onOpenLeaderboard: noop, onOpenSaves: noop, onDeleteSave: noop, onFinishIntro: noop,
      onPause: noop, onResume: noop, onReturnEntrance: noop, onAskRestart: noop,
      onConfirmRestart: noop, onCancelRestart: noop, onBackToHome: noop,
      onOpenShop: noop, onCloseShop: noop, onBuyOrEquipSkill: noop, onEquipSlot: noop,
      onFirePlasma: noop, onOpenBonusModal: noop, onCloseOverlay: noop,
      onWatchCoinSupport: noop, onWatchBoomStep: noop, onWatchFirepower: noop,
      onWatchEndlessRevive: noop, onWatchDisasterAid: noop, onWatchMechaTrial: noop,
      onCancelAdWait: noop, onBuyAdFree: noop, onBuyMechaSkin: noop, onToggleMechaSkin: noop,
      onRetryIapInit: noop, onCloseAdFreeDialog: noop,
      onEndlessBeginStage: noop, onEndlessNextStage: noop, onEndlessRetryPractice: noop,
      onEndlessFinish: noop, onContinuePostClear: noop, onChangeSettings: noop, onUiClickSfx: noop,
    })
    const run = new GameSession({ levelId: 'barn_main', seed: 20261203, ranked: true })
    run.eco.credit(50000)
    for (const tid of ['T01', 'T02', 'T03', 'T04', 'T05', 'A01', 'M01']) run.purchase(tid)
    run.equip('T05')
    run.mechaActive = true

    ui.measureViewport()
    ui.render({
      page: 'playing',
      mobile: true,
      settings: {
        sound: true, tutorial: true, compactHud: false, invertY: false,
        sensitivity: 5, cameraDistance: 2.2, layout: 'mobile', renderMode: 'standard', mechaSkin: true,
      },
      notice: '', adAvailable: true, adWaiting: false, adFreeOwned: false,
      mechaOwned: true, mechaEnabled: true, iapStatus: 'ready', iapPending: false,
      iapRecovery: 'none', iapNotice: '', saves: {}, endlessSave: null, endlessRun: null,
      run, profile: null, shownStraws: 998500000, guideCard: null, worldTags: [], dt: 0.016,
    })

    const pad = ui.touchPad
    const L = pad.getButtonLayout()
    const discs = [
      ['fire', L.fire.x, L.fire.y, L.fire.ring],
      ['jump', L.jump.x, L.jump.y, L.jump.r],
      ['grab', L.grab.x, L.grab.y, L.grab.r],
      ['lock', L.lock.x, L.lock.y, L.lock.r],
      ['plasma', L.plasma.x, L.plasma.y, L.plasma.r],
      ['cannon', L.cannon.x, L.cannon.y, L.cannon.r],
    ]

    // 1. Check all pairwise visible disc gaps at 568×320
    const overlaps = []
    for (let i = 0; i < discs.length; i++) {
      for (let j = i + 1; j < discs.length; j++) {
        const [ka, ax, ay, ar] = discs[i]
        const [kb, bx, by, br] = discs[j]
        const gap = Math.hypot(ax - bx, ay - by) - (ar + br)
        if (gap < 0) overlaps.push({ pair: `${ka}-${kb}`, gap })
      }
    }

    const tapAt = (tx, ty) => {
      pad.pointerDown(1, tx, ty)
      pad.pointerUp(1)
      return { ...pad.consumePresses(), lockOn: pad.lockOn }
    }

    // 2. Exact user reproducer coordinate (471.52, 166.57)
    const exactCoordRes = tapAt(471.52, 166.57)

    // 3. Sweep 9 points (center + 8 directions at 0.85 * visibleR) across each of the 6 buttons
    const mismatches = []
    for (const [key, cx, cy, visR] of discs) {
      const pts = [[cx, cy]]
      for (let a = 0; a < 8; a++) {
        const ang = (a * Math.PI) / 4
        pts.push([cx + Math.cos(ang) * visR * 0.85, cy + Math.sin(ang) * visR * 0.85])
      }
      for (const [px, py] of pts) {
        pad.lockOn = false
        const res = tapAt(px, py)
        const ok =
          key === 'fire' ? res.fire && !res.lockOn :
          key === 'jump' ? res.jump && !res.lockOn :
          key === 'grab' ? res.interact && !res.lockOn :
          key === 'plasma' ? res.plasma && !res.cannon && !res.lockOn :
          key === 'cannon' ? res.cannon && !res.plasma && !res.lockOn :
          key === 'lock' ? res.lockOn && !res.plasma && !res.cannon && !res.fire :
          false
        if (!ok) mismatches.push({ key, px, py, res })
      }
    }
    pad.lockOn = false
    ui.dispose()
    return { overlaps, exactCoordRes, mismatches }
  })
  assert.equal(touchPadCheck.overlaps.length, 0, `568×320 TouchPad visible buttons overlapped: ${JSON.stringify(touchPadCheck.overlaps)}`)
  assert.equal(touchPadCheck.exactCoordRes.plasma, true, `568×320 tap at (471.52,166.57) must trigger plasma: ${JSON.stringify(touchPadCheck.exactCoordRes)}`)
  assert.equal(touchPadCheck.exactCoordRes.cannon, false)
  assert.equal(touchPadCheck.exactCoordRes.lockOn, false, `568×320 tap at (471.52,166.57) must NOT toggle lockOn`)
  assert.equal(touchPadCheck.mismatches.length, 0, `568×320 visible button hit mismatches: ${JSON.stringify(touchPadCheck.mismatches)}`)

  console.log(`PASS: ${cases.length} flex/grid layouts, Home/IAP/settings geometry, 4-phase in-game playing HUD legacy flex-gap regression, 568x320 TouchPad hit isolation, exposure dedupe`)
} finally {
  await browser.close()
}
