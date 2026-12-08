// DomUi 用的 document / window 来源：
// - 浏览器（233 / 虎扑 H5）：真实 DOM，行为不变；
// - 小游戏（抖音 / 微信）或浏览器加 ?minidom=1：minidom 虚拟 DOM，由 MiniDomLayer 画到 Cocos 上。
import { sys } from 'cc'
import type { MElement } from '../minidom/dom'
import { MiniDom } from '../minidom/runtime'

const g = globalThis as any

function detectMiniGame(): boolean {
  try {
    if (sys.platform === sys.Platform.BYTEDANCE_MINI_GAME || sys.platform === sys.Platform.WECHAT_GAME) return true
  } catch {}
  return typeof g.tt !== 'undefined' && typeof g.tt.getSystemInfoSync === 'function' && typeof g.tt.createCanvas === 'function'
}

function wantsMiniDom(): boolean {
  if (detectMiniGame()) return true
  try {
    return new URLSearchParams(g.location?.search || '').get('minidom') === '1'
  } catch {
    return false
  }
}

export const isMiniGame = detectMiniGame()
export const useMiniDom = wantsMiniDom()

function sysInfo(): any {
  try {
    if (g.tt?.getSystemInfoSync) return g.tt.getSystemInfoSync()
    if (g.wx?.getSystemInfoSync) return g.wx.getSystemInfoSync()
  } catch {}
  return null
}

let cachedInfo: any = null
let cachedAt = 0

function viewport() {
  if (isMiniGame) {
    const now = Date.now()
    if (!cachedInfo || now - cachedAt > 1000) {
      cachedInfo = sysInfo() || {}
      cachedAt = now
    }
    const info = cachedInfo
    let w = info.windowWidth || info.screenWidth || 852
    let h = info.windowHeight || info.screenHeight || 393
    // landscape game: make sure width is the long side
    if (h > w) {
      const t = w
      w = h
      h = t
    }
    const safe = { top: 0, right: 0, bottom: 0, left: 0 }
    const sa = info.safeArea
    if (sa && typeof sa.left === 'number' && typeof sa.right === 'number') {
      const saW = typeof sa.width === 'number' ? sa.width : sa.right - sa.left
      const saH = typeof sa.height === 'number' ? sa.height : sa.bottom - sa.top
      if (saW >= saH) {
        // safeArea already in landscape coordinates
        safe.top = Math.max(0, sa.top || 0)
        safe.left = Math.max(0, sa.left || 0)
        safe.right = Math.max(0, w - sa.right)
        safe.bottom = Math.max(0, h - sa.bottom)
      } else {
        // 开发者工具 / 部分机型横屏时仍返回竖屏坐标的 safeArea：把竖屏的上下留白换成横屏的左右留白
        const pw = h
        const ph = w
        const top = Math.max(0, sa.top || 0)
        const bottom = Math.max(0, ph - (sa.bottom || ph))
        const side = Math.max(top, bottom)
        safe.left = side
        safe.right = side
        safe.bottom = Math.max(0, Math.min(21, bottom))
        void pw
      }
    }
    // 不信任离谱的值（最多占宽度 15%、高度 15%）
    safe.left = Math.min(safe.left, w * 0.15)
    safe.right = Math.min(safe.right, w * 0.15)
    safe.top = Math.min(safe.top, h * 0.15)
    safe.bottom = Math.min(safe.bottom, h * 0.15)
    // 右上角「··· ⊙」胶囊：右侧留出胶囊宽度，免得顶栏按钮被盖住
    try {
      const mb = g.tt?.getMenuButtonBoundingClientRect?.()
      if (mb && mb.left > w / 2 && mb.left < w && mb.top < h / 3) safe.right = Math.max(safe.right, w - mb.left + 6)
    } catch {}
    return { w, h, dpr: info.pixelRatio || 2, safe }
  }
  return {
    w: Math.max(1, g.innerWidth || 852),
    h: Math.max(1, g.innerHeight || 393),
    dpr: g.devicePixelRatio || 1,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  }
}

function createCanvas(): any {
  if (isMiniGame && g.tt?.createCanvas) {
    // offscreen canvas (the first tt.createCanvas() call returns the screen canvas, which the
    // engine has already taken; later calls are offscreen)
    return g.tt.createCanvas()
  }
  return g.document.createElement('canvas')
}

let mini: MiniDom | null = null

/**
 * UI 用的离屏 canvas（触控面板、技能树）。小游戏里适配层的 canvas.addEventListener 会转发到全局 document、
 * dispatchEvent 是空函数，minidom 没法把指针事件派给它；这里换成自带事件表的 canvas。
 */
export function createUiCanvas(): HTMLCanvasElement {
  if (!isMiniGame) return g.document.createElement('canvas')
  const c = createCanvas()
  const listeners: Record<string, ((e: any) => void)[]> = {}
  c.style = {}
  c.className = ''
  c.addEventListener = (type: string, fn: (e: any) => void) => {
    ;(listeners[type] || (listeners[type] = [])).push(fn)
  }
  c.removeEventListener = (type: string, fn: (e: any) => void) => {
    const l = listeners[type]
    if (!l) return
    const i = l.indexOf(fn)
    if (i >= 0) l.splice(i, 1)
  }
  c.dispatchEvent = (e: any) => {
    for (const fn of (listeners[e.type] || []).slice()) {
      try { fn(e) } catch (err) { console.error(err) }
    }
    return true
  }
  c.setPointerCapture = () => {}
  c.releasePointerCapture = () => {}
  return c as HTMLCanvasElement
}

export function resolveUiUrl(src: string): string {
  if (!src) return src
  if (isMiniGame) return src.replace(/^\.\//, '')
  return src
}

export function getMiniDom(): MiniDom | null {
  if (!useMiniDom) return null
  if (!mini) {
    mini = new MiniDom({
      viewport,
      createCanvas,
      createImage: () => {
        if (isMiniGame && g.tt?.createImage) return g.tt.createImage()
        return new g.Image()
      },
      resolveUrl: resolveUiUrl,
      fontFamily: isMiniGame ? 'sans-serif' : '',
      maxScale: 2,
      supportsFilter: !isMiniGame,
      skip: (el: MElement) => Boolean(el.hostCanvas && el.className.indexOf('hay-touch-canvas') >= 0),
      timers: {
        setTimeout: ((fn: any, ms?: number) => g.setTimeout(fn, ms)) as any,
        clearTimeout: ((id: any) => g.clearTimeout(id)) as any,
        setInterval: ((fn: any, ms?: number) => g.setInterval(fn, ms)) as any,
        clearInterval: ((id: any) => g.clearInterval(id)) as any,
      },
    })
  }
  g.__minidom = mini // 测试脚本用（tools/browser/minidom-shots.mjs）
  {
    // 与 Cocos 网页模板 style.css 的 body 样式一致（DomUi 依赖 body 的 text-align:center 等继承值）
    const body = mini.doc.body.style
    body.position = 'absolute'
    body.top = '0'
    body.left = '0'
    body.width = '100%'
    body.height = '100%'
    body.margin = '0'
    body.color = '#888'
    body.textAlign = 'center'
  }
  return mini
}

export const uiDocument: Document = (useMiniDom ? getMiniDom()!.doc : g.document) as Document
export const uiWindow: Window & typeof globalThis = (useMiniDom ? getMiniDom()!.window : g) as Window & typeof globalThis
