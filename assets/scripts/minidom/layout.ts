// minidom 布局：块级流、行内换行、flex、grid、绝对定位、固有尺寸。
// 坐标：lb.x / lb.y 是相对父元素 border-box 左上角的位置（绘制时逐级累加，滚动容器再减 scrollTop）。
import { isAuto, isPctBased, resolveLen, splitSpaces, splitTop, type Len } from './css'
import { MElement, MText, type MNode } from './dom'
import type { CS, StyleEngine, Viewport } from './style'

export interface InlineFrag {
  kind: 'text' | 'atom'
  x: number
  y: number
  w: number
  h: number
  text?: string
  cs: CS
  el?: MElement // atom element
  owner?: MElement // element that owns the text (for hit testing)
}

export interface LineBox {
  y: number
  h: number
  frags: InlineFrag[]
}

export interface LayoutBox {
  x: number
  y: number
  w: number
  h: number
  bt: number
  br: number
  bb: number
  bl: number
  pt: number
  pr: number
  pb: number
  pl: number
  ml: number
  mr: number
  mt: number
  mb: number
  contentExtentW: number
  contentExtentH: number
  lines: LineBox[] | null
  cs: CS
  /** visual offset from transform translate (applied at paint/hit test) */
  tx: number
  ty: number
  inFlow: boolean
}

export interface TextMeasurer {
  measure(text: string, font: string): number
}

export function fontString(cs: CS, family?: string): string {
  const weight = cs.fontWeight >= 600 ? 'bold' : 'normal'
  const style = cs.fontStyle === 'italic' ? 'italic ' : ''
  return `${style}${weight} ${Math.round(cs.fontSize * 100) / 100}px ${family || cs.fontFamily}`
}

const BLOCK_DISPLAYS = new Set(['block', 'flex', 'grid', 'list-item', '-webkit-box', 'table', 'flow-root'])
const REPLACED = new Set(['img', 'canvas', 'input', 'video'])

type Child = { node: MElement; cs: CS } | { text: MText; cs: CS }

export interface LayoutEnv {
  styles: StyleEngine
  vp: Viewport
  measurer: TextMeasurer
  fontFamily: string
  imageSize(src: string): { w: number; h: number } | null
}

export class LayoutEngine {
  private csMap = new Map<MElement, CS>()
  private pseudo = new Map<MElement, { before: MElement | null; after: MElement | null }>()
  private maxMemo = new Map<MElement, number>()
  private minMemo = new Map<MElement, number>()
  private absQueue: { el: MElement; parent: MElement; staticX: number; staticY: number }[] = []
  private anonCs = new Map<CS, CS>()

  constructor(private readonly env: LayoutEnv) {}

  // ---------------------------------------------------------------- styles

  csOf(el: MElement): CS {
    return this.csMap.get(el) as CS
  }

  private computeTree(el: MElement, parentCs: CS | null) {
    const r = this.env.styles.compute(el, parentCs, this.env.vp)
    let cs = r.cs
    if (el.hostCanvas) {
      const hs = el.hostCanvas
      if (hs.style && hs.style !== el.style && typeof hs.style === 'object') {
        // host style mirrored through wrapper already
      }
    }
    this.csMap.set(el, cs)
    // pseudo elements
    if (r.before || r.after) {
      let p = this.pseudo.get(el)
      if (!p) {
        p = { before: null, after: null }
        this.pseudo.set(el, p)
      }
      p.before = r.before ? this.pseudoEl(el, 'before', r.before) : null
      p.after = r.after ? this.pseudoEl(el, 'after', r.after) : null
    } else {
      this.pseudo.delete(el)
    }
    if (cs.display === 'none') return
    for (const c of el.childNodes) {
      if (c.nodeType === 1) this.computeTree(c as MElement, cs)
    }
    void cs
    cs = r.cs
  }

  private pseudoCache = new WeakMap<MElement, { before?: MElement; after?: MElement }>()

  private pseudoEl(owner: MElement, which: 'before' | 'after', cs: CS): MElement {
    let entry = this.pseudoCache.get(owner)
    if (!entry) this.pseudoCache.set(owner, (entry = {}))
    let el = entry[which]
    if (!el) {
      el = new MElement('#' + which, owner.ownerDocument)
      el.parentNode = owner
      entry[which] = el
    }
    const content = cs.content || ''
    if (el.textContent !== content) {
      el.childNodes.length = 0
      if (content) {
        const t = owner.ownerDocument.createTextNode(content)
        t.parentNode = el
        el.childNodes.push(t)
      }
    }
    this.csMap.set(el, cs)
    return el
  }

  pseudoOf(el: MElement) {
    return this.pseudo.get(el) || null
  }

  private anon(parentCs: CS): CS {
    let a = this.anonCs.get(parentCs)
    if (!a) {
      a = { ...parentCs, display: 'block', position: 'static', width: { t: 'auto' }, height: { t: 'auto' },
        minW: { t: 'auto' }, minH: { t: 'auto' }, maxW: { t: 'none' }, maxH: { t: 'none' },
        mt: Z, mr: Z, mb: Z, ml: Z, pt: Z, pr: Z, pb: Z, pl: Z, bt: 0, br: 0, bb: 0, bl: 0,
        bgColor: null, bgLayers: [], boxShadow: [], grow: 0, shrink: 1, basis: { t: 'auto' }, overflowX: 'visible',
        overflowY: 'visible', opacity: 1, zIndex: null, tx: Z, ty: Z, alignSelf: 'auto', order: 0, radius: [Z, Z, Z, Z],
        top: { t: 'auto' }, left: { t: 'auto' }, right: { t: 'auto' }, bottom: { t: 'auto' } }
      this.anonCs.set(parentCs, a)
    }
    return a
  }

  // ---------------------------------------------------------------- entry

  /** Lay out the whole document body as the initial containing block (viewport). */
  layoutRoot(root: MElement, vpW: number, vpH: number) {
    this.csMap.clear()
    this.maxMemo.clear()
    this.minMemo.clear()
    this.anonCs.clear()
    this.anonItems.clear()
    this.absQueue = []
    this.computeTree(root, null)
    const cs = this.csOf(root)
    // root (body) fills the viewport; children laid out inside
    this.layoutBox(root, cs, vpW, vpW, vpH, vpH)
    root.lb!.x = 0
    root.lb!.y = 0
    this.flushAbs(vpW, vpH)
  }

  // ---------------------------------------------------------------- children helpers

  private flowChildren(el: MElement): Child[] {
    const out: Child[] = []
    const p = this.pseudo.get(el)
    const push = (n: MNode) => {
      if (n.nodeType === 3) {
        const t = n as MText
        if (t.data) out.push({ text: t, cs: this.csOf(el) })
      } else if (n.nodeType === 1) {
        const e = n as MElement
        const cs = this.csOf(e)
        if (!cs || cs.display === 'none') return
        out.push({ node: e, cs })
      }
    }
    if (p?.before) push(p.before)
    for (const c of el.childNodes) push(c)
    if (p?.after) push(p.after)
    return out
  }

  private isOutOfFlow(cs: CS): boolean {
    return cs.position === 'absolute' || cs.position === 'fixed'
  }

