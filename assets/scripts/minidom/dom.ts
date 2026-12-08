// minidom DOM：虚拟节点、内联样式、innerHTML 解析、选择器查询、事件派发。
import { parseDecls, parseSelectorList, type Compound, type Selector } from './css'
import type { LayoutBox } from './layout'

export interface MDocumentHooks {
  markDirty(structural: boolean): void
  ensureLayout(): void
  onStyleSheet(text: string, owner: MElement): void
}

let nodeSeq = 1

type Listener = { fn: (e: any) => void; capture: boolean; once: boolean }

export class MNode {
  readonly __mdid = nodeSeq++
  nodeType = 1
  parentNode: MElement | null = null
  ownerDocument!: MDocument

  get parentElement(): MElement | null {
    return this.parentNode
  }

  get nextSibling(): MNode | null {
    const p = this.parentNode
    if (!p) return null
    const i = p.childNodes.indexOf(this)
    return p.childNodes[i + 1] || null
  }

  get previousSibling(): MNode | null {
    const p = this.parentNode
    if (!p) return null
    const i = p.childNodes.indexOf(this)
    return i > 0 ? p.childNodes[i - 1] : null
  }

  get textContent(): string {
    return ''
  }

  set textContent(_v: string) {}

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this)
  }

  contains(other: MNode | null): boolean {
    let n: MNode | null = other
    while (n) {
      if (n === this) return true
      n = n.parentNode
    }
    return false
  }
}

export class MText extends MNode {
  private _data: string

  constructor(data: string) {
    super()
    this.nodeType = 3
    this._data = data
  }

  get data(): string {
    return this._data
  }

  set data(v: string) {
    const s = String(v)
    if (s === this._data) return
    this._data = s
    this.ownerDocument?.hooks.markDirty(false)
  }

  get nodeValue(): string {
    return this._data
  }

  set nodeValue(v: string) {
    this.data = v
  }

  get textContent(): string {
    return this._data
  }

  set textContent(v: string) {
    this.data = v
  }
}

const camelToKebab = (s: string) => s.replace(/[A-Z]/g, m => '-' + m.toLowerCase())

/** CSSStyleDeclaration lookalike backed by an ordered map of kebab-case properties. */
export class MStyleDecl {
  readonly props = new Map<string, string>()
  readonly important = new Set<string>()
  version = 0

  constructor(private readonly owner: { styleChanged(): void } | null) {}

  setProperty(name: string, value: string | null, priority?: string) {
    const key = name.startsWith('--') ? name : camelToKebab(name).toLowerCase()
    if (value === null || value === undefined || value === '') {
      this.removeProperty(key)
      return
    }
    const v = String(value).trim()
    const imp = priority === 'important'
    if (this.props.get(key) === v && this.important.has(key) === imp) return
    this.props.set(key, v)
    if (imp) this.important.add(key)
    else this.important.delete(key)
    this.version++
    this.owner?.styleChanged()
  }

  getPropertyValue(name: string): string {
    return this.props.get(name.startsWith('--') ? name : camelToKebab(name).toLowerCase()) ?? ''
  }

  getPropertyPriority(name: string): string {
    return this.important.has(name) ? 'important' : ''
  }

  removeProperty(name: string): string {
    const key = name.startsWith('--') ? name : camelToKebab(name).toLowerCase()
    const old = this.props.get(key) ?? ''
    if (this.props.delete(key)) {
      this.important.delete(key)
      this.version++
      this.owner?.styleChanged()
    }
    return old
  }

  get cssText(): string {
    const parts: string[] = []
    this.props.forEach((v, k) => parts.push(`${k}: ${v}${this.important.has(k) ? ' !important' : ''};`))
    return parts.join(' ')
  }

  set cssText(text: string) {
    this.props.clear()
    this.important.clear()
    for (const d of parseDecls(String(text || ''))) {
      this.props.set(d.prop, d.value)
      if (d.important) this.important.add(d.prop)
    }
    this.version++
    this.owner?.styleChanged()
  }
}

const DECL_METHODS = new Set(['setProperty', 'getPropertyValue', 'getPropertyPriority', 'removeProperty', 'cssText', 'props', 'important', 'version'])

