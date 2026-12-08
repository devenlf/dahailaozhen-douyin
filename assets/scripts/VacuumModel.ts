// 飓风吸草器（T06）手持模型 + 负压旋风特效：1:1 移植自 TapTap 原版
//   模型：game/scripts/app/ToolModels.lua 的 BUILD.vacuum（重型工业涡轮飓风吸草机，1.1 视觉重做）
//   特效：game/scripts/app/PlayerView.lua 的 makeVortexFx / setVortexFx（24 风丝 + 26 干草秆 + 3 负压气环）
// 坐标约定：Lua（Urho，左手，+Z 朝前）→ Cocos（右手，-Z 朝前）：位置 z 取反，欧拉角用 poseQuat（俯仰/偏航取反）。
// 233 版用 unlit + 顶点色，PBR 材质在这里按固定光照烘成顶点色；静态零件合成一个网格，旋转件各一个网格。
import { Layers, Material, Mesh, MeshRenderer, Node, Quat, Vec3, primitives, utils } from 'cc'

type V3 = [number, number, number]

interface Geo { positions: number[]; normals: number[]; indices: number[] }

interface VMat { c: V3; metal: number; rough: number; e?: V3 }

const DEG = Math.PI / 180

function luaQuat(out: Quat, [pitch, yaw, roll]: V3) {
  Quat.identity(out)
  Quat.rotateY(out, out, -yaw * DEG)
  Quat.rotateX(out, out, -pitch * DEG)
  return Quat.rotateZ(out, out, roll * DEG)
}

// Cocos 圆环在 XZ 平面（轴 +Y），Urho 的 TorusGeometry 在 XY 平面（轴 +Z）：绕 X 转 90°
function torusXY(g: { positions: number[]; normals: number[]; indices: number[] }): Geo {
  const p = g.positions.slice(), n = g.normals.slice()
  for (let i = 0; i < p.length; i += 3) {
    const y = p[i + 1], z = p[i + 2]
    p[i + 1] = -z; p[i + 2] = y
    const ny = n[i + 1], nz = n[i + 2]
    n[i + 1] = -nz; n[i + 2] = ny
  }
  return { positions: p, normals: n, indices: g.indices.slice() }
}

let geoCache: Record<'box' | 'cyl' | 'sphere' | 'torus' | 'thinTorus', Geo> | null = null
function geos() {
  if (geoCache) return geoCache
  const plain = (g: { positions: number[]; normals?: number[]; indices?: number[] }): Geo =>
    ({ positions: g.positions, normals: g.normals || [], indices: g.indices || [] })
  geoCache = {
    box: plain(primitives.box({ width: 1, height: 1, length: 1 })),
    cyl: plain(primitives.cylinder(0.5, 0.5, 1, { radialSegments: 14 })),   // 直径 1：scale.x 即直径，轴 +Y
    sphere: plain(primitives.sphere(1, { segments: 16 })),
    torus: torusXY(primitives.torus(1, 0.22, { radialSegments: 10, tubularSegments: 20 })),
    thinTorus: torusXY(primitives.torus(1, 0.036, { radialSegments: 10, tubularSegments: 40 })),
  }
  return geoCache
}

const clamp1 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

// 固定光照烘焙：和 Props.ts 里道具模型的打光方向一致（主光左上前方）
function shade(m: VMat, nx: number, ny: number, nz: number): V3 {
  const key = Math.max(0, ny * 0.78 - nx * 0.44 + nz * 0.42)
  if (m.e) {
    const k = 0.88 + 0.12 * key
    return [clamp1((m.c[0] * 0.55 + m.e[0] * 0.45) * k), clamp1((m.c[1] * 0.55 + m.e[1] * 0.45) * k), clamp1((m.c[2] * 0.55 + m.e[2] * 0.45) * k)]
  }
  const fill = Math.max(0, -nx * 0.5 + nz * 0.6)
  const spec = Math.pow(Math.max(0, ny * 0.62 - nx * 0.36 + nz * 0.70), 14) * m.metal * (1 - m.rough) * 0.9
  const base = 0.48 + 0.62 * key + 0.14 * fill
  return [clamp1(m.c[0] * base + spec), clamp1(m.c[1] * base + spec), clamp1(m.c[2] * base + spec)]
}