  private isBlockLevel(el: MElement, cs: CS): boolean {
    if (REPLACED.has(el.localName) && !BLOCK_DISPLAYS.has(cs.display)) return false
    return BLOCK_DISPLAYS.has(cs.display)
  }

  private newBox(el: MElement, cs: CS, cbW: number): LayoutBox {
    const pctBase = isNaN(cbW) ? 0 : cbW
    const lb: LayoutBox = {
      x: 0, y: 0, w: 0, h: 0,
      bt: cs.bt, br: cs.br, bb: cs.bb, bl: cs.bl,
      pt: resolveLen(cs.pt, pctBase), pr: resolveLen(cs.pr, pctBase), pb: resolveLen(cs.pb, pctBase), pl: resolveLen(cs.pl, pctBase),
      ml: isAuto(cs.ml) ? 0 : resolveLen(cs.ml, pctBase), mr: isAuto(cs.mr) ? 0 : resolveLen(cs.mr, pctBase),
      mt: isAuto(cs.mt) ? 0 : resolveLen(cs.mt, pctBase), mb: isAuto(cs.mb) ? 0 : resolveLen(cs.mb, pctBase),
      contentExtentW: 0, contentExtentH: 0, lines: null, cs, tx: 0, ty: 0, inFlow: true,
    }
    el.lb = lb
    return lb
  }

  private clampW(cs: CS, w: number, cbW: number, lb: LayoutBox): number {
    const base = isNaN(cbW) ? 0 : cbW
    let out = w
    if (cs.maxW.t !== 'none' && !(isPctBased(cs.maxW) && isNaN(cbW))) out = Math.min(out, resolveLen(cs.maxW, base, Infinity))
    if (!isAuto(cs.minW) && !(isPctBased(cs.minW) && isNaN(cbW))) out = Math.max(out, resolveLen(cs.minW, base, 0))
    return Math.max(out, lb.pl + lb.pr + lb.bl + lb.br)
  }

  private clampH(cs: CS, h: number, cbH: number, lb: LayoutBox): number {
    let out = h
    if (cs.maxH.t !== 'none' && !(isPctBased(cs.maxH) && isNaN(cbH))) out = Math.min(out, resolveLen(cs.maxH, isNaN(cbH) ? 0 : cbH, Infinity))
    if (!isAuto(cs.minH) && !(isPctBased(cs.minH) && isNaN(cbH))) out = Math.max(out, resolveLen(cs.minH, isNaN(cbH) ? 0 : cbH, 0))
    return Math.max(out, lb.pt + lb.pb + lb.bt + lb.bb)
  }

  /** Resolve a specified size (border-box) or NaN when auto / unresolvable. */
  private specSize(l: Len, cb: number): number {
    if (isAuto(l) || l.t === 'none') return NaN
    if (isPctBased(l) && isNaN(cb)) return NaN
    return resolveLen(l, isNaN(cb) ? 0 : cb)
  }

  // ---------------------------------------------------------------- generic box layout

  /**
   * Lay out an element.
   * @param availW space available for the margin box (block auto width fills it)
   * @param cbW containing block width for percentages
   * @param forcedW / forcedH definite border-box size imposed by the parent (NaN = not forced)
   * @param cbH containing block height for percentages (NaN = indefinite)
   * @param shrink use shrink-to-fit for auto width
   */
  layoutBox(el: MElement, cs: CS, availW: number, cbW: number, cbH: number, forcedH = NaN, forcedW = NaN, shrink = false): LayoutBox {
    const lb = this.newBox(el, cs, cbW)
    const hpad = lb.pl + lb.pr + lb.bl + lb.br
    const vpad = lb.pt + lb.pb + lb.bt + lb.bb
    // width
    let w: number
    if (!isNaN(forcedW)) w = forcedW
    else {
      const spec = this.specSize(cs.width, cbW)
      if (!isNaN(spec)) w = spec
      else if (shrink || this.isShrinkToFit(el, cs)) {
        const avail = Math.max(0, availW - lb.ml - lb.mr)
        w = Math.min(Math.max(this.minContentW(el, cs), this.maxContentW(el, cs)), avail)
        w = Math.max(w, Math.min(this.minContentW(el, cs), avail))
      } else w = Math.max(0, availW - lb.ml - lb.mr)
      w = this.clampW(cs, w, cbW, lb)
    }
    lb.w = w
    const innerW = Math.max(0, w - hpad)
    // height (definite?)
    let h = NaN
    if (!isNaN(forcedH)) h = forcedH
    else {
      const spec = this.specSize(cs.height, cbH)
      if (!isNaN(spec)) h = this.clampH(cs, spec, cbH, lb)
    }
    const innerH = isNaN(h) ? NaN : Math.max(0, h - vpad)

    let contentH = 0
    if (REPLACED.has(el.localName) && !el.childNodes.length) {
      contentH = this.replacedH(el, cs, innerW)
    } else if (cs.display === 'flex' || cs.display === 'inline-flex') {
      contentH = this.layoutFlex(el, cs, innerW, innerH, lb)
    } else if (cs.display === 'grid' || cs.display === 'inline-grid') {
      contentH = this.layoutGrid(el, cs, innerW, innerH, lb)
    } else {
      contentH = this.layoutFlow(el, cs, innerW, innerH, lb)
    }
    if (isNaN(h)) h = this.clampH(cs, contentH + vpad, cbH, lb)
    lb.h = h
    // button-like vertical centering of flow content
    if (el.localName === 'button' && cs.display !== 'flex' && cs.display !== 'inline-flex' && cs.display !== 'grid') {
      const free = h - vpad - contentH
      if (free > 0.5) this.shiftChildren(el, 0, free / 2)
    }
    lb.contentExtentH = Math.max(lb.contentExtentH, contentH + lb.pt + lb.pb)
    // transform translate
    lb.tx = resolveLen(cs.tx, w)
    lb.ty = resolveLen(cs.ty, h)
    return lb
  }

  private isShrinkToFit(el: MElement, cs: CS): boolean {
    if (cs.display === 'inline-block' || cs.display === 'inline-flex' || cs.display === 'inline-grid' || cs.display === 'inline') return true
    if (REPLACED.has(el.localName)) return true
    if (cs.position === 'absolute' || cs.position === 'fixed') return true
    return false
  }

  private shiftChildren(el: MElement, dx: number, dy: number) {
    for (const c of this.flowChildren(el)) {
      if ('node' in c && c.node.lb && c.node.lb.inFlow) {
        c.node.lb.x += dx
        c.node.lb.y += dy
      }
    }
    if (el.lb?.lines) for (const ln of el.lb.lines) ln.y += dy
  }

  private replacedH(el: MElement, cs: CS, innerW: number): number {
    if (el.localName === 'input') return 16
    if (el.localName === 'img') {
      const sz = this.env.imageSize(el.src)
      if (sz && sz.w > 0) return isAuto(cs.width) ? sz.h : innerW * sz.h / sz.w
      return 0
    }
    if (el.hostCanvas) return 150
    return 0
  }

  private replacedW(el: MElement): number {
    if (el.localName === 'input') return 129
    if (el.localName === 'img') {
      const sz = this.env.imageSize(el.src)
      return sz ? sz.w : 0
    }
    if (el.hostCanvas) return 300
    return 0
  }

  // ---------------------------------------------------------------- block flow (+ inline formatting)

