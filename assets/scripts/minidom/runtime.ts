// minidom 运行时：虚拟 document/window、布局与绘制调度、触摸事件（点击 / 滚动 / 滑块 / 宿主 canvas）。
import { resolveLen } from './css'
import { MDocument, MElement, MEvent } from './dom'
import { LayoutEngine } from './layout'
import { Painter } from './paint'
import { StyleEngine, type Viewport } from './style'

export interface MiniDomHost {
  /** Viewport in CSS px plus safe-area insets (env(safe-area-inset-*)). */
  viewport(): { w: number; h: number; dpr: number; safe: { top: number; right: number; bottom: number; left: number } }
  /** Create a real 2D canvas (offscreen). */
  createCanvas(): any
  /** Create an image object (HTMLImageElement / tt image). */
  createImage(): any
  /** Normalize resource URLs for the platform. */
  resolveUrl(src: string): string
  fontFamily: string
  /** Max pixel ratio of the output canvas. */
  maxScale: number
  supportsFilter: boolean
  /** Elements painted on their own layer (e.g. the touch pad canvas). */
  skip?: (el: MElement) => boolean
  timers: {
    setTimeout: typeof setTimeout
    clearTimeout: typeof clearTimeout
    setInterval: typeof setInterval
    clearInterval: typeof clearInterval
  }
}

const INTERACTIVE_SEL = 'button, input, a, .hay-interactive, .hay-panel, .hay-skill-canvas, .hay-scene-cover, .hay-scroll'

interface TouchState {
  target: MElement | null
  startX: number
  startY: number
  x: number
  y: number
  moved: boolean
  scroller: MElement | null
  scrollStart: number
  scrolling: boolean
  range: MElement | null
  host: MElement | null
  lastY: number
  lastT: number
  vel: number
}

export class MiniDom {
  readonly doc: MDocument
  readonly window: any
  readonly styles = new StyleEngine()
  readonly layout: LayoutEngine
  readonly painter: Painter
  readonly canvas: any
  private readonly ctx: CanvasRenderingContext2D
  private readonly measureCtx: CanvasRenderingContext2D
  private readonly widthCache = new Map<string, number>()
  private readonly images = new Map<string, { img: any; ok: boolean }>()
  private layoutDirty = true
  private paintDirty = true
  private vp: Viewport = { w: 852, h: 393, env: {} }
  scale = 1
  /** Increments whenever the output canvas was repainted. */
  version = 0
  private readonly touches = new Map<number, TouchState>()
  private fling: { el: MElement; vel: number } | null = null
  private readonly scrollActiveUntil = new Map<MElement, number>()
  private hostCanvasVisible = false
  /** Called whenever the document becomes dirty (host may schedule a render). */
  onDirty: (() => void) | null = null

  constructor(private readonly host: MiniDomHost) {
    const self = this
    this.doc = new MDocument({
      markDirty(structural: boolean) {
        self.layoutDirty = true
        self.paintDirty = true
        void structural
        self.onDirty?.()
      },
      ensureLayout() {
        self.ensureLayout()
      },
      onStyleSheet(text: string, owner: MElement) {
        self.styles.addSheet(owner, text)
        self.layoutDirty = true
        self.paintDirty = true
      },
      absRect(el: MElement) {
        return self.absRect(el)
      },
      createHostCanvas() {
        const c = host.createCanvas()
        try {
          c.setPointerCapture = () => {}
          c.releasePointerCapture = () => {}
        } catch {}
        return c
      },
    })
    this.canvas = host.createCanvas()
    this.ctx = this.canvas.getContext('2d')
    const mc = host.createCanvas()
    mc.width = 8
    mc.height = 8
    this.measureCtx = mc.getContext('2d')
    this.layout = new LayoutEngine({
      styles: this.styles,
      get vp() { return self.vp },
      measurer: {
        measure: (text: string, font: string) => self.measure(text, font),
      },
      fontFamily: host.fontFamily,
      imageSize: (src: string) => {
        const img = self.getImage(src)
        if (!img) return null
        return { w: img.naturalWidth || img.width || 0, h: img.naturalHeight || img.height || 0 }
      },
    } as any)
    this.painter = new Painter(this.layout, {
      fontFamily: host.fontFamily,
      getImage: (src: string) => self.getImage(src),
      skip: host.skip,
      supportsFilter: host.supportsFilter,
      isScrolling: (el: MElement) => self.scrollActiveUntil.get(el) !== undefined && (self.scrollActiveUntil.get(el) as number) > Date.now(),
    })
    this.window = this.makeWindow()
    this.updateViewport()
  }

  // ---------------------------------------------------------------- resources

