// minidom CSS：样式表解析、选择器匹配、长度/颜色/渐变值解析。
// 只覆盖 DomUi 实际用到的 CSS 子集（见 docs/minidom.md）。

export type Len =
  | { t: 'px'; v: number }
  | { t: 'pct'; v: number }
  | { t: 'calc'; px: number; pct: number }
  | { t: 'fn'; f: 'min' | 'max'; a: Len[] }
  | { t: 'auto' }
  | { t: 'none' }

export const AUTO: Len = { t: 'auto' }
export const NONE: Len = { t: 'none' }
export const ZERO: Len = { t: 'px', v: 0 }

export function px(v: number): Len {
  return { t: 'px', v }
}

export function isAuto(l: Len | undefined): boolean {
  return !l || l.t === 'auto'
}

export function isPctBased(l: Len | undefined): boolean {
  if (!l) return false
  if (l.t === 'pct') return true
  if (l.t === 'calc') return l.pct !== 0
  if (l.t === 'fn') return l.a.some(isPctBased)
  return false
}

/** Resolve against a percentage base. Returns NaN when base is needed but unknown (NaN). */
export function resolveLen(l: Len | undefined, base: number, fallback = 0): number {
  if (!l) return fallback
  switch (l.t) {
    case 'px': return l.v
    case 'pct': return base * l.v / 100
    case 'calc': return l.px + (l.pct ? base * l.pct / 100 : 0)
    case 'fn': {
      const vals = l.a.map(a => resolveLen(a, base, fallback))
      return l.f === 'min' ? Math.min(...vals) : Math.max(...vals)
    }
    default: return fallback
  }
}

export interface LenCtx {
  fontSize: number
  rootFontSize: number
  vw: number
  vh: number
}

// ---------------------------------------------------------------- tokenizing helpers

/** Split by a separator at top level (outside parentheses and quotes). */
export function splitTop(s: string, sep: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote) {
      cur += c
      if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") { quote = c; cur += c; continue }
    if (c === '(') depth++
    else if (c === ')') depth--
    if (depth === 0 && (sep === ' ' ? /\s/.test(c) : c === sep)) {
      if (sep !== ' ' || cur) out.push(cur)
      cur = ''
      continue
    }
    cur += c
  }
  if (sep !== ' ' || cur) out.push(cur)
  return sep === ' ' ? out.filter(x => x.length) : out
}

export function splitSpaces(s: string): string[] {
  return splitTop(s.trim(), ' ')
}

// ---------------------------------------------------------------- lengths

export function parseLen(raw: string, ctx: LenCtx): Len | null {
  const s = raw.trim()
  if (!s) return null
  if (s === 'auto') return AUTO
  if (s === 'none') return NONE
  if (s === '0') return ZERO
  const m = /^(-?[\d.]+)(px|%|em|rem|vh|vw|vmin|vmax)?$/.exec(s)
  if (m) {
    const n = parseFloat(m[1])
    switch (m[2]) {
      case undefined:
      case 'px': return { t: 'px', v: n }
      case '%': return { t: 'pct', v: n }
      case 'em': return { t: 'px', v: n * ctx.fontSize }
      case 'rem': return { t: 'px', v: n * ctx.rootFontSize }
      case 'vh': return { t: 'px', v: n * ctx.vh / 100 }
      case 'vw': return { t: 'px', v: n * ctx.vw / 100 }
      case 'vmin': return { t: 'px', v: n * Math.min(ctx.vw, ctx.vh) / 100 }
      case 'vmax': return { t: 'px', v: n * Math.max(ctx.vw, ctx.vh) / 100 }
    }
  }
  const fm = /^(calc|min|max|clamp)\((.*)\)$/.exec(s)
  if (fm) {
    const fn = fm[1]
    const body = fm[2]
    if (fn === 'calc') return parseCalc(body, ctx)
    const args = splitTop(body, ',').map(a => parseLen(a, ctx) || ZERO)
    if (fn === 'clamp' && args.length === 3) {
      return { t: 'fn', f: 'max', a: [args[0], { t: 'fn', f: 'min', a: [args[1], args[2]] }] }
    }
    return { t: 'fn', f: fn as 'min' | 'max', a: args }
  }
  return null
}

