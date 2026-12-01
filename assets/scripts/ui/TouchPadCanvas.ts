import { TOOLS } from '../game/config'

export interface TouchPadState {
  toolId: string
  isFireTool: boolean
  interactLabel: string | null
  sprint: boolean
  focus?: 'move' | 'fire' | 'shop' | 'use' | 'cannon'
  cannon: {
    charges: number
    max: number
    frac: number
    wait: number
    free: boolean
  } | null
}

export interface SafeInsets {
  top: number
  right: number
  bottom: number
  left: number
}

interface DiscGeom {
  x: number
  y: number
  r: number
  hitR: number
}

export class TouchPadCanvas {
  readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly images = new Map<string, HTMLImageElement>()

  active = false
  lockOn = false
  private time = 0
  private viewW = 852
  private viewH = 393
  private safe: SafeInsets = { top: 8, right: 48, bottom: 22, left: 48 }

  private state: TouchPadState = {
    toolId: 'T00',
    isFireTool: false,
    interactLabel: null,
    sprint: false,
    cannon: null,
  }

  // Multi-touch state
  private moveTouch: { id: number; startX: number; startY: number; x: number; y: number } | null = null
  private btnTouches = new Map<string, { id: number; x: number; y: number; ox: number; oy: number; dist: number }>()
  private lookTouches = new Map<number, { x: number; y: number }>()
  private primaryLookId: number | null = null

  private fireOffX = 0
  private fireOffY = 0
  private fireMinUntil = 0
  private lastDrawSig = ''
  private iconsReadyCount = 0

  pressedJump = false
  pressedInteract = false
  pressedCannon = false
  pressedFire = false
  lookDeltaX = 0
  lookDeltaY = 0

  private layout!: {
    scale: number
    stick: { x: number; y: number; base: number; knob: number; move: number }
    fire: DiscGeom & { ring: number }
    jump: DiscGeom
    grab: DiscGeom
    lock: DiscGeom
    cannon: DiscGeom
  }

  constructor() {
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'hay-touch-canvas'
    this.ctx = this.canvas.getContext('2d')!
    this.preloadIcons()
    this.computeLayout()
  }

  private preloadIcons() {
    const files = [
      ...TOOLS.map(t => t.icon),
      'icon_mech_mouse.png', 'ui_jump.png', 'ui_grab.png', 'ui_loop.png',
    ]
    for (const f of files) {
      const img = new Image()
      img.onload = () => { this.iconsReadyCount++; this.lastDrawSig = '' }
      img.src = './ui/' + f
      this.images.set(f, img)
    }
  }

  setViewport(w: number, h: number, safe: SafeInsets) {
    this.viewW = w
    this.viewH = h
    this.safe = safe
    this.computeLayout()
  }

  private computeLayout() {
    const w = this.viewW, h = this.viewH
    const s = Math.max(0.32, Math.min(0.58, Math.min(w, h) / 840))
    const rightEdge = w - this.safe.right
    const leftEdge = this.safe.left
    const bottomEdge = h - this.safe.bottom

    const fireR = 114 * s
    const fireRing = 134 * s
    const fireX = rightEdge - fireRing - 16 * s
    const fireY = bottomEdge - fireRing - 14 * s

    const jumpR = 74 * s
    const grabR = 70 * s
    const lockR = 58 * s
    const cannonR = 68 * s
    const stickBase = 136 * s

    this.layout = {
      scale: s,
      stick: {
        x: leftEdge + stickBase + 16 * s,
        y: bottomEdge - stickBase - 12 * s,
        base: stickBase,
        knob: 56 * s,
        move: 96 * s,
      },
      fire: { x: fireX, y: fireY, r: fireR, ring: fireRing, hitR: fireRing * 1.08 },
      jump: { x: fireX - 224 * s, y: bottomEdge - jumpR - 14 * s, r: jumpR, hitR: jumpR * 1.2 },
      grab: { x: fireX - 216 * s, y: fireY - 118 * s, r: grabR, hitR: grabR * 1.2 },
      lock: { x: fireX + 8 * s, y: fireY - 212 * s, r: lockR, hitR: lockR * 1.22 },
      cannon: { x: fireX - 160 * s, y: fireY - 270 * s, r: cannonR, hitR: cannonR * 1.2 },
    }
  }

