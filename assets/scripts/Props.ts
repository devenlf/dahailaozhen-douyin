import {
  BufferAsset, Color, ImageAsset, Layers, Material, Mesh, MeshRenderer, Node, Quat,
  resources, Texture2D, utils, Vec3, primitives,
} from 'cc'
import { VIEW_MODEL_SCALE, type Point3 } from './game/config'
import type { GameSession } from './game/session'

export type PropModelName =
  | 'hand' | 'match' | 'lighter' | 'blowtorch' | 'flamethrower' | 'incinerator'
  | 'coin' | 'needle' | 'needle_stand' | 'crate'
  | 'mech_mouse' | 'wreck_duck' | 'hungry_horse' | 'bomb' | 'fan_nozzle'

export type FxTexName = 'bubble' | 'flame_puff' | 'glow' | 'ray' | 'smoke_puff' | 'spark'

interface HoldDef {
  name: PropModelName
  position: Point3
  rotation: Point3
  muzzle: Point3
  scale: number
  jet?: { r: number; len: number; core: Point3; outer: Point3 }
}

const HOLDS: Record<string, HoldDef> = {
  T00: { name: 'hand', position: [0.15, -0.15, 0.34], rotation: [-10, -18, 165], muzzle: [0, 0, 0.17], scale: 1 },
  T01: { name: 'match', position: [0.10, -0.08, 0.24], rotation: [-38, -10, 20], muzzle: [0, 0, 0.05], scale: 1 },
  T02: { name: 'lighter', position: [0.11, -0.105, 0.24], rotation: [-6, 75, 0], muzzle: [0, 0.05, 0.0195], scale: 1 },
  T03: {
    name: 'blowtorch', position: [0.16, -0.16, 0.30], rotation: [-2, -8, 0], muzzle: [-0.013, 0.109, 0.185], scale: 0.75,
    jet: { r: 0.12, len: 1.6, core: [0.55, 0.70, 1.0], outer: [0.85, 0.60, 0.35] },
  },
  T04: {
    name: 'flamethrower', position: [0.19, -0.11, 0.34], rotation: [-3, -6, 0], muzzle: [-0.019, 0.011, 0.49], scale: 0.36,
    jet: { r: 0.22, len: 2.6, core: [0.80, 0.88, 1.0], outer: [0.55, 0.68, 1.0] },
  },
  T05: {
    name: 'incinerator', position: [0.19, -0.105, 0.34], rotation: [-6, -6, 0], muzzle: [0.073, -0.077, 0.52], scale: 0.36,
    jet: { r: 0.30, len: 3.2, core: [0.95, 0.90, 1.0], outer: [0.60, 0.60, 1.0] },
  },
}

const ALL_PROPS: PropModelName[] = [
  'hand', 'match', 'lighter', 'blowtorch', 'flamethrower', 'incinerator',
  'coin', 'needle', 'needle_stand', 'crate',
  'mech_mouse', 'wreck_duck', 'hungry_horse', 'bomb', 'fan_nozzle',
]

const ALL_FX: FxTexName[] = ['bubble', 'flame_puff', 'glow', 'ray', 'smoke_puff', 'spark']

const DEG2RAD = Math.PI / 180

export function poseQuat(out: Quat, [pitch, yaw, roll]: Point3, swing = 0) {
  Quat.identity(out)
  Quat.rotateY(out, out, -yaw * DEG2RAD)
  Quat.rotateX(out, out, -(pitch + swing) * DEG2RAD)
  return Quat.rotateZ(out, out, roll * DEG2RAD)
}