  private measure(text: string, font: string): number {
    const key = font + '\u0001' + text
    let w = this.widthCache.get(key)
    if (w === undefined) {
      this.measureCtx.font = font
      w = this.measureCtx.measureText(text).width
      if (this.widthCache.size > 20000) this.widthCache.clear()
      this.widthCache.set(key, w)
    }
    return w
  }

  getImage(src: string): any | null {
    if (!src) return null
    const url = this.host.resolveUrl(src)
    let rec = this.images.get(url)
    if (!rec) {
      const img = this.host.createImage()
      rec = { img, ok: false }
      this.images.set(url, rec)
      const r = rec
      img.onload = () => {
        r.ok = true
        this.layoutDirty = true
        this.paintDirty = true
        this.onDirty?.()
      }
      img.onerror = () => {
        console.warn('[minidom] image failed', url)
      }
      img.src = url
    }
    return rec.ok ? rec.img : null
  }

  // ---------------------------------------------------------------- viewport

  updateViewport(): boolean {
    const v = this.host.viewport()
    const env = {
      'safe-area-inset-top': v.safe.top,
      'safe-area-inset-right': v.safe.right,
      'safe-area-inset-bottom': v.safe.bottom,
      'safe-area-inset-left': v.safe.left,
    }
    const scale = Math.max(1, Math.min(this.host.maxScale, v.dpr || 1))
    const changed = v.w !== this.vp.w || v.h !== this.vp.h || scale !== this.scale
      || JSON.stringify(env) !== JSON.stringify(this.vp.env)
    if (changed) {
      this.vp = { w: v.w, h: v.h, env }
      this.scale = scale
      this.layoutDirty = true
      this.paintDirty = true
    }
    return changed
  }

  get viewportSize() {
    return { w: this.vp.w, h: this.vp.h }
  }

  // ---------------------------------------------------------------- layout & paint

  ensureLayout() {
    if (!this.layoutDirty) return
    this.layoutDirty = false
    this.paintDirty = true
    this.layout.layoutRoot(this.doc.body, this.vp.w, this.vp.h)
    this.hostCanvasVisible = this.findVisibleHostCanvas(this.doc.body)
  }

  private findVisibleHostCanvas(el: MElement): boolean {
    for (const c of el.childNodes) {
      if (c.nodeType !== 1) continue
      const e = c as MElement
      const cs = this.layout.csOf(e)
      if (!cs || cs.display === 'none' || !e.lb) continue
      if (e.hostCanvas && !(this.host.skip && this.host.skip(e))) return true
      if (this.findVisibleHostCanvas(e)) return true
    }
    return false
  }

  invalidatePaint() {
    this.paintDirty = true
  }