function makeStyleProxy(decl: MStyleDecl): any {
  return new Proxy(decl, {
    get(target, prop: string | symbol) {
      if (typeof prop !== 'string') return (target as any)[prop]
      if (DECL_METHODS.has(prop)) {
        const v = (target as any)[prop]
        return typeof v === 'function' ? v.bind(target) : v
      }
      return target.getPropertyValue(prop)
    },
    set(target, prop: string | symbol, value: any) {
      if (typeof prop !== 'string') return true
      if (prop === 'cssText') {
        target.cssText = value
        return true
      }
      target.setProperty(prop, value === null || value === undefined ? '' : String(value))
      return true
    },
  })
}

class ClassList {
  constructor(private readonly el: MElement) {}

  private get list(): string[] {
    return this.el.className.split(/\s+/).filter(Boolean)
  }

  contains(c: string) {
    return this.list.includes(c)
  }

  add(...cs: string[]) {
    const l = this.list
    let changed = false
    for (const c of cs) if (!l.includes(c)) { l.push(c); changed = true }
    if (changed) this.el.className = l.join(' ')
  }

  remove(...cs: string[]) {
    const l = this.list
    const n = l.filter(c => !cs.includes(c))
    if (n.length !== l.length) this.el.className = n.join(' ')
  }

  toggle(c: string, force?: boolean): boolean {
    const has = this.contains(c)
    const want = force === undefined ? !has : force
    if (want && !has) this.add(c)
    else if (!want && has) this.remove(c)
    return want
  }

  get length() {
    return this.list.length
  }

  item(i: number) {
    return this.list[i] ?? null
  }
}

const dataKey = (k: string) => 'data-' + camelToKebab(k)

export const VOID_TAGS = new Set(['br', 'img', 'input', 'hr', 'meta', 'link'])

export class MElement extends MNode {
  readonly tagName: string
  readonly localName: string
  readonly childNodes: MNode[] = []
  readonly attrs = new Map<string, string>()
  readonly styleDecl: MStyleDecl
  readonly style: any
  readonly classList: ClassList
  readonly dataset: any
  private readonly listeners = new Map<string, Listener[]>()

  // layout output (filled by layout engine)
  lb: LayoutBox | null = null
  /** Bumped on any change that affects this element's own computed style. */
  styleVersion = 0

  // form-ish state
  private _value = ''
  disabled = false
  checked = false

  // scrolling
  scrollTop = 0
  scrollLeft = 0

  /** A real canvas (or other host object) rendered in place of this element. */
  hostCanvas: any = null

  constructor(tag: string, doc: MDocument) {
    super()
    this.nodeType = 1
    this.ownerDocument = doc
    this.localName = tag.toLowerCase()
    this.tagName = tag.toUpperCase()
    this.styleDecl = new MStyleDecl(this)
    this.style = makeStyleProxy(this.styleDecl)
    this.classList = new ClassList(this)
    this.dataset = new Proxy({}, {
      get: (_t, k: string | symbol) => (typeof k === 'string' ? this.attrs.get(dataKey(k)) : undefined),
      set: (_t, k: string | symbol, v: any) => {
        if (typeof k === 'string') this.setAttribute(dataKey(k), String(v))
        return true
      },
      deleteProperty: (_t, k: string | symbol) => {
        if (typeof k === 'string') this.removeAttribute(dataKey(k))
        return true
      },
    })
  }

  styleChanged() {
    this.styleVersion++
    this.ownerDocument?.hooks.markDirty(false)
  }

  // ---------------------------------------------------------------- attributes

  getAttribute(name: string): string | null {
    const n = name.toLowerCase()
    if (n === 'style') return this.styleDecl.cssText
    return this.attrs.has(n) ? (this.attrs.get(n) as string) : null
  }

  setAttribute(name: string, value: string) {
    const n = name.toLowerCase()
    const v = String(value)
    if (n === 'style') {
      this.styleDecl.cssText = v
      return
    }
    if (this.attrs.get(n) === v) return
    this.attrs.set(n, v)
    if (n === 'disabled') this.disabled = true
    if (n === 'value') this._value = v
    this.styleChanged()
    this.ownerDocument?.hooks.markDirty(true)
  }