function unpackPropGeometry(buffer: ArrayBuffer, lightRot: Quat, name: string) {
  const view = new DataView(buffer)
  const vc = view.getUint32(0, true), ic = view.getUint32(4, true)
  const header = 32, stride = 12
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = []
  const normal = new Vec3()
  for (let i = 0; i < vc; i++) {
    const at = header + i * stride
    for (let a = 0; a < 3; a++) {
      const lo = view.getFloat32(8 + 4 * a, true), hi = view.getFloat32(20 + 4 * a, true)
      const value = lo + ((hi - lo) * view.getUint16(at + a * 2, true)) / 65535
      positions.push(a === 2 ? -value : value)
    }
    normal.set(view.getInt8(at + 6), view.getInt8(at + 7), -view.getInt8(at + 8)).normalize()
    Vec3.transformQuat(normal, normal, lightRot)
    if (name === 'hand') {
      const top = Math.max(0, normal.y * 0.88 + normal.x * 0.10 - normal.z * 0.46)
      const light = 0.30 + 0.58 * Math.pow(top, 0.8)
      colors.push(light * 0.98, light * 0.95, light, 1)
    } else {
      const key = Math.max(0, normal.y * 0.78 - normal.x * 0.44 + normal.z * 0.42)
      const rim = name === 'match' ? 0 : Math.pow(Math.max(0, normal.x * 0.72 + normal.y * 0.38 + normal.z * 0.56), 6) * 0.18
      const value = Math.min(1, 0.54 + 0.46 * key + rim)
      colors.push(value, value * 0.98, value * 0.95, 1)
    }
    const coords = view.getUint16(at + 9, true) | (view.getUint8(at + 11) << 16)
    uvs.push((coords & 4095) / 4095, (coords >>> 12) / 4095)
  }
  const indexBase = header + vc * stride
  for (let i = 0; i < ic; i++) indices.push(view.getUint16(indexBase + i * 2, true))
  return { positions, uvs, colors, indices }
}

function loadPropImage(path: string): Promise<Texture2D> {
  return new Promise((resolve, reject) => resources.load(path, ImageAsset, (err, asset) => {
    if (err) return reject(err)
    const tex = new Texture2D()
    tex.setMipFilter(Texture2D.Filter.LINEAR)
    tex.image = asset
    resolve(tex)
  }))
}

function loadPropBin(name: string): Promise<BufferAsset> {
  return new Promise((resolve, reject) =>
    resources.load('props/' + name, BufferAsset, (err, asset) => (err ? reject(err) : resolve(asset))),
  )
}

export function attachRenderer(parent: Node, name: string, mesh: Mesh, material: Material): MeshRenderer {
  const node = new Node(name)
  node.layer = Layers.Enum.DEFAULT
  node.parent = parent
  const r = node.addComponent(MeshRenderer)
  r.mesh = mesh
  r.setSharedMaterial(material, 0)
  return r
}

// Dynamic billboard batch (additive or alpha)
export class BillboardBatch {
  private readonly pos: Float32Array
  private readonly uv: Float32Array
  private readonly color: Float32Array
  private readonly idx: Uint16Array
  private readonly mesh: Mesh
  private readonly renderer: MeshRenderer
  private count = 0
  private readonly right = new Vec3()
  private readonly up = new Vec3()
  private readonly mat = new Material()

  constructor(parent: Node, name: string, private readonly capacity: number, texture?: Texture2D, alphaBlend = false) {
    this.pos = new Float32Array(capacity * 12)
    this.uv = new Float32Array(capacity * 8)
    this.color = new Float32Array(capacity * 16)
    this.idx = new Uint16Array(capacity * 6)
    for (let i = 0; i < capacity; i++) {
      this.uv.set([0, 1, 1, 1, 1, 0, 0, 0], i * 8)
      this.idx.set([0, 1, 2, 0, 2, 3].map(k => 4 * i + k), 6 * i)
    }
    // technique: 1 = transparent (alpha), 2 = add (additive), 0 = opaque
    this.mat.initialize({
      effectName: 'builtin-unlit',
      technique: texture ? (alphaBlend ? 1 : 2) : 0,
      defines: { USE_TEXTURE: !!texture, USE_VERTEX_COLOR: true },
    })
    if (texture) this.mat.setProperty('mainTexture', texture)
    this.mesh = utils.MeshUtils.createDynamicMesh(
      0,
      {
        positions: this.pos, uvs: this.uv, colors: this.color, indices16: this.idx,
        minPos: new Vec3(-120, -24, -120), maxPos: new Vec3(120, 64, 120),
      },
      undefined,
      { maxSubMeshes: 1, maxSubMeshVertices: capacity * 4, maxSubMeshIndices: capacity * 6 },
    )
    this.renderer = attachRenderer(parent, name, this.mesh, this.mat)
    this.renderer.node.active = false
  }

