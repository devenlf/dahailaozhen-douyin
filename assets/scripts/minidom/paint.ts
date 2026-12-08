// minidom 绘制：把布局结果画到 2D canvas，同时生成命中测试列表。
import { resolveLen, type BgLayer, type Shadow } from './css'
import type { MElement } from './dom'
import { fontString, type LayoutBox, type LayoutEngine } from './layout'
import type { CS } from './style'

export interface HitEntry {
  el: MElement
  x: number
  y: number
  w: number
  h: number
  clip: { x: number; y: number; w: number; h: number } | null
}

export interface PaintEnv {
  fontFamily: string
  getImage(src: string): any | null
  /** Elements whose subtree is rendered on a separate layer (skipped here). */
  skip?: (el: MElement) => boolean
  supportsFilter: boolean
  /** Scrollbars are only drawn while the element is being scrolled (mobile overlay style). */
  isScrolling?: (el: MElement) => boolean
}

type Ctx = CanvasRenderingContext2D

interface Clip { x: number; y: number; w: number; h: number }

export class Painter {
  hits: HitEntry[] = []

  constructor(private readonly layout: LayoutEngine, private readonly env: PaintEnv) {}

  paint(ctx: Ctx, root: MElement, scale: number, w: number, h: number) {
    this.hits = []
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w * scale, h * scale)
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.globalAlpha = 1
    this.paintEl(ctx, root, 0, 0, null, 1)
  }

  private paintEl(ctx: Ctx, el: MElement, px: number, py: number, clip: Clip | null, alpha: number) {
    const lb = el.lb
    if (!lb) return
    const cs = this.layout.csOf(el)
    if (!cs || cs.display === 'none') return
    if (this.env.skip && this.env.skip(el)) return
    const x = px + lb.x + lb.tx
    const y = py + lb.y + lb.ty
    const a = alpha * cs.opacity
    if (a <= 0.003) return
    const visible = cs.visibility !== 'hidden'
    ctx.save()
    ctx.globalAlpha = a
    if (cs.filter !== 'none') {
      if (this.env.supportsFilter) (ctx as any).filter = cs.filter
      else if (/grayscale/.test(cs.filter)) ctx.globalAlpha = a * 0.55
    }
    const radii = this.radii(cs, lb)
    if (visible) {
      this.paintBoxShadows(ctx, cs.boxShadow, x, y, lb.w, lb.h, radii, false)
      this.paintBackground(ctx, el, cs, lb, x, y, radii)
      this.paintBorder(ctx, cs, lb, x, y, radii)
      this.paintReplaced(ctx, el, cs, lb, x, y)
      this.paintBoxShadows(ctx, cs.boxShadow, x, y, lb.w, lb.h, radii, true)
      if (cs.pointerEvents !== 'none') this.hits.push({ el, x, y, w: lb.w, h: lb.h, clip })
    }
    // children
    let childClip = clip
    const clips = cs.overflowX !== 'visible' || cs.overflowY !== 'visible'
    if (clips) {
      const cx = x + lb.bl
      const cy = y + lb.bt
      const cw = Math.max(0, lb.w - lb.bl - lb.br)
      const ch = Math.max(0, lb.h - lb.bt - lb.bb)
      ctx.beginPath()
      const inner = radii.map(r => Math.max(0, r - Math.max(lb.bl, lb.bt)))
      this.roundRect(ctx, cx, cy, cw, ch, inner)
      ctx.clip()
      childClip = intersect(clip, { x: cx, y: cy, w: cw, h: ch })
    }
    const sx = x - (clips ? el.scrollLeft : 0)
    const sy = y - (clips ? el.scrollTop : 0)
    const kids = this.paintOrder(el)
    for (const k of kids.flow) this.paintEl(ctx, k, sx, sy, childClip, a)
    if (visible && lb.lines) this.paintLines(ctx, lb, sx, sy, childClip, a)
    for (const k of kids.positioned) this.paintEl(ctx, k, sx, sy, childClip, a)
    if (clips && cs.overflowY !== 'hidden' && this.env.isScrolling?.(el) && el.lb && el.lb.contentExtentH > el.lb.h - lb.bt - lb.bb + 1) {
      this.paintScrollbar(ctx, el, x, y, lb)
    }
    ctx.restore()
  }

  private paintOrder(el: MElement): { flow: MElement[]; positioned: MElement[] } {
    const flow: MElement[] = []
    const pos: { el: MElement; z: number; i: number }[] = []
    const p = this.layout.pseudoOf(el)
    const list: MElement[] = []
    if (p?.before) list.push(p.before)
    for (const c of el.childNodes) if (c.nodeType === 1) list.push(c as MElement)
    if (p?.after) list.push(p.after)
    // anonymous flex items wrapping text
    const anon: MElement[] = []
    this.layout.anonItems.forEach((_t, a) => { if (a.parentNode === el) anon.push(a) })
    list.push(...anon)
    let i = 0
    for (const c of list) {
      const lb = c.lb
      const cs = this.layout.csOf(c)
      if (!lb || !cs || cs.display === 'none') continue
      if (cs.position !== 'static') pos.push({ el: c, z: cs.zIndex ?? 0, i: i++ })
      else if (lb.inFlow && !this.isInlineAtom(el, c)) flow.push(c)
      else if (!lb.inFlow && cs.display === 'inline') {
        // flattened inline element: its own descendants that are positioned still need painting
        this.collectPositionedInInline(c, pos, () => i++)
      }
    }
    pos.sort((a, b) => a.z - b.z || a.i - b.i)
    return { flow, positioned: pos.map(p => p.el) }
  }

  private collectPositionedInInline(el: MElement, out: { el: MElement; z: number; i: number }[], next: () => number) {
    for (const c of el.childNodes) {
      if (c.nodeType !== 1) continue
      const ce = c as MElement
      const cs = this.layout.csOf(ce)
      if (!cs || cs.display === 'none') continue
      if (cs.position !== 'static') out.push({ el: ce, z: cs.zIndex ?? 0, i: next() })
      else if (cs.display === 'inline' && ce.lb && !ce.lb.inFlow) this.collectPositionedInInline(ce, out, next)
    }
  }

  /** True when the child is painted as part of its parent's line boxes. */
  private isInlineAtom(parent: MElement, child: MElement): boolean {
    const lines = parent.lb?.lines
    if (!lines) return false
    for (const ln of lines) for (const f of ln.frags) if (f.kind === 'atom' && f.el === child) return true
    return false
  }

  // ---------------------------------------------------------------- inline content

  private paintLines(ctx: Ctx, lb: LayoutBox, x: number, y: number, clip: Clip | null, alpha: number) {
    for (const ln of lb.lines!) {
      for (const f of ln.frags) {
        if (f.kind === 'atom') {
          if (f.el) {
            // atoms' lb.x/y are relative to this block; nested flattened inlines have zero offsets
            this.paintAtom(ctx, f.el, x, y, clip, alpha)
          }
          continue
        }
        if (!f.text || f.cs.visibility === 'hidden') continue
        this.drawText(ctx, f.text, x + f.x, y + f.y + f.h / 2, f.cs)
      }
    }
  }

  private paintAtom(ctx: Ctx, el: MElement, bx: number, by: number, clip: Clip | null, alpha: number) {
    // Compute offset of the atom's parent chain up to the block container (flattened inlines have 0 offsets).
    this.paintEl(ctx, el, bx - this.parentOffsetX(el), by - this.parentOffsetY(el), clip, alpha)
  }

  private parentOffsetX(el: MElement): number {
    let s = 0
    let p = el.parentNode
    while (p && p.lb && !p.lb.inFlow && this.layout.csOf(p)?.display === 'inline') {
      s += p.lb.x
      p = p.parentNode
    }
    return s
  }

  private parentOffsetY(el: MElement): number {
    let s = 0
    let p = el.parentNode
    while (p && p.lb && !p.lb.inFlow && this.layout.csOf(p)?.display === 'inline') {
      s += p.lb.y
      p = p.parentNode
    }
    return s
  }

  drawText(ctx: Ctx, text: string, x: number, cy: number, cs: CS) {
    ctx.font = fontString(cs, this.env.fontFamily)
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = cs.color
    const sh = cs.textShadow[0]
    if (sh) {
      ctx.shadowColor = sh.color
      ctx.shadowBlur = sh.blur
      ctx.shadowOffsetX = sh.x
      ctx.shadowOffsetY = sh.y
    }
    if (cs.letterSpacing) {
      let cx = x
      for (const ch of Array.from(text)) {
        ctx.fillText(ch, cx, cy)
        cx += ctx.measureText(ch).width + cs.letterSpacing
      }
    } else {
      ctx.fillText(text, x, cy)
    }
    if (sh) {
      ctx.shadowColor = 'rgba(0,0,0,0)'
      ctx.shadowBlur = 0
      ctx.shadowOffsetX = 0
      ctx.shadowOffsetY = 0
    }
  }

  // ---------------------------------------------------------------- box painting

  private radii(cs: CS, lb: LayoutBox): number[] {
    const out = cs.radius.map((r, i) => {
      const base = i % 2 === 0 ? lb.w : lb.h
      return Math.max(0, resolveLen(r, r.t === 'pct' ? Math.min(lb.w, lb.h) : base))
    })
    const maxR = Math.min(lb.w, lb.h) / 2
    return out.map(r => Math.min(r, maxR))
  }

  roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number[]) {
    const [tl, tr, br, bl] = r
    if (!tl && !tr && !br && !bl) {
      ctx.rect(x, y, w, h)
      return
    }
    ctx.moveTo(x + tl, y)
    ctx.lineTo(x + w - tr, y)
    if (tr) ctx.arcTo(x + w, y, x + w, y + tr, tr)
    else ctx.lineTo(x + w, y)
    ctx.lineTo(x + w, y + h - br)
    if (br) ctx.arcTo(x + w, y + h, x + w - br, y + h, br)
    else ctx.lineTo(x + w, y + h)
    ctx.lineTo(x + bl, y + h)
    if (bl) ctx.arcTo(x, y + h, x, y + h - bl, bl)
    else ctx.lineTo(x, y + h)
    ctx.lineTo(x, y + tl)
    if (tl) ctx.arcTo(x, y, x + tl, y, tl)
    else ctx.lineTo(x, y)
    ctx.closePath()
  }

  private paintBoxShadows(ctx: Ctx, shadows: Shadow[], x: number, y: number, w: number, h: number, r: number[], inset: boolean) {
    for (let i = shadows.length - 1; i >= 0; i--) {
      const s = shadows[i]
      if (s.inset !== inset) continue
      if (!inset) {
        const sp = s.spread
        const rr = r.map(v => Math.max(0, v + sp))
        ctx.save()
        // clip out the box itself so transparent boxes still show only the outer shadow
        ctx.beginPath()
        ctx.rect(x - 4000, y - 4000, w + 8000, h + 8000)
        this.roundRect(ctx, x, y, w, h, r)
        try { ctx.clip('evenodd') } catch { /* ignore */ }
        ctx.beginPath()
        if (s.blur > 0) {
          // draw the shape far away and project only its shadow into place
          const off = 10000
          ctx.shadowColor = s.color
          ctx.shadowBlur = s.blur
          ctx.shadowOffsetX = s.x + off
          ctx.shadowOffsetY = s.y
          ctx.fillStyle = '#000'
          this.roundRect(ctx, x - sp - off, y - sp, w + sp * 2, h + sp * 2, rr)
          ctx.fill()
        } else {
          ctx.fillStyle = s.color
          this.roundRect(ctx, x - sp + s.x, y - sp + s.y, w + sp * 2, h + sp * 2, rr)
          ctx.fill()
        }
        ctx.restore()
      } else {
        const sp = Math.max(s.spread, s.blur / 2, 1)
        ctx.save()
        ctx.beginPath()
        this.roundRect(ctx, x, y, w, h, r)
        ctx.clip()
        ctx.strokeStyle = s.color
        ctx.lineWidth = sp * 2
        ctx.beginPath()
        this.roundRect(ctx, x + s.x, y + s.y, w, h, r)
        ctx.stroke()
        ctx.restore()
      }
    }
  }

  private paintBackground(ctx: Ctx, el: MElement, cs: CS, lb: LayoutBox, x: number, y: number, r: number[]) {
    const hasColor = cs.bgColor && !/^rgba\(0,\s*0,\s*0,\s*0\)$/.test(cs.bgColor) && cs.bgColor !== 'transparent'
    if (!hasColor && !cs.bgLayers.length) return
    ctx.save()
    ctx.beginPath()
    this.roundRect(ctx, x, y, lb.w, lb.h, r)
    ctx.clip()
    if (hasColor) {
      ctx.fillStyle = cs.bgColor as string
      ctx.fillRect(x, y, lb.w, lb.h)
    }
    for (let i = cs.bgLayers.length - 1; i >= 0; i--) this.paintBgLayer(ctx, cs.bgLayers[i], cs, x, y, lb.w, lb.h)
    ctx.restore()
    void el
  }

  private paintBgLayer(ctx: Ctx, layer: BgLayer, cs: CS, x: number, y: number, w: number, h: number) {
    if (layer.kind === 'linear') {
      const rad = (layer.angle * Math.PI) / 180
      const dx = Math.sin(rad)
      const dy = -Math.cos(rad)
      const len = Math.abs(w * dx) + Math.abs(h * dy)
      const cx = x + w / 2
      const cy = y + h / 2
      const g = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2)
      for (const s of layer.stops) safeStop(g, s.pos ?? 0, s.color)
      ctx.fillStyle = g
      ctx.fillRect(x, y, w, h)
      return
    }
    if (layer.kind === 'radial') {
      const cx = x + w * layer.cx
      const cy = y + h * layer.cy
      const rr = Math.max(
        Math.hypot(cx - x, cy - y), Math.hypot(cx - x - w, cy - y),
        Math.hypot(cx - x, cy - y - h), Math.hypot(cx - x - w, cy - y - h),
      )
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(1, rr))
      for (const s of layer.stops) safeStop(g, s.pos ?? 0, s.color)
      ctx.fillStyle = g
      ctx.fillRect(x, y, w, h)
      return
    }
    const img = this.env.getImage(layer.src)
    if (!img) return
    const iw = img.naturalWidth || img.width
    const ih = img.naturalHeight || img.height
    if (!iw || !ih) return
    let dw = iw
    let dh = ih
    const size = cs.bgSize.trim()
    if (size === 'cover' || size === 'contain') {
      const s = size === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih)
      dw = iw * s
      dh = ih * s
    } else if (size !== 'auto') {
      const parts = size.split(/\s+/)
      const pw = parseSizePart(parts[0], w)
      const ph = parts[1] ? parseSizePart(parts[1], h) : NaN
      if (!isNaN(pw) && !isNaN(ph)) { dw = pw; dh = ph } else if (!isNaN(pw)) { dw = pw; dh = ih * pw / iw }
    }
    const dx = x + (w - dw) * cs.bgPos[0]
    const dy = y + (h - dh) * cs.bgPos[1]
    ctx.drawImage(img, dx, dy, dw, dh)
  }

  private paintBorder(ctx: Ctx, cs: CS, lb: LayoutBox, x: number, y: number, r: number[]) {
    const { bt, br, bb, bl } = lb
    if (!bt && !br && !bb && !bl) return
    const uniform = bt === br && br === bb && bb === bl && cs.btc === cs.brc && cs.brc === cs.bbc && cs.bbc === cs.blc
    if (uniform) {
      ctx.strokeStyle = cs.btc
      ctx.lineWidth = bt
      ctx.beginPath()
      const half = bt / 2
      this.roundRect(ctx, x + half, y + half, lb.w - bt, lb.h - bt, r.map(v => Math.max(0, v - half)))
      ctx.stroke()
      return
    }
    ctx.save()
    if (r.some(v => v > 0)) {
      ctx.beginPath()
      this.roundRect(ctx, x, y, lb.w, lb.h, r)
      ctx.clip()
    }
    if (bt) { ctx.fillStyle = cs.btc; ctx.fillRect(x, y, lb.w, bt) }
    if (bb) { ctx.fillStyle = cs.bbc; ctx.fillRect(x, y + lb.h - bb, lb.w, bb) }
    if (bl) { ctx.fillStyle = cs.blc; ctx.fillRect(x, y, bl, lb.h) }
    if (br) { ctx.fillStyle = cs.brc; ctx.fillRect(x + lb.w - br, y, br, lb.h) }
    ctx.restore()
  }

  private paintReplaced(ctx: Ctx, el: MElement, cs: CS, lb: LayoutBox, x: number, y: number) {
    const cx = x + lb.bl + lb.pl
    const cy = y + lb.bt + lb.pt
    const cw = lb.w - lb.bl - lb.br - lb.pl - lb.pr
    const ch = lb.h - lb.bt - lb.bb - lb.pt - lb.pb
    if (cw <= 0 || ch <= 0) return
    if (el.hostCanvas) {
      const c = el.hostCanvas
      if (c.width && c.height) ctx.drawImage(c, cx, cy, cw, ch)
      return
    }
    if (el.localName === 'img') {
      const img = this.env.getImage(el.src)
      if (!img) return
      const iw = img.naturalWidth || img.width
      const ih = img.naturalHeight || img.height
      if (!iw || !ih) return
      let dw = cw
      let dh = ch
      if (cs.objectFit === 'contain' || cs.objectFit === 'cover' || cs.objectFit === 'scale-down') {
        const s = cs.objectFit === 'cover' ? Math.max(cw / iw, ch / ih) : Math.min(cw / iw, ch / ih)
        dw = iw * s
        dh = ih * s
      }
      ctx.save()
      if (cs.objectFit === 'cover') {
        ctx.beginPath()
        ctx.rect(cx, cy, cw, ch)
        ctx.clip()
      }
      ctx.drawImage(img, cx + (cw - dw) / 2, cy + (ch - dh) / 2, dw, dh)
      ctx.restore()
      return
    }
    if (el.localName === 'input' && el.type === 'range') {
      const min = parseFloat(el.min) || 0
      const max = parseFloat(el.max) || 100
      const v = Math.max(min, Math.min(max, parseFloat(el.value) || 0))
      const t = max > min ? (v - min) / (max - min) : 0
      const thumbR = Math.min(9, ch / 2)
      const trackY = cy + ch / 2
      const left = cx + thumbR
      const right = cx + cw - thumbR
      const pos = left + (right - left) * t
      ctx.lineCap = 'round'
      ctx.lineWidth = 4
      ctx.strokeStyle = 'rgba(255,240,210,0.25)'
      ctx.beginPath(); ctx.moveTo(left, trackY); ctx.lineTo(right, trackY); ctx.stroke()
      ctx.strokeStyle = '#e8c474'
      ctx.beginPath(); ctx.moveTo(left, trackY); ctx.lineTo(pos, trackY); ctx.stroke()
      ctx.fillStyle = '#f6d696'
      ctx.beginPath(); ctx.arc(pos, trackY, thumbR, 0, Math.PI * 2); ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#7a5523'
      ctx.stroke()
    }
  }

  private paintScrollbar(ctx: Ctx, el: MElement, x: number, y: number, lb: LayoutBox) {
    const viewH = lb.h - lb.bt - lb.bb
    const total = lb.contentExtentH
    if (total <= viewH + 1) return
    const barH = Math.max(18, viewH * viewH / total)
    const maxScroll = total - viewH
    const t = maxScroll > 0 ? Math.min(1, Math.max(0, el.scrollTop / maxScroll)) : 0
    const by = y + lb.bt + (viewH - barH) * t
    ctx.fillStyle = 'rgba(167,138,91,0.45)'
    ctx.beginPath()
    this.roundRect(ctx, x + lb.w - lb.br - 4, by, 3, barH, [1.5, 1.5, 1.5, 1.5])
    ctx.fill()
  }
}

function safeStop(g: CanvasGradient, pos: number, color: string) {
  try {
    g.addColorStop(Math.max(0, Math.min(1, pos)), color)
  } catch {
    /* ignore invalid color */
  }
}

function parseSizePart(s: string, base: number): number {
  if (!s || s === 'auto') return NaN
  if (s.endsWith('%')) return base * parseFloat(s) / 100
  return parseFloat(s)
}

function intersect(a: Clip | null, b: Clip): Clip {
  if (!a) return b
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const r = Math.min(a.x + a.w, b.x + b.w)
  const btm = Math.min(a.y + a.h, b.y + b.h)
  return { x, y, w: Math.max(0, r - x), h: Math.max(0, btm - y) }
}