  removeAttribute(name: string) {
    const n = name.toLowerCase()
    if (n === 'style') {
      this.styleDecl.cssText = ''
      return
    }
    if (this.attrs.delete(n)) {
      if (n === 'disabled') this.disabled = false
      this.styleChanged()
      this.ownerDocument?.hooks.markDirty(true)
    }
  }

  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase())
  }

  get id(): string {
    return this.attrs.get('id') || ''
  }

  set id(v: string) {
    this.setAttribute('id', v)
  }

  get className(): string {
    return this.attrs.get('class') || ''
  }

  set className(v: string) {
    this.setAttribute('class', v)
  }

  get type(): string {
    return this.attrs.get('type') || (this.localName === 'input' ? 'text' : this.localName === 'button' ? 'submit' : '')
  }

  set type(v: string) {
    this.setAttribute('type', v)
  }

  get src(): string {
    return this.attrs.get('src') || ''
  }

  set src(v: string) {
    this.setAttribute('src', v)
  }

  get title(): string {
    return this.attrs.get('title') || ''
  }

  set title(v: string) {
    this.attrs.set('title', String(v))
  }

  get min(): string {
    return this.attrs.get('min') || '0'
  }

  set min(v: string) {
    this.setAttribute('min', v)
  }

  get max(): string {
    return this.attrs.get('max') || '100'
  }

  set max(v: string) {
    this.setAttribute('max', v)
  }

  get step(): string {
    return this.attrs.get('step') || '1'
  }

  set step(v: string) {
    this.setAttribute('step', v)
  }

  get value(): string {
    return this._value
  }

  set value(v: string) {
    const s = String(v)
    if (s === this._value) return
    this._value = s
    this.ownerDocument?.hooks.markDirty(false)
  }

  get valueAsNumber(): number {
    return parseFloat(this._value)
  }

  // ---------------------------------------------------------------- tree

  get children(): MElement[] {
    return this.childNodes.filter(n => n.nodeType === 1) as MElement[]
  }

  get childElementCount(): number {
    return this.children.length
  }

  get firstChild(): MNode | null {
    return this.childNodes[0] || null
  }

  get lastChild(): MNode | null {
    return this.childNodes[this.childNodes.length - 1] || null
  }

  get firstElementChild(): MElement | null {
    return this.children[0] || null
  }

  get lastElementChild(): MElement | null {
    const c = this.children
    return c[c.length - 1] || null
  }

  get nextElementSibling(): MElement | null {
    let n = this.nextSibling
    while (n && n.nodeType !== 1) n = n.nextSibling
    return n as MElement | null
  }

  get previousElementSibling(): MElement | null {
    let n = this.previousSibling
    while (n && n.nodeType !== 1) n = n.previousSibling
    return n as MElement | null
  }

  private adopt(node: any): MNode {
    let n = node
    if (typeof n === 'string') n = this.ownerDocument.createTextNode(n)
    else if (!(n instanceof MNode)) n = this.ownerDocument.wrapHost(n)
    if (n.parentNode) n.parentNode.removeChild(n)
    n.parentNode = this
    n.ownerDocument = this.ownerDocument
    return n
  }

  appendChild<T>(node: T): T {
    const n = this.adopt(node)
    this.childNodes.push(n)
    this.ownerDocument.hooks.markDirty(true)
    if (n instanceof MElement && n.localName === 'style') this.ownerDocument.hooks.onStyleSheet(n.textContent, n)
    return node
  }

  append(...nodes: any[]) {
    for (const n of nodes) this.appendChild(n)
  }

  prepend(...nodes: any[]) {
    const first = this.childNodes[0] || null
    for (const n of nodes) this.insertBefore(n, first)
  }

  insertBefore<T>(node: T, ref: any): T {
    if (!ref) return this.appendChild(node)
    const refNode = ref instanceof MNode ? ref : this.ownerDocument.hostWrapperOf(ref)
    const n = this.adopt(node)
    const idx = refNode ? this.childNodes.indexOf(refNode) : -1
    if (idx < 0) this.childNodes.push(n)
    else this.childNodes.splice(idx, 0, n)
    this.ownerDocument.hooks.markDirty(true)
    return node
  }

  removeChild<T>(node: T): T {
    const n = (node instanceof MNode ? node : this.ownerDocument.hostWrapperOf(node)) as MNode | null
    if (!n) return node
    const idx = this.childNodes.indexOf(n)
    if (idx >= 0) {
      this.childNodes.splice(idx, 1)
      n.parentNode = null
      this.ownerDocument.hooks.markDirty(true)
    }
    return node
  }

  replaceChild<T>(node: any, old: T): T {
    this.insertBefore(node, old)
    this.removeChild(old)
    return old
  }

  replaceChildren(...nodes: any[]) {
    for (const c of this.childNodes) c.parentNode = null
    this.childNodes.length = 0
    this.ownerDocument.hooks.markDirty(true)
    for (const n of nodes) this.appendChild(n)
  }

  get textContent(): string {
    let s = ''
    for (const c of this.childNodes) s += c.textContent
    return s
  }

  set textContent(v: string) {
    const s = v === null || v === undefined ? '' : String(v)
    if (this.childNodes.length === 1 && this.childNodes[0].nodeType === 3) {
      ;(this.childNodes[0] as MText).data = s
      return
    }
    for (const c of this.childNodes) c.parentNode = null
    this.childNodes.length = 0
    if (s) {
      const t = this.ownerDocument.createTextNode(s)
      t.parentNode = this
      this.childNodes.push(t)
    }
    this.ownerDocument.hooks.markDirty(true)
    if (this.localName === 'style') this.ownerDocument.hooks.onStyleSheet(s, this)
  }

  get innerText(): string {
    return this.textContent
  }

  set innerText(v: string) {
    this.textContent = v
  }

  get innerHTML(): string {
    return this.childNodes.map(serialize).join('')
  }

  set innerHTML(html: string) {
    for (const c of this.childNodes) c.parentNode = null
    this.childNodes.length = 0
    parseHTMLInto(this, String(html ?? ''))
    this.ownerDocument.hooks.markDirty(true)
  }

  // ---------------------------------------------------------------- selectors

  matches(sel: string): boolean {
    return parseSelectorList(sel).some(s => matchSelector(this, s))
  }

  closest(sel: string): MElement | null {
    const sels = parseSelectorList(sel)
    let n: MElement | null = this
    while (n) {
      if (sels.some(s => matchSelector(n as MElement, s))) return n
      n = n.parentNode
    }
    return null
  }

  querySelectorAll(sel: string): MElement[] {
    const sels = parseSelectorList(sel)
    const out: MElement[] = []
    const walk = (el: MElement) => {
      for (const c of el.childNodes) {
        if (c.nodeType !== 1) continue
        const e = c as MElement
        if (sels.some(s => matchSelector(e, s))) out.push(e)
        walk(e)
      }
    }
    walk(this)
    return out
  }

  querySelector(sel: string): MElement | null {
    return this.querySelectorAll(sel)[0] || null
  }

  getElementsByTagName(tag: string): MElement[] {
    return this.querySelectorAll(tag)
  }

  // ---------------------------------------------------------------- events

  addEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean; once?: boolean; passive?: boolean }) {
    if (!fn) return
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    const once = typeof opts === 'object' && Boolean(opts?.once)
    let list = this.listeners.get(type)
    if (!list) this.listeners.set(type, (list = []))
    if (list.some(l => l.fn === fn && l.capture === capture)) return
    list.push({ fn, capture, once })
  }

  removeEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture)
    const list = this.listeners.get(type)
    if (!list) return
    const i = list.findIndex(l => l.fn === fn && l.capture === capture)
    if (i >= 0) list.splice(i, 1)
  }

  /** Invoke listeners registered on this element for the given phase. */
  fireLocal(e: MEvent, capturePhase: boolean) {
    const list = this.listeners.get(e.type)
    if (!list || !list.length) return
    for (const l of list.slice()) {
      if (l.capture !== capturePhase && e.eventPhase !== 2) continue
      e.currentTarget = this
      if (l.once) this.removeEventListener(e.type, l.fn, l.capture)
      try {
        l.fn.call(this, e)
      } catch (err) {
        console.error('[minidom] listener error', err)
      }
      if (e.immediateStopped) break
    }
  }

  hasListeners(type: string): boolean {
    return Boolean(this.listeners.get(type)?.length)
  }

  dispatchEvent(e: MEvent): boolean {
    e.target = this
    const path: MElement[] = []
    let n: MElement | null = this
    while (n) {
      path.push(n)
      n = n.parentNode
    }
    e.eventPhase = 1
    for (let i = path.length - 1; i > 0; i--) {
      path[i].fireLocal(e, true)
      if (e.propagationStopped) return !e.defaultPrevented
    }
    e.eventPhase = 2
    this.fireLocal(e, true)
    if (!e.propagationStopped && e.bubbles) {
      e.eventPhase = 3
      for (let i = 1; i < path.length; i++) {
        path[i].fireLocal(e, false)
        if (e.propagationStopped) break
      }
    }
    return !e.defaultPrevented
  }

  click() {
    if (this.disabled) return
    this.dispatchEvent(new MEvent('click', { bubbles: true }))
  }

  focus() {}
  blur() {}
  scrollIntoView() {}

  // ---------------------------------------------------------------- geometry

  getBoundingClientRect() {
    this.ownerDocument.hooks.ensureLayout()
    const r = this.ownerDocument.absRect(this)
    return { x: r.x, y: r.y, left: r.x, top: r.y, width: r.w, height: r.h, right: r.x + r.w, bottom: r.y + r.h }
  }

  get offsetWidth(): number {
    this.ownerDocument.hooks.ensureLayout()
    return this.lb ? this.lb.w : 0
  }

  get offsetHeight(): number {
    this.ownerDocument.hooks.ensureLayout()
    return this.lb ? this.lb.h : 0
  }

  get clientWidth(): number {
    this.ownerDocument.hooks.ensureLayout()
    return this.lb ? this.lb.w - this.lb.bl - this.lb.br : 0
  }

  get clientHeight(): number {
    this.ownerDocument.hooks.ensureLayout()
    return this.lb ? this.lb.h - this.lb.bt - this.lb.bb : 0
  }

  get scrollHeight(): number {
    this.ownerDocument.hooks.ensureLayout()
    return this.lb ? Math.max(this.lb.contentExtentH, this.clientHeight) : 0
  }

  get scrollWidth(): number {
    this.ownerDocument.hooks.ensureLayout()
    return this.lb ? Math.max(this.lb.contentExtentW, this.clientWidth) : 0
  }
}