class MeshAccum {
  readonly positions: number[] = []
  readonly colors: number[] = []
  readonly indices: number[] = []
  private readonly q = new Quat()
  private readonly v = new Vec3()

  constructor(private readonly lightRot: Quat) {}

  // pos/rot/scale 都按 Lua 原值填写
  part(geo: Geo, m: VMat, pos: V3, scale: V3, rot?: V3) {
    const q = rot ? luaQuat(this.q, rot) : Quat.identity(this.q)
    const base = this.positions.length / 3
    const [sx, sy, sz] = scale
    const p = geo.positions, n = geo.normals
    for (let i = 0; i < p.length; i += 3) {
      Vec3.transformQuat(this.v, this.v.set(p[i] * sx, p[i + 1] * sy, p[i + 2] * sz), q)
      this.positions.push(this.v.x + pos[0], this.v.y + pos[1], this.v.z - pos[2])
      this.v.set(n[i] / sx, n[i + 1] / sy, n[i + 2] / sz).normalize()
      Vec3.transformQuat(this.v, this.v, q)
      Vec3.transformQuat(this.v, this.v, this.lightRot)
      const [r, g, b] = shade(m, this.v.x, this.v.y, this.v.z)
      this.colors.push(r, g, b, 1)
    }
    for (const k of geo.indices) this.indices.push(base + k)
  }

  mesh(): Mesh {
    return utils.MeshUtils.createMesh(
      { positions: this.positions, colors: this.colors, indices: this.indices },
      undefined,
      { calculateBounds: true },
    )
  }
}

export interface VacuumMeshes { body: Mesh; rotor: Mesh; midRotor: Mesh; coreRing: Mesh }

export interface VacuumRig { rotor: Node; midRotor: Node; coreRing: Node }