  resetTouches() {
    this.moveTouch = null
    this.btnTouches.clear()
    this.lookTouches.clear()
    this.primaryLookId = null
    this.fireOffX = 0
    this.fireOffY = 0
    this.pressedJump = false
    this.pressedInteract = false
    this.pressedCannon = false
    this.pressedFire = false
    this.lookDeltaX = 0
    this.lookDeltaY = 0
  }

  setActive(on: boolean) {
    if (this.active !== on) {
      this.resetTouches()
      if (!on) this.lockOn = false
    }
    this.active = on
    this.canvas.style.display = on ? 'block' : 'none'
    this.canvas.style.pointerEvents = on ? 'auto' : 'none'
  }

  // Returns true if pointer/touch at (x, y) is handled by TouchPad
  pointerDown(id: number, x: number, y: number): boolean {
    if (!this.active) return false
    const L = this.layout
    const buttons: [string, DiscGeom, boolean][] = [
      ['fire', L.fire, true],
      ['jump', L.jump, true],
      ['grab', L.grab, true],
      ['lock', L.lock, true],
      ['cannon', L.cannon, this.state.cannon !== null],
    ]
    for (const [key, g, enabled] of buttons) {
      if (!enabled || this.btnTouches.has(key)) continue
      if ((x - g.x) ** 2 + (y - g.y) ** 2 <= g.hitR * g.hitR) {
        this.btnTouches.set(key, { id, x, y, ox: 0, oy: 0, dist: 0 })
        this.lookTouches.set(id, { x, y })
        if (this.primaryLookId === null) this.primaryLookId = id
        if (key === 'fire') {
          this.pressedFire = true
          this.fireMinUntil = this.time + 0.15
        } else if (key === 'jump') {
          this.pressedJump = true
        } else if (key === 'grab') {
          this.pressedInteract = true
        } else if (key === 'cannon') {
          this.pressedCannon = true
        }
        return true
      }
    }

    // Left-lower region -> Joystick
    if (!this.moveTouch && x < this.viewW * 0.42 && y > this.viewH * 0.22) {
      this.moveTouch = { id, startX: x, startY: y, x, y }
      return true
    }

    // Right / remaining screen -> Drag look
    this.lookTouches.set(id, { x, y })
    if (this.primaryLookId === null) this.primaryLookId = id
    return true
  }

  pointerMove(id: number, x: number, y: number) {
    if (!this.active) return
    if (this.moveTouch && this.moveTouch.id === id) {
      this.moveTouch.x = x
      this.moveTouch.y = y
      return
    }
    const maxTravel = 34 * this.layout.scale
    for (const [, bt] of this.btnTouches) {
      if (bt.id === id) {
        const dx = x - bt.x, dy = y - bt.y
        let ox = bt.ox + dx, oy = bt.oy + dy
        const od = Math.hypot(ox, oy)
        if (od > maxTravel) { ox = (ox / od) * maxTravel; oy = (oy / od) * maxTravel }
        bt.ox = ox; bt.oy = oy
        bt.dist += Math.hypot(dx, dy)
        bt.x = x; bt.y = y
      }
    }
    const lt = this.lookTouches.get(id)
    if (lt) {
      const dx = x - lt.x, dy = y - lt.y
      lt.x = x; lt.y = y
      if (this.primaryLookId === null) this.primaryLookId = id
      if (this.primaryLookId === id) {
        this.lookDeltaX += dx
        this.lookDeltaY += dy
      }
    }
  }

  pointerUp(id: number) {
    if (this.moveTouch && this.moveTouch.id === id) {
      this.moveTouch = null
    }
    for (const [key, bt] of this.btnTouches) {
      if (bt.id === id) {
        if (key === 'lock' && bt.dist < 14) {
          this.lockOn = !this.lockOn
        }
        this.btnTouches.delete(key)
      }
    }
    this.lookTouches.delete(id)
    if (this.primaryLookId === id) {
      const next = this.lookTouches.keys().next()
      this.primaryLookId = next.done ? null : next.value
    }
  }

