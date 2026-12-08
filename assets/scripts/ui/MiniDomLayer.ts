// 把 minidom 的 UI canvas 与触控面板 canvas 作为两层贴图叠在 3D 画面上，并把触摸事件交给 minidom。
import {
  Camera, Canvas, Layers, Node, Rect, Sprite, SpriteFrame, Texture2D, UITransform, view, director,
} from 'cc'
import type { MiniDom } from '../minidom/runtime'

class CanvasSprite {
  readonly node: Node
  private readonly sprite: Sprite
  private tex: Texture2D | null = null
  private frame: SpriteFrame | null = null
  private texW = 0
  private texH = 0
  uploadedVersion = -1

  constructor(parent: Node, name: string) {
    this.node = new Node(name)
    this.node.layer = Layers.Enum.UI_2D
    parent.addChild(this.node)
    this.node.addComponent(UITransform)
    this.sprite = this.node.addComponent(Sprite)
    this.sprite.sizeMode = Sprite.SizeMode.CUSTOM
    this.sprite.type = Sprite.Type.SIMPLE
    this.sprite.trim = false
  }

  upload(canvas: any) {
    const w = canvas.width | 0
    const h = canvas.height | 0
    if (w <= 0 || h <= 0) return
    if (!this.tex || w !== this.texW || h !== this.texH) {
      const tex = new Texture2D()
      tex.reset({ width: w, height: h, format: Texture2D.PixelFormat.RGBA8888, mipmapLevel: 1 })
      tex.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR)
      tex.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE)
      tex.uploadData(canvas)
      const frame = new SpriteFrame()
      frame.texture = tex
      frame.rect = new Rect(0, 0, w, h)
      this.sprite.spriteFrame = frame
      const oldTex = this.tex
      const oldFrame = this.frame
      this.tex = tex
      this.frame = frame
      this.texW = w
      this.texH = h
      oldFrame?.destroy()
      oldTex?.destroy()
    } else {
      this.tex.uploadData(canvas)
    }
  }

  setVisible(on: boolean) {
    if (this.node.active !== on) this.node.active = on
  }

  fit(w: number, h: number) {
    const ut = this.node.getComponent(UITransform)!
    if (ut.width !== w || ut.height !== h) ut.setContentSize(w, h)
  }
}

export class MiniDomLayer {
  private readonly root: Node
  private readonly touchLayer: CanvasSprite
  private readonly uiLayer: CanvasSprite
  private touchVersion = ''
  private cleanup: (() => void) | null = null

  constructor(
    private readonly mini: MiniDom,
    private readonly touchCanvas: () => { canvas: any; active: boolean; drawVersion?: number } | null,
  ) {
    const scene = director.getScene()!
    this.root = new Node('MiniDomCanvas')
    this.root.layer = Layers.Enum.UI_2D
    scene.addChild(this.root)
    this.root.addComponent(UITransform)
    const canvas = this.root.addComponent(Canvas)
    const camNode = new Node('MiniDomCamera')
    camNode.layer = Layers.Enum.UI_2D
    this.root.addChild(camNode)
    camNode.setPosition(0, 0, 1000)
    const cam = camNode.addComponent(Camera)
    cam.projection = Camera.ProjectionType.ORTHO
    cam.visibility = Layers.Enum.UI_2D
    cam.clearFlags = Camera.ClearFlag.DEPTH_ONLY
    cam.priority = 100
    cam.near = 1
    cam.far = 2000
    canvas.cameraComponent = cam
    canvas.alignCanvasWithScreen = true
    this.touchLayer = new CanvasSprite(this.root, 'TouchPadLayer')
    this.uiLayer = new CanvasSprite(this.root, 'MiniDomUiLayer')
    this.bindInput()
  }