// lightRot：手持姿态旋转（和其他道具一样，让烘焙光照在第一人称视角下朝向正确）
export function buildVacuumMeshes(lightRot: Quat): VacuumMeshes {
  const G = geos()
  const gunmetal: VMat = { c: [0.14, 0.17, 0.21], metal: 0.80, rough: 0.32 }
  const titanium: VMat = { c: [0.66, 0.72, 0.78], metal: 0.85, rough: 0.28 }
  const teal: VMat = { c: [0.06, 0.44, 0.58], metal: 0.48, rough: 0.34 }
  const brass: VMat = { c: [0.82, 0.62, 0.20], metal: 0.88, rough: 0.26 }
  const hazard: VMat = { c: [0.94, 0.68, 0.10], metal: 0.20, rough: 0.42 }
  const dark: VMat = { c: [0.04, 0.05, 0.07], metal: 0.35, rough: 0.62 }
  const cyanCore: VMat = { c: [0.32, 0.95, 1.0], metal: 0.25, rough: 0.18, e: [0.28, 1.15, 1.55] }
  const amberGlow: VMat = { c: [1.0, 0.72, 0.22], metal: 0.2, rough: 0.3, e: [0.95, 0.52, 0.08] }
  const Z: V3 = [90, 0, 0]   // 圆柱轴（本地 +Y）转到 +Z

  const body = new MeshAccum(lightRot)
  // 1. 重型主涡轮机匣与顶底装甲
  body.part(G.box, gunmetal, [0, 0.0, 0.12], [0.165, 0.155, 0.34])
  body.part(G.cyl, teal, [0, 0.008, 0.14], [0.185, 0.28, 0.185], Z)
  body.part(G.cyl, titanium, [0, 0.008, -0.01], [0.175, 0.05, 0.175], Z)
  body.part(G.cyl, dark, [0, 0.008, -0.04], [0.135, 0.03, 0.135], Z)
  // 顶部工业提手横梁 + 压力表
  body.part(G.box, gunmetal, [0, 0.118, 0.06], [0.032, 0.022, 0.22])
  body.part(G.box, titanium, [0, 0.095, -0.03], [0.034, 0.052, 0.026])
  body.part(G.box, titanium, [0, 0.095, 0.16], [0.034, 0.052, 0.026])
  body.part(G.cyl, brass, [-0.048, 0.095, 0.08], [0.042, 0.024, 0.042], [0, 0, 22])
  body.part(G.sphere, cyanCore, [-0.052, 0.106, 0.08], [0.015, 0.015, 0.015])
  // 机匣顶部警示黄黑散热条
  for (let i = 0; i <= 2; i++) body.part(G.box, hazard, [0, 0.082, 0.01 + i * 0.075], [0.115, 0.008, 0.024])

  // 2. 两侧外置双旋风增压筒（黄铜箍环 + 发光负压窗）
  for (const sx of [-0.118, 0.118]) {
    body.part(G.cyl, gunmetal, [sx, -0.042, 0.13], [0.082, 0.29, 0.082], Z)
    body.part(G.cyl, teal, [sx, -0.042, 0.13], [0.086, 0.15, 0.086], Z)
    body.part(G.cyl, brass, [sx, -0.042, -0.005], [0.088, 0.026, 0.088], Z)
    body.part(G.cyl, brass, [sx, -0.042, 0.265], [0.088, 0.026, 0.088], Z)
    body.part(G.box, cyanCore, [sx * 1.32, -0.042, 0.13], [0.012, 0.020, 0.14])
  }

  // 3. 中段可见气旋加速舱 + 4 根外骨骼护栏撑杆
  body.part(G.cyl, dark, [0, 0.01, 0.35], [0.068, 0.16, 0.068], Z)
  body.part(G.cyl, titanium, [0, 0.01, 0.285], [0.168, 0.032, 0.168], Z)
  for (let k = 0; k <= 3; k++) {
    const r = (k * 90 + 45) * DEG
    body.part(G.box, gunmetal, [Math.cos(r) * 0.095, 0.01 + Math.sin(r) * 0.095, 0.355], [0.012, 0.012, 0.15])
  }
  const midRotor = new MeshAccum(lightRot)
  for (let k = 0; k <= 3; k++) {
    const ang = k * 90, r = ang * DEG
    midRotor.part(G.box, cyanCore, [Math.cos(r) * 0.056, Math.sin(r) * 0.056, 0], [0.066, 0.014, 0.095], [0, 22, ang])
  }
  const coreRing = new MeshAccum(lightRot)
  coreRing.part(G.thinTorus, cyanCore, [0, 0, -0.042], [0.094, 0.094, 0.18])
  coreRing.part(G.thinTorus, cyanCore, [0, 0, 0.0], [0.098, 0.098, 0.16])
  coreRing.part(G.thinTorus, cyanCore, [0, 0, 0.042], [0.094, 0.094, 0.18])

  // 4. 超大号多级渐扩涡轮集风罩（3 级扩口环 + 6 导流翼 + 发光口环）
  body.part(G.cyl, gunmetal, [0, 0.01, 0.445], [0.175, 0.075, 0.175], Z)
  body.part(G.torus, titanium, [0, 0.01, 0.48], [0.105, 0.105, 0.072])
  body.part(G.torus, teal, [0, 0.01, 0.545], [0.136, 0.136, 0.082])
  body.part(G.torus, brass, [0, 0.01, 0.605], [0.162, 0.162, 0.065])
  body.part(G.thinTorus, cyanCore, [0, 0.01, 0.635], [0.174, 0.174, 0.22])
  body.part(G.thinTorus, amberGlow, [0, 0.01, 0.585], [0.150, 0.150, 0.16])
  body.part(G.cyl, dark, [0, 0.01, 0.51], [0.185, 0.13, 0.185], Z)   // 深色进气风道内壁
  for (let k = 0; k <= 5; k++) {
    const ang = k * 60, r = ang * DEG
    body.part(G.box, titanium, [Math.cos(r) * 0.132, 0.01 + Math.sin(r) * 0.132, 0.525], [0.016, 0.042, 0.18], [0, 0, ang + 90])
  }

  // 5. 高速旋转 6 叶涡轮风扇（挂在进风口中央）
  const rotor = new MeshAccum(lightRot)
  rotor.part(G.sphere, cyanCore, [0, 0, 0.015], [0.038, 0.038, 0.048])
  rotor.part(G.cyl, brass, [0, 0, 0], [0.056, 0.034, 0.056], Z)
  for (let k = 0; k <= 5; k++) {
    const ang = k * 60, r = ang * DEG
    rotor.part(G.box, titanium, [Math.cos(r) * 0.082, Math.sin(r) * 0.082, 0], [0.092, 0.022, 0.008], [26, 0, ang])
  }

  // 6. 握把与前护手
  body.part(G.box, dark, [0, -0.105, -0.01], [0.042, 0.125, 0.048], [-16, 0, 0])
  body.part(G.box, gunmetal, [0, -0.095, 0.29], [0.046, 0.085, 0.042], [12, 0, 0])

  return { body: body.mesh(), rotor: rotor.mesh(), midRotor: midRotor.mesh(), coreRing: coreRing.mesh() }
}