  private layoutFlow(el: MElement, cs: CS, innerW: number, innerH: number, lb: LayoutBox): number {
    const kids = this.flowChildren(el)
    let y = 0
    let maxRight = 0
    let run: Child[] = []
    const ox = lb.bl + lb.pl
    const oy = lb.bt + lb.pt
    const lines: LineBox[] = []
    const flushRun = () => {
      if (!run.length) return
      const res = this.layoutInline(run, cs, innerW, ox, oy + y)
      if (res.lines.length) {
        lines.push(...res.lines)
        y += res.height
        maxRight = Math.max(maxRight, res.width)
      }
      run = []
    }
    for (const c of kids) {
      if ('text' in c) {
        run.push(c)
        continue
      }
      if (this.isOutOfFlow(c.cs)) {
        this.deferAbs(c.node, el, ox, oy + y)
        continue
      }
      if (this.isBlockLevel(c.node, c.cs)) {
        flushRun()
        const child = this.layoutBox(c.node, c.cs, innerW, innerW, innerH)
        let x = ox + child.ml
        // auto margins centering
        if (isAuto(c.cs.ml) && isAuto(c.cs.mr)) x = ox + Math.max(0, (innerW - child.w) / 2)
        else if (isAuto(c.cs.ml)) x = ox + Math.max(0, innerW - child.w - child.mr)
        child.x = x
        child.y = oy + y + child.mt
        y += child.mt + child.h + child.mb
        maxRight = Math.max(maxRight, child.w + child.ml + child.mr)
        this.applyRelative(c.node, c.cs, innerW, innerH)
      } else {
        run.push(c)
      }
    }
    flushRun()
    // line clamp
    if (cs.lineClamp > 0 && lines.length > cs.lineClamp) {
      const keep = lines.slice(0, cs.lineClamp)
      const last = keep[keep.length - 1]
      this.ellipsizeLine(last, innerW, ox)
      y = last.y + last.h - oy
      lines.length = 0
      lines.push(...keep)
    }
    lb.lines = lines.length ? lines : null
    lb.contentExtentW = maxRight + lb.pl + lb.pr
    lb.contentExtentH = y + lb.pt + lb.pb
    return y
  }

  private applyRelative(el: MElement, cs: CS, cbW: number, cbH: number) {
    if (cs.position !== 'relative' || !el.lb) return
    const base = isNaN(cbW) ? 0 : cbW
    if (!isAuto(cs.left)) el.lb.x += resolveLen(cs.left, base)
    else if (!isAuto(cs.right)) el.lb.x -= resolveLen(cs.right, base)
    if (!isAuto(cs.top)) el.lb.y += resolveLen(cs.top, isNaN(cbH) ? 0 : cbH)
    else if (!isAuto(cs.bottom)) el.lb.y -= resolveLen(cs.bottom, isNaN(cbH) ? 0 : cbH)
  }

  // ---------------------------------------------------------------- inline formatting

  private collectInline(run: Child[], out: InlineItem[]) {
    for (const c of run) {
      if ('text' in c) {
        out.push({ k: 'text', text: c.text.data, cs: c.cs, owner: c.text.parentNode as MElement })
        continue
      }
      const e = c.node
      const cs = c.cs
      if (this.isOutOfFlow(cs)) {
        const parent = e.parentNode as MElement
        this.deferAbs(e, parent, 0, 0)
        continue
      }
      if (e.localName === 'br') {
        out.push({ k: 'br', cs })
        continue
      }
      const decorated = cs.display !== 'inline' || REPLACED.has(e.localName) || e.localName === 'button'
        || cs.bgColor !== null && !isTransparentColor(cs.bgColor) || cs.bgLayers.length > 0
        || cs.bt + cs.br + cs.bb + cs.bl > 0 || !isZero(cs.pl) || !isZero(cs.pr)
      if (decorated) {
        out.push({ k: 'atom', el: e, cs })
      } else {
        // plain inline element: flatten its children with its style
        e.lb = this.newBox(e, cs, 0)
        e.lb.inFlow = false
        const kids = this.flowChildren(e)
        this.collectInline(kids, out)
      }
    }
  }

  private tokenize(text: string, ws: string): string[] {
    let t = text
    if (ws === 'pre' || ws === 'pre-wrap' || ws === 'break-spaces') {
      // keep spaces and newlines
    } else if (ws === 'pre-line') {
      t = t.replace(/[ \t]+/g, ' ')
    } else {
      t = t.replace(/[\s ]*\n[\s ]*/g, ' ').replace(/[ \t\r\f]+/g, ' ')
    }
    const re = /\n|[⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿]|[\uD800-\uDBFF][\uDC00-\uDFFF](?:‍[\uD800-\uDBFF][\uDC00-\uDFFF])*️?|[^\s⺀-鿿가-힯豈-﫿︰-﹏＀-￯　-〿\uD800-\uDBFF]+|[ \t]+/g
    return t.match(re) || []
  }

  private textW(s: string, cs: CS): number {
    if (!s) return 0
    const w = this.env.measurer.measure(s, fontString(cs, this.env.fontFamily))
    return w + (cs.letterSpacing ? cs.letterSpacing * Array.from(s).length : 0)
  }

