// minidom 样式层叠：规则匹配 + 优先级 + 继承 + 简写展开，产出布局/绘制用的计算样式。
import {
  AUTO, NONE, ZERO, isColorToken, mediaMatches, normColor, parseBgImages, parseLen, parseNumber, parseShadows,
  parseStylesheet, splitSpaces, splitTop,
  type BgLayer, type Len, type LenCtx, type Rule, type Shadow,
} from './css'
import { matchSelector, type MElement } from './dom'

export interface Viewport {
  w: number
  h: number
  env: Record<string, number>
}

export interface CS {
  id: number
  pseudo: '' | 'before' | 'after'
  display: string
  position: string
  top: Len
  right: Len
  bottom: Len
  left: Len
  width: Len
  height: Len
  minW: Len
  maxW: Len
  minH: Len
  maxH: Len
  mt: Len
  mr: Len
  mb: Len
  ml: Len
  pt: Len
  pr: Len
  pb: Len
  pl: Len
  bt: number
  br: number
  bb: number
  bl: number
  btc: string
  brc: string
  bbc: string
  blc: string
  radius: Len[]
  flexDir: string
  flexWrap: string
  justify: string
  alignItems: string
  alignSelf: string
  alignContent: string
  grow: number
  shrink: number
  basis: Len
  rowGap: Len
  colGap: Len
  gridCols: string
  order: number
  overflowX: string
  overflowY: string
  zIndex: number | null
  opacity: number
  visibility: string
  pointerEvents: string
  bgColor: string | null
  bgLayers: BgLayer[]
  bgSize: string
  bgPos: [number, number]
  boxShadow: Shadow[]
  textShadow: Shadow[]
  color: string
  fontSize: number
  fontWeight: number
  fontStyle: string
  fontFamily: string
  lineHeight: number
  lineHeightRaw: string
  letterSpacing: number
  textAlign: string
  whiteSpace: string
  textOverflow: string
  wordBreak: string
  lineClamp: number
  verticalAlign: string
  tx: Len
  ty: Len
  objectFit: string
  filter: string
  content: string | null
  custom: Map<string, string>
  raw: Map<string, string>
}

let csSeq = 1
export const NORMAL_LINE_HEIGHT = 1.4

const INHERITED = new Set([
  'color', 'font-size', 'font-weight', 'font-style', 'font-family', 'line-height', 'letter-spacing', 'text-align',
  'white-space', 'text-shadow', 'visibility', 'pointer-events', 'word-break', 'cursor', 'text-overflow-inherit',
])

const UA: Record<string, Record<string, string>> = {
  html: { display: 'block' },
  body: { display: 'block' },
  div: { display: 'block' },
  p: { display: 'block' },
  section: { display: 'block' },
  header: { display: 'block' },
  footer: { display: 'block' },
  ul: { display: 'block' },
  li: { display: 'block' },
  span: { display: 'inline' },
  b: { display: 'inline', 'font-weight': '700' },
  strong: { display: 'inline', 'font-weight': '700' },
  i: { display: 'inline', 'font-style': 'italic' },
  em: { display: 'inline', 'font-style': 'italic' },
  small: { display: 'inline', 'font-size': '0.83em' },
  a: { display: 'inline' },
  label: { display: 'inline' },
  img: { display: 'inline-block' },
  canvas: { display: 'inline-block' },
  br: { display: 'inline' },
  button: {
    display: 'inline-block', 'text-align': 'center', padding: '1px 6px', border: '2px solid #767676',
    'background-color': '#efefef', color: '#000', 'font-size': '13.333px', 'align-items': 'center',
  },
  input: { display: 'inline-block', width: '129px', height: '16px' },
  style: { display: 'none' },
  script: { display: 'none' },
  head: { display: 'none' },
}

export class StyleEngine {
  private rules: Rule[] = []
  private readonly sheets = new Map<object, Rule[]>()
  version = 1
  private cache = new WeakMap<MElement, { key: string; cs: CS; before: CS | null; after: CS | null }>()
  private ruleIndexCache: { vw: number; vh: number; version: number; active: Rule[] } | null = null

  addSheet(owner: object, text: string) {
    this.sheets.set(owner, parseStylesheet(text))
    this.rules = []
    this.sheets.forEach(r => this.rules.push(...r))
    this.rules.sort((a, b) => a.order - b.order)
    this.version++
    this.ruleIndexCache = null
  }