function attach(parent: Node, name: string, mesh: Mesh, mat: Material) {
  const node = new Node(name)
  node.layer = Layers.Enum.DEFAULT
  node.parent = parent
  const r = node.addComponent(MeshRenderer)
  r.mesh = mesh
  r.setSharedMaterial(mat, 0)
  return node
}

export function mountVacuum(root: Node, meshes: VacuumMeshes, mat: Material): VacuumRig {
  attach(root, 'VacuumBody', meshes.body, mat)
  const rotor = attach(root, 'TurbineRotor', meshes.rotor, mat)
  rotor.setPosition(0, 0.01, -0.585)
  const midRotor = attach(root, 'MidTurbineRotor', meshes.midRotor, mat)
  midRotor.setPosition(0, 0.01, -0.355)
  const coreRing = attach(root, 'CoreRing', meshes.coreRing, mat)
  coreRing.setPosition(0, 0.01, -0.355)
  return { rotor, midRotor, coreRing }
}

// 涡轮叶轮旋转（前叶轮 + 中段气旋叶轮反转 + 能量芯环脉动）；angle 由调用方累加：开火 1950°/s，待机 220°/s
export function animateVacuum(rig: VacuumRig, angle: number, time: number, firing: boolean) {
  rig.rotor.setRotationFromEuler(0, 0, angle)
  rig.midRotor.setRotationFromEuler(0, 0, -angle * 1.15)
  const p = firing ? 1 + 0.06 * Math.sin(time * 28) : 1 + 0.02 * Math.sin(time * 6)
  rig.coreRing.setScale(p, p, 1)
}

// ------------------------------------------------------------------ 负压旋风特效
const WIND_N = 24
const STRAW_N = 26
const RING_N = 3

class InstanceBatch {
  private readonly pos: Float32Array
  private readonly uv: Float32Array
  private readonly col: Float32Array
  private readonly idx: Uint16Array
  private readonly mesh: Mesh
  readonly node: Node
  private vc = 0
  private ic = 0
  private readonly v = new Vec3()

  constructor(parent: Node, name: string, private readonly maxV: number, private readonly maxI: number, private readonly mat: Material) {
    this.pos = new Float32Array(maxV * 3)
    this.uv = new Float32Array(maxV * 2)
    this.col = new Float32Array(maxV * 4)
    this.idx = new Uint16Array(maxI)
    this.mesh = utils.MeshUtils.createDynamicMesh(
      0,
      { positions: this.pos, uvs: this.uv, colors: this.col, indices16: this.idx, minPos: new Vec3(-120, -24, -120), maxPos: new Vec3(120, 64, 120) },
      undefined,
      { maxSubMeshes: 1, maxSubMeshVertices: maxV, maxSubMeshIndices: maxI },
    )
    this.node = attach(parent, name, this.mesh, mat)
    this.node.active = false
  }