  private layoutInline(run: Child[], blockCs: CS, width: number, ox: number, oy: number): { lines: LineBox[]; height: number; width: number } {
    const items: InlineItem[] = []
    this.collectInline(run, items)
    const nowrapBlock = blockCs.whiteSpace === 'nowrap' || blockCs.whiteSpace === 'pre'
    const lines: LineBox[] = []
    let cur: InlineFrag[] = []
    let x = 0
    const strut = blockCs.lineHeight
    let maxW = 0
    let y = 0
    const finishLine = (force: boolean) => {
      // trim trailing spaces
      while (cur.length && cur[cur.length - 1].kind === 'text' && /^\s+$/.test(cur[cur.length - 1].text || '')) {
        x -= cur[cur.length - 1].w
        cur.pop()
      }
      if (!cur.length && !force) return
      let h = cur.length ? 0 : strut
      for (const f of cur) h = Math.max(h, f.h)
      if (cur.some(f => f.kind === 'text')) h = Math.max(h, strut)
      const lineW = x
      maxW = Math.max(maxW, lineW)
      // vertical centering within line
      for (const f of cur) f.y = oy + y + (h - f.h) / 2 + (f.kind === 'atom' ? (f.el?.lb?.mt || 0) - (f.el?.lb?.mb || 0) : 0)
      // horizontal alignment
      let shift = 0
      if (blockCs.textAlign === 'center') shift = (width - lineW) / 2
      else if (blockCs.textAlign === 'right') shift = width - lineW
      for (const f of cur) {
        f.x += ox + Math.max(blockCs.textAlign === 'center' && lineW > width ? (width - lineW) / 2 : 0, shift)
        if (f.kind === 'atom' && f.el?.lb) {
          f.el.lb.x = f.x + (f.el.lb.ml || 0)
          f.el.lb.y = f.y
        }
      }
      lines.push({ y: oy + y, h, frags: cur })
      y += h
      cur = []
      x = 0
    }
    for (const it of items) {
      if (it.k === 'br') {
        finishLine(true)
        continue
      }
      if (it.k === 'atom') {
        const el = it.el as MElement
        const lb = this.layoutBox(el, it.cs, Math.max(0, width), width, NaN, NaN, NaN, true)
        const ow = lb.w + lb.ml + lb.mr
        const oh = lb.h + lb.mt + lb.mb
        if (!nowrapBlock && x > 0 && x + ow > width + 0.5) finishLine(false)
        cur.push({ kind: 'atom', x, y: 0, w: lb.w, h: oh, cs: it.cs, el })
        x += ow
        continue
      }
      const cs = it.cs
      const nowrap = nowrapBlock || cs.whiteSpace === 'nowrap' || cs.whiteSpace === 'pre'
      const lh = cs.lineHeight
      const tokens = this.tokenize(it.text, cs.whiteSpace)
      for (const tk of tokens) {
        if (tk === '\n') {
          finishLine(true)
          continue
        }
        const isSpace = /^[ \t]+$/.test(tk)
        if (isSpace && x === 0 && cs.whiteSpace !== 'pre' && cs.whiteSpace !== 'pre-wrap') continue
        let w = this.textW(tk, cs)
        if (!nowrap && !isSpace && x > 0 && x + w > width + 0.5) finishLine(false)
        // break overlong words (break-word / CJK already split)
        if (!nowrap && !isSpace && w > width && width > 0 && (cs.wordBreak === 'break-word' || cs.wordBreak === 'break-all')) {
          let chunk = ''
          for (const ch of Array.from(tk)) {
            const cw = this.textW(chunk + ch, cs)
            if (chunk && x + cw > width) {
              const fw = this.textW(chunk, cs)
              this.pushText(cur, chunk, x, fw, lh, cs, it.owner)
              x += fw
              finishLine(false)
              chunk = ch
            } else chunk += ch
          }
          if (chunk) {
            w = this.textW(chunk, cs)
            this.pushText(cur, chunk, x, w, lh, cs, it.owner)
            x += w
          }
          continue
        }
        this.pushText(cur, tk, x, w, lh, cs, it.owner)
        x += w
      }
    }
    finishLine(false)
    // ellipsis on single-line overflow
    if (blockCs.textOverflow === 'ellipsis' && blockCs.overflowX !== 'visible' && lines.length === 1 && maxW > width + 0.5) {
      this.ellipsizeLine(lines[0], width, ox)
    }
    return { lines, height: y, width: maxW }
  }

  private pushText(cur: InlineFrag[], text: string, x: number, w: number, lh: number, cs: CS, owner?: MElement) {
    const last = cur[cur.length - 1]
    if (last && last.kind === 'text' && last.cs === cs && last.owner === owner && Math.abs(last.x + last.w - x) < 0.01) {
      last.text += text
      last.w += w
      return
    }
    cur.push({ kind: 'text', x, y: 0, w, h: lh, text, cs, owner })
  }

  private ellipsizeLine(line: LineBox, width: number, ox: number) {
    const frags = line.frags
    let right = ox + width
    // drop/trim fragments beyond the right edge, append "…" to the last text fragment
    for (let i = frags.length - 1; i >= 0; i--) {
      const f = frags[i]
      if (f.x >= right) {
        frags.splice(i, 1)
        continue
      }
      if (f.kind === 'text' && f.text) {
        const ell = '…'
        const ew = this.textW(ell, f.cs)
        let t = f.text
        while (t.length && f.x + this.textW(t, f.cs) + ew > right) t = Array.from(t).slice(0, -1).join('')
        f.text = t.replace(/\s+$/, '') + ell
        f.w = this.textW(f.text, f.cs)
        frags.length = i + 1
        return
      }
      right = Math.min(right, f.x)
    }
  }

  // ---------------------------------------------------------------- flex