export class MEvent {
  type: string
  bubbles: boolean
  cancelable = true
  target: any = null
  currentTarget: any = null
  eventPhase = 0
  defaultPrevented = false
  propagationStopped = false
  immediateStopped = false
  timeStamp = Date.now()
  // pointer-ish
  clientX = 0
  clientY = 0
  pageX = 0
  pageY = 0
  pointerId = 1
  pointerType = 'touch'
  button = 0
  buttons = 1
  isPrimary = true
  deltaY = 0
  touches: any[] = []
  changedTouches: any[] = []

  constructor(type: string, init?: Partial<MEvent>) {
    this.type = type
    this.bubbles = Boolean(init?.bubbles)
    if (init) Object.assign(this, init)
  }

  preventDefault() {
    this.defaultPrevented = true
  }

  stopPropagation() {
    this.propagationStopped = true
  }

  stopImmediatePropagation() {
    this.propagationStopped = true
    this.immediateStopped = true
  }
}

export class MDocument {
  readonly documentElement: MElement
  readonly head: MElement
  readonly body: MElement
  readonly readyState = 'complete'
  visibilityState = 'visible'
  hidden = false
  private readonly hostWrappers = new WeakMap<object, MElement>()

  constructor(readonly hooks: MDocumentHooks & { absRect(el: MElement): { x: number; y: number; w: number; h: number }; createHostCanvas(): any }) {
    this.documentElement = new MElement('html', this)
    this.head = new MElement('head', this)
    this.body = new MElement('body', this)
    this.head.parentNode = this.documentElement
    this.body.parentNode = this.documentElement
    this.documentElement.childNodes.push(this.head, this.body)
  }