  /** Call once per frame after DomUi.render(). */
  sync() {
    const vs = view.getVisibleSize()
    this.touchLayer.fit(vs.width, vs.height)
    this.uiLayer.fit(vs.width, vs.height)
    if (this.mini.render() || this.uiLayer.uploadedVersion !== this.mini.version) {
      this.uiLayer.upload(this.mini.canvas)
      this.uiLayer.uploadedVersion = this.mini.version
    }
    const tp = this.touchCanvas()
    const on = Boolean(tp && tp.active && tp.canvas && tp.canvas.width > 0)
    this.touchLayer.setVisible(on)
    if (on && tp) {
      const v = `${tp.drawVersion ?? 0}|${tp.canvas.width}x${tp.canvas.height}`
      if (v !== this.touchVersion) {
        this.touchVersion = v
        this.touchLayer.upload(tp.canvas)
      }
    }
  }

  private bindInput() {
    const g = globalThis as any
    const target = g.window && typeof g.window.addEventListener === 'function' ? g.window : null
    if (!target) return
    const pt = (t: any) => [t.clientX ?? t.pageX ?? 0, t.clientY ?? t.pageY ?? 0] as [number, number]
    let lastTouch = 0
    const onTouchStart = (e: any) => {
      lastTouch = Date.now()
      const list = e.changedTouches || []
      for (let i = 0; i < list.length; i++) {
        const [x, y] = pt(list[i])
        this.mini.pointerDown(list[i].identifier ?? i, x, y)
      }
    }
    const onTouchMove = (e: any) => {
      lastTouch = Date.now()
      const list = e.changedTouches || []
      for (let i = 0; i < list.length; i++) {
        const [x, y] = pt(list[i])
        this.mini.pointerMove(list[i].identifier ?? i, x, y)
      }
    }
    const onTouchEnd = (e: any) => {
      lastTouch = Date.now()
      const list = e.changedTouches || []
      for (let i = 0; i < list.length; i++) {
        const [x, y] = pt(list[i])
        if (e.type === 'touchcancel') this.mini.pointerCancel(list[i].identifier ?? i)
        else this.mini.pointerUp(list[i].identifier ?? i, x, y)
      }
    }
    let mouseDown = false
    const onMouseDown = (e: any) => {
      if (Date.now() - lastTouch < 700 || e.button !== 0) return
      mouseDown = true
      this.mini.pointerDown(-1, e.clientX, e.clientY)
    }
    const onMouseMove = (e: any) => {
      if (!mouseDown) return
      this.mini.pointerMove(-1, e.clientX, e.clientY)
    }
    const onMouseUp = (e: any) => {
      if (!mouseDown) return
      mouseDown = false
      this.mini.pointerUp(-1, e.clientX, e.clientY)
    }
    const onWheel = (e: any) => this.mini.wheel(e.clientX, e.clientY, e.deltaY || 0)
    // capture phase so the UI sees touches before the game's own handlers
    target.addEventListener('touchstart', onTouchStart, true)
    target.addEventListener('touchmove', onTouchMove, true)
    target.addEventListener('touchend', onTouchEnd, true)
    target.addEventListener('touchcancel', onTouchEnd, true)
    target.addEventListener('mousedown', onMouseDown, true)
    target.addEventListener('mousemove', onMouseMove, true)
    target.addEventListener('mouseup', onMouseUp, true)
    target.addEventListener('wheel', onWheel, true)
    this.cleanup = () => {
      target.removeEventListener('touchstart', onTouchStart, true)
      target.removeEventListener('touchmove', onTouchMove, true)
      target.removeEventListener('touchend', onTouchEnd, true)
      target.removeEventListener('touchcancel', onTouchEnd, true)
      target.removeEventListener('mousedown', onMouseDown, true)
      target.removeEventListener('mousemove', onMouseMove, true)
      target.removeEventListener('mouseup', onMouseUp, true)
      target.removeEventListener('wheel', onWheel, true)
    }
  }

  isInteractiveAt(x: number, y: number): boolean {
    return this.mini.isInteractiveAt(x, y)
  }

  dispose() {
    this.cleanup?.()
    this.root.destroy()
  }
}