function parseCalc(body: string, ctx: LenCtx): Len {
  // Supports sums/differences of px/%/em terms, and simple "* n" / "/ n" factors.
  let pxSum = 0
  let pctSum = 0
  const tokens = body.replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter(Boolean)
  let sign = 1
  let i = 0
  while (i < tokens.length) {
    const tk = tokens[i]
    if (tk === '+') { sign = 1; i++; continue }
    if (tk === '-') { sign = -1; i++; continue }
    if (tk === '(' || tk === ')') { i++; continue }
    const l = parseLen(tk, ctx)
    let factor = 1
    if (tokens[i + 1] === '*' && tokens[i + 2] !== undefined) { factor = parseFloat(tokens[i + 2]) || 0; i += 2 }
    else if (tokens[i + 1] === '/' && tokens[i + 2] !== undefined) { factor = 1 / (parseFloat(tokens[i + 2]) || 1); i += 2 }
    if (l) {
      if (l.t === 'px') pxSum += sign * factor * l.v
      else if (l.t === 'pct') pctSum += sign * factor * l.v
      else if (l.t === 'calc') { pxSum += sign * factor * l.px; pctSum += sign * factor * l.pct }
    } else {
      const n = parseFloat(tk)
      if (!isNaN(n)) pxSum += sign * factor * n
    }
    sign = 1
    i++
  }
  return { t: 'calc', px: pxSum, pct: pctSum }
}

export function parseNumber(s: string | undefined, dflt: number): number {
  if (s === undefined) return dflt
  const n = parseFloat(s)
  return isNaN(n) ? dflt : n
}

// ---------------------------------------------------------------- colors

const NAMED: Record<string, string> = {
  transparent: 'rgba(0,0,0,0)', white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000',
  blue: '#0000ff', yellow: '#ffff00', orange: '#ffa500', gray: '#808080', grey: '#808080', gold: '#ffd700',
  silver: '#c0c0c0', none: 'rgba(0,0,0,0)',
}

export function isColorToken(s: string): boolean {
  const t = s.trim().toLowerCase()
  return t.startsWith('#') || t.startsWith('rgb') || t.startsWith('hsl') || t in NAMED || t === 'currentcolor'
}

export function normColor(s: string, current = '#000'): string {
  const t = s.trim()
  const lower = t.toLowerCase()
  if (lower === 'currentcolor') return current
  if (lower in NAMED) return NAMED[lower]
  return t
}

/** Parse a color to [r,g,b,a] (0-255, a 0-1). Used for alpha checks and blending. */
export function colorRGBA(s: string): [number, number, number, number] | null {
  const t = s.trim().toLowerCase()
  if (t in NAMED) return colorRGBA(NAMED[t])
  if (t.startsWith('#')) {
    let h = t.slice(1)
    if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('')
    const r = parseInt(h.slice(0, 2), 16)
    const g = parseInt(h.slice(2, 4), 16)
    const b = parseInt(h.slice(4, 6), 16)
    const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
    return [r, g, b, a]
  }
  const m = /^rgba?\(([^)]*)\)$/.exec(t)
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(p => (p.endsWith('%') ? parseFloat(p) * 2.55 : parseFloat(p)))
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts.length > 3 ? (m[1].includes('%') && parts[3] > 1 ? parts[3] / 255 : parts[3]) : 1]
  }
  return null
}

export function isTransparent(c: string | null | undefined): boolean {
  if (!c) return true
  const rgba = colorRGBA(c)
  return rgba ? rgba[3] <= 0.001 : false
}

// ---------------------------------------------------------------- backgrounds