  private activeRules(vp: Viewport): Rule[] {
    const c = this.ruleIndexCache
    if (c && c.vw === vp.w && c.vh === vp.h && c.version === this.version) return c.active
    const active = this.rules.filter(r => mediaMatches(r.media, vp.w, vp.h))
    this.ruleIndexCache = { vw: vp.w, vh: vp.h, version: this.version, active }
    return active
  }

  invalidateAll() {
    this.cache = new WeakMap()
  }

  /** Computed style of an element (parentCs = computed style of parent, null for root). */
  compute(el: MElement, parentCs: CS | null, vp: Viewport): { cs: CS; before: CS | null; after: CS | null } {
    const key = `${this.version}|${vp.w}x${vp.h}|${el.styleVersion}|${el.className}|${parentCs ? parentCs.id : 0}|${el.styleDecl.version}`
    const hit = this.cache.get(el)
    if (hit && hit.key === key) return hit
    const rules = this.activeRules(vp)
    const matched: { spec: number; order: number; rule: Rule; pseudo: '' | 'before' | 'after' }[] = []
    for (const r of rules) {
      for (const s of r.selectors) {
        if (matchSelector(el, s)) matched.push({ spec: s.spec, order: r.order, rule: r, pseudo: s.pseudoEl })
      }
    }
    matched.sort((a, b) => a.spec - b.spec || a.order - b.order)
    const cs = this.cascade(el, '', matched, parentCs, vp)
    let before: CS | null = null
    let after: CS | null = null
    if (matched.some(m => m.pseudo === 'before')) before = this.cascade(el, 'before', matched, cs, vp)
    if (matched.some(m => m.pseudo === 'after')) after = this.cascade(el, 'after', matched, cs, vp)
    if (before && (before.content === null || before.display === 'none')) before = null
    if (after && (after.content === null || after.display === 'none')) after = null
    const out = { key, cs, before, after }
    this.cache.set(el, out)
    return out
  }

  private cascade(
    el: MElement,
    pseudo: '' | 'before' | 'after',
    matched: { spec: number; order: number; rule: Rule; pseudo: string }[],
    parentCs: CS | null,
    vp: Viewport,
  ): CS {
    const declared = new Map<string, string>()
    const ua = pseudo ? null : UA[el.localName]
    if (ua) for (const k in ua) expandInto(declared, k, ua[k])
    if (!pseudo && el.localName === 'input' && el.type === 'range') expandInto(declared, 'display', 'inline-block')
    if (!pseudo && el.hasAttribute('hidden')) expandInto(declared, 'display', 'none')
    const important: [string, string][] = []
    for (const m of matched) {
      if (m.pseudo !== pseudo) continue
      for (const d of m.rule.decls) {
        if (d.important) important.push([d.prop, d.value])
        else expandInto(declared, d.prop, d.value)
      }
    }
    if (!pseudo) {
      el.styleDecl.props.forEach((v, k) => {
        if (!el.styleDecl.important.has(k)) expandInto(declared, k, v)
      })
    }
    for (const [k, v] of important) expandInto(declared, k, v)
    if (!pseudo) {
      el.styleDecl.props.forEach((v, k) => {
        if (el.styleDecl.important.has(k)) expandInto(declared, k, v)
      })
    }
    return this.finish(declared, parentCs, vp, pseudo)
  }

