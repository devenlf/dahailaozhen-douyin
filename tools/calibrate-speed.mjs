// Speed-title calibration: a simulated player that follows the real rules (walks at the real speed,
// turns at a human-like rate, earns coins to buy tools, never peeks at the needle position until the
// game shows it) plays each speed-title mode on several seeds through GameSession.frame().
//
//   node tools/calibrate-speed.mjs [levelId ...] [--seeds N] [--cap MIN]
//
// The bot is a strong, tireless player: real players also look around, read prompts and shop by hand,
// so thresholds are set from these times with headroom (see SPEED_TARGETS in game/profile.ts).
import { resolve } from 'node:path'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/game/config'
      export * from './assets/scripts/game/session'
    `,
    resolveDir: resolve('.'),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
})
const { GameSession, STEP_SEC, LEVELS, ENDLESS_CFG, ESCAPE_DATA } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const args = process.argv.slice(2)
const flag = (name, d) => { const i = args.indexOf(name); return i >= 0 ? Number(args[i + 1]) : d }
const SEEDS = flag('--seeds', 6)
const DEBUG = args.includes('--debug')
const CAP_MIN = flag('--cap', 60)
const levels = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
const TARGETS = levels.length ? levels : ['barn_test', 'barn_main', 'barn_boom', 'farm_main', 'farm_boom', 'escape_field', 'endless']

const TURN_DEG_PER_SEC = 420 // quick but human thumb/mouse turning
const BUY_ORDER = ['T01', 'T02', 'T03', 'T04', 'T05', 'F01', 'F02', 'A01', 'A05', 'A02', 'A03', 'A06', 'C01', 'X01', 'X02', 'M02', 'A07', 'A08', 'A09']

const wrap = a => ((((a + 180) % 360) + 360) % 360) - 180
function turnToward(p, tx, ty, tz, dt) {
  const [ox, oy, oz] = p.eye()
  const dx = tx - ox, dy = ty - oy, dz = tz - oz
  const yaw = (Math.atan2(dx, dz) * 180) / Math.PI
  const pitch = (-Math.asin(Math.max(-1, Math.min(1, dy / (Math.hypot(dx, dy, dz) || 1)))) * 180) / Math.PI
  const max = TURN_DEG_PER_SEC * dt
  const dYaw = wrap(yaw - p.yaw), dPitch = pitch - p.pitch
  p.yaw = wrap(p.yaw + Math.max(-max, Math.min(max, dYaw)))
  p.pitch = Math.max(-85, Math.min(85, p.pitch + Math.max(-max, Math.min(max, dPitch))))
  return Math.abs(dYaw) < 12 && Math.abs(dPitch) < 12
}

/** A point a few meters ahead on the way to (x, z) at chest height: burn a corridor while walking. */
function pathAim(p, x, z) {
  const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz) || 1
  return { x: p.x + (dx / d) * 2.2, y: p.y + 0.7, z: p.z + (dz / d) * 2.2 }
}

function shop(s) {
  // Save up for the next item in order (tools first), like a player chasing the next big tool.
  for (const id of BUY_ORDER) {
    if (s.eco.nextCost(id) === null || !s.eco.prereqMet(id)) continue
    if (s.eco.canBuy(id)) {
      const cost = s.eco.nextCost(id)
      s.purchase(id)
      if (args.includes('--buys')) console.log(`    buy ${id} lv${s.eco.level(id)} cost ${cost} at ${(s.playTime / 60).toFixed(1)}min pct ${s.clearedPercent().toFixed(1)} earned ${s.eco.earned}`)
      return true
    }
    return false
  }
  return false
}

/** Nearest non-empty hay column (cells), skipping recently unreachable ones. */
function nearestColumn(s, banned, minH = 4) {
  const g = s.grid, p = s.player
  let best = null, bestD = Infinity
  const step = g.colH.length > 8000 ? 2 : 1
  for (let k = 0; k < g.nz; k += step) for (let i = 0; i < g.nx; i += step) {
    const h = g.colH[i + g.nx * k]
    if (h < minH) continue
    const key = i + ',' + k
    if (banned.has(key)) continue
    const x = g.x0 + (i + 0.5) * g.cs, z = g.z0 + (k + 0.5) * g.cs
    const d = Math.hypot(x - p.x, z - p.z)
    if (d < bestD) { bestD = d; best = { i, k, x, z, key } }
  }
  if (!best) return minH > 1 ? nearestColumn(s, banned, 1) : null
  const h = g.colH[best.i + g.nx * best.k]
  best.y = g.y0 + Math.max(0.5, h - 1.5) * g.cs
  best.mid = g.y0 + Math.max(0.5, h * 0.5) * g.cs
  return best
}

function playLevel(s, capSec, opts = {}) {
  const p = s.player
  s.guide?.finishIntro()
  const dt = STEP_SEC
  let target = null, retargetAt = 0, lastPos = { x: p.x, z: p.z, t: 0 }, stuckFor = 0, strafe = 0
  const banned = new Map()
  let shopAt = 0, cannonAt = 0, logAt = 0, missFor = 0, pickWait = 0, detour = null, detourSide = 1
  while (s.state === 'playing' && s.playTime < capSec) {
    const t = s.playTime
    const input = { moveX: 0, moveZ: 0, sprint: true, pickRadius: 0.24 }
    if (t >= shopAt) { while (shop(s)); shopAt = t + 1 }
    // 爆爽补给: most boom players take the three supply steps (video ads / ad-free card) right away.
    if (s.boom && !s.boom.complete() && t >= 2 + s.boom.stepCount * 20) {
      s.boom.applyStep(s.eco); s.tools.sync(); s.applyPerks()
    }
    for (const [key, until] of banned) if (until <= t) banned.delete(key)

    const n = s.needle
    const goal = s.needleGoal()
    let dest = null, aim = null, wantFire = false, interact = false, wantFireOverride = false
    if (n.state === 'picked' || n.carried?.()) {
      if (s.escape) { dest = { x: ESCAPE_DATA.exit.x + 2, z: 0 }; aim = { x: ESCAPE_DATA.exit.x + 4, y: 1.5, z: 0 }; wantFire = true }
      else {
        const st = s.stand
        dest = { x: st.x, z: st.z, near: 1.6 }
        aim = { x: st.x, y: st.size[1] * 0.8, z: st.z }
        interact = s.canPlaceNeedle
        const far = Math.hypot(st.x - p.x, st.z - p.z)
        if (far > 3) { aim = pathAim(p, st.x, st.z); wantFire = true }
      }
    } else if (n.state === 'exposed' || (goal && goal.kind === 'needle' && n.state === 'exposed')) {
      const [ex, ey, ez] = p.eye()
      const eyeD = Math.hypot(n.x - ex, n.y - ey, n.z - ez)
      if (eyeD < 2.3) pickWait += dt
      else pickWait = 0
      // Stuck on something above the needle: step around it to a new side every 2 s.
      const side = Math.floor(t / 2) % 4
      const off = eyeD > 2.3 && Math.hypot(n.x - p.x, n.z - p.z) < 1.2 ? 1.0 : 0
      const ox = [1, 0, -1, 0][side] * off, oz = [0, 1, 0, -1][side] * off
      dest = { x: n.x + ox, z: n.z + oz, near: eyeD < 2.2 ? 99 : 0.35 }
      aim = { x: n.x, y: n.y, z: n.z }
      if (off) input.jump = true
      if (Math.hypot(n.x - p.x, n.z - p.z) > 3.5) { aim = pathAim(p, n.x, n.z); wantFireOverride = true }
      if (eyeD > 2.4 && Math.hypot(n.x - p.x, n.z - p.z) < 4) {
        // Needle at the bottom of a pit: widen the crater around it so we can drop in.
        const k = Math.floor(t / 0.8) % 6, a = (k / 6) * Math.PI * 2
        aim = { x: n.x + Math.sin(a) * 1.3, y: n.y + 0.6, z: n.z + Math.cos(a) * 1.3 }
        wantFireOverride = true
      }
      interact = s.canPickNeedle
      wantFire = !s.canPickNeedle && Math.hypot(n.x - p.x, n.z - p.z) < 3
    } else if (goal && goal.kind === 'needle') {
      // 99% cleared: the game now points at the needle; burn the crumbs there.
      dest = { x: n.x, z: n.z, near: 2.2 }
      aim = { x: n.x, y: n.y + 0.2, z: n.z }
      wantFire = true
    } else {
      if (!target || t >= retargetAt || s.grid.colH[target.i + s.grid.nx * target.k] <= 0) {
        target = nearestColumn(s, banned)
        retargetAt = t + 2
      }
      if (!target && banned.size) { banned.clear(); target = nearestColumn(s, banned) }
      if (!target) {
        if (DEBUG) console.log('  no target', s.grid.remaining)
        if (s.escape) { dest = { x: ESCAPE_DATA.exit.x + 2, z: 0 } } else break
      } else {
        const range = s.toolDef().rangeM
        const hit = s.aim && s.aim.t <= range
        // Hold fire like a player; burn whatever is in front while hay is in reach, otherwise walk on.
        aim = { x: target.x, y: target.mid, z: target.z }
        wantFire = true
        dest = hit ? null : { x: target.x, z: target.z, near: 0.6 }
      }
    }

    if (detour && (t > detour.until || Math.hypot(detour.x - p.x, detour.z - p.z) < 0.5)) detour = null
    if (detour && dest) dest = { x: detour.x, z: detour.z, near: 0.4 }
    let aimed = true, arrived = true
    if (aim) aimed = turnToward(p, aim.x, aim.y, aim.z, dt)
    if (dest) {
      const dist = Math.hypot(dest.x - p.x, dest.z - p.z)
      if (dist > (dest.near ?? 1)) {
        arrived = false
        // walk: face the destination horizontally, keep pitch from aim
        const want = (Math.atan2(dest.x - p.x, dest.z - p.z) * 180) / Math.PI
        const rel = wrap(want - p.yaw) * Math.PI / 180
        input.moveZ = Math.cos(rel)
        input.moveX = Math.sin(rel)
        if (strafe > 0) { input.moveX = strafe > 0.25 ? 1 : -1; input.jump = true; strafe -= dt }
      }
    }
    input.fireHeld = wantFire || wantFireOverride
    input.interactPressed = interact
    if (s.aimPickup) input.interactPressed = true
    if (t >= cannonAt && s.cannonReady?.() && s.cannon?.charges > 0 && wantFire && aimed) { input.cannonPressed = true; cannonAt = t + 1.5 }

    s.frame(dt, input)
    s.popEvents()
    if (DEBUG && t >= logAt) {
      logAt = t + 5
      console.log(`  t=${t.toFixed(1)} pos=${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)} yaw=${p.yaw.toFixed(0)} pitch=${p.pitch.toFixed(0)} tgt=${target ? target.key + '@' + target.y.toFixed(1) : '-'} needle=${s.needle.state} pct=${s.clearedPercent().toFixed(1)} tool=${s.eco.equipped} bal=${s.eco.balance} aim=${s.aim ? 'hit@' + s.aim.t.toFixed(2) + (s.aim.idx >= 0 ? '' : '(box)') : 'none'} fire=${input.fireHeld ? 1 : 0}/${s.tools.firing ? 1 : 0} sw=${s.tools.switchTimer.toFixed(1)} rem=${s.stats.removedTicks} mv=${input.moveX.toFixed(1)},${input.moveZ.toFixed(1)} canPick=${s.canPickNeedle} eyeD=${Math.hypot(...p.eye().map((v, i) => v - [s.needle.x, s.needle.y, s.needle.z][i])).toFixed(2)} n=${s.needle.x.toFixed(1)},${s.needle.y.toFixed(2)},${s.needle.z.toFixed(1)}`)
    }
    // Firing at a column the aim ray cannot hit (too thin / hidden): give up on it quickly.
    if (target && !s.aim && !s.aimCrate && n.state === 'buried' && !(goal && goal.kind === 'needle') && Math.hypot(target.x - p.x, target.z - p.z) < 1.2) {
      missFor += dt
      if (missFor > 1.5) {
        // Unreachable spot (by a wall / under a loft): skip its whole neighbourhood for a minute.
        for (let dk = -6; dk <= 6; dk++) for (let di = -6; di <= 6; di++) banned.set((target.i + di) + ',' + (target.k + dk), t + 60)
        target = null; missFor = 0
      }
    } else missFor = 0

    // stuck detection
    if (t - lastPos.t >= 1) {
      const moved = Math.hypot(p.x - lastPos.x, p.z - lastPos.z)
      const tryingToMove = input.moveX || input.moveZ
      if (tryingToMove && moved < 0.3) {
        stuckFor += 1; strafe = 0.5
        if (stuckFor >= 2 && !detour) {
          // Blocked by a pillar / loft edge: side-step 3 m, alternating sides.
          detourSide = -detourSide
          const yawR = (p.yaw + 90 * detourSide) * Math.PI / 180
          detour = { x: p.x + Math.sin(yawR) * 3, z: p.z + Math.cos(yawR) * 3, until: t + 3 }
        }
      } else stuckFor = 0
      if (stuckFor >= 4 && target && n.state === 'buried') { banned.set(target.key, t + 15); target = null; stuckFor = 0 }
      lastPos = { x: p.x, z: p.z, t }
    }
    if (opts.endlessTimeup && s.state === 'timeup') break
  }
  return s
}

function runLevel(levelId, seed) {
  const s = new GameSession({ levelId, seed, ranked: true })
  playLevel(s, CAP_MIN * 60)
  const ok = s.state === 'result'
  const sec = ok ? (s.stats.success?.playTime ?? s.playTime) : null
  return { ok, sec, pct: s.clearedPercent(), state: s.state }
}

function runEndless(seed) {
  let carry = null, total = 0
  for (let i = 0; i < ENDLESS_CFG.count; i++) {
    const id = ENDLESS_CFG.levelIds[i]
    const s = new GameSession({ levelId: id, seed: seed * 31 + i, carry, ranked: false })
    playLevel(s, (LEVELS[id].timeSec || 600) * 3, { endlessTimeup: true })
    if (s.state !== 'result') return { ok: false, sec: null, stages: i, state: s.state }
    total += s.countdown ? s.countdown.elapsed / 20 : s.playTime
    carry = s.eco.snapshot()
  }
  return { ok: true, sec: total, stages: ENDLESS_CFG.count }
}

const fmt = sec => sec == null ? '  --  ' : `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.round(sec % 60)).padStart(2, '0')}`
const out = {}
for (const lv of TARGETS) {
  const rows = []
  const t0 = Date.now()
  for (let i = 0; i < SEEDS; i++) {
    if (args.includes('--only') && i !== flag('--only', -1)) continue
    const seed = 1000 + i * 7919
    rows.push(lv === 'endless' ? runEndless(seed) : runLevel(lv, seed))
  }
  const ok = rows.filter(r => r.ok).map(r => r.sec).sort((a, b) => a - b)
  const q = f => ok.length ? ok[Math.min(ok.length - 1, Math.floor(f * (ok.length - 1)))] : null
  out[lv] = { runs: rows.length, ok: ok.length, min: q(0), p25: q(0.25), median: q(0.5), max: q(1) }
  console.log(`${lv.padEnd(14)} ok ${ok.length}/${rows.length}  min ${fmt(q(0))}  p25 ${fmt(q(0.25))}  median ${fmt(q(0.5))}  max ${fmt(q(1))}  (${((Date.now() - t0) / 1000).toFixed(0)}s)` +
    (ok.length < rows.length ? '  fails: ' + rows.filter(r => !r.ok).map(r => `${r.state}${r.pct !== undefined ? ' ' + r.pct.toFixed(0) + '%' : ''}${r.stages !== undefined ? ' st' + r.stages : ''}`).join(', ') : ''))
}
console.log(JSON.stringify(out))