export interface GradientStop { color: string; pos: number | null }
export type BgLayer =
  | { kind: 'linear'; angle: number; stops: GradientStop[] }
  | { kind: 'radial'; cx: number; cy: number; stops: GradientStop[] } // cx/cy are fractions (0..1)
  | { kind: 'url'; src: string }

export function parseBgImages(value: string): BgLayer[] {
  const out: BgLayer[] = []
  for (const part of splitTop(value, ',')) {
    // a part may contain several space-separated items (layer + position/size keywords)
    for (const item of splitSpaces(part)) {
      const layer = parseBgImage(item)
      if (layer) out.push(layer)
    }
  }
  return out
}

function parseStops(args: string[]): GradientStop[] {
  const stops: GradientStop[] = []
  for (const a of args) {
    const parts = splitSpaces(a)
    if (!parts.length) continue
    const color = normColor(parts[0])
    let pos: number | null = null
    if (parts[1]) {
      const p = parts[1].trim()
      if (p.endsWith('%')) pos = parseFloat(p) / 100
    }
    stops.push({ color, pos })
    if (parts[2] && parts[2].endsWith('%')) stops.push({ color, pos: parseFloat(parts[2]) / 100 })
  }
  // fill missing positions evenly
  if (stops.length) {
    if (stops[0].pos === null) stops[0].pos = 0
    if (stops[stops.length - 1].pos === null) stops[stops.length - 1].pos = 1
    let i = 0
    while (i < stops.length) {
      if (stops[i].pos === null) {
        let j = i
        while (stops[j].pos === null) j++
        const a = stops[i - 1].pos as number
        const b = stops[j].pos as number
        const n = j - i + 1
        for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / n
        i = j
      }
      i++
    }
  }
  return stops
}