  private finish(declared: Map<string, string>, parent: CS | null, vp: Viewport, pseudo: '' | 'before' | 'after'): CS {
    // custom properties (inherited)
    const custom = new Map<string, string>(parent ? parent.custom : undefined)
    declared.forEach((v, k) => {
      if (k.startsWith('--')) custom.set(k, v)
    })
    const sub = (v: string) => substitute(v, custom, vp)
    const get = (k: string): string | undefined => {
      const v = declared.get(k)
      if (v === undefined) return undefined
      const s = sub(v)
      if (s === 'inherit') return parent?.raw.get(k)
      if (s === 'initial' || s === 'unset') return undefined
      return s
    }
    const raw = new Map<string, string>()
    declared.forEach((_v, k) => {
      if (!k.startsWith('--')) {
        const g = get(k)
        if (g !== undefined) raw.set(k, g)
      }
    })
    // inherited raw values
    if (parent) {
      INHERITED.forEach(k => {
        if (!raw.has(k) && parent.raw.has(k)) raw.set(k, parent.raw.get(k) as string)
      })
    }

    // font-size first (em base)
    const parentFs = parent ? parent.fontSize : 16
    let fontSize = parentFs
    const fsRaw = declared.has('font-size') ? get('font-size') : undefined
    if (fsRaw) {
      const l = parseLen(fsRaw, { fontSize: parentFs, rootFontSize: 16, vw: vp.w, vh: vp.h })
      if (l) {
        if (l.t === 'px') fontSize = l.v
        else if (l.t === 'pct') fontSize = parentFs * l.v / 100
        else if (l.t === 'calc') fontSize = l.px + parentFs * l.pct / 100
      } else if (fsRaw === 'smaller') fontSize = parentFs * 0.83
      else if (fsRaw === 'larger') fontSize = parentFs * 1.2
    }
    const lctx: LenCtx = { fontSize, rootFontSize: 16, vw: vp.w, vh: vp.h }
    const L = (k: string, dflt: Len): Len => {
      const v = raw.get(k)
      if (v === undefined) return dflt
      return parseLen(v, lctx) || dflt
    }
    const S = (k: string, dflt: string): string => raw.get(k) ?? dflt
    const color = normColor(S('color', parent ? parent.color : '#000'), parent ? parent.color : '#000')

    const bw = (side: string) => {
      const style = S(`border-${side}-style`, 'none')
      if (style === 'none' || style === 'hidden') return 0
      const v = S(`border-${side}-width`, 'medium')
      if (v === 'thin') return 1
      if (v === 'medium') return 3
      if (v === 'thick') return 5
      const l = parseLen(v, lctx)
      return l && l.t === 'px' ? l.v : 0
    }
    const bc = (side: string) => normColor(S(`border-${side}-color`, 'currentcolor'), color)

    // line-height
    const lhRaw = S('line-height', 'normal')
    // 'normal' line-height of CJK system fonts (PingFang / Noto Sans CJK) is ~1.4em in Chrome/WebView
    let lineHeight = fontSize * NORMAL_LINE_HEIGHT
    if (lhRaw !== 'normal') {
      if (/^[\d.]+$/.test(lhRaw)) lineHeight = parseFloat(lhRaw) * fontSize
      else {
        const l = parseLen(lhRaw, lctx)
        if (l && l.t === 'px') lineHeight = l.v
        else if (l && l.t === 'pct') lineHeight = fontSize * l.v / 100
      }
    }
    // unitless line-height inherits as factor
    if (!declared.has('line-height') && parent && /^[\d.]+$/.test(lhRaw)) lineHeight = parseFloat(lhRaw) * fontSize

    const fw = S('font-weight', '400')
    const fontWeight = fw === 'bold' ? 700 : fw === 'bolder' ? 800 : fw === 'normal' ? 400 : fw === 'lighter' ? 300 : parseNumber(fw, 400)

    // flex shorthand already expanded; basis
    const display = S('display', pseudo ? 'inline' : 'inline')
    const gapRow = L('row-gap', AUTO)
    const gapCol = L('column-gap', AUTO)

    // transform
    let tx: Len = ZERO
    let ty: Len = ZERO
    const tf = S('transform', 'none')
    if (tf !== 'none') {
      const tm = /translate\(\s*([^,)]+)(?:,\s*([^)]+))?\)/.exec(tf)
      if (tm) {
        tx = parseLen(tm[1], lctx) || ZERO
        ty = tm[2] ? parseLen(tm[2], lctx) || ZERO : ZERO
      }
      const tX = /translateX\(\s*([^)]+)\)/.exec(tf)
      if (tX) tx = parseLen(tX[1], lctx) || ZERO
      const tY = /translateY\(\s*([^)]+)\)/.exec(tf)
      if (tY) ty = parseLen(tY[1], lctx) || ZERO
    }

    const bgImage = S('background-image', 'none')
    const bgPosRaw = splitSpaces(S('background-position', 'center'))
    const kw = (s: string | undefined, d: number) => {
      if (!s) return d
      if (s === 'left' || s === 'top') return 0
      if (s === 'right' || s === 'bottom') return 1
      if (s === 'center') return 0.5
      if (s.endsWith('%')) return parseFloat(s) / 100
      return d
    }
    let bgPos: [number, number] = [0.5, 0.5]
    if (bgPosRaw.length === 1) {
      const v = bgPosRaw[0]
      bgPos = v === 'top' || v === 'bottom' ? [0.5, kw(v, 0.5)] : [kw(v, 0.5), 0.5]
    } else if (bgPosRaw.length >= 2) bgPos = [kw(bgPosRaw[0], 0.5), kw(bgPosRaw[1], 0.5)]

    const zi = S('z-index', 'auto')
    const content = raw.get('content')
    let contentStr: string | null = null
    if (pseudo && content !== undefined && content !== 'none' && content !== 'normal') {
      contentStr = content.replace(/^['"]|['"]$/g, '')
    }

    const radius = (corner: string) => L(`border-${corner}-radius`, ZERO)
    const shadowCtx = lctx

    const cs: CS = {
      id: csSeq++,
      pseudo,
      display,
      position: S('position', 'static'),
      top: L('top', AUTO),
      right: L('right', AUTO),
      bottom: L('bottom', AUTO),
      left: L('left', AUTO),
      width: L('width', AUTO),
      height: L('height', AUTO),
      minW: L('min-width', AUTO),
      maxW: L('max-width', NONE),
      minH: L('min-height', AUTO),
      maxH: L('max-height', NONE),
      mt: L('margin-top', ZERO),
      mr: L('margin-right', ZERO),
      mb: L('margin-bottom', ZERO),
      ml: L('margin-left', ZERO),
      pt: L('padding-top', ZERO),
      pr: L('padding-right', ZERO),
      pb: L('padding-bottom', ZERO),
      pl: L('padding-left', ZERO),
      bt: bw('top'),
      br: bw('right'),
      bb: bw('bottom'),
      bl: bw('left'),
      btc: bc('top'),
      brc: bc('right'),
      bbc: bc('bottom'),
      blc: bc('left'),
      radius: [radius('top-left'), radius('top-right'), radius('bottom-right'), radius('bottom-left')],
      flexDir: S('flex-direction', 'row'),
      flexWrap: S('flex-wrap', 'nowrap'),
      justify: S('justify-content', 'normal'),
      alignItems: S('align-items', 'normal'),
      alignSelf: S('align-self', 'auto'),
      alignContent: S('align-content', 'normal'),
      grow: parseNumber(raw.get('flex-grow'), 0),
      shrink: parseNumber(raw.get('flex-shrink'), 1),
      basis: L('flex-basis', AUTO),
      rowGap: gapRow.t === 'auto' ? ZERO : gapRow,
      colGap: gapCol.t === 'auto' ? ZERO : gapCol,
      gridCols: S('grid-template-columns', 'none'),
      order: parseNumber(raw.get('order'), 0),
      overflowX: S('overflow-x', 'visible'),
      overflowY: S('overflow-y', 'visible'),
      zIndex: zi === 'auto' ? null : parseNumber(zi, 0),
      opacity: Math.max(0, Math.min(1, parseNumber(raw.get('opacity'), 1))),
      visibility: S('visibility', 'visible'),
      pointerEvents: S('pointer-events', 'auto'),
      bgColor: raw.has('background-color') ? normColor(S('background-color', 'transparent'), color) : null,
      bgLayers: bgImage !== 'none' ? parseBgImages(bgImage) : [],
      bgSize: S('background-size', 'auto'),
      bgPos,
      boxShadow: parseShadows(S('box-shadow', 'none'), shadowCtx, color),
      textShadow: parseShadows(S('text-shadow', 'none'), shadowCtx, color),
      color,
      fontSize,
      fontWeight,
      fontStyle: S('font-style', 'normal'),
      fontFamily: S('font-family', 'sans-serif'),
      lineHeight,
      lineHeightRaw: lhRaw,
      letterSpacing: (() => {
        const v = S('letter-spacing', 'normal')
        if (v === 'normal') return 0
        const l = parseLen(v, lctx)
        return l && l.t === 'px' ? l.v : 0
      })(),
      textAlign: S('text-align', 'left'),
      whiteSpace: S('white-space', 'normal'),
      textOverflow: S('text-overflow', 'clip'),
      wordBreak: S('word-break', 'normal'),
      lineClamp: parseNumber(raw.get('-webkit-line-clamp'), 0),
      verticalAlign: S('vertical-align', 'baseline'),
      tx,
      ty,
      objectFit: S('object-fit', 'fill'),
      filter: S('filter', 'none'),
      content: contentStr,
      custom,
      raw,
    }
    if (cs.textAlign === 'start') cs.textAlign = 'left'
    if (cs.textAlign === 'end') cs.textAlign = 'right'
    return cs
  }
}