  /** Lay out and repaint when needed. Returns true when the output canvas changed. */
  render(): boolean {
    this.updateViewport()
    this.stepFling()
    this.ensureLayout()
    if (this.hostCanvasVisible) this.paintDirty = true
    if (this.scrollActiveUntil.size) {
      const now = Date.now()
      this.scrollActiveUntil.forEach((t, el) => {
        if (t <= now) this.scrollActiveUntil.delete(el)
        this.paintDirty = true
      })
    }
    if (!this.paintDirty) return false
    this.paintDirty = false
    const pw = Math.max(1, Math.round(this.vp.w * this.scale))
    const ph = Math.max(1, Math.round(this.vp.h * this.scale))
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw
      this.canvas.height = ph
    }
    this.painter.paint(this.ctx, this.doc.body, this.scale, this.vp.w, this.vp.h)
    this.version++
    return true
  }

  absRect(el: MElement): { x: number; y: number; w: number; h: number } {
    if (!el.lb) return { x: 0, y: 0, w: 0, h: 0 }
    let x = 0
    let y = 0
    let n: MElement | null = el
    let first = true
    while (n && n.lb) {
      x += n.lb.x + n.lb.tx
      y += n.lb.y + n.lb.ty
      const p: MElement | null = n.parentNode
      if (p && p.lb) {
        const pcs = this.layout.csOf(p)
        if (pcs && (pcs.overflowX !== 'visible' || pcs.overflowY !== 'visible')) {
          x -= p.scrollLeft
          y -= p.scrollTop
        }
      }
      n = p
      first = false
    }
    void first
    return { x, y, w: el.lb.w, h: el.lb.h }
  }

  // ---------------------------------------------------------------- hit testing

  hitTest(x: number, y: number): MElement | null {
    const hits = this.painter.hits
    for (let i = hits.length - 1; i >= 0; i--) {
      const h = hits[i]
      if (x < h.x || y < h.y || x >= h.x + h.w || y >= h.y + h.h) continue
      if (h.clip && (x < h.clip.x || y < h.clip.y || x >= h.clip.x + h.clip.w || y >= h.clip.y + h.clip.h)) continue
      return h.el
    }
    return null
  }

  /** Same test Boot applies to DOM targets: is there an interactive UI element under the point? */
  isInteractiveAt(x: number, y: number): boolean {
    const el = this.hitTest(x, y)
    return Boolean(el && el.closest(INTERACTIVE_SEL))
  }

  // ---------------------------------------------------------------- input

  pointerDown(id: number, x: number, y: number): boolean {
    this.render()
    this.fling = null
    const target = this.hitTest(x, y)
    const st: TouchState = {
      target, startX: x, startY: y, x, y, moved: false, scroller: null, scrollStart: 0, scrolling: false,
      range: null, host: null, lastY: y, lastT: Date.now(), vel: 0,
    }
    this.touches.set(id, st)
    if (!target) return false
    if (target.hostCanvas) {
      st.host = target
      this.fireHost(target, 'pointerdown', id, x, y)
    } else if (target.localName === 'input' && target.type === 'range') {
      st.range = target
      this.setRange(target, x)
    }
    let s: MElement | null = target
    while (s) {
      const cs = this.layout.csOf(s)
      if (cs && (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && s.lb && s.lb.contentExtentH > s.lb.h - s.lb.bt - s.lb.bb + 1) {
        st.scroller = s
        st.scrollStart = s.scrollTop
        break
      }
      s = s.parentNode
    }
    target.dispatchEvent(new MEvent('pointerdown', { bubbles: true, clientX: x, clientY: y, pointerId: id }))
    return true
  }

  pointerMove(id: number, x: number, y: number) {
    const st = this.touches.get(id)
    if (!st) return
    const dx = x - st.startX
    const dy = y - st.startY
    if (!st.moved && dx * dx + dy * dy > 100) st.moved = true
    const now = Date.now()
    const dt = Math.max(1, now - st.lastT)
    st.vel = st.vel * 0.6 + ((y - st.lastY) / dt) * 0.4
    st.lastY = y
    st.lastT = now
    st.x = x
    st.y = y
    if (st.host) {
      this.fireHost(st.host, 'pointermove', id, x, y)
      return
    }
    if (st.range) {
      this.setRange(st.range, x)
      return
    }
    if (st.scroller) {
      if (!st.scrolling && Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx)) st.scrolling = true
      if (st.scrolling) {
        this.scrollTo(st.scroller, st.scrollStart - dy)
      }
    }
  }

  pointerUp(id: number, x: number, y: number) {
    const st = this.touches.get(id)
    if (!st) return
    this.touches.delete(id)
    if (st.host) {
      this.fireHost(st.host, 'pointerup', id, x, y)
      return
    }
    if (st.range) {
      st.range.dispatchEvent(new MEvent('change', { bubbles: true }))
      return
    }
    if (st.scrolling && st.scroller) {
      if (Math.abs(st.vel) > 0.15) this.fling = { el: st.scroller, vel: -st.vel * 16 }
      return
    }
    const target = st.target
    if (!target || st.moved) return
    const btn = target.closest('button')
    if (btn && btn.disabled) return
    target.dispatchEvent(new MEvent('pointerup', { bubbles: true, clientX: x, clientY: y, pointerId: id }))
    target.dispatchEvent(new MEvent('click', { bubbles: true, clientX: x, clientY: y, pointerId: id }))
  }

  pointerCancel(id: number) {
    const st = this.touches.get(id)
    if (!st) return
    this.touches.delete(id)
    if (st.host) this.fireHost(st.host, 'pointercancel', id, st.x, st.y)
  }

  wheel(x: number, y: number, deltaY: number) {
    let s = this.hitTest(x, y)
    while (s) {
      const cs = this.layout.csOf(s)
      if (cs && (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && s.lb && s.lb.contentExtentH > s.lb.h - s.lb.bt - s.lb.bb + 1) {
        this.scrollTo(s, s.scrollTop + deltaY)
        return
      }
      s = s.parentNode
    }
  }

  private scrollTo(el: MElement, top: number) {
    const lb = el.lb
    if (!lb) return
    const max = Math.max(0, lb.contentExtentH - (lb.h - lb.bt - lb.bb))
    const v = Math.max(0, Math.min(max, top))
    this.scrollActiveUntil.set(el, Date.now() + 700)
    if (v !== el.scrollTop) {
      el.scrollTop = v
      this.paintDirty = true
      this.onDirty?.()
    }
  }

  private stepFling() {
    const f = this.fling
    if (!f) return
    this.scrollTo(f.el, f.el.scrollTop + f.vel)
    f.vel *= 0.92
    if (Math.abs(f.vel) < 0.3) this.fling = null
  }

  private setRange(el: MElement, x: number) {
    const r = this.absRect(el)
    const min = parseFloat(el.min) || 0
    const max = parseFloat(el.max) || 100
    const step = parseFloat(el.step) || 1
    const thumb = Math.min(9, r.h / 2)
    const t = Math.max(0, Math.min(1, (x - r.x - thumb) / Math.max(1, r.w - thumb * 2)))
    let v = min + (max - min) * t
    v = Math.round((v - min) / step) * step + min
    v = Math.max(min, Math.min(max, v))
    const s = String(Math.round(v * 1000) / 1000)
    if (s !== el.value) {
      el.value = s
      el.dispatchEvent(new MEvent('input', { bubbles: true }))
    }
  }

  private fireHost(wrapper: MElement, type: string, id: number, x: number, y: number) {
    const c = wrapper.hostCanvas
    if (!c || typeof c.dispatchEvent !== 'function') return
    const init = { clientX: x, clientY: y, pointerId: id, pointerType: 'touch', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true }
    try {
      const PE = (globalThis as any).PointerEvent
      if (typeof PE === 'function' && typeof HTMLCanvasElement !== 'undefined' && c instanceof HTMLCanvasElement) {
        c.dispatchEvent(new PE(type, init))
        return
      }
    } catch {}
    const ev: any = { type, ...init, target: c, currentTarget: c, preventDefault() {}, stopPropagation() {} }
    c.dispatchEvent(ev)
  }

  // ---------------------------------------------------------------- window

  private makeWindow(): any {
    const self = this
    const t = this.host.timers
    return {
      get innerWidth() { return self.vp.w },
      get innerHeight() { return self.vp.h },
      get devicePixelRatio() { return self.host.viewport().dpr },
      document: this.doc,
      getComputedStyle: (el: any) => self.computedStyle(el),
      setTimeout: (fn: any, ms?: number) => t.setTimeout(fn, ms),
      clearTimeout: (id: any) => t.clearTimeout(id),
      setInterval: (fn: any, ms?: number) => t.setInterval(fn, ms),
      clearInterval: (id: any) => t.clearInterval(id),
      matchMedia: (q: string) => ({
        matches: self.matchMedia(q),
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
      }),
      addEventListener() {},
      removeEventListener() {},
      get crypto() { return (globalThis as any).crypto },
      get navigator() { return (globalThis as any).navigator },
      CSS: { supports: () => true },
    }
  }

  private matchMedia(q: string): boolean {
    const m = /\((max|min)-(width|height):\s*([\d.]+)px\)/.exec(q)
    if (!m) return false
    const v = m[2] === 'width' ? this.vp.w : this.vp.h
    const n = parseFloat(m[3])
    return m[1] === 'max' ? v <= n : v >= n
  }

  private computedStyle(el: any): any {
    if (!(el instanceof MElement)) {
      const real = (globalThis as any).getComputedStyle
      return typeof real === 'function' ? real(el) : {}
    }
    this.ensureLayout()
    const cs = this.layout.csOf(el)
    const lb = el.lb
    const pxs = (v: number) => `${Math.round(v * 1000) / 1000}px`
    const get = (name: string): string => {
      const k = name.replace(/[A-Z]/g, m => '-' + m.toLowerCase())
      if (!cs) return ''
      switch (k) {
        case 'padding-top': return pxs(lb ? lb.pt : resolveLen(cs.pt, 0))
        case 'padding-right': return pxs(lb ? lb.pr : resolveLen(cs.pr, 0))
        case 'padding-bottom': return pxs(lb ? lb.pb : resolveLen(cs.pb, 0))
        case 'padding-left': return pxs(lb ? lb.pl : resolveLen(cs.pl, 0))
        case 'margin-top': return pxs(lb ? lb.mt : 0)
        case 'margin-right': return pxs(lb ? lb.mr : 0)
        case 'margin-bottom': return pxs(lb ? lb.mb : 0)
        case 'margin-left': return pxs(lb ? lb.ml : 0)
        case 'width': return pxs(lb ? lb.w : 0)
        case 'height': return pxs(lb ? lb.h : 0)
        case 'display': return cs.display
        case 'position': return cs.position
        case 'order': return String(cs.order)
        case 'opacity': return String(cs.opacity)
        case 'font-size': return pxs(cs.fontSize)
        case 'color': return cs.color
        case 'row-gap': return pxs(resolveLen(cs.rowGap, 0))
        case 'column-gap': return pxs(resolveLen(cs.colGap, 0))
        case 'flex-direction': return cs.flexDir
        case 'visibility': return cs.visibility
        default: return cs.raw.get(k) ?? ''
      }
    }
    return new Proxy({}, {
      get(_t, prop: string | symbol) {
        if (prop === 'getPropertyValue') return (n: string) => get(n)
        if (typeof prop !== 'string') return undefined
        return get(prop)
      },
    })
  }
}

export { INTERACTIVE_SEL }