  absRect(el: MElement) {
    return this.hooks.absRect(el)
  }

  createElement(tag: string): any {
    const t = String(tag).toLowerCase()
    if (t === 'canvas') return this.hooks.createHostCanvas()
    const el = new MElement(t, this)
    if (t === 'input') el.setAttribute('type', 'text')
    return el
  }

  createElementNS(_ns: string, tag: string): any {
    return this.createElement(tag)
  }

  createTextNode(s: string): MText {
    const t = new MText(String(s))
    t.ownerDocument = this
    return t
  }

  createDocumentFragment(): MElement {
    return new MElement('#fragment', this)
  }

  getElementById(id: string): MElement | null {
    if (!id) return null
    const find = (el: MElement): MElement | null => {
      if (el.id === id) return el
      for (const c of el.childNodes) {
        if (c.nodeType === 1) {
          const r = find(c as MElement)
          if (r) return r
        }
      }
      return null
    }
    return find(this.documentElement)
  }

  querySelector(sel: string): MElement | null {
    return this.documentElement.querySelector(sel)
  }

  querySelectorAll(sel: string): MElement[] {
    return this.documentElement.querySelectorAll(sel)
  }

  getElementsByTagName(tag: string): MElement[] {
    return this.documentElement.querySelectorAll(tag)
  }