  begin(camera: Node) {
    this.count = 0
    Vec3.transformQuat(this.right, Vec3.RIGHT, camera.worldRotation)
    Vec3.transformQuat(this.up, Vec3.UP, camera.worldRotation)
  }

  quad(x: number, y: number, z: number, w: number, h: number, angle: number, r: number, g: number, b: number, a: number) {
    if (this.count >= this.capacity) return
    const sin = Math.sin(angle), cos = Math.cos(angle)
    for (let k = 0; k < 4; k++) {
      const hx = k === 0 || k === 3 ? -w : w
      const vy = k < 2 ? -h : h
      const u = hx * cos - vy * sin, v = hx * sin + vy * cos
      const i = this.count * 4 + k
      this.pos[i * 3] = x + u * this.right.x + v * this.up.x
      this.pos[i * 3 + 1] = y + u * this.right.y + v * this.up.y
      this.pos[i * 3 + 2] = z + u * this.right.z + v * this.up.z
      const o = i * 4
      this.color[o] = r; this.color[o + 1] = g; this.color[o + 2] = b; this.color[o + 3] = a
    }
    this.count++
  }

  end() {
    this.renderer.node.active = this.count > 0
    if (!this.count) return
    this.mesh.updateSubMesh(0, {
      positions: this.pos.subarray(0, this.count * 12),
      uvs: this.uv.subarray(0, this.count * 8),
      colors: this.color.subarray(0, this.count * 16),
      indices16: this.idx.subarray(0, this.count * 6),
    })
  }

  hide() {
    this.renderer.node.active = false
  }

  dispose() {
    this.renderer.node.destroy()
    this.mesh.destroy()
    this.mat.destroy()
  }
}

interface ChipParticle {
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  age: number; life: number; spin: number; len: number
  kind: 'hay' | 'fire' | 'wood' | 'feather' | 'metal' | 'red'
}

interface SmokeParticle {
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  age: number; life: number; s0: number; s1: number
}

interface ToolSlotNodes {
  node: Node
  tip: Node
  flame: Node
  dual?: Node
  dualTip?: Node
  dualFlame?: Node
}

export class Props {
  readonly models = new Map<PropModelName, { mesh: Mesh; tex: Texture2D; mat: Material }>()
  readonly fxTextures = new Map<FxTexName, Texture2D>()
  private readonly tintedMats = new Map<string, Material>()
  private readonly toolNodes = new Map<string, ToolSlotNodes>()
  private readonly extraMeshes: Mesh[] = []
  private readonly extraMats: Material[] = []
  private heldNeedle: Node | null = null

  private fireBatch!: BillboardBatch
  private smokeBatch!: BillboardBatch
  private chaffBatch!: BillboardBatch

  private readonly chips: ChipParticle[] = []
  private readonly smokes: SmokeParticle[] = []
  private readonly orient = new Quat()
  private readonly lastPlayer = new Vec3()
  private current = ''
  private time = 0
  private swingAt = -1
  private nextSwing = 0
  private equipAt = 0
  private firing = false
  private bob = 0
  private seed = 27293

  constructor(private readonly world: Node, private readonly camera: Node) {}