  private layoutFlex(el: MElement, cs: CS, innerW: number, innerH: number, lb: LayoutBox): number {
    const row = cs.flexDir.startsWith('row')
    const reverse = cs.flexDir.endsWith('reverse')
    const wrap = cs.flexWrap === 'wrap' || cs.flexWrap === 'wrap-reverse'
    const ox = lb.bl + lb.pl
    const oy = lb.bt + lb.pt
    const mainGap = resolveLen(row ? cs.colGap : cs.rowGap, row ? innerW : (isNaN(innerH) ? 0 : innerH))
    const crossGap = resolveLen(row ? cs.rowGap : cs.colGap, row ? (isNaN(innerH) ? 0 : innerH) : innerW)
    const innerMain = row ? innerW : innerH
    const innerCross = row ? innerH : innerW

    type Item = {
      el: MElement; cs: CS; base: number; hypo: number; target: number; min: number; max: number
      frozen: boolean; mStart: number; mEnd: number; cStart: number; cEnd: number; autoMS: boolean; autoME: boolean
      autoCS: boolean; autoCE: boolean; cross: number; lb: LayoutBox | null
    }
    const items: Item[] = []
    const kids = this.flowChildren(el)
    let textRun: Child[] = []
    const flushText = () => {
      if (!textRun.length) return
      if (textRun.every(c => 'text' in c && !c.text.data.trim())) { textRun = []; return }
      // anonymous flex item wrapping text (cached per first text node so repeated layouts reuse it)
      const firstText = (textRun[0] as { text: MText }).text
      let anon = this.anonByText.get(firstText)
      if (!anon) {
        anon = new MElement('#anon', el.ownerDocument)
        this.anonByText.set(firstText, anon)
      }
      anon.parentNode = el
      anon.childNodes.length = 0
      for (const c of textRun) if ('text' in c) {
        const t = el.ownerDocument.createTextNode(c.text.data)
        t.parentNode = anon
        anon.childNodes.push(t)
      }
      this.csMap.set(anon, this.anon(cs))
      this.anonItems.set(anon, textRun.map(c => ('text' in c ? c.text : null)).filter(Boolean) as MText[])
      items.push(this.mkItem(anon, this.anon(cs), row, innerW))
      textRun = []
    }
    for (const c of kids) {
      if ('text' in c) { textRun.push(c); continue }
      if (this.isOutOfFlow(c.cs)) { flushText(); this.deferAbs(c.node, el, ox, oy); continue }
      flushText()
      items.push(this.mkItem(c.node, c.cs, row, innerW))
    }
    flushText()
    items.sort((a, b) => a.cs.order - b.cs.order)
    if (reverse) items.reverse()

    // base sizes
    for (const it of items) {
      const ics = it.cs
      const mainSpec = row ? ics.width : ics.height
      let base = NaN
      if (!isAuto(ics.basis) && !(isPctBased(ics.basis) && isNaN(innerMain))) {
        base = resolveLen(ics.basis, isNaN(innerMain) ? 0 : innerMain)
      } else if (!isAuto(mainSpec) && !(isPctBased(mainSpec) && isNaN(innerMain))) {
        base = resolveLen(mainSpec, isNaN(innerMain) ? 0 : innerMain)
      }
      if (isNaN(base)) base = row ? this.maxContentW(it.el, ics) : this.contentHeightFor(it, innerW)
      // min/max main
      const minSpec = row ? ics.minW : ics.minH
      const maxSpec = row ? ics.maxW : ics.maxH
      let min = 0
      if (isAuto(minSpec)) {
        const scroll = (row ? ics.overflowX : ics.overflowY) !== 'visible'
        if (!scroll) {
          const contentMin = row ? this.minContentW(it.el, ics) : this.contentHeightFor(it, innerW)
          const specMain = isAuto(mainSpec) || (isPctBased(mainSpec) && isNaN(innerMain)) ? Infinity : resolveLen(mainSpec, innerMain)
          min = Math.min(contentMin, specMain)
        }
      } else if (!(isPctBased(minSpec) && isNaN(innerMain))) min = resolveLen(minSpec, isNaN(innerMain) ? 0 : innerMain)
      let max = Infinity
      if (maxSpec.t !== 'none' && !(isPctBased(maxSpec) && isNaN(innerMain))) max = resolveLen(maxSpec, isNaN(innerMain) ? 0 : innerMain, Infinity)
      // padding+border floor
      const pbMain = row ? this.hPadBorder(ics, innerW) : this.vPadBorder(ics, innerW)
      min = Math.max(min, pbMain)
      it.base = base
      it.min = min
      it.max = Math.max(max, min)
      it.hypo = Math.max(it.min, Math.min(it.max, base))
    }

    // lines
    const lines: Item[][] = []
    if (!wrap || isNaN(innerMain)) lines.push(items)
    else {
      let curLine: Item[] = []
      let sum = 0
      for (const it of items) {
        const outer = it.hypo + it.mStart + it.mEnd
        if (curLine.length && sum + mainGap + outer > innerMain + 0.5) {
          lines.push(curLine)
          curLine = []
          sum = 0
        }
        sum += (curLine.length ? mainGap : 0) + outer
        curLine.push(it)
      }
      if (curLine.length || !lines.length) lines.push(curLine)
    }

    // resolve flexible lengths
    let usedMain = 0
    for (const line of lines) {
      const gaps = mainGap * Math.max(0, line.length - 1)
      const sumHypo = line.reduce((s, it) => s + it.hypo + it.mStart + it.mEnd, 0) + gaps
      for (const it of line) { it.target = it.hypo; it.frozen = false }
      if (!isNaN(innerMain)) {
        const growing = sumHypo < innerMain
        for (const it of line) {
          const factor = growing ? it.cs.grow : it.cs.shrink
          if (factor === 0 || (growing && it.base > it.hypo) || (!growing && it.base < it.hypo)) {
            it.frozen = true
            it.target = it.hypo
          }
        }
        for (let iter = 0; iter < 10; iter++) {
          const unfrozen = line.filter(it => !it.frozen)
          if (!unfrozen.length) break
          const used = line.reduce((s, it) => s + (it.frozen ? it.target : it.base) + it.mStart + it.mEnd, 0) + gaps
          let free = innerMain - used
          if (growing) {
            const sumGrow = unfrozen.reduce((s, it) => s + it.cs.grow, 0)
            if (sumGrow < 1) free = free * sumGrow
            for (const it of unfrozen) it.target = it.base + (sumGrow > 0 ? free * it.cs.grow / sumGrow : 0)
          } else {
            const sumScaled = unfrozen.reduce((s, it) => s + it.cs.shrink * it.base, 0)
            for (const it of unfrozen) it.target = it.base + (sumScaled > 0 ? free * it.cs.shrink * it.base / sumScaled : 0)
          }
          let totalViolation = 0
          for (const it of unfrozen) {
            const clamped = Math.max(it.min, Math.min(it.max, it.target))
            totalViolation += clamped - it.target
            ;(it as any)._clamped = clamped
          }
          for (const it of unfrozen) {
            const clamped = (it as any)._clamped as number
            if (totalViolation === 0 || (totalViolation > 0 && clamped > it.target) || (totalViolation < 0 && clamped < it.target)) {
              it.frozen = true
            }
            if (Math.abs(totalViolation) < 0.01) it.frozen = true
            it.target = clamped
          }
          if (Math.abs(totalViolation) < 0.01) break
        }
      }
      const lineMain = line.reduce((s, it) => s + it.target + it.mStart + it.mEnd, 0) + gaps
      usedMain = Math.max(usedMain, lineMain)
    }

    // cross sizes: lay out each item with its main size
    const lineCross: number[] = []
    for (const line of lines) {
      let lc = 0
      for (const it of line) {
        const ics = it.cs
        const align = this.alignOf(cs, ics)
        if (row) {
          const lbI = this.layoutBox(it.el, ics, it.target, innerW, innerH, NaN, it.target)
          it.lb = lbI
          it.cross = lbI.h
        } else {
          let w: number
          const spec = this.specSize(ics.width, innerW)
          if (!isNaN(spec)) w = spec
          else if (align === 'stretch' && !it.autoCS && !it.autoCE) w = Math.max(0, innerW - it.cStart - it.cEnd)
          else w = Math.min(this.maxContentW(it.el, ics), Math.max(0, innerW - it.cStart - it.cEnd))
          const lbTmp = this.newBox(it.el, ics, innerW)
          w = this.clampW(ics, w, innerW, lbTmp)
          const lbI = this.layoutBox(it.el, ics, w, innerW, innerH, it.target, w)
          it.lb = lbI
          it.cross = lbI.w
        }
        lc = Math.max(lc, it.cross + it.cStart + it.cEnd)
      }
      lineCross.push(lc)
    }
    if (lines.length === 1 && !isNaN(innerCross)) lineCross[0] = innerCross
    const totalCross = lineCross.reduce((s, v) => s + v, 0) + crossGap * Math.max(0, lines.length - 1)
    const containerCross = isNaN(innerCross) ? totalCross : innerCross

    // stretch pass (row: heights; column handled by width above)
    lines.forEach((line, li) => {
      for (const it of line) {
        const align = this.alignOf(cs, it.cs)
        const crossSpec = row ? it.cs.height : it.cs.width
        if (align === 'stretch' && isAuto(crossSpec) && !it.autoCS && !it.autoCE && row) {
          const target = Math.max(0, lineCross[li] - it.cStart - it.cEnd)
          const lbT = this.newBox(it.el, it.cs, innerW)
          const clamped = this.clampH(it.cs, target, innerH, lbT)
          if (Math.abs(clamped - it.cross) > 0.01 || true) {
            it.lb = this.layoutBox(it.el, it.cs, it.target, innerW, innerH, clamped, it.target)
            it.cross = clamped
          }
        }
      }
    })

    // positioning
    let crossPos = 0
    let extraCrossPerLine = 0
    let crossStart = 0
    if (lines.length > 1 && !isNaN(innerCross)) {
      const free = innerCross - totalCross
      if (cs.alignContent === 'center') crossStart = free / 2
      else if (cs.alignContent === 'flex-end' || cs.alignContent === 'end') crossStart = free
      else if (cs.alignContent === 'space-between' && lines.length > 1) extraCrossPerLine = 0
      else if (cs.alignContent === 'normal' || cs.alignContent === 'stretch') extraCrossPerLine = Math.max(0, free) / lines.length
    }
    crossPos = crossStart
    let extentMain = 0
    let extentCross = 0
    lines.forEach((line, li) => {
      const gaps = mainGap * Math.max(0, line.length - 1)
      const lineMain = line.reduce((s, it) => s + it.target + it.mStart + it.mEnd, 0) + gaps
      const free = isNaN(innerMain) ? 0 : innerMain - lineMain
      const autoCount = line.reduce((s, it) => s + (it.autoMS ? 1 : 0) + (it.autoME ? 1 : 0), 0)
      let pos = 0
      let between = 0
      const autoShare = autoCount > 0 && free > 0 ? free / autoCount : 0
      if (autoCount === 0 || free <= 0) {
        const j = cs.justify
        if (j === 'center') pos = free / 2
        else if (j === 'flex-end' || j === 'end' || j === 'right') pos = free
        else if (j === 'space-between' && line.length > 1) between = Math.max(0, free) / (line.length - 1)
        else if (j === 'space-between') pos = 0
        else if (j === 'space-around') { between = Math.max(0, free) / line.length; pos = between / 2 }
        else if (j === 'space-evenly') { between = Math.max(0, free) / (line.length + 1); pos = between }
        if (reverse && (j === 'normal' || j === 'flex-start' || j === 'start')) pos = free
      }
      const lc = lineCross[li] + extraCrossPerLine
      for (const it of line) {
        pos += it.mStart + (it.autoMS ? autoShare : 0)
        const align = this.alignOf(cs, it.cs)
        let c = 0
        const outerCross = it.cross + it.cStart + it.cEnd
        if (it.autoCS && it.autoCE) c = (lc - outerCross) / 2
        else if (it.autoCS) c = lc - outerCross
        else if (align === 'center') c = (lc - outerCross) / 2
        else if (align === 'flex-end' || align === 'end') c = lc - outerCross
        c += it.cStart
        const lbI = it.lb as LayoutBox
        if (row) {
          lbI.x = ox + pos
          lbI.y = oy + crossPos + c
        } else {
          lbI.x = ox + crossPos + c
          lbI.y = oy + pos
        }
        this.applyRelative(it.el, it.cs, innerW, innerH)
        pos += it.target + it.mEnd + (it.autoME ? autoShare : 0) + mainGap + between
        extentMain = Math.max(extentMain, pos - mainGap - between)
        extentCross = Math.max(extentCross, crossPos + c + it.cross + it.cEnd)
      }
      crossPos += lc + crossGap
    })
    if (row) {
      lb.contentExtentW = extentMain + lb.pl + lb.pr
      lb.contentExtentH = extentCross + lb.pt + lb.pb
      return isNaN(innerH) ? containerCross : Math.max(containerCross, 0)
    }
    lb.contentExtentW = extentCross + lb.pl + lb.pr
    lb.contentExtentH = extentMain + lb.pt + lb.pb
    return isNaN(innerH) ? usedMain : innerH
  }