  movement(): { x: number; z: number } {
    if (!this.moveTouch) return { x: 0, z: 0 }
    const mr = this.layout.stick.move
    const dx = (this.moveTouch.x - this.moveTouch.startX) / mr
    const dy = (this.moveTouch.y - this.moveTouch.startY) / mr
    const mag = Math.max(1, Math.hypot(dx, dy))
    return { x: dx / mag, z: -dy / mag }
  }

  fireHeld(): boolean {
    return this.btnTouches.has('fire') || this.time < this.fireMinUntil || this.lockOn
  }

  jumpHeld(): boolean {
    return this.btnTouches.has('jump')
  }

  interactHeld(): boolean {
    return this.btnTouches.has('grab')
  }

  consumePresses() {
    const out = {
      jump: this.pressedJump,
      interact: this.pressedInteract,
      cannon: this.pressedCannon,
      fire: this.pressedFire,
      lookX: this.lookDeltaX,
      lookY: this.lookDeltaY,
    }
    this.pressedJump = false
    this.pressedInteract = false
    this.pressedCannon = false
    this.pressedFire = false
    this.lookDeltaX = 0
    this.lookDeltaY = 0
    return out
  }

  render(dt: number, st: TouchPadState) {
    this.time += dt
    this.state = st
    if (!this.active) return

    const dpr = Math.min(1.5, window.devicePixelRatio || 1)
    const pw = Math.round(this.viewW * dpr)
    const ph = Math.round(this.viewH * dpr)
    let resized = false
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
      resized = true
    }

    const fireBt = this.btnTouches.get('fire')
    if (fireBt) {
      this.fireOffX = fireBt.ox
      this.fireOffY = fireBt.oy
    } else {
      const k = Math.exp(-dt * 18)
      this.fireOffX *= k
      this.fireOffY *= k
      if (Math.abs(this.fireOffX) < 0.25) this.fireOffX = 0
      if (Math.abs(this.fireOffY) < 0.25) this.fireOffY = 0
    }

    const animating =
      this.lockOn ||
      Boolean(st.focus) ||
      st.interactLabel !== null ||
      this.fireOffX !== 0 ||
      this.fireOffY !== 0 ||
      Boolean(st.cannon && !st.cannon.free && st.cannon.charges === 0)
    const mv = this.moveTouch ? `${Math.round(this.moveTouch.startX)},${Math.round(this.moveTouch.startY)},${Math.round(this.moveTouch.x)},${Math.round(this.moveTouch.y)}` : ''
    const bt = Array.from(this.btnTouches.keys()).join(',')
    const cn = st.cannon ? `${st.cannon.charges}/${st.cannon.max}/${st.cannon.free ? 1 : 0}` : ''
    const drawSig = `${pw}x${ph}|${this.iconsReadyCount}|${st.toolId}|${st.isFireTool ? 1 : 0}|${st.sprint ? 1 : 0}|${mv}|${bt}|${cn}`
    if (!resized && !animating && drawSig === this.lastDrawSig) return
    this.lastDrawSig = drawSig