  async load() {
    // 1. Load all 15 Prop 3D models & diffuse textures
    await Promise.all(ALL_PROPS.map(async name => {
      const [bin, tex] = await Promise.all([loadPropBin(name), loadPropImage('props/' + name)])
      const mat = new Material()
      mat.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: true, USE_VERTEX_COLOR: true } })
      mat.setProperty('mainTexture', tex)
      if (name === 'hand') mat.setProperty('mainColor', new Color(251, 247, 246, 255))
      const holdEntry = Object.values(HOLDS).find(h => h.name === name)
      const lightRot = holdEntry ? poseQuat(new Quat(), holdEntry.rotation) : new Quat()
      const mesh = utils.MeshUtils.createMesh(unpackPropGeometry(bin.buffer(), lightRot, name), undefined, { calculateBounds: true })
      this.models.set(name, { mesh, tex, mat })
    }))

    // 2. Load all 6 FX textures
    await Promise.all(ALL_FX.map(async name => {
      const tex = await loadPropImage('fx/' + name)
      this.fxTextures.set(name, tex)
    }))

    // 3. Muzzle flame cone meshes
    const coneOuter = utils.MeshUtils.createMesh(primitives.cone(0.008, 0.030, { radialSegments: 8 }))
    const coneInner = utils.MeshUtils.createMesh(primitives.cone(0.004, 0.017, { radialSegments: 8 }))
    const matOuter = new Material()
    matOuter.initialize({ effectName: 'builtin-unlit' })
    matOuter.setProperty('mainColor', new Color(255, 148, 48, 255))
    const matInner = new Material()
    matInner.initialize({ effectName: 'builtin-unlit' })
    matInner.setProperty('mainColor', new Color(195, 226, 250, 255))
    this.extraMeshes.push(coneOuter, coneInner)
    this.extraMats.push(matOuter, matInner)

    const makeMuzzleFlame = (parent: Node, muzzle: Point3) => {
      const root = new Node('MuzzleFlame')
      root.parent = parent
      root.setPosition(muzzle[0], muzzle[1], -muzzle[2])
      const outer = attachRenderer(root, 'Outer', coneOuter, matOuter).node
      outer.setPosition(0, 0.014, 0)
      const inner = attachRenderer(outer, 'Inner', coneInner, matInner).node
      inner.setPosition(0, -0.005, 0)
      root.active = false
      return root
    }

    // 4. Build first-person ViewModel tools + Dual left-hand tools
    for (const id of Object.keys(HOLDS)) {
      const h = HOLDS[id]
      const mdl = this.models.get(h.name)!
      const node = attachRenderer(this.camera, 'Tool_' + id, mdl.mesh, mdl.mat).node
      const s = h.scale * VIEW_MODEL_SCALE
      node.setScale(s, s, s)
      node.active = false

      const tip = new Node('Tip')
      tip.parent = node
      tip.setPosition(h.muzzle[0], h.muzzle[1], -h.muzzle[2])
      const flame = makeMuzzleFlame(node, h.muzzle)

      let dual: Node | undefined
      let dualTip: Node | undefined
      let dualFlame: Node | undefined
      if (id !== 'T00' && id !== 'T01') {
        dual = attachRenderer(this.camera, 'Dual_' + id, mdl.mesh, mdl.mat).node
        dual.setScale(-s, s, s)
        dual.active = false
        dualTip = new Node('DualTip')
        dualTip.parent = dual
        dualTip.setPosition(h.muzzle[0], h.muzzle[1], -h.muzzle[2])
        dualFlame = makeMuzzleFlame(dual, h.muzzle)
      }
      this.toolNodes.set(id, { node, tip, flame, dual, dualTip, dualFlame })
    }

    // 5. Held needle on left side of camera when carried
    const needleMdl = this.models.get('needle')!
    const needleMat = this.tinted('needle', 'held', 248, 250, 255)
    this.heldNeedle = attachRenderer(this.camera, 'HeldNeedle', needleMdl.mesh, needleMat).node
    this.heldNeedle.setScale(1.3 * VIEW_MODEL_SCALE, 1.3 * VIEW_MODEL_SCALE, 1.3 * VIEW_MODEL_SCALE)
    this.heldNeedle.setRotation(poseQuat(new Quat(), [-38, 24, -10]))
    this.heldNeedle.active = false

    // 6. Particle billboard batches
    this.fireBatch = new BillboardBatch(this.world, 'FlameJetsAndSparks', 196, this.fxTextures.get('flame_puff'), false)
    this.smokeBatch = new BillboardBatch(this.world, 'SmokePuffs', 48, this.fxTextures.get('smoke_puff'), true)
    this.chaffBatch = new BillboardBatch(this.world, 'StrawAndDebris', 112, undefined, false)
  }

  tinted(name: PropModelName, tag: string, r: number, g: number, b: number): Material {
    const key = `${name}:${tag}`
    const cached = this.tintedMats.get(key)
    if (cached) return cached
    const base = this.models.get(name)!
    const m = new Material()
    m.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: true, USE_VERTEX_COLOR: true } })
    m.setProperty('mainTexture', base.tex)
    m.setProperty('mainColor', new Color(r, g, b, 255))
    this.tintedMats.set(key, m)
    return m
  }

  private random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 4294967296
  }

  burstHay(x: number, y: number, z: number, nx: number, ny: number, nz: number, fire: boolean, mobile = false) {
    const count = mobile ? (fire ? 3 : 6) : (fire ? 6 : 10)
    const cap = mobile ? 48 : 104
    for (let i = 0; i < count; i++) {
      while (this.chips.length >= cap) this.chips.shift()
      const yaw = this.random() * Math.PI * 2
      const side = this.random() * (fire ? 1.3 : 0.9)
      this.chips.push({
        x: x + nx * 0.08 + (this.random() - 0.5) * 0.14,
        y: y + 0.06,
        z: -z - nz * 0.08 + (this.random() - 0.5) * 0.14,
        vx: nx * 0.7 + Math.cos(yaw) * side,
        vy: 0.9 + this.random() * (fire ? 2.2 : 1.5),
        vz: -nz * 0.7 + Math.sin(yaw) * side,
        age: 0,
        life: 0.30 + this.random() * 0.36,
        spin: this.random() * 14 - 7,
        len: 0.028 + this.random() * 0.036,
        kind: fire ? 'fire' : 'hay',
      })
    }
    if (fire && this.random() < (mobile ? 0.22 : 0.38)) {
      this.puff(x + nx * 0.1, y + 0.12, z + nz * 0.1, mobile ? 0.48 : 0.55, mobile ? 18 : 44)
    }
  }

  sparksAt(x: number, y: number, z: number, count: number, up = 2.4, spread = 2.8) {
    for (let i = 0; i < count; i++) {
      if (this.chips.length >= 104) this.chips.shift()
      this.chips.push({
        x: x + (this.random() - 0.5) * 0.15,
        y,
        z: -z + (this.random() - 0.5) * 0.15,
        vx: (this.random() - 0.5) * spread,
        vy: up * (0.5 + this.random()),
        vz: (this.random() - 0.5) * spread,
        age: 0,
        life: 0.26 + this.random() * 0.38,
        spin: this.random() * 10 - 5,
        len: 0.045 + this.random() * 0.04,
        kind: 'fire',
      })
    }
  }

  debris(x: number, y: number, z: number, count: number, kind: ChipParticle['kind'], speed = 3.2) {
    for (let i = 0; i < count; i++) {
      if (this.chips.length >= 104) this.chips.shift()
      const a = this.random() * Math.PI * 2
      const sp = speed * (0.4 + this.random() * 0.8)
      this.chips.push({
        x: x + (this.random() - 0.5) * 0.25,
        y: y + this.random() * 0.2,
        z: -z + (this.random() - 0.5) * 0.25,
        vx: Math.cos(a) * sp,
        vy: 1.4 + this.random() * speed,
        vz: Math.sin(a) * sp,
        age: 0,
        life: 0.55 + this.random() * 0.5,
        spin: (this.random() - 0.5) * 16,
        len: 0.036 + this.random() * 0.03,
        kind,
      })
    }
  }

  puff(x: number, y: number, z: number, size = 0.7, cap = 44) {
    while (this.smokes.length >= cap) this.smokes.shift()
    this.smokes.push({
      x: x + (this.random() - 0.5) * 0.18,
      y,
      z: -z + (this.random() - 0.5) * 0.18,
      vx: (this.random() - 0.5) * 0.35,
      vy: 0.45 + this.random() * 0.35,
      vz: (this.random() - 0.5) * 0.35,
      age: 0,
      life: 1.0 + this.random() * 0.65,
      s0: size * 0.22,
      s1: size * (0.65 + this.random() * 0.35),
    })
  }

  swing() {
    this.swingAt = this.time
  }

  hideViewModels() {
    for (const slot of this.toolNodes.values()) {
      slot.node.active = false
      if (slot.dual) slot.dual.active = false
    }
    if (this.heldNeedle) this.heldNeedle.active = false
    this.current = ''
  }

  draw(run: GameSession, time: number, firing: boolean, showViewModels = true, mobile = false) {
    const dt = Math.min(0.12, Math.max(0, time - this.time))
    this.time = time

    if (!showViewModels) {
      this.hideViewModels()
      this.fireBatch.hide()
      this.smokeBatch.hide()
      this.chaffBatch.hide()
      return
    }

    const id = run.eco.equipped
    const slot = this.toolNodes.get(id)
    const hold = HOLDS[id]
    if (!slot || !hold) return

    if (id !== this.current) {
      const prev = this.toolNodes.get(this.current)
      if (prev) {
        prev.node.active = false
        if (prev.dual) prev.dual.active = false
      }
      this.equipAt = this.current ? time : time - 1
      this.current = id
      this.swingAt = -1
      this.lastPlayer.set(run.player.x, run.player.y, run.player.z)
      slot.node.active = true
    }

    const toolDef = run.toolDef()
    const wantDual = Boolean(slot.dual && toolDef.dual)
    if (slot.dual) slot.dual.active = wantDual

    const dist = Math.hypot(run.player.x - this.lastPlayer.x, run.player.z - this.lastPlayer.z)
    this.lastPlayer.set(run.player.x, run.player.y, run.player.z)
    if (dist < 1) this.bob += Math.min(0.5, dist * 2.5)

    if (firing && (id === 'T00' || id === 'T01') && (!this.firing || time >= this.nextSwing)) {
      this.swingAt = time
      this.nextSwing = time + (id === 'T00' ? 0.25 : 0.20)
    }
    this.firing = firing

    const s = Math.min(1, Math.max(0, (time - this.swingAt) * 4))
    const push = Math.sin(s * Math.PI) * (1 - 0.3 * s)
    const lift = Math.min(1, (time - this.equipAt) * 5) - 1
    const [bx, by, bz] = hold.position
    const bobY = Math.sin(this.bob) * 0.006
    const shake = firing && hold.jet ? Math.sin(time * 47) * 0.6 : 0

    slot.node.setPosition(
      VIEW_MODEL_SCALE * (bx - push * 0.03),
      VIEW_MODEL_SCALE * (by + bobY + lift * 0.12 - push * 0.02),
      -VIEW_MODEL_SCALE * (bz + push * 0.08),
    )
    slot.node.setRotation(poseQuat(this.orient, hold.rotation, 18 * push + shake))

    if (slot.dual && wantDual) {
      slot.dual.setPosition(
        VIEW_MODEL_SCALE * (-bx + push * 0.03),
        VIEW_MODEL_SCALE * (by - bobY + lift * 0.12 - push * 0.02),
        -VIEW_MODEL_SCALE * (bz + push * 0.08),
      )
      slot.dual.setRotation(poseQuat(this.orient, [hold.rotation[0], -hold.rotation[1], -hold.rotation[2]], 18 * push - shake))
    }

    // Muzzle small flame
    const cont = id !== 'T00' && id !== 'T01'
    const showFlame = (cont && firing) || (id === 'T01' && (s < 0.85 || firing))
    slot.flame.active = showFlame && !hold.jet
    if (slot.flame.active) {
      const k = 1 + Math.sin(time * 38) * 0.14
      slot.flame.setScale(1, k, 1)
    }
    if (slot.dualFlame) slot.dualFlame.active = wantDual && showFlame && !hold.jet

    // Held needle on left side
    if (this.heldNeedle) {
      const carried = run.needle.state === 'picked'
      this.heldNeedle.active = carried
      if (carried) {
        this.heldNeedle.setPosition(
          -0.15 * VIEW_MODEL_SCALE,
          (-0.13 + bobY * 0.65) * VIEW_MODEL_SCALE,
          -0.36 * VIEW_MODEL_SCALE,
        )
      }
    }

    // Flame jets + particles
    this.fireBatch.begin(this.camera)
    this.smokeBatch.begin(this.camera)
    this.chaffBatch.begin(this.camera)

    if (firing && hold.jet) {
      const scaleR = 1 + 0.08 * toolDef.flameLevel
      const [ex, ey, ez] = run.player.eye()
      const [fx, fy, fz] = run.player.forward()
      const farCocos = new Vec3(ex + fx * toolDef.rangeM, ey + fy * toolDef.rangeM, -(ez + fz * toolDef.rangeM))
      const mainTo = run.aim ? new Vec3(run.aim.x, run.aim.y, -run.aim.z) : farCocos
      const from1 = slot.tip.worldPosition
      const mainN = mobile ? 10 : 18
      const subN = mobile ? 8 : 14
      const puffScale = mobile ? 1.14 : 1.0
      this.emitJet(from1, mainTo, hold.jet.r * scaleR, hold.jet, time, 0, mainN, puffScale)

      if (wantDual && slot.dualTip) {
        const from2 = slot.dualTip.worldPosition
        const to2 = run.aim2
          ? new Vec3(run.aim2.x, run.aim2.y, -run.aim2.z)
          : new Vec3(mainTo.x + (from2.x - from1.x), mainTo.y + (from2.y - from1.y), mainTo.z + (from2.z - from1.z))
        this.emitJet(from2, to2, hold.jet.r * scaleR, hold.jet, time + 1.7, 2.3, subN, puffScale)
      }

      for (let sIdx = 0; sIdx < run.sideAims.length; sIdx++) {
        const sa = run.sideAims[sIdx]
        this.emitJet(from1, new Vec3(sa.x, sa.y, -sa.z), hold.jet.r * 0.58, hold.jet, time + sIdx * 0.9, sIdx + 1, subN, puffScale)
      }
    }

    // Chips & sparks
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i]
      c.age += dt
      if (c.age >= c.life) { this.chips.splice(i, 1); continue }
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt
      c.vy -= (c.kind === 'fire' ? 3.2 : 6.8) * dt
      const fade = 1 - c.age / c.life
      if (c.kind === 'fire') {
        this.fireBatch.quad(c.x, c.y, c.z, c.len * 0.36, c.len * 0.9, c.spin, 1, 0.45 + fade * 0.45, 0.14, fade)
      } else {
        let cr = 0.88, cg = 0.76, cb = 0.45
        if (c.kind === 'wood') { cr = 0.82; cg = 0.52; cb = 0.24 }
        else if (c.kind === 'feather') { cr = 0.98; cg = 0.88; cb = 0.35 }
        else if (c.kind === 'metal') { cr = 0.72; cg = 0.74; cb = 0.78 }
        else if (c.kind === 'red') { cr = 0.95; cg = 0.24; cb = 0.14 }
        this.chaffBatch.quad(c.x, c.y, c.z, c.kind === 'hay' ? 0.0045 : 0.016, c.len, c.spin * (1 + c.age), cr, cg, cb, fade)
      }
    }

    // Smoke puffs
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const sm = this.smokes[i]
      sm.age += dt
      if (sm.age >= sm.life) { this.smokes.splice(i, 1); continue }
      sm.x += sm.vx * dt; sm.y += sm.vy * dt; sm.z += sm.vz * dt
      const t = sm.age / sm.life
      const sz = sm.s0 + (sm.s1 - sm.s0) * Math.sqrt(t)
      const alpha = 0.34 * Math.min(1, t * 5) * Math.pow(1 - t, 1.2)
      this.smokeBatch.quad(sm.x, sm.y, sm.z, sz, sz, sm.age * 0.8, 0.82, 0.80, 0.76, alpha)
    }

    this.fireBatch.end()
    this.smokeBatch.end()
    this.chaffBatch.end()
  }

  private emitJet(
    from: Readonly<Vec3>,
    to: Readonly<Vec3>,
    r: number,
    jet: NonNullable<HoldDef['jet']>,
    t: number,
    seed: number,
    jetCount = 18,
    puffScale = 1.0,
  ) {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z
    const dist = Math.hypot(dx, dy, dz) || 1
    const maxLen = jet.len * (r / jet.r)
    const extent = Math.min(1, maxLen / dist)
    const sx = dx * extent, sy = dy * extent, sz = dz * extent
    const [c0, c1, c2] = jet.core
    const [o0, o1, o2] = jet.outer
    const JET_N = jetCount
    for (let i = 0; i < JET_N; i++) {
      const u = ((i + 0.5) / JET_N + t * 2.1 + seed * 0.17) % 1
      const w = 0.5 + 0.5 * Math.sin(t * 35 + i * 2.3 + seed)
      const jit = r * 0.22 * u
      const px = from.x + sx * u + Math.sin(i * 7.1 + t * 13) * jit
      const py = from.y + sy * u + Math.cos(i * 5.3 + t * 11) * jit + u * u * 0.12
      const pz = from.z + sz * u + Math.sin(i * 3.7 + t * 17) * jit
      const size = (0.022 + r * (0.12 + 0.88 * u)) * (0.86 + 0.28 * w) * puffScale
      let cr: number, cg: number, cb: number
      if (u < 0.25) {
        const k = u / 0.25
        cr = c0 + (o0 - c0) * k; cg = c1 + (o1 - c1) * k; cb = c2 + (o2 - c2) * k
      } else {
        const k = (u - 0.25) / 0.75
        cr = o0 * (1 - 0.35 * k); cg = o1 * (1 - 0.70 * k); cb = o2 * (1 - 0.88 * k)
      }
      const fade = u > 0.84 ? (1 - u) / 0.16 : 1
      const a = (0.34 - 0.15 * u) * fade
      this.fireBatch.quad(px, py, pz, size, size * 1.05, (i * 0.8 + t * 2.1) % 6.28, cr, cg, cb, a)
    }
  }

  reset() {
    this.hideViewModels()
    this.swingAt = -1
    this.firing = false
    this.nextSwing = this.bob = 0
    this.chips.length = 0
    this.smokes.length = 0
    this.fireBatch?.hide()
    this.smokeBatch?.hide()
    this.chaffBatch?.hide()
  }

  dispose() {
    this.reset()
    this.fireBatch?.dispose()
    this.smokeBatch?.dispose()
    this.chaffBatch?.dispose()
    for (const slot of this.toolNodes.values()) {
      slot.node.destroy()
      slot.dual?.destroy()
    }
    this.heldNeedle?.destroy()
    for (const m of this.tintedMats.values()) m.destroy()
    for (const item of this.models.values()) {
      item.mesh.destroy()
      item.mat.destroy()
      item.tex.destroy()
    }
    for (const tex of this.fxTextures.values()) tex.destroy()
    for (const item of [...this.extraMeshes, ...this.extraMats]) item.destroy()
  }
}