  begin() { this.vc = 0; this.ic = 0 }

  // litStraw：按世界法线朝上程度给干草秆打一点明暗
  push(geo: Geo, q: Quat, px: number, py: number, pz: number, sx: number, sy: number, sz: number, r: number, g: number, b: number, litStraw = false) {
    const p = geo.positions, n = geo.normals
    const nv = p.length / 3
    if (this.vc + nv > this.maxV || this.ic + geo.indices.length > this.maxI) return
    const base = this.vc
    for (let i = 0; i < p.length; i += 3) {
      Vec3.transformQuat(this.v, this.v.set(p[i] * sx, p[i + 1] * sy, p[i + 2] * sz), q)
      const o = this.vc * 3
      this.pos[o] = this.v.x + px; this.pos[o + 1] = this.v.y + py; this.pos[o + 2] = this.v.z + pz
      let k = 1
      if (litStraw) {
        Vec3.transformQuat(this.v, this.v.set(n[i], n[i + 1], n[i + 2]), q)
        k = 0.62 + 0.38 * Math.max(0, this.v.y) + 0.12 * Math.max(0, -this.v.x)
      }
      const c = this.vc * 4
      this.col[c] = clamp1(r * k); this.col[c + 1] = clamp1(g * k); this.col[c + 2] = clamp1(b * k); this.col[c + 3] = 1
      this.vc++
    }
    for (const k of geo.indices) this.idx[this.ic++] = base + k
  }

  end() {
    this.node.active = this.ic > 0
    if (!this.ic) return
    this.mesh.updateSubMesh(0, {
      positions: this.pos.subarray(0, this.vc * 3),
      uvs: this.uv.subarray(0, this.vc * 2),
      colors: this.col.subarray(0, this.vc * 4),
      indices16: this.idx.subarray(0, this.ic),
    })
  }

  hide() { this.node.active = false }

  dispose() {
    this.node.destroy()
    this.mesh.destroy()
    this.mat.destroy()
  }
}

interface Basis { fx: number; fy: number; fz: number; rx: number; ry: number; rz: number; ux: number; uy: number; uz: number; len: number; ox: number; oy: number; oz: number }

function vortexBasis(out: Basis, from: Readonly<Vec3>, to: Readonly<Vec3>, maxLen: number): boolean {
  const sx = to.x - from.x, sy = to.y - from.y, sz = to.z - from.z
  let len = Math.hypot(sx, sy, sz)
  if (len < 0.05) return false
  const fx = sx / len, fy = sy / len, fz = sz / len
  if (len > maxLen) len = maxLen
  // right = refUp × fwd
  const [ax, ay, az] = Math.abs(fy) > 0.92 ? [1, 0, 0] : [0, 1, 0]
  let rx = ay * fz - az * fy, ry = az * fx - ax * fz, rz = ax * fy - ay * fx
  const rl = Math.hypot(rx, ry, rz)
  if (rl < 0.001) { rx = 1; ry = 0; rz = 0 } else { rx /= rl; ry /= rl; rz /= rl }
  // up = fwd × right
  out.ux = fy * rz - fz * ry; out.uy = fz * rx - fx * rz; out.uz = fx * ry - fy * rx
  out.fx = fx; out.fy = fy; out.fz = fz
  out.rx = rx; out.ry = ry; out.rz = rz
  out.len = len
  out.ox = from.x; out.oy = from.y; out.oz = from.z
  return true
}