  addEventListener() {}
  removeEventListener() {}

  /** Wrap a foreign host object (real canvas) so it can live in the virtual tree. */
  wrapHost(obj: any): MElement {
    let w = this.hostWrappers.get(obj)
    if (!w) {
      w = new MElement('canvas', this)
      w.hostCanvas = obj
      this.hostWrappers.set(obj, w)
      // Mirror className / style writes on the host object into the wrapper.
      const doc = this
      const wrapper = w
      const hostStyle = obj.style && typeof obj.style === 'object' ? obj.style : {}
      const initialClass = (typeof obj.getAttribute === 'function' ? obj.getAttribute('class') : '') || (typeof obj.className === 'string' ? obj.className : '')
      try {
        Object.defineProperty(obj, 'className', {
          configurable: true,
          get: () => wrapper.className,
          set: (v: string) => { wrapper.className = v },
        })
      } catch {}
      if (initialClass) wrapper.className = initialClass
      if (typeof hostStyle.cssText === 'string') {
        if (hostStyle.cssText) wrapper.style.cssText = hostStyle.cssText
      } else {
        for (const k of Object.keys(hostStyle)) {
          const v = hostStyle[k]
          if (typeof v === 'string' && v && !/^\d+$/.test(k)) wrapper.style[k] = v
        }
      }
      try {
        Object.defineProperty(obj, 'style', { configurable: true, get: () => wrapper.style })
      } catch {}
      try {
        obj.getBoundingClientRect = () => wrapper.getBoundingClientRect()
      } catch {}
      void doc
    }
    return w
  }

  hostWrapperOf(obj: any): MElement | null {
    return this.hostWrappers.get(obj) || null
  }
}

// ---------------------------------------------------------------- selector matching

function attrValue(el: MElement, name: string): string | null {
  if (name === 'class') return el.className
  if (name === 'disabled') return el.disabled ? '' : null
  return el.getAttribute(name)
}

function matchCompound(el: MElement, c: Compound): boolean {
  if (c.tag && c.tag !== '*' && el.localName !== c.tag) return false
  if (c.id && el.id !== c.id) return false
  if (c.classes.length) {
    const cls = ' ' + el.className + ' '
    for (const k of c.classes) if (!cls.includes(' ' + k + ' ')) return false
  }
  for (const a of c.attrs) {
    const v = attrValue(el, a.name)
    if (v === null) return false
    switch (a.op) {
      case '': break
      case '=': if (v !== a.val) return false; break
      case '~=': if (!v.split(/\s+/).includes(a.val)) return false; break
      case '^=': if (!v.startsWith(a.val)) return false; break
      case '$=': if (!v.endsWith(a.val)) return false; break
      case '*=': if (!v.includes(a.val)) return false; break
    }
  }
  for (const p of c.pseudos) {
    switch (p) {
      case 'disabled': if (!el.disabled) return false; break
      case 'enabled': if (el.disabled) return false; break
      case 'checked': if (!el.checked) return false; break
      case 'first-child': if (el.parentNode?.firstElementChild !== el) return false; break
      case 'last-child': if (el.parentNode?.lastElementChild !== el) return false; break
      case 'only-child': if (el.parentNode?.childElementCount !== 1) return false; break
      case 'empty': if (el.childNodes.length) return false; break
      case 'root': if (el.localName !== 'html') return false; break
      default:
        if (p.startsWith('nth-child(')) {
          const arg = p.slice(10, -1).trim()
          const idx = el.parentNode ? el.parentNode.children.indexOf(el) + 1 : 1
          if (arg === 'odd') { if (idx % 2 !== 1) return false }
          else if (arg === 'even') { if (idx % 2 !== 0) return false }
          else if (/^\d+$/.test(arg)) { if (idx !== parseInt(arg, 10)) return false }
          break
        }
        // :hover, :active, :focus, … never match (no persistent pointer state)
        return false
    }
  }
  for (const nt of c.nots) if (matchCompound(el, nt)) return false
  return true
}