  readonly anonItems = new Map<MElement, MText[]>()
  private anonByText = new WeakMap<MText, MElement>()

  private mkItem(el: MElement, cs: CS, row: boolean, cbW: number) {
    const b = (l: Len) => (isAuto(l) ? 0 : resolveLen(l, isNaN(cbW) ? 0 : cbW))
    return {
      el, cs, base: 0, hypo: 0, target: 0, min: 0, max: Infinity, frozen: false,
      mStart: b(row ? cs.ml : cs.mt), mEnd: b(row ? cs.mr : cs.mb),
      cStart: b(row ? cs.mt : cs.ml), cEnd: b(row ? cs.mb : cs.mr),
      autoMS: isAuto(row ? cs.ml : cs.mt), autoME: isAuto(row ? cs.mr : cs.mb),
      autoCS: isAuto(row ? cs.mt : cs.ml), autoCE: isAuto(row ? cs.mb : cs.mr),
      cross: 0, lb: null as LayoutBox | null,
    }
  }

  private alignOf(container: CS, item: CS): string {
    let a = item.alignSelf
    if (a === 'auto') a = container.alignItems
    if (a === 'normal') a = 'stretch'
    if (a === 'baseline' || a === 'first baseline') a = 'flex-start'
    if (a === 'start' || a === 'self-start') a = 'flex-start'
    if (a === 'end' || a === 'self-end') a = 'flex-end'
    return a
  }

  /** Content height of a column-flex item laid out at its natural width. */
  private contentHeightFor(it: { el: MElement; cs: CS; cStart: number; cEnd: number }, innerW: number): number {
    const ics = it.cs
    let w: number
    const spec = this.specSize(ics.width, innerW)
    if (!isNaN(spec)) w = spec
    else w = Math.max(0, innerW - it.cStart - it.cEnd)
    const spH = this.specSize(ics.height, NaN)
    const lbI = this.layoutBox(it.el, ics, w, innerW, NaN, isNaN(spH) ? NaN : spH, w)
    return lbI.h
  }

  private hPadBorder(cs: CS, cbW: number): number {
    const b = isNaN(cbW) ? 0 : cbW
    return resolveLen(cs.pl, b) + resolveLen(cs.pr, b) + cs.bl + cs.br
  }

  private vPadBorder(cs: CS, cbW: number): number {
    const b = isNaN(cbW) ? 0 : cbW
    return resolveLen(cs.pt, b) + resolveLen(cs.pb, b) + cs.bt + cs.bb
  }

  // ---------------------------------------------------------------- grid

  private gridColumns(cs: CS, innerW: number, colGap: number, items: { el: MElement; cs: CS }[]): number[] {
    const raw = cs.gridCols.trim()
    if (!raw || raw === 'none') return [innerW]
    const tracks: string[] = []
    for (const tk of splitSpaces(raw)) {
      const rm = /^repeat\((.*)\)$/.exec(tk)
      if (rm) {
        const args = splitTop(rm[1], ',')
        const count = args[0].trim()
        const track = args.slice(1).join(',').trim()
        if (count === 'auto-fill' || count === 'auto-fit') {
          const mm = /^minmax\(\s*([\d.]+)px\s*,/.exec(track)
          const minPx = mm ? parseFloat(mm[1]) : parseFloat(track) || 100
          let n = Math.max(1, Math.floor((innerW + colGap) / (minPx + colGap)))
          if (count === 'auto-fit') n = Math.max(1, Math.min(n, items.length))
          for (let i = 0; i < n; i++) tracks.push(mm ? '1fr' : track)
        } else {
          const n = parseInt(count, 10) || 1
          const parts = splitSpaces(track)
          for (let i = 0; i < n; i++) tracks.push(...parts)
        }
      } else tracks.push(tk)
    }
    const n = tracks.length
    const free = innerW - colGap * Math.max(0, n - 1)
    const sizes: number[] = new Array(n).fill(0)
    let frSum = 0
    let fixed = 0
    const autoCols: number[] = []
    tracks.forEach((t, i) => {
      const mm = /^minmax\(\s*([^,]+),\s*([^)]+)\)$/.exec(t)
      const maxPart = mm ? mm[2].trim() : t
      if (/fr$/.test(maxPart)) {
        frSum += parseFloat(maxPart)
        sizes[i] = -parseFloat(maxPart)
      } else if (maxPart === 'auto' || maxPart === 'max-content' || maxPart === 'min-content') {
        autoCols.push(i)
      } else if (maxPart.endsWith('%')) {
        sizes[i] = innerW * parseFloat(maxPart) / 100
        fixed += sizes[i]
      } else {
        sizes[i] = parseFloat(maxPart) || 0
        fixed += sizes[i]
      }
    })
    for (const i of autoCols) {
      let w = 0
      for (let k = i; k < items.length; k += n) w = Math.max(w, this.maxContentW(items[k].el, items[k].cs))
      sizes[i] = w
      fixed += w
    }
    const remain = Math.max(0, free - fixed)
    for (let i = 0; i < n; i++) if (sizes[i] < 0) sizes[i] = frSum > 0 ? remain * (-sizes[i]) / frSum : 0
    return sizes
  }

