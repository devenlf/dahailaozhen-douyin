// 小游戏自动化冒烟测试（只在 DOUYIN_AUTOTEST=1 构建的测试包里启用，正式包不会触发）。
// 通过适配层 document.dispatchEvent 发合成触摸事件——和真机触摸走同一条路径（MiniDomLayer / Boot 的 window 监听）。
import { director } from 'cc'

const g = globalThis as any

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const lines: string[] = []

function log(...args: any[]) {
  console.log('[AUTOTEST]', ...args)
  // 同时显示在画面左下角，方便截图核对
  lines.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
  while (lines.length > 9) lines.shift()
  const doc = g.__minidom?.doc
  if (!doc) return
  let el = doc.getElementById('autotest-log')
  if (!el) {
    el = doc.createElement('div')
    el.id = 'autotest-log'
    el.style.cssText = 'position:fixed;left:70px;top:46px;max-width:420px;padding:3px 6px;font-size:10px;line-height:1.35;color:#7CFC00;background:rgba(0,0,0,0.72);z-index:99;pointer-events:none;text-align:left;white-space:pre-line;'
    doc.body.appendChild(el)
  }
  el.textContent = lines.join('\n')
}

function touch(type: string, id: number, x: number, y: number) {
  const t = { identifier: id, clientX: x, clientY: y, pageX: x, pageY: y }
  const ev = {
    type,
    touches: type === 'touchend' || type === 'touchcancel' ? [] : [t],
    changedTouches: [t],
    targetTouches: [],
    target: g.canvas,
    currentTarget: g.canvas,
    timeStamp: Date.now(),
    cancelable: true,
    preventDefault() {},
    stopPropagation() {},
  }
  g.document.dispatchEvent(ev)
}

async function drag(id: number, x0: number, y0: number, x1: number, y1: number, ms: number, hold = 0) {
  touch('touchstart', id, x0, y0)
  const steps = Math.max(2, Math.round(ms / 33))
  for (let i = 1; i <= steps; i++) {
    await sleep(ms / steps)
    touch('touchmove', id, x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps)
  }
  if (hold) await sleep(hold)
  touch('touchend', id, x1, y1)
}

function find(re: RegExp): any {
  const doc = g.__minidom?.doc
  if (!doc) return null
  const list = doc.querySelectorAll('button, .hay-hud-tile, .hay-hud-bonus, .hay-interactive')
  return list.find((b: any) => re.test((b.textContent || '').trim())) || null
}

