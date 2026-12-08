import { SKILL_TREE, type SkillNode } from '../game/config'
import type { GameSession } from '../game/session'
import { createUiCanvas, resolveUiUrl } from './dom-env'

export interface SkillNodeViewState {
  id: string
  owned: boolean
  level: number
  maxLevel: number
  price: number | null
  free: boolean
  state: 'owned' | 'buyable' | 'insufficient' | 'locked_prereq' | 'disabled'
  tag: string | null
  highlight: boolean
}

const CW = SKILL_TREE.cardW
const CH = SKILL_TREE.cardH
const PAD = 18

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export class SkillTreeCanvas {
  readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly images = new Map<string, HTMLImageElement>()
  private states: Record<string, SkillNodeViewState> = {}
  selectedId = 'T01'
  private hoverId: string | null = null
  private panX = 0
  private panY = 0
  private zoom = 1
  private time = 0
  private viewW = 600
  private viewH = 300
  private pendingEnsure: string | null = null
  private press: { x: number; y: number; px: number; py: number; drag: boolean } | null = null

  constructor(private readonly onSelect: (id: string) => void) {
    this.canvas = createUiCanvas()
    this.canvas.className = 'hay-skill-canvas'
    this.ctx = this.canvas.getContext('2d')!
    this.preloadIcons()
    this.bindEvents()
  }

  private preloadIcons() {
    const names = new Set<string>()
    for (const n of SKILL_TREE.nodes) {
      if (n.imgIcon) names.add(n.imgIcon)
    }
    names.add('icon_coin.png')
    for (const file of names) {
      const img = new Image()
      img.src = resolveUiUrl('./ui/' + file)
      this.images.set(file, img)
    }
  }

  private bindEvents() {
    this.canvas.addEventListener('pointerdown', e => {
      this.canvas.setPointerCapture(e.pointerId)
      const rect = this.canvas.getBoundingClientRect()
      this.press = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        px: this.panX,
        py: this.panY,
        drag: false,
      }
    })
    this.canvas.addEventListener('pointermove', e => {
      const rect = this.canvas.getBoundingClientRect()
      const sx = e.clientX - rect.left
      const sy = e.clientY - rect.top
      if (this.press) {
        const dx = sx - this.press.x, dy = sy - this.press.y
        if (!this.press.drag && dx * dx + dy * dy > 64) this.press.drag = true
        if (this.press.drag) {
          this.panX = this.press.px + dx
          this.panY = this.press.py + dy
          this.clampPan()
        }
      } else if (e.pointerType === 'mouse') {
        this.hoverId = this.nodeAt(sx, sy)
      }
    })
    const finishPointer = (e: PointerEvent, allowClick: boolean) => {
      if (!this.press) return
      const wasDrag = this.press.drag
      this.press = null
      if (allowClick && !wasDrag) {
        const rect = this.canvas.getBoundingClientRect()
        const id = this.nodeAt(e.clientX - rect.left, e.clientY - rect.top)
        if (id) {
          this.selectedId = id
          this.onSelect(id)
        }
      }
    }
    this.canvas.addEventListener('pointerup', e => finishPointer(e, true))
    this.canvas.addEventListener('pointercancel', e => finishPointer(e, false))
    this.canvas.addEventListener('pointerleave', () => { this.hoverId = null })
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault()
      this.panY -= e.deltaY * 0.65
      this.panX -= e.deltaX * 0.65
      this.clampPan()
    }, { passive: false })
  }

  buildStates(run: GameSession): Record<string, SkillNodeViewState> {
    const out: Record<string, SkillNodeViewState> = {}
    let nextFireTool = ''
    for (const id of ['T01', 'T02', 'T03', 'T04', 'T05']) {
      if (!run.eco.owned(id)) { nextFireTool = id; break }
    }
    for (const n of SKILL_TREE.nodes) {
      if (!run.eco.isNodeVisible(n)) continue
      const lv = run.eco.level(n.id)
      const maxLv = n.levels || 1
      const owned = lv > 0
      const price = run.eco.nextCost(n.id)
      const prereqOk = run.eco.prereqMet(n.id)
      let state: SkillNodeViewState['state'] = 'locked_prereq'
      if (run.eco.disabled.has(n.id)) state = 'disabled'
      else if (price === null) state = 'owned'
      else if (!prereqOk) state = 'locked_prereq'
      else if (run.eco.balance >= price) state = 'buyable'
      else state = 'insufficient'

      let tag: string | null = null
      if (owned) {
        if (n.chain) tag = run.eco.isChainLatest(n.id) ? '已装备' : '已购买'
        else if (lv >= maxLv) tag = '已购买'
      }

      out[n.id] = {
        id: n.id,
        owned,
        level: lv,
        maxLevel: maxLv,
        price,
        free: Boolean(n.free),
        state,
        tag,
        highlight: n.id === nextFireTool && state === 'buyable',
      }
    }
    this.states = out
    if (!out[this.selectedId]) {
      this.selectedId = nextFireTool || 'T01'
    }
    return out
  }

  ensureVisible(id: string) {
    this.pendingEnsure = id
  }

  private fit() {
    const z = Math.min(1.0, (this.viewW - PAD * 2) / SKILL_TREE.canvasW)
    this.zoom = Math.max(0.68, z)
  }

  private clampPan() {
    const cw = SKILL_TREE.canvasW * this.zoom + PAD * 2
    const ch = SKILL_TREE.canvasH * this.zoom + PAD * 2
    if (cw <= this.viewW) this.panX = (this.viewW - cw) * 0.5
    else this.panX = Math.max(this.viewW - cw, Math.min(0, this.panX))
    if (ch <= this.viewH) this.panY = (this.viewH - ch) * 0.5
    else this.panY = Math.max(this.viewH - ch, Math.min(0, this.panY))
  }

  private applyPendingEnsure() {
    if (!this.pendingEnsure || this.viewW <= 10 || this.viewH <= 10) return
    const id = this.pendingEnsure
    this.pendingEnsure = null
    const n = SKILL_TREE.nodes.find(x => x.id === id)
    if (!n) return
    this.fit()
    const top = PAD + n.y * this.zoom + this.panY
    const bottom = top + CH * this.zoom
    if (top < 12) this.panY += 12 - top
    else if (bottom > this.viewH - 16) this.panY -= bottom - (this.viewH - 16)
    const left = PAD + n.x * this.zoom + this.panX
    const right = left + CW * this.zoom
    if (left < 12) this.panX += 12 - left
    else if (right > this.viewW - 12) this.panX -= right - (this.viewW - 12)
    this.clampPan()
  }

  private toCanvas(sx: number, sy: number): [number, number] {
    return [(sx - this.panX - PAD) / this.zoom, (sy - this.panY - PAD) / this.zoom]
  }

  private nodeAt(sx: number, sy: number): string | null {
    const [cx, cy] = this.toCanvas(sx, sy)
    for (const n of SKILL_TREE.nodes) {
      if (this.states[n.id] && cx >= n.x && cx <= n.x + CW && cy >= n.y && cy <= n.y + CH) {
        return n.id
      }
    }
    return null
  }

  render(dt: number) {
    this.time += dt
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 4 || rect.height <= 4) return
    this.viewW = rect.width
    this.viewH = rect.height
    const dpr = Math.min(2.5, window.devicePixelRatio || 1)
    const pw = Math.round(rect.width * dpr)
    const ph = Math.round(rect.height * dpr)
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
    }

    this.fit()
    this.applyPendingEnsure()
    this.clampPan()

    const ctx = this.ctx
    ctx.save()
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, this.viewW, this.viewH)

    // Subtle warm wood canvas background
    ctx.fillStyle = 'rgba(30, 19, 11, 0.55)'
    ctx.fillRect(0, 0, this.viewW, this.viewH)

    ctx.save()
    ctx.translate(this.panX + PAD, this.panY + PAD)
    ctx.scale(this.zoom, this.zoom)

    this.drawLinks(ctx)
    this.drawHeaders(ctx)
    for (const n of SKILL_TREE.nodes) {
      if (this.states[n.id]) this.drawNode(ctx, n, this.states[n.id])
    }
    ctx.restore()

    // Scroll-more bottom fade hint
    const ch = SKILL_TREE.canvasH * this.zoom + PAD * 2
    if (ch > this.viewH && this.panY > this.viewH - ch + 4) {
      const grad = ctx.createLinearGradient(0, this.viewH - 28, 0, this.viewH)
      grad.addColorStop(0, 'rgba(44, 28, 16, 0)')
      grad.addColorStop(1, 'rgba(44, 28, 16, 0.92)')
      ctx.fillStyle = grad
      ctx.fillRect(0, this.viewH - 28, this.viewW, 28)
      ctx.fillStyle = 'rgba(214, 190, 146, 0.9)'
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('▼ 拖动或滚轮查看更多分支', this.viewW * 0.5, this.viewH - 10)
    }

    ctx.restore()
  }

  private drawLinks(ctx: CanvasRenderingContext2D) {
    const poly = (pts: number[], stroke: string, w = 2) => {
      ctx.beginPath()
      ctx.moveTo(pts[0], pts[1])
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
      ctx.strokeStyle = stroke
      ctx.lineWidth = w
      ctx.stroke()
    }
    const elbow = (x1: number, y1: number, x2: number, y2: number, stroke: string) => {
      if (Math.abs(x1 - x2) < 0.5) poly([x1, y1, x2, y2], stroke, 2)
      else {
        const my = (y1 + y2) * 0.5
        poly([x1, y1, x1, my, x2, my, x2, y2], stroke, 2)
      }
    }

    const H0 = SKILL_TREE.nodes[0]
    const trunk = 'rgba(167, 138, 91, 0.6)'
    const hx = H0.x, hy = H0.y + CH * 0.5
    poly([hx, hy, hx - 24, hy, hx - 24, 13, 482, 13], trunk)
    poly([hx + CW, hy, hx + CW + 24, hy, hx + CW + 24, 13, 726, 13], trunk)
    const mid = H0.x + CW * 0.5
    poly([mid, 152 + CH, mid, 300], trunk)
    poly([340, 313, 376, 313], trunk)
    poly([716, 313, 752, 313], trunk)

    for (const n of SKILL_TREE.nodes) {
      if (!n.prereq || !this.states[n.id] || !this.states[n.prereq]) continue
      const p = SKILL_TREE.nodes.find(q => q.id === n.prereq)
      if (p && p.group === n.group) {
        const c = this.states[n.id].owned
          ? 'rgba(214, 178, 96, 0.92)'
          : this.states[p.id].owned
          ? 'rgba(167, 138, 91, 0.86)'
          : 'rgba(88, 70, 48, 0.85)'
        elbow(p.x + CW * 0.5, p.y + CH, n.x + CW * 0.5, n.y, c)
      }
    }

    for (const hl of SKILL_TREE.headerLinks) {
      const g = SKILL_TREE.groups.find(gg => gg.id === hl.group)
      const n = SKILL_TREE.nodes.find(q => q.id === hl.to)
      if (g && n && this.states[n.id]) {
        const c = this.states[n.id].owned ? 'rgba(214, 178, 96, 0.92)' : 'rgba(167, 138, 91, 0.78)'
        elbow(Math.max(g.x + 10, Math.min(g.x + g.w - 10, n.x + CW * 0.5)), g.y + 26, n.x + CW * 0.5, n.y, c)
      }
    }
  }

  private drawHeaders(ctx: CanvasRenderingContext2D) {
    for (const g of SKILL_TREE.groups) {
      if (g.scene && !this.states.S01) continue
      roundRect(ctx, g.x, g.y, g.w, 26, 4)
      const grad = ctx.createLinearGradient(g.x, g.y, g.x, g.y + 26)
      grad.addColorStop(0, 'rgba(104, 70, 40, 0.96)')
      grad.addColorStop(1, 'rgba(72, 47, 27, 0.96)')
      ctx.fillStyle = grad
      ctx.fill()
      ctx.strokeStyle = 'rgba(167, 138, 91, 1)'
      ctx.lineWidth = 1.2
      ctx.stroke()

      ctx.fillStyle = '#f2e8d0'
      ctx.font = '700 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(g.name, g.x + g.w * 0.5, g.y + 13.5)
    }
  }

  private drawNode(ctx: CanvasRenderingContext2D, n: SkillNode, d: SkillNodeViewState) {
    const x = n.x, y = n.y
    const locked = d.state === 'locked_prereq' || d.state === 'disabled'
    const alpha = locked ? 0.52 : 1.0

    let fill = 'rgba(58, 38, 23, 0.95)'
    let border = 'rgba(167, 138, 91, 0.95)'
    let bw = 1.3
    if (d.tag === '已装备') {
      fill = 'rgba(46, 68, 34, 0.96)'
      border = 'rgba(140, 196, 104, 1)'
    } else if (d.tag === '已购买') {
      fill = 'rgba(46, 36, 27, 0.95)'
      border = 'rgba(112, 96, 72, 0.95)'
    } else if (locked) {
      fill = 'rgba(34, 26, 20, 0.88)'
      border = 'rgba(88, 70, 48, 0.85)'
    }

    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4)
    ctx.save()
    if (d.state === 'buyable') {
      ctx.shadowColor = `rgba(232, 196, 116, ${d.highlight ? 0.55 + 0.35 * pulse : 0.25 + 0.25 * pulse})`
      ctx.shadowBlur = d.highlight ? 16 : 10
      border = 'rgba(232, 196, 116, 1)'
      bw = 2.0
    }
    roundRect(ctx, x, y, CW, CH, 5)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.restore()

    if (this.selectedId === n.id) {
      border = 'rgba(255, 242, 204, 1)'
      bw = 2.5
    } else if (this.hoverId === n.id) {
      bw += 0.7
    }
    roundRect(ctx, x, y, CW, CH, 5)
    ctx.strokeStyle = border
    ctx.lineWidth = bw
    ctx.stroke()

    ctx.save()
    ctx.globalAlpha = alpha

    // Icon (PNG or Emoji)
    const img = n.imgIcon ? this.images.get(n.imgIcon) : undefined
    if (img && img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, x + 7, y + 10, 26, 26)
    } else {
      ctx.font = '18px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(n.icon, x + 20, y + 24)
    }

    // Name
    ctx.fillStyle = d.tag === '已购买' ? '#c4b8a0' : '#f4ebd4'
    ctx.font = '700 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(n.name, x + 37, y + 24)

    // Top-right tag
    if (d.tag) {
      ctx.fillStyle = d.tag === '已装备' ? '#aae082' : '#a69880'
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(d.tag, x + CW - 6, y + 10)
    } else if (locked) {
      ctx.font = '10px sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText('🔒', x + CW - 7, y + 11)
    }

    // Bottom-left level pips
    if (d.maxLevel > 1) {
      for (let i = 1; i <= d.maxLevel; i++) {
        const px = x + 10 + (i - 1) * 13, py = y + 44
        ctx.fillStyle = i <= d.level ? '#8cc468' : 'rgba(20, 14, 8, 0.5)'
        ctx.fillRect(px, py, 10, 7)
        ctx.strokeStyle = 'rgba(160, 180, 130, 0.8)'
        ctx.lineWidth = 1
        ctx.strokeRect(px, py, 10, 7)
      }
    }

    // Bottom-right price or 满级
    if (d.price !== null && !d.free) {
      const priceStr = String(d.price)
      ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillStyle = d.state === 'buyable' ? '#e8c474' : d.state === 'insufficient' ? '#e48064' : '#968870'
      ctx.fillText(priceStr, x + CW - 8, y + 47)
      const tw = ctx.measureText(priceStr).width
      const coinImg = this.images.get('icon_coin.png')
      if (coinImg && coinImg.complete && coinImg.naturalWidth > 0) {
        ctx.drawImage(coinImg, x + CW - 22 - tw, y + 40, 13, 13)
      } else {
        ctx.beginPath()
        ctx.arc(x + CW - 15 - tw, y + 47, 5, 0, Math.PI * 2)
        ctx.fillStyle = '#d6b260'
        ctx.fill()
      }
    } else if (d.state === 'owned' && d.maxLevel > 1) {
      ctx.fillStyle = '#aae082'
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText('满级', x + CW - 8, y + 47)
    }

    ctx.restore()
  }
}