// ---------------------------------------------------------------- var() / env()

function substitute(v: string, custom: Map<string, string>, vp: Viewport, depth = 0): string {
  if (depth > 8) return v
  if (v.indexOf('var(') < 0 && v.indexOf('env(') < 0) return v
  let out = ''
  let i = 0
  while (i < v.length) {
    const vi = v.indexOf('var(', i)
    const ei = v.indexOf('env(', i)
    let idx = -1
    let kind = ''
    if (vi >= 0 && (ei < 0 || vi < ei)) { idx = vi; kind = 'var' } else if (ei >= 0) { idx = ei; kind = 'env' }
    if (idx < 0) { out += v.slice(i); break }
    out += v.slice(i, idx)
    let depthP = 0
    let j = idx + 3
    for (; j < v.length; j++) {
      if (v[j] === '(') depthP++
      else if (v[j] === ')') { depthP--; if (depthP === 0) break }
    }
    const body = v.slice(idx + 4, j)
    const comma = splitTop(body, ',')
    const name = comma[0].trim()
    const fallback = comma.slice(1).join(',').trim()
    let rep = ''
    if (kind === 'var') {
      const val = custom.get(name)
      rep = val !== undefined ? val : fallback
    } else {
      const val = vp.env[name]
      rep = val !== undefined ? `${val}px` : fallback
    }
    out += substitute(rep, custom, vp, depth + 1)
    i = j + 1
  }
  return out
}