export class VortexFx {
  private readonly glow: InstanceBatch
  private readonly straw: InstanceBatch
  private readonly windGeo: Geo
  private readonly strawGeo: Geo
  private readonly ringGeo: Geo
  private readonly b1: Basis = { fx: 0, fy: 0, fz: 1, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, len: 1, ox: 0, oy: 0, oz: 0 }
  private readonly b2: Basis = { ...this.b1 }
  private readonly q = new Quat()
  private readonly dir = new Vec3()
  private readonly winds = Array.from({ length: WIND_N }, (_, k) => {
    const i = k + 1
    return { lane: (i - 1) % 3, phase: (i - 1) / WIND_N, radMul: 0.85 + 0.30 * (((i * 37) % 10) / 10) }
  })
  private readonly straws = Array.from({ length: STRAW_N }, (_, k) => {
    const i = k + 1
    return {
      phase: (i - 1) / STRAW_N, angOff: i * 2.39996, radMul: 0.75 + 0.55 * (((i * 53) % 10) / 10),
      spinX: 420 + (i % 5) * 95, spinY: 340 + (i % 7) * 70, spinZ: 280 + (i % 4) * 85,
    }
  })

  constructor(parent: Node) {
    const plain = (g: { positions: number[]; normals?: number[]; indices?: number[] }): Geo =>
      ({ positions: g.positions, normals: g.normals || [], indices: g.indices || [] })
    this.windGeo = plain(primitives.box({ width: 0.0055, height: 0.0055, length: 0.24 }))
    this.strawGeo = plain(primitives.box({ width: 0.015, height: 0.007, length: 0.23 }))
    this.ringGeo = torusXY(primitives.torus(1, 0.015, { radialSegments: 8, tubularSegments: 40 }))
    const glowMat = new Material()
    glowMat.initialize({ effectName: 'builtin-unlit', technique: 2, defines: { USE_VERTEX_COLOR: true } })
    const strawMat = new Material()
    strawMat.initialize({ effectName: 'builtin-unlit', defines: { USE_VERTEX_COLOR: true } })
    const wv = this.windGeo.positions.length / 3, wi = this.windGeo.indices.length
    const rv = this.ringGeo.positions.length / 3, ri = this.ringGeo.indices.length
    this.glow = new InstanceBatch(parent, 'VortexWindRings', WIND_N * wv + RING_N * rv, WIND_N * wi + RING_N * ri, glowMat)
    const sv = this.strawGeo.positions.length / 3, si = this.strawGeo.indices.length
    this.straw = new InstanceBatch(parent, 'VortexStraws', STRAW_N * sv, STRAW_N * si, strawMat)
  }

  hide() {
    this.glow.hide()
    this.straw.hide()
  }