export function matchSelector(el: MElement, s: Selector): boolean {
  return matchFrom(el, s, s.parts.length - 1)
}

function matchFrom(el: MElement, s: Selector, idx: number): boolean {
  if (!matchCompound(el, s.parts[idx])) return false
  if (idx === 0) return true
  const comb = s.combs[idx - 1]
  if (comb === '>') {
    const p = el.parentNode
    return Boolean(p && p.nodeType === 1 && matchFrom(p, s, idx - 1))
  }
  if (comb === '+') {
    const prev = el.previousElementSibling
    return Boolean(prev && matchFrom(prev, s, idx - 1))
  }
  if (comb === '~') {
    let prev = el.previousElementSibling
    while (prev) {
      if (matchFrom(prev, s, idx - 1)) return true
      prev = prev.previousElementSibling
    }
    return false
  }
  let p = el.parentNode
  while (p) {
    if (matchFrom(p, s, idx - 1)) return true
    p = p.parentNode
  }
  return false
}

// ---------------------------------------------------------------- HTML parsing

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', times: '×', hellip: '…', mdash: '—', ndash: '–', copy: '©', yen: '¥' }

export function decodeEntities(s: string): string {
  if (s.indexOf('&') < 0) return s
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, ent: string) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X' ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10)
      return isNaN(code) ? m : String.fromCodePoint(code)
    }
    return ENTITIES[ent.toLowerCase()] ?? m
  })
}

function parseHTMLInto(parent: MElement, html: string) {
  const doc = parent.ownerDocument
  const stack: MElement[] = [parent]
  const re = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/g
  let last = 0
  let m: RegExpExecArray | null
  const top = () => stack[stack.length - 1]
  const pushText = (t: string) => {
    if (!t) return
    const node = doc.createTextNode(decodeEntities(t))
    node.parentNode = top()
    top().childNodes.push(node)
  }
  while ((m = re.exec(html))) {
    pushText(html.slice(last, m.index))
    last = re.lastIndex
    const full = m[0]
    if (full.startsWith('<!--')) continue
    const tag = (m[1] || '').toLowerCase()
    if (full[1] === '/') {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].localName === tag) {
          stack.length = i
          break
        }
      }
      continue
    }
    const el = new MElement(tag, doc)
    const attrRe = /([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g
    let am: RegExpExecArray | null
    const attrSrc = m[2] || ''
    while ((am = attrRe.exec(attrSrc))) {
      const name = am[1].toLowerCase()
      const val = decodeEntities(am[2] ?? am[3] ?? am[4] ?? '')
      if (name === 'style') el.styleDecl.cssText = val
      else {
        el.attrs.set(name, val)
        if (name === 'disabled') el.disabled = true
        if (name === 'value') el.value = val
      }
    }
    el.parentNode = top()
    top().childNodes.push(el)
    if (!VOID_TAGS.has(tag) && !m[3]) stack.push(el)
  }
  pushText(html.slice(last))
}

function serialize(n: MNode): string {
  if (n.nodeType === 3) return (n as MText).data.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const el = n as MElement
  let attrs = ''
  el.attrs.forEach((v, k) => { attrs += ` ${k}="${v.replace(/"/g, '&quot;')}"` })
  const css = el.styleDecl.cssText
  if (css) attrs += ` style="${css.replace(/"/g, '&quot;')}"`
  if (VOID_TAGS.has(el.localName)) return `<${el.localName}${attrs}>`
  return `<${el.localName}${attrs}>${el.childNodes.map(serialize).join('')}</${el.localName}>`
}

export function isElement(n: MNode | null | undefined): n is MElement {
  return Boolean(n && n.nodeType === 1)
}

export type { Selector }