// ---------------------------------------------------------------- shorthand expansion

const SIDES = ['top', 'right', 'bottom', 'left']

function four(v: string): [string, string, string, string] {
  const p = splitSpaces(v)
  if (p.length === 1) return [p[0], p[0], p[0], p[0]]
  if (p.length === 2) return [p[0], p[1], p[0], p[1]]
  if (p.length === 3) return [p[0], p[1], p[2], p[1]]
  return [p[0], p[1], p[2], p[3]]
}

const BORDER_STYLES = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset'])

function parseBorder(v: string): { w?: string; s?: string; c?: string } {
  const out: { w?: string; s?: string; c?: string } = {}
  for (const tk of splitSpaces(v)) {
    if (BORDER_STYLES.has(tk)) out.s = tk
    else if (isColorToken(tk)) out.c = tk
    else out.w = tk
  }
  return out
}

export function expandInto(m: Map<string, string>, prop: string, value: string) {
  const v = value.trim()
  switch (prop) {
    case 'margin':
    case 'padding': {
      const f = four(v)
      SIDES.forEach((s, i) => m.set(`${prop}-${s}`, f[i]))
      return
    }
    case 'inset': {
      const f = four(v)
      SIDES.forEach((s, i) => m.set(s, f[i]))
      return
    }
    case 'border': {
      if (v === 'none' || v === '0') {
        SIDES.forEach(s => { m.set(`border-${s}-style`, 'none'); m.set(`border-${s}-width`, '0') })
        return
      }
      const b = parseBorder(v)
      SIDES.forEach(s => {
        m.set(`border-${s}-width`, b.w ?? 'medium')
        m.set(`border-${s}-style`, b.s ?? 'none')
        m.set(`border-${s}-color`, b.c ?? 'currentcolor')
      })
      return
    }
    case 'border-top':
    case 'border-right':
    case 'border-bottom':
    case 'border-left': {
      const side = prop.slice(7)
      if (v === 'none' || v === '0') {
        m.set(`border-${side}-style`, 'none')
        return
      }
      const b = parseBorder(v)
      m.set(`border-${side}-width`, b.w ?? 'medium')
      m.set(`border-${side}-style`, b.s ?? 'none')
      m.set(`border-${side}-color`, b.c ?? 'currentcolor')
      return
    }
    case 'border-width':
    case 'border-style':
    case 'border-color': {
      const kind = prop.slice(7)
      const f = four(v)
      SIDES.forEach((s, i) => m.set(`border-${s}-${kind}`, f[i]))
      return
    }
    case 'border-radius': {
      const main = v.split('/')[0]
      const f = four(main)
      m.set('border-top-left-radius', f[0])
      m.set('border-top-right-radius', f[1])
      m.set('border-bottom-right-radius', f[2])
      m.set('border-bottom-left-radius', f[3])
      return
    }
    case 'background': {
      if (v === 'none' || v === 'transparent') {
        m.set('background-color', 'transparent')
        m.set('background-image', 'none')
        return
      }
      const layers = splitTop(v, ',')
      const images: string[] = []
      let color = 'transparent'
      layers.forEach((layer, li) => {
        for (const tk of splitSpaces(layer)) {
          if (/^(url|(repeating-)?(linear|radial)-gradient|-webkit-linear-gradient)\(/.test(tk)) images.push(tk)
          else if (li === layers.length - 1 && isColorToken(tk)) color = tk
          else if (tk === 'cover' || tk === 'contain' || tk.includes('/')) {
            const sz = tk.includes('/') ? tk.split('/')[1] : tk
            if (sz === 'cover' || sz === 'contain') m.set('background-size', sz)
            if (tk.includes('/') && tk.split('/')[0]) m.set('background-position', tk.split('/')[0])
          } else if (tk === 'center' || tk === 'top' || tk === 'bottom' || tk === 'left' || tk === 'right') {
            m.set('background-position', tk)
          }
        }
      })
      m.set('background-color', color)
      m.set('background-image', images.length ? images.join(', ') : 'none')
      return
    }
    case 'flex': {
      if (v === 'none') { m.set('flex-grow', '0'); m.set('flex-shrink', '0'); m.set('flex-basis', 'auto'); return }
      if (v === 'auto') { m.set('flex-grow', '1'); m.set('flex-shrink', '1'); m.set('flex-basis', 'auto'); return }
      if (v === 'initial') { m.set('flex-grow', '0'); m.set('flex-shrink', '1'); m.set('flex-basis', 'auto'); return }
      const p = splitSpaces(v)
      const isNum = (s: string) => /^[\d.]+$/.test(s)
      if (p.length === 1) {
        if (isNum(p[0])) { m.set('flex-grow', p[0]); m.set('flex-shrink', '1'); m.set('flex-basis', '0%') }
        else { m.set('flex-grow', '1'); m.set('flex-shrink', '1'); m.set('flex-basis', p[0]) }
      } else if (p.length === 2) {
        m.set('flex-grow', p[0])
        if (isNum(p[1])) { m.set('flex-shrink', p[1]); m.set('flex-basis', '0%') }
        else { m.set('flex-shrink', '1'); m.set('flex-basis', p[1]) }
      } else {
        m.set('flex-grow', p[0]); m.set('flex-shrink', p[1]); m.set('flex-basis', p[2])
      }
      return
    }
    case 'flex-flow': {
      for (const tk of splitSpaces(v)) {
        if (tk.includes('wrap')) m.set('flex-wrap', tk)
        else m.set('flex-direction', tk)
      }
      return
    }
    case 'gap':
    case 'grid-gap': {
      const p = splitSpaces(v)
      m.set('row-gap', p[0])
      m.set('column-gap', p[1] ?? p[0])
      return
    }
    case 'grid-row-gap': m.set('row-gap', v); return
    case 'grid-column-gap': m.set('column-gap', v); return
    case 'overflow': {
      const p = splitSpaces(v)
      m.set('overflow-x', p[0])
      m.set('overflow-y', p[1] ?? p[0])
      return
    }
    case 'place-items': {
      const p = splitSpaces(v)
      m.set('align-items', p[0])
      m.set('justify-items', p[1] ?? p[0])
      return
    }
    case 'font': {
      // minimal: "[style] [weight] size[/lh] family"
      const p = splitSpaces(v)
      for (let i = 0; i < p.length; i++) {
        const tk = p[i]
        if (tk === 'italic') m.set('font-style', 'italic')
        else if (tk === 'bold' || /^\d00$/.test(tk)) m.set('font-weight', tk)
        else if (/^[\d.]+(px|em|%)/.test(tk)) {
          const [size, lh] = tk.split('/')
          m.set('font-size', size)
          if (lh) m.set('line-height', lh)
          m.set('font-family', p.slice(i + 1).join(' ') || 'sans-serif')
          break
        }
      }
      return
    }
    case '-webkit-text-stroke':
    case 'transition':
    case 'animation':
    case 'cursor':
    case 'user-select':
    case '-webkit-user-select':
    case 'touch-action':
    case '-webkit-overflow-scrolling':
    case 'backdrop-filter':
    case '-webkit-backdrop-filter':
    case 'accent-color':
    case 'will-change':
    case 'contain':
      return
    case 'word-wrap':
    case 'overflow-wrap':
      if (v === 'break-word' || v === 'anywhere') m.set('word-break', 'break-word')
      return
    default:
      m.set(prop, v)
  }
}

export { NONE }