export async function runAutoTest(boot: any) {
  g.__autotestBoot = boot // 只在测试包里：方便用调试端口查看运行状态
  const page = () => boot.page
  const tap = async (re: RegExp, wait = 1800) => {
    const el = find(re)
    if (!el) {
      log('MISS', String(re), 'page=', page())
      return false
    }
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    touch('touchstart', 7, x, y)
    await sleep(90)
    touch('touchend', 7, x, y)
    await sleep(wait)
    log('tap', (el.textContent || '').trim().slice(0, 16), '→ page=', page())
    return true
  }
  // fps 采样
  let lastFrames = director.getTotalFrames()
  let lastT = Date.now()
  const fpsTimer = setInterval(() => {
    const f = director.getTotalFrames()
    const t = Date.now()
    log('fps', ((f - lastFrames) * 1000 / Math.max(1, t - lastT)).toFixed(1), 'page=', page(), 'uiRepaints=', g.__minidom?.version)
    lastFrames = f
    lastT = t
  }, 5000)

  try {
    for (let i = 0; i < 120 && page() !== 'home'; i++) await sleep(500)
    log('STEP home ready')
    await sleep(3000)

    log('STEP sidebar gift')
    // 只开关弹窗：真去侧边栏会把游戏切到后台（navigateToScene 已在第一轮验证过）
    await tap(/侧边栏礼包/, 3500)
    await tap(/^返回/, 1500)

    log('STEP tutorial')
    await tap(/新手教程/, 4500)
    if (page() === 'intro') await tap(/开始|进入|知道了|好的/, 2500)
    log('page after start =', page())

    const tp = boot.domUi?.touchPad as any
    const L = tp?.layout
    if (L) {
      log('STEP joystick')
      await drag(11, L.stick.x, L.stick.y, L.stick.x, L.stick.y - 60, 600, 1500)
      const vw = g.innerWidth || 852
      const vh = g.innerHeight || 393
      const pl = boot.run?.player
      const yaw0 = pl?.yaw
      await drag(12, vw * 0.62, vh * 0.35, vw * 0.62 + 140, vh * 0.35, 700)
      log('look yaw', Number(yaw0).toFixed(1), '→', Number(pl?.yaw).toFixed(1))
      // 把准星对准引导草垛（只验证开火链路，不考验瞄准）
      const pile = boot.run?.guide?.pile
      const aimPile = () => {
        if (!pl || !pile) return 0
        const [ex, ey, ez] = pl.eye()
        const hd = Math.hypot(pile.x - ex, pile.z - ez)
        pl.yaw = (Math.atan2(pile.x - ex, pile.z - ez) * 180) / Math.PI
        pl.pitch = (Math.atan2(ey - pile.y, hd) * 180) / Math.PI
        return hd
      }
      // 环顾一圈，找射程内最近的草面并对准
      const run = boot.run
      const range = run?.toolDef?.()?.rangeM ?? 2
      const findHay = () => {
        if (!pl) return null
        const [ox, oy, oz] = pl.eye()
        let best: any = null
        for (let yaw = 0; yaw < 360; yaw += 6) {
          for (let p = -10; p <= 75; p += 5) {
            pl.yaw = yaw
            pl.pitch = p
            const [dx, dy, dz] = pl.forward()
            const h = run.raycast(ox, oy, oz, dx, dy, dz, range)
            if (!h) continue
            const d = Math.hypot(h.x - ox, h.y - oy, h.z - oz)
            if (!best || d < best.d) best = { yaw, p, d }
          }
        }
        if (best) {
          pl.yaw = best.yaw
          pl.pitch = best.p
        }
        return best
      }
      let found: any = null
      for (let i = 0; i < 6 && pl; i++) {
        found = findHay()
        if (found) break
        const hd = aimPile()
        const x0 = pl.x, z0 = pl.z
        await drag(16 + i, L.stick.x, L.stick.y, L.stick.x, L.stick.y - 60, 200, 1000)
        log('walk', i, 'dist', hd.toFixed(1), 'moved', Math.hypot(pl.x - x0, pl.z - z0).toFixed(2))
      }
      await sleep(200)
      log('found', found ? `yaw ${found.yaw} pitch ${found.p} d ${found.d.toFixed(2)}` : 'none', 'range', range, 'aim', !!run?.aim)
      const ticks0 = boot.run?.stats?.removedTicks ?? -1
      const before = boot.run?.clearedPercent?.() ?? -1
      touch('touchstart', 13, L.fire.x, L.fire.y)
      await sleep(1500)
      log('fire held=', tp.fireHeld(), 'ticks', ticks0, '→', boot.run?.stats?.removedTicks)
      await sleep(2500)
      touch('touchend', 13, L.fire.x, L.fire.y)
      await sleep(300)
      log('cleared%', Number(before).toFixed(3), '→', Number(boot.run?.clearedPercent?.() ?? -1).toFixed(3), 'coins=', boot.run?.eco?.balance, 'guide=', boot.run?.guide?.current?.id)
      await sleep(2500)
    } else {
      log('MISS touchpad layout')
    }

    log('STEP pause/shop')
    await tap(/^菜单/, 2000)
    await tap(/技能与工具商店/, 3000)
    const sk = g.__minidom?.doc.querySelector('.hay-skill-canvas')
    if (sk) {
      const r = sk.getBoundingClientRect()
      await drag(14, r.left + r.width / 2, r.top + r.height / 2, r.left + r.width / 2 - 120, r.top + r.height / 2 - 60, 600)
      await sleep(1200)
      log('skill tree dragged')
    }
    await tap(/^返回$/, 2000)
    await tap(/^菜单/, 1800)
    await tap(/保存并返回主页/, 3000)

    log('STEP scenes')
    await tap(/经典模式/, 2500)
    await tap(/下一页/, 2000)
    await tap(/^返回$/, 1800)

    log('STEP records')
    await tap(/^成绩/, 2500)
    await tap(/称号墙/, 2500)
    const sc = g.__minidom?.doc.querySelector('.hay-scroll')
    if (sc) {
      const r = sc.getBoundingClientRect()
      await drag(15, r.left + r.width / 2, r.top + r.height * 0.8, r.left + r.width / 2, r.top + r.height * 0.2, 500)
      await sleep(1500)
      log('scrolled titles, scrollTop=', sc.scrollTop)
    }
    await tap(/^返回$/, 1800)

    // 抖音版（TAPTAP_RULES）新增 / 重做的模式逐个进一遍，看渲染与每步更新有没有报错、帧率是否正常。
    const tt = g.tt
    tt?.onError?.((e: any) => log('ONERROR', e?.message || e))
    for (const id of ['barn_main', 'barn_boom', 'siege_classic', 'straw_monster', 'disaster_v1', 'escape_field', 'treasure_main']) {
      log('STEP mode', id)
      try {
        boot.enterLevel(id, true)
      } catch (err) {
        log('ENTER ERROR', id, (err as any)?.message || err)
        continue
      }
      await sleep(6000)
      const run = boot.run
      log('mode', id, 'page=', page(), 'ctrl=', run?.monster?.constructor?.name || run?.disaster?.constructor?.name || (run?.siege ? 'siege' : '') || '-',
        'remain=', Math.round(run?.displayRemaining?.() ?? -1))
      const m = run?.monster
      if (m) {
        let sum = 0
        for (let i = 0; i < (m.amount?.length || 0); i++) sum += m.amount[i]
        log('monster ground=', m.groundTicks, 'body=', m.bodyTicks, 'cells=', m.amount?.length, 'amountSum=', sum,
          'gridRemain=', run.grid.remaining, 'init=', run.grid.initialTicks, 'mass=', Boolean(run.grid.mass), 'phase=', m.phase)
      }
      if (run && (id === 'straw_monster' || id === 'disaster_v1' || id === 'siege_classic')) {
        // 快进约 75 秒游戏时间：稻草怪离开预备期开始回填 / 移针，救灾第 1 轮超时倒灾草，围攻第一波撞入回填。
        const idle = {
          moveX: 0, moveZ: 0, sprint: false, jump: false, jumpHeld: false, fireHeld: false, firePressed: false,
          interactPressed: false, interactHeld: false, cannonPressed: false, plasmaPressed: false, pickRadius: 0.2,
        }
        const t0 = Date.now()
        try {
          for (let i = 0; i < 1500; i++) {
            run.frame(0.05, idle)
            if (i % 300 === 299) await sleep(30)
          }
          if (run.siege) for (const a of run.siege.runners || []) { a.x = a.tx; a.z = a.tz + 0.005 }
          for (let i = 0; i < 200; i++) run.frame(0.05, idle)
        } catch (err) {
          log('FFWD ERROR', id, (err as any)?.stack || err)
        }
        await sleep(3000)
        const m = run.monster, d = run.disaster, s = run.siege
        log('ffwd', id, 'ms=', Date.now() - t0, 'state=', run.state, 'remain=', Math.round(run.displayRemaining()),
          m ? `monster phase=${m.phase} ground=${m.groundTicks} body=${m.bodyTicks} moves=${m.moveCount}` : '',
          d ? `disaster round=${d.round ?? d.roundIndex} live=${d.hay?.live} pours=${d.hay?.events?.length ?? '-'}` : '',
          s ? `siege runners=${s.runners?.length} impacts=${s.impacts} delivered=${s.hay?.delivered}` : '')
      }
      if (id === 'barn_main' && run) {
        // A-01：本局游玩满 60 秒解锁广告武器礼包（测试包不自动弹，这里走右上角入口的手动打开）
        run.playTime = 61
        await sleep(1000)
        log('ad weapon open=', boot.openAdWeapon('', false), 'page=', page(), 'offers=', JSON.stringify(run.adWeaponView?.().offers?.map((o: any) => o.state)))
        await sleep(2000)
        await tap(/关闭|稍后|返回游戏|继续/, 1500)
      }
      boot.backToHome()
      await sleep(2500)
    }
    log('DONE page=', page())
  } catch (err) {
    log('ERROR', err && (err as any).stack || err)
  } finally {
    setTimeout(() => clearInterval(fpsTimer), 20000)
  }
}