function parseBgImage(item: string): BgLayer | null {
  const s = item.trim()
  const um = /^url\((.*)\)$/.exec(s)
  if (um) return { kind: 'url', src: um[1].trim().replace(/^['"]|['"]$/g, '') }
  const lm = /^(?:-webkit-)?(repeating-)?linear-gradient\((.*)\)$/.exec(s)
  if (lm) {
    const args = splitTop(lm[2], ',').map(a => a.trim())
    let angle = 180
    if (args.length && /^(-?[\d.]+)deg$/.test(args[0])) {
      angle = parseFloat(args[0])
      args.shift()
    } else if (args.length && args[0].startsWith('to ')) {
      const dir = args[0].slice(3).trim()
      const map: Record<string, number> = {
        top: 0, right: 90, bottom: 180, left: 270,
        'top right': 45, 'right top': 45, 'bottom right': 135, 'right bottom': 135,
        'bottom left': 225, 'left bottom': 225, 'top left': 315, 'left top': 315,
      }
      angle = map[dir] ?? 180
      args.shift()
    }
    return { kind: 'linear', angle, stops: parseStops(args) }
  }
  const rm = /^(?:-webkit-)?radial-gradient\((.*)\)$/.exec(s)
  if (rm) {
    const args = splitTop(rm[1], ',').map(a => a.trim())
    let cx = 0.5
    let cy = 0.5
    if (args.length && !isColorToken(splitSpaces(args[0])[0] || '')) {
      const head = args.shift() as string
      const at = /at\s+(\S+)\s+(\S+)/.exec(head)
      if (at) {
        cx = kwFrac(at[1], 0.5)
        cy = kwFrac(at[2], 0.5)
      }
    }
    return { kind: 'radial', cx, cy, stops: parseStops(args) }
  }
  return null
}

function kwFrac(s: string, dflt: number): number {
  if (s === 'left' || s === 'top') return 0
  if (s === 'right' || s === 'bottom') return 1
  if (s === 'center') return 0.5
  if (s.endsWith('%')) return parseFloat(s) / 100
  return dflt
}

// ---------------------------------------------------------------- shadows

export interface Shadow { x: number; y: number; blur: number; spread: number; color: string; inset: boolean }

export function parseShadows(value: string, ctx: LenCtx, current: string): Shadow[] {
  const v = value.trim()
  if (!v || v === 'none') return []
  const out: Shadow[] = []
  for (const part of splitTop(v, ',')) {
    const toks = splitSpaces(part)
    let inset = false
    let color = current
    const nums: number[] = []
    for (const tk of toks) {
      if (tk === 'inset') inset = true
      else if (isColorToken(tk)) color = normColor(tk, current)
      else {
        const l = parseLen(tk, ctx)
        if (l && l.t === 'px') nums.push(l.v)
      }
    }
    out.push({ x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0, color, inset })
  }
  return out
}

// ---------------------------------------------------------------- selectors

export interface AttrSel { name: string; op: '' | '=' | '~=' | '^=' | '$=' | '*='; val: string }
export interface Compound {
  tag: string | null
  id: string | null
  classes: string[]
  attrs: AttrSel[]
  pseudos: string[]
  nots: Compound[]
}
export interface Selector {
  parts: Compound[] // left to right
  combs: string[] // combinator between parts[i] and parts[i+1]: ' ' | '>' | '+' | '~'
  spec: number
  pseudoEl: '' | 'before' | 'after'
}

export function parseSelectorList(s: string): Selector[] {
  const out: Selector[] = []
  for (const part of splitTop(s, ',')) {
    const sel = parseSelector(part.trim())
    if (sel) out.push(sel)
  }
  return out
}

function parseSelector(s: string): Selector | null {
  if (!s) return null
  const parts: Compound[] = []
  const combs: string[] = []
  let pseudoEl: '' | 'before' | 'after' = ''
  let i = 0
  let pendingComb = ''
  const n = s.length
  while (i < n) {
    const c = s[i]
    if (/\s/.test(c)) {
      if (parts.length && !pendingComb) pendingComb = ' '
      i++
      continue
    }
    if (c === '>' || c === '+' || c === '~') {
      pendingComb = c
      i++
      continue
    }
    // parse compound
    const res = parseCompound(s, i)
    if (!res) return null
    if (parts.length) combs.push(pendingComb || ' ')
    pendingComb = ''
    parts.push(res.c)
    if (res.pseudoEl) pseudoEl = res.pseudoEl
    i = res.end
  }
  if (!parts.length) return null
  let spec = 0
  for (const p of parts) spec += compoundSpec(p)
  if (pseudoEl) spec += 1
  return { parts, combs, spec, pseudoEl }
}

function compoundSpec(p: Compound): number {
  let spec = 0
  if (p.id) spec += 10000
  spec += (p.classes.length + p.attrs.length + p.pseudos.length) * 100
  if (p.tag && p.tag !== '*') spec += 1
  for (const nt of p.nots) spec += compoundSpec(nt)
  return spec
}

function parseCompound(s: string, start: number): { c: Compound; end: number; pseudoEl: '' | 'before' | 'after' } | null {
  const c: Compound = { tag: null, id: null, classes: [], attrs: [], pseudos: [], nots: [] }
  let pseudoEl: '' | 'before' | 'after' = ''
  let i = start
  const ident = () => {
    const m = /^[-\w -￿]+/.exec(s.slice(i))
    if (!m) return ''
    i += m[0].length
    return m[0]
  }
  if (s[i] === '*') { c.tag = '*'; i++ } else if (/[a-zA-Z]/.test(s[i])) c.tag = ident().toLowerCase()
  while (i < s.length) {
    const ch = s[i]
    if (ch === '.') { i++; c.classes.push(ident()) }
    else if (ch === '#') { i++; c.id = ident() }
    else if (ch === '[') {
      const close = s.indexOf(']', i)
      if (close < 0) return null
      const body = s.slice(i + 1, close)
      i = close + 1
      const m = /^\s*([-\w]+)\s*(?:([~^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*)))?\s*$/.exec(body)
      if (!m) return null
      c.attrs.push({ name: m[1].toLowerCase(), op: (m[2] || '') as AttrSel['op'], val: m[3] ?? m[4] ?? m[5] ?? '' })
    } else if (ch === ':') {
      if (s[i + 1] === ':') {
        i += 2
        const name = ident()
        if (name === 'before' || name === 'after') pseudoEl = name
        else return null // unsupported pseudo-element (e.g. ::-webkit-scrollbar): skip rule
      } else {
        i++
        const name = ident().toLowerCase()
        if (s[i] === '(') {
          let depth = 0
          let j = i
          for (; j < s.length; j++) {
            if (s[j] === '(') depth++
            else if (s[j] === ')') { depth--; if (depth === 0) break }
          }
          const arg = s.slice(i + 1, j)
          i = j + 1
          if (name === 'not') {
            const inner = parseCompound(arg.trim(), 0)
            if (inner) c.nots.push(inner.c)
          } else {
            c.pseudos.push(name + '(' + arg + ')')
          }
        } else if (name === 'before' || name === 'after') {
          pseudoEl = name
        } else {
          c.pseudos.push(name)
        }
      }
    } else break
  }
  if (i === start) return null
  return { c, end: i, pseudoEl }
}

// ---------------------------------------------------------------- stylesheet

export interface Decl { prop: string; value: string; important: boolean }
export interface Rule {
  selectors: Selector[]
  decls: Decl[]
  order: number
  media: MediaQuery | null
}
export interface MediaQuery { conds: { feat: string; value: number }[][] } // OR of ANDs

let ruleOrder = 0

export function parseDecls(body: string): Decl[] {
  const out: Decl[] = []
  for (const raw of splitTop(body, ';')) {
    const idx = raw.indexOf(':')
    if (idx < 0) continue
    const prop = raw.slice(0, idx).trim().toLowerCase()
    let value = raw.slice(idx + 1).trim()
    if (!prop || !value) continue
    let important = false
    const im = /\s*!important\s*$/i.exec(value)
    if (im) {
      important = true
      value = value.slice(0, im.index).trim()
    }
    out.push({ prop: prop.startsWith('--') ? raw.slice(0, idx).trim() : prop, value, important })
  }
  return out
}

function parseMedia(q: string): MediaQuery {
  const conds: { feat: string; value: number }[][] = []
  for (const alt of q.split(',')) {
    const group: { feat: string; value: number }[] = []
    const re = /\(\s*([-a-z]+)\s*:\s*([\d.]+)px\s*\)/g
    let m: RegExpExecArray | null
    while ((m = re.exec(alt))) group.push({ feat: m[1], value: parseFloat(m[2]) })
    conds.push(group)
  }
  return { conds }
}

export function mediaMatches(mq: MediaQuery | null, vw: number, vh: number): boolean {
  if (!mq) return true
  return mq.conds.some(group => group.every(c => {
    switch (c.feat) {
      case 'max-width': return vw <= c.value
      case 'min-width': return vw >= c.value
      case 'max-height': return vh <= c.value
      case 'min-height': return vh >= c.value
      default: return false
    }
  }))
}

export function parseStylesheet(text: string): Rule[] {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules: Rule[] = []
  parseBlock(src, null, rules)
  return rules
}

function findClose(src: string, open: number): number {
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) return i }
  }
  return src.length
}

function parseBlock(src: string, media: MediaQuery | null, out: Rule[]) {
  let i = 0
  while (i < src.length) {
    const open = src.indexOf('{', i)
    if (open < 0) break
    const prelude = src.slice(i, open).trim()
    const close = findClose(src, open)
    const body = src.slice(open + 1, close)
    i = close + 1
    if (prelude.startsWith('@media')) {
      parseBlock(body, parseMedia(prelude.slice(6)), out)
      continue
    }
    if (prelude.startsWith('@')) continue // @keyframes, @supports, @font-face …
    const selectors = parseSelectorList(prelude)
    if (!selectors.length) continue
    out.push({ selectors, decls: parseDecls(body), order: ruleOrder++, media })
  }
}