  // from/to：世界坐标（Cocos）；r：喷流半径（含火焰等级加成）；from2/to2：双持第二把
  update(from: Readonly<Vec3>, to: Readonly<Vec3>, r: number, t: number, from2?: Readonly<Vec3> | null, to2?: Readonly<Vec3> | null) {
    if (!vortexBasis(this.b1, from, to, 3.4)) { this.hide(); return }
    const has2 = Boolean(from2 && to2 && vortexBasis(this.b2, from2, to2, 3.4))
    const pi2 = Math.PI * 2
    const q = this.q, dir = this.dir
    this.glow.begin()
    this.straw.begin()

    // 24 条螺旋风丝：沿螺旋轨迹从远处旋入喷口，方向对齐轨迹切线
    for (let k = 0; k < WIND_N; k++) {
      const w = this.winds[k]
      const b = has2 && (k + 1) % 2 === 0 ? this.b2 : this.b1
      const u = 1.0 - ((w.phase + t * 2.55) % 1.0)
      const uNext = Math.max(0.0, u - 0.075)
      const radNow = (0.032 + r * 1.28 * Math.pow(u, 1.38)) * w.radMul
      const radNext = (0.032 + r * 1.28 * Math.pow(uNext, 1.38)) * w.radMul
      const angNow = w.lane * (pi2 / 3) + u * 4.4 - t * 13.5
      const angNext = w.lane * (pi2 / 3) + uNext * 4.4 - t * 13.5
      const cn = Math.cos(angNow) * radNow, sn = Math.sin(angNow) * radNow
      const cx = Math.cos(angNext) * radNext, sx = Math.sin(angNext) * radNext
      const p0x = b.ox + b.fx * b.len * u + b.rx * cn + b.ux * sn
      const p0y = b.oy + b.fy * b.len * u + b.ry * cn + b.uy * sn
      const p0z = b.oz + b.fz * b.len * u + b.rz * cn + b.uz * sn
      const p1x = b.ox + b.fx * b.len * uNext + b.rx * cx + b.ux * sx
      const p1y = b.oy + b.fy * b.len * uNext + b.ry * cx + b.uy * sx
      const p1z = b.oz + b.fz * b.len * uNext + b.rz * cx + b.uz * sx
      dir.set(p1x - p0x, p1y - p0y, p1z - p0z)
      if (dir.length() > 0.001) Quat.rotationTo(q, Vec3.UNIT_Z, dir.normalize())
      else Quat.identity(q)
      const env = Math.sin(u * Math.PI)
      const thick = 0.45 + 0.75 * Math.sqrt(env)
      const stretch = 0.55 + 0.85 * env
      const odd = (k + 1) % 2 === 1
      this.glow.push(this.windGeo, q, p0x, p0y, p0z, thick, thick, stretch, odd ? 0.10 : 0.28, odd ? 0.56 : 0.78, odd ? 0.92 : 1.0)
    }

    // 26 根翻滚的金黄干草秆被吸进炮口
    for (let k = 0; k < STRAW_N; k++) {
      const s = this.straws[k]
      const i = k + 1
      const b = has2 && i % 2 === 0 ? this.b2 : this.b1
      const u = 1.0 - ((s.phase + t * 2.05) % 1.0)
      const rad = (0.042 + r * 1.95 * Math.pow(u, 1.22)) * s.radMul
      const ang = s.angOff + u * 6.8 - t * 11.5
      const c = Math.cos(ang) * rad, sn = Math.sin(ang) * rad
      Quat.fromEuler(q, (t * s.spinX + i * 73) % 360, (t * s.spinY + i * 41) % 360, (t * s.spinZ + i * 29) % 360)
      const sc = Math.min(1.0, u * 4.5) * Math.min(1.0, (1.0 - u) * 5.0)
      if (sc <= 0.001) continue
      const gold = i % 2 === 1
      this.straw.push(
        this.strawGeo, q,
        b.ox + b.fx * b.len * u + b.rx * c + b.ux * sn,
        b.oy + b.fy * b.len * u + b.ry * c + b.uy * sn,
        b.oz + b.fz * b.len * u + b.rz * c + b.uz * sn,
        sc, sc, sc * (0.85 + 0.35 * (i % 3)),
        gold ? 1.0 : 0.85, gold ? 0.80 : 0.62, gold ? 0.27 : 0.20,
        true,
      )
    }

    // 3 道紧贴风口的收缩负压气环
    for (let k = 0; k < RING_N; k++) {
      const i = k + 1
      const b = has2 && i === 2 ? this.b2 : this.b1
      const u = 1.0 - (((i - 1) / RING_N + t * 2.8) % 1.0)
      const dist = 0.04 + u * Math.min(0.56, this.b1.len * 0.30)
      const rr = 0.072 + u * (r * 0.58)
      const env = Math.sin(u * Math.PI)
      Quat.rotationTo(q, Vec3.UNIT_Z, dir.set(b.fx, b.fy, b.fz))
      this.glow.push(this.ringGeo, q, b.ox + b.fx * dist, b.oy + b.fy * dist, b.oz + b.fz * dist, rr, rr, 0.04 + 0.10 * env, 0.09, 0.44, 0.76)
    }

    this.glow.end()
    this.straw.end()
  }

  dispose() {
    this.glow.dispose()
    this.straw.dispose()
  }
}