    const ctx = this.ctx
    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, this.viewW, this.viewH)

    this.drawStick(ctx)
    this.drawFire(ctx)
    this.drawSmall(ctx, 'jump', this.layout.jump, 'ui_jump.png', '跳跃', false, 1)
    this.drawSmall(ctx, 'grab', this.layout.grab, 'ui_grab.png', st.interactLabel || '拾取', st.interactLabel !== null, st.interactLabel ? 1 : 0.65, 'use')
    this.drawSmall(ctx, 'lock', this.layout.lock, 'ui_loop.png', '连续', this.lockOn, 1)
    if (st.cannon) this.drawCannon(ctx, st.cannon)

    ctx.restore()
  }

  private drawDisc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, topCol: string, botCol: string, rimCol: string, rimW: number) {
    // Drop shadow
    const sGrad = ctx.createRadialGradient(x, y + 3, Math.max(1, r - 4), x, y + 3, r + 8)
    sGrad.addColorStop(0, 'rgba(0,0,0,0.45)')
    sGrad.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.beginPath()
    ctx.arc(x, y + 3, r + 8, 0, Math.PI * 2)
    ctx.fillStyle = sGrad
    ctx.fill()

    // Body
    const lGrad = ctx.createLinearGradient(x, y - r, x, y + r)
    lGrad.addColorStop(0, topCol)
    lGrad.addColorStop(1, botCol)
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fillStyle = lGrad
    ctx.fill()
    ctx.strokeStyle = rimCol
    ctx.lineWidth = rimW
    ctx.stroke()

    // Inner highlight
    if (r > rimW + 4) {
      ctx.beginPath()
      ctx.arc(x, y, r - rimW - 2, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255, 238, 200, 0.16)'
      ctx.lineWidth = 1
      ctx.stroke()
    }
  }

  private drawFocus(ctx: CanvasRenderingContext2D, key: TouchPadState['focus'], x: number, y: number, r: number) {
    if (!key || this.state.focus !== key) return
    const s = this.layout.scale
    ctx.save()
    for (let k = 0; k < 2; k++) {
      const t = (this.time * 0.9 + k * 0.5) % 1
      ctx.beginPath()
      ctx.arc(x, y, r + (6 + t * 34) * s, 0, Math.PI * 2)
      ctx.strokeStyle = `rgba(255, 214, 120, ${(0.9 * (1 - t)).toFixed(3)})`
      ctx.lineWidth = (5 * (1 - t) + 1) * s
      ctx.stroke()
    }
    ctx.restore()
  }

  private drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, col = '#fff6e0') {
    ctx.font = `700 ${Math.max(10, Math.round(size))}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = 'rgba(0,0,0,0.72)'
    ctx.fillText(text, x, y + 1.5)
    ctx.fillStyle = col
    ctx.fillText(text, x, y)
  }

  private drawIcon(ctx: CanvasRenderingContext2D, file: string, x: number, y: number, size: number, alpha = 1) {
    const img = this.images.get(file)
    if (!img || !img.complete || img.naturalWidth === 0) return
    ctx.save()
    ctx.globalAlpha *= alpha
    ctx.drawImage(img, x - size * 0.5, y - size * 0.5, size, size)
    ctx.restore()
  }

  private drawFire(ctx: CanvasRenderingContext2D) {
    const f = this.layout.fire
    const s = this.layout.scale
    const held = this.btnTouches.has('fire')
    const pressed = held || this.lockOn
    const r = f.r * (held ? 0.92 : 1)
    const R = f.ring

    this.drawFocus(ctx, 'fire', f.x, f.y, R)

    if (pressed) {
      const glow = ctx.createRadialGradient(f.x, f.y, R * 0.85, f.x, f.y, R + 18 * s)
      glow.addColorStop(0, this.state.isFireTool ? 'rgba(255,140,50,0.52)' : 'rgba(255,220,140,0.38)')
      glow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.beginPath()
      ctx.arc(f.x, f.y, R + 18 * s, 0, Math.PI * 2)
      ctx.fillStyle = glow
      ctx.fill()
    }

    // Outer touch ring
    const ringGrad = ctx.createRadialGradient(f.x, f.y, f.r * 0.85, f.x, f.y, R)
    ringGrad.addColorStop(0, 'rgba(20,12,6,0.24)')
    ringGrad.addColorStop(1, 'rgba(20,12,6,0.64)')
    ctx.beginPath()
    ctx.arc(f.x, f.y, R, 0, Math.PI * 2)
    ctx.fillStyle = ringGrad
    ctx.fill()
    ctx.strokeStyle = held ? 'rgba(255,222,150,0.96)' : 'rgba(226,192,124,0.78)'
    ctx.lineWidth = (held ? 4.5 : 3.5) * s
    ctx.stroke()

    const topCol = this.state.isFireTool
      ? (pressed ? 'rgba(214,108,44,0.95)' : 'rgba(168,78,36,0.90)')
      : (pressed ? 'rgba(150,108,60,0.95)' : 'rgba(112,78,44,0.90)')
    const botCol = this.state.isFireTool
      ? (pressed ? 'rgba(120,48,20,0.95)' : 'rgba(86,34,16,0.90)')
      : (pressed ? 'rgba(82,54,28,0.95)' : 'rgba(54,35,19,0.90)')
    const kx = f.x + this.fireOffX, ky = f.y + this.fireOffY
    this.drawDisc(ctx, kx, ky, r, topCol, botCol, pressed ? '#ffde96' : '#ecc882', 4.5 * s)

    const toolIcon = TOOLS.find(t => t.id === this.state.toolId)?.icon || 'icon_hand.png'
    this.drawIcon(ctx, toolIcon, kx, ky - r * 0.16, r * 1.06, 1)
    this.drawLabel(ctx, '清理', kx, ky + r * 0.56, Math.max(11, r * 0.30))

    // Rotating dashed golden arcs when continuous fire is locked on
    if (this.lockOn) {
      ctx.save()
      const a0 = this.time * 2.2
      ctx.strokeStyle = 'rgba(255, 214, 120, 0.92)'
      ctx.lineWidth = 4 * s
      for (let k = 0; k < 6; k++) {
        ctx.beginPath()
        ctx.arc(f.x, f.y, R + 8 * s, a0 + (k * Math.PI) / 3, a0 + (k * Math.PI) / 3 + Math.PI / 6)
        ctx.stroke()
      }
      ctx.restore()
    }
  }

  private drawSmall(
    ctx: CanvasRenderingContext2D,
    key: string,
    g: DiscGeom,
    iconFile: string,
    label: string,
    highlight: boolean,
    alpha: number,
    focusKey?: TouchPadState['focus'],
  ) {
    const s = this.layout.scale
    const pressed = this.btnTouches.has(key)
    const r = g.r * (pressed ? 0.93 : 1)
    if (focusKey) this.drawFocus(ctx, focusKey, g.x, g.y, r)

    ctx.save()
    ctx.globalAlpha = alpha
    if (highlight) {
      const k = 0.5 + 0.5 * Math.sin(this.time * 5)
      const hGrad = ctx.createRadialGradient(g.x, g.y, r, g.x, g.y, r + (14 + 5 * k) * s)
      hGrad.addColorStop(0, `rgba(255,214,120,${(0.38 + 0.22 * k).toFixed(2)})`)
      hGrad.addColorStop(1, 'rgba(255,214,120,0)')
      ctx.beginPath()
      ctx.arc(g.x, g.y, r + (14 + 5 * k) * s, 0, Math.PI * 2)
      ctx.fillStyle = hGrad
      ctx.fill()
      this.drawDisc(ctx, g.x, g.y, r, 'rgba(196,146,70,0.94)', 'rgba(128,88,40,0.94)', '#ffe4a0', 3.5 * s)
    } else if (pressed) {
      this.drawDisc(ctx, g.x, g.y, r, 'rgba(120,84,46,0.95)', 'rgba(70,46,26,0.95)', '#ffde96', 3.5 * s)
    } else {
      this.drawDisc(ctx, g.x, g.y, r, 'rgba(64,42,24,0.84)', 'rgba(34,22,12,0.84)', 'rgba(214,180,116,0.84)', 3.5 * s)
    }
    this.drawIcon(ctx, iconFile, g.x, g.y - r * 0.17, r * 0.72, 1)
    this.drawLabel(ctx, label, g.x, g.y + r * 0.55, Math.max(10, r * 0.36))
    ctx.restore()
  }

  private drawCannon(ctx: CanvasRenderingContext2D, cn: NonNullable<TouchPadState['cannon']>) {
    const g = this.layout.cannon
    const s = this.layout.scale
    const pressed = this.btnTouches.has('cannon')
    const r = g.r * (pressed ? 0.93 : 1)
    const ready = cn.free || cn.charges > 0
    this.drawFocus(ctx, 'cannon', g.x, g.y, r)

    this.drawDisc(
      ctx, g.x, g.y, r,
      ready ? 'rgba(96,62,34,0.90)' : 'rgba(48,32,20,0.86)',
      'rgba(40,26,14,0.90)',
      ready ? '#ecc882' : 'rgba(150,120,80,0.8)',
      3.5 * s,
    )
    this.drawIcon(ctx, 'icon_mech_mouse.png', g.x, g.y - r * 0.10, r * 1.02, ready ? 1 : 0.45)

    if (!ready) {
      ctx.beginPath()
      ctx.moveTo(g.x, g.y)
      ctx.arc(g.x, g.y, r - 4 * s, -Math.PI / 2, -Math.PI / 2 + (1 - cn.frac) * Math.PI * 2)
      ctx.closePath()
      ctx.fillStyle = 'rgba(0,0,0,0.48)'
      ctx.fill()
      this.drawLabel(ctx, String(cn.wait), g.x, g.y - r * 0.05, r * 0.42)
    }
    this.drawLabel(ctx, '大炮', g.x, g.y + r * 0.58, Math.max(10, r * 0.36))

    if (cn.free) {
      this.drawLabel(ctx, '∞', g.x, g.y - r - 12 * s, 26 * s, '#ffd678')
    } else {
      for (let i = 1; i <= cn.max; i++) {
        const a = -Math.PI / 2 + (i - (cn.max + 1) * 0.5) * 0.34
        const px = g.x + Math.cos(a) * (r + 12 * s)
        const py = g.y + Math.sin(a) * (r + 12 * s)
        ctx.beginPath()
        ctx.arc(px, py, 7 * s, 0, Math.PI * 2)
        ctx.fillStyle = i <= cn.charges ? '#ffd26e' : 'rgba(30,20,12,0.8)'
        ctx.fill()
        ctx.strokeStyle = '#ecc882'
        ctx.lineWidth = 1.6 * s
        ctx.stroke()
      }
    }
  }

  private drawStick(ctx: CanvasRenderingContext2D) {
    const st = this.layout.stick
    const s = this.layout.scale
    const active = this.moveTouch !== null
    const bx = active ? this.moveTouch!.startX : st.x
    const by = active ? this.moveTouch!.startY : st.y
    const R = st.base

    if (!active) this.drawFocus(ctx, 'move', bx, by, R)

    ctx.save()
    ctx.globalAlpha = active ? 1 : 0.74

    const rGrad = ctx.createRadialGradient(bx, by, R * 0.2, bx, by, R)
    rGrad.addColorStop(0, 'rgba(20,12,6,0.28)')
    rGrad.addColorStop(1, 'rgba(20,12,6,0.60)')
    ctx.beginPath()
    ctx.arc(bx, by, R, 0, Math.PI * 2)
    ctx.fillStyle = rGrad
    ctx.fill()
    ctx.strokeStyle = 'rgba(226,192,124,0.75)'
    ctx.lineWidth = 3.5 * s
    ctx.stroke()

    ctx.beginPath()
    ctx.arc(bx, by, R * 0.62, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(255,238,200,0.18)'
    ctx.lineWidth = 1.2 * s
    ctx.stroke()

    // 4 directional triangles
    for (let k = 0; k < 4; k++) {
      const ang = (k * Math.PI) / 2
      const cx = bx + Math.cos(ang) * R * 0.80
      const cy = by + Math.sin(ang) * R * 0.80
      const tx = Math.cos(ang), ty = Math.sin(ang)
      const nx = -ty, ny = tx
      ctx.beginPath()
      ctx.moveTo(cx + tx * 8 * s, cy + ty * 8 * s)
      ctx.lineTo(cx - tx * 5 * s + nx * 8 * s, cy - ty * 5 * s + ny * 8 * s)
      ctx.lineTo(cx - tx * 5 * s - nx * 8 * s, cy - ty * 5 * s - ny * 8 * s)
      ctx.closePath()
      ctx.fillStyle = 'rgba(244,226,186,0.58)'
      ctx.fill()
    }

    if (this.state.sprint) {
      ctx.beginPath()
      ctx.arc(bx, by, R + 6 * s, 0, Math.PI * 2)
      ctx.strokeStyle = 'rgba(255,170,70,0.88)'
      ctx.lineWidth = 4.5 * s
      ctx.stroke()
    }

    let kx = bx, ky = by
    if (this.moveTouch) {
      let dx = this.moveTouch.x - bx, dy = this.moveTouch.y - by
      const d = Math.hypot(dx, dy)
      if (d > st.move) { dx = (dx / d) * st.move; dy = (dy / d) * st.move }
      kx = bx + dx; ky = by + dy
    }
    this.drawDisc(ctx, kx, ky, st.knob, 'rgba(252,240,210,0.96)', 'rgba(204,168,108,0.96)', 'rgba(96,64,32,0.92)', 2.6 * s)
    ctx.beginPath()
    ctx.arc(kx, ky, st.knob * 0.44, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(150,110,60,0.62)'
    ctx.lineWidth = 1.6 * s
    ctx.stroke()

    ctx.restore()
  }
}