  private layoutGrid(el: MElement, cs: CS, innerW: number, innerH: number, lb: LayoutBox): number {
    const ox = lb.bl + lb.pl
    const oy = lb.bt + lb.pt
    const colGap = resolveLen(cs.colGap, innerW)
    const rowGap = resolveLen(cs.rowGap, isNaN(innerH) ? 0 : innerH)
    const items: { el: MElement; cs: CS }[] = []
    for (const c of this.flowChildren(el)) {
      if ('text' in c) continue
      if (this.isOutOfFlow(c.cs)) { this.deferAbs(c.node, el, ox, oy); continue }
      items.push({ el: c.node, cs: c.cs })
    }
    const cols = this.gridColumns(cs, innerW, colGap, items)
    const n = cols.length
    const colX: number[] = []
    let acc = 0
    for (let i = 0; i < n; i++) { colX.push(acc); acc += cols[i] + colGap }
    // pass 1: natural row heights
    const rows: { items: { el: MElement; cs: CS }[]; lbs: LayoutBox[]; h: number }[] = []
    for (let r = 0; r * n < items.length; r++) {
      const rowItems = items.slice(r * n, r * n + n)
      let rowH = 0
      const lbs: LayoutBox[] = []
      rowItems.forEach((it, ci) => {
        const spec = this.specSize(it.cs.width, cols[ci])
        const w = isNaN(spec) ? Math.max(0, cols[ci] - this.marginH(it.cs, cols[ci])) : spec
        const lbI = this.layoutBox(it.el, it.cs, w, cols[ci], NaN, NaN, w)
        lbs.push(lbI)
        rowH = Math.max(rowH, lbI.h + lbI.mt + lbI.mb)
      })
      rows.push({ items: rowItems, lbs, h: rowH })
    }
    // align-content: normal/stretch grows auto rows to fill a definite container height
    if (!isNaN(innerH) && rows.length && (cs.alignContent === 'normal' || cs.alignContent === 'stretch')) {
      const used = rows.reduce((s2, r) => s2 + r.h, 0) + rowGap * (rows.length - 1)
      const extra = innerH - used
      if (extra > 0.5) for (const r of rows) r.h += extra / rows.length
    }
    // pass 2: stretch + position
    let y = 0
    let maxRight = 0
    for (const row of rows) {
      const rowH = row.h
      row.items.forEach((it, ci) => {
        let lbI = row.lbs[ci]
        const align = it.cs.alignSelf === 'auto' || it.cs.alignSelf === 'normal' ? (cs.alignItems === 'normal' ? 'stretch' : cs.alignItems) : it.cs.alignSelf
        if (align === 'stretch' && isAuto(it.cs.height) && Math.abs(lbI.h + lbI.mt + lbI.mb - rowH) > 0.01) {
          lbI = this.layoutBox(it.el, it.cs, lbI.w, cols[ci], NaN, rowH - lbI.mt - lbI.mb, lbI.w)
        }
        let dy = 0
        if (align === 'center') dy = (rowH - lbI.h - lbI.mt - lbI.mb) / 2
        else if (align === 'end' || align === 'flex-end') dy = rowH - lbI.h - lbI.mt - lbI.mb
        lbI.x = ox + colX[ci] + lbI.ml
        lbI.y = oy + y + dy + lbI.mt
        this.applyRelative(it.el, it.cs, innerW, innerH)
        maxRight = Math.max(maxRight, colX[ci] + cols[ci])
      })
      y += rowH + rowGap
    }
    if (items.length) y -= rowGap
    lb.contentExtentW = maxRight + lb.pl + lb.pr
    lb.contentExtentH = y + lb.pt + lb.pb
    return Math.max(0, y)
  }

  private marginH(cs: CS, cbW: number): number {
    return (isAuto(cs.ml) ? 0 : resolveLen(cs.ml, cbW)) + (isAuto(cs.mr) ? 0 : resolveLen(cs.mr, cbW))
  }

  // ---------------------------------------------------------------- intrinsic sizes

  maxContentW(el: MElement, cs: CS): number {
    const memo = this.maxMemo.get(el)
    if (memo !== undefined) return memo
    const v = this.intrinsicW(el, cs, false)
    this.maxMemo.set(el, v)
    return v
  }

  minContentW(el: MElement, cs: CS): number {
    const memo = this.minMemo.get(el)
    if (memo !== undefined) return memo
    const v = this.intrinsicW(el, cs, true)
    this.minMemo.set(el, v)
    return v
  }

  private intrinsicW(el: MElement, cs: CS, min: boolean): number {
    const pb = this.hPadBorder(cs, 0)
    if (cs.width.t === 'px') return this.clampIntrinsic(cs, cs.width.v)
    if (REPLACED.has(el.localName) && !el.childNodes.length) return this.clampIntrinsic(cs, this.replacedW(el) + pb)
    let content = 0
    const kids = this.flowChildren(el)
    if (cs.display === 'flex' || cs.display === 'inline-flex') {
      const row = cs.flexDir.startsWith('row')
      const gap = resolveLen(row ? cs.colGap : cs.rowGap, 0)
      let sum = 0
      let mx = 0
      let count = 0
      const wrap = cs.flexWrap !== 'nowrap'
      let textRun = ''
      const flush = () => {
        if (!textRun.trim()) { textRun = ''; return }
        const w = min ? this.textMinW(textRun, cs) : this.textMaxW(textRun, cs)
        sum += w + (count ? gap : 0)
        mx = Math.max(mx, w)
        count++
        textRun = ''
      }
      for (const c of kids) {
        if ('text' in c) { textRun += c.text.data; continue }
        if (this.isOutOfFlow(c.cs)) continue
        flush()
        const w = (min ? this.minContentW(c.node, c.cs) : this.maxContentW(c.node, c.cs)) + this.marginH(c.cs, 0)
        sum += w + (count ? gap : 0)
        mx = Math.max(mx, w)
        count++
      }
      flush()
      content = row ? (min && wrap ? mx : sum) : mx
    } else if (cs.display === 'grid' || cs.display === 'inline-grid') {
      let mx = 0
      let count = 0
      for (const c of kids) {
        if ('text' in c || this.isOutOfFlow(c.cs)) continue
        mx = Math.max(mx, (min ? this.minContentW(c.node, c.cs) : this.maxContentW(c.node, c.cs)) + this.marginH(c.cs, 0))
        count++
      }
      const tracks = /repeat\(\s*(\d+)/.exec(cs.gridCols)
      const n = tracks ? Math.min(parseInt(tracks[1], 10), Math.max(1, count)) : 1
      const gap = resolveLen(cs.colGap, 0)
      content = min ? mx : mx * n + gap * (n - 1)
    } else {
      // block / inline content
      let lineW = 0
      let best = 0
      const nowrap = cs.whiteSpace === 'nowrap' || cs.whiteSpace === 'pre'
      const visit = (list: Child[], inheritedNowrap: boolean) => {
        for (const c of list) {
          if ('text' in c) {
            const ccs = c.cs
            const nw = inheritedNowrap || ccs.whiteSpace === 'nowrap' || ccs.whiteSpace === 'pre'
            if (min && !nw) {
              best = Math.max(best, lineW + this.textMinW(c.text.data, ccs))
              lineW = 0
            } else {
              const parts = c.text.data.split('\n')
              parts.forEach((p, i) => {
                if (i > 0 && (ccs.whiteSpace === 'pre' || ccs.whiteSpace === 'pre-line' || ccs.whiteSpace === 'pre-wrap')) {
                  best = Math.max(best, lineW)
                  lineW = 0
                }
                lineW += this.textMaxW(p, ccs)
              })
            }
            continue
          }
          if (this.isOutOfFlow(c.cs)) continue
          if (c.node.localName === 'br') { best = Math.max(best, lineW); lineW = 0; continue }
          if (this.isBlockLevel(c.node, c.cs)) {
            best = Math.max(best, lineW)
            lineW = 0
            best = Math.max(best, (min ? this.minContentW(c.node, c.cs) : this.maxContentW(c.node, c.cs)) + this.marginH(c.cs, 0))
            continue
          }
          const decorated = c.cs.display !== 'inline' || REPLACED.has(c.node.localName) || c.node.localName === 'button'
            || (c.cs.bgColor !== null && !isTransparentColor(c.cs.bgColor)) || c.cs.bgLayers.length > 0 || c.cs.bt + c.cs.bl + c.cs.br > 0 || !isZero(c.cs.pl) || !isZero(c.cs.pr)
          if (decorated) {
            const w = this.maxContentW(c.node, c.cs) + this.marginH(c.cs, 0)
            if (min && !inheritedNowrap) { best = Math.max(best, lineW, w); lineW = 0 } else lineW += w
          } else {
            visit(this.flowChildren(c.node), inheritedNowrap || c.cs.whiteSpace === 'nowrap')
          }
        }
      }
      visit(kids, nowrap)
      best = Math.max(best, lineW)
      content = best
    }
    return this.clampIntrinsic(cs, content + pb)
  }

  private clampIntrinsic(cs: CS, w: number): number {
    let out = w
    if (cs.maxW.t === 'px') out = Math.min(out, cs.maxW.v)
    if (cs.minW.t === 'px') out = Math.max(out, cs.minW.v)
    return out
  }

  private textMaxW(text: string, cs: CS): number {
    const t = cs.whiteSpace === 'pre' || cs.whiteSpace === 'pre-wrap' ? text : text.replace(/\s+/g, ' ')
    return this.textW(t.trim() === '' ? '' : t, cs)
  }

  private textMinW(text: string, cs: CS): number {
    let best = 0
    for (const tk of this.tokenize(text, cs.whiteSpace)) {
      if (/^\s+$/.test(tk)) continue
      best = Math.max(best, this.textW(tk, cs))
    }
    return best
  }

  // ---------------------------------------------------------------- absolute positioning

  private deferAbs(el: MElement, parent: MElement, staticX: number, staticY: number) {
    this.absQueue.push({ el, parent, staticX, staticY })
  }

  private flushAbs(vpW: number, vpH: number) {
    let guard = 0
    while (this.absQueue.length && guard++ < 5000) {
      const { el, parent, staticX, staticY } = this.absQueue.shift()!
      const cs = this.csOf(el)
      if (!cs) continue
      // containing block
      let cbX = 0
      let cbY = 0
      let cbW = vpW
      let cbH = vpH
      if (cs.position === 'absolute') {
        let a: MElement | null = parent
        while (a && a.lb) {
          const acs = this.csOf(a)
          if (acs && acs.position !== 'static') break
          a = a.parentNode
        }
        if (a && a.lb) {
          const r = this.absPos(a)
          cbX = r.x + a.lb.bl
          cbY = r.y + a.lb.bt
          cbW = a.lb.w - a.lb.bl - a.lb.br
          cbH = a.lb.h - a.lb.bt - a.lb.bb
        }
      }
      const pPos = parent.lb ? this.absPos(parent) : { x: 0, y: 0 }
      const left = isAuto(cs.left) ? NaN : resolveLen(cs.left, cbW)
      const right = isAuto(cs.right) ? NaN : resolveLen(cs.right, cbW)
      const top = isAuto(cs.top) ? NaN : resolveLen(cs.top, cbH)
      const bottom = isAuto(cs.bottom) ? NaN : resolveLen(cs.bottom, cbH)
      const ml = isAuto(cs.ml) ? 0 : resolveLen(cs.ml, cbW)
      const mr = isAuto(cs.mr) ? 0 : resolveLen(cs.mr, cbW)
      const mt = isAuto(cs.mt) ? 0 : resolveLen(cs.mt, cbW)
      const mb = isAuto(cs.mb) ? 0 : resolveLen(cs.mb, cbW)
      let w = this.specSize(cs.width, cbW)
      if (isNaN(w) && !isNaN(left) && !isNaN(right)) w = Math.max(0, cbW - left - right - ml - mr)
      let h = this.specSize(cs.height, cbH)
      if (isNaN(h) && !isNaN(top) && !isNaN(bottom)) h = Math.max(0, cbH - top - bottom - mt - mb)
      const availW = !isNaN(left) ? cbW - left : !isNaN(right) ? cbW - right : cbW
      const tmp = this.newBox(el, cs, cbW)
      if (!isNaN(w)) w = this.clampW(cs, w, cbW, tmp)
      if (!isNaN(h)) h = this.clampH(cs, h, cbH, tmp)
      const lb = this.layoutBox(el, cs, Math.max(0, availW), cbW, cbH, h, w, true)
      lb.inFlow = false
      let ax: number
      let ay: number
      if (!isNaN(left)) ax = cbX + left + ml
      else if (!isNaN(right)) ax = cbX + cbW - right - mr - lb.w
      else ax = pPos.x + staticX + ml
      if (!isNaN(top)) ay = cbY + top + mt
      else if (!isNaN(bottom)) ay = cbY + cbH - bottom - mb - lb.h
      else ay = pPos.y + staticY + mt
      lb.x = ax - pPos.x
      lb.y = ay - pPos.y
    }
  }

  /** Absolute position of an element's border box (ignores scroll and transforms). */
  absPos(el: MElement): { x: number; y: number } {
    let x = 0
    let y = 0
    let n: MElement | null = el
    while (n && n.lb) {
      x += n.lb.x
      y += n.lb.y
      n = n.parentNode
      if (n && !n.lb) break
    }
    return { x, y }
  }
}

type InlineItem =
  | { k: 'text'; text: string; cs: CS; owner?: MElement }
  | { k: 'atom'; el: MElement; cs: CS }
  | { k: 'br'; cs: CS }

const Z: Len = { t: 'px', v: 0 }

function isZero(l: Len): boolean {
  return l.t === 'px' ? l.v === 0 : l.t === 'auto'
}

function isTransparentColor(c: string): boolean {
  const t = c.replace(/\s+/g, '').toLowerCase()
  return t === 'transparent' || t === 'rgba(0,0,0,0)' || /rgba\([^)]*,0\)$/.test(t)
}
