import {
  BufferAsset, Color, ImageAsset, Layers, Material, Mesh, MeshRenderer, Node, Quat,
  resources, Texture2D, utils, Vec3, primitives,
} from 'cc'
import { VIEW_MODEL_SCALE, type Point3 } from './game/config'
import { ROGUE_WEAPON_BY_ID } from './game/rogue_cards'
import type { GameSession } from './game/session'
import { animateVacuum, buildVacuumMeshes, mountVacuum, VortexFx, type VacuumRig } from './VacuumModel'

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
  // reverse：反向喷流（飓风吸草器的气流从远处旋入喷口）
  jet?: { r: number; len: number; core: Point3; outer: Point3; reverse?: boolean }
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
  T05_MECHA: {
    name: 'incinerator', position: [0.225, -0.122, 0.42], rotation: [-2, -19, 4], muzzle: [0.075, -0.080, 0.53], scale: 0.36,
    jet: { r: 0.34, len: 3.55, core: [0.52, 0.80, 1.0], outer: [0.04, 0.44, 1.0] },
  },
  // 飓风吸草器：程序化重型涡轮模型（VacuumModel.ts，移植自 TapTap ToolModels.lua BUILD.vacuum），持握/喷口/反向喷流与原版 PlayerView.lua 一致
  T06: {
    name: 'fan_nozzle', position: [0.24, -0.155, 0.39], rotation: [-4, -9, 2], muzzle: [0, 0.01, 0.65], scale: 0.66,
    jet: { r: 0.26, len: 3.2, reverse: true, core: [0.38, 0.95, 1.0], outer: [0.16, 0.68, 0.95] },
  },
  RW_ANIMAL: {
    name: 'fan_nozzle', position: [0.22, -0.14, 0.36], rotation: [-4, -18, 0], muzzle: [0, 0.02, 0.35], scale: 0.62,
  },
  RW_THUNDER: {
    name: 'blowtorch', position: [0.22, -0.17, 0.36], rotation: [22, -16, 10], muzzle: [0, 0.31, 0.0], scale: 0.80,
  },
  RW_LASER: {
    name: 'flamethrower', position: [0.20, -0.11, 0.36], rotation: [-3, -8, 0], muzzle: [-0.019, 0.011, 0.51], scale: 0.40,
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

function extractImagePixels(baseTex: Texture2D): {
  data?: Uint8ClampedArray
  w: number
  h: number
} {
  if (typeof document === 'undefined') return { w: 0, h: 0 }
  const imgAsset = baseTex.image
  const rawImg = imgAsset ? (imgAsset.data as CanvasImageSource | null) : null
  if (!rawImg) return { w: 0, h: 0 }
  const w = imgAsset.width || 256
  const h = imgAsset.height || 256
  try {
    const srcCanvas = document.createElement('canvas')
    srcCanvas.width = w
    srcCanvas.height = h
    const srcCtx = srcCanvas.getContext('2d')
    if (!srcCtx) return { w: 0, h: 0 }
    srcCtx.drawImage(rawImg, 0, 0, w, h)
    return { data: srcCtx.getImageData(0, 0, w, h).data, w, h }
  } catch {
    return { w: 0, h: 0 }
  }
}

const enum OverloadMatKind {
  DARK_METAL = 0,
  WHITE_BODY = 1,
  CYAN_CANISTER = 2,
  SILVER_CAP = 3,
  GAUGE_DIAL = 4,
}

function unpackOverloadIncinerator(
  buffer: ArrayBuffer,
  lightRot: Quat,
  rawPixels?: Uint8ClampedArray,
  imgW = 0,
  imgH = 0,
) {
  const view = new DataView(buffer)
  const vc = view.getUint32(0, true), ic = view.getUint32(4, true)
  const header = 32, stride = 12
  const positions: number[] = [], uvs: number[] = [], colors: number[] = [], indices: number[] = []
  const rawNrmX = new Float32Array(vc)
  const litNrm = new Float32Array(vc * 3)
  const normal = new Vec3()

  for (let i = 0; i < vc; i++) {
    const at = header + i * stride
    for (let a = 0; a < 3; a++) {
      const lo = view.getFloat32(8 + 4 * a, true), hi = view.getFloat32(20 + 4 * a, true)
      const value = lo + ((hi - lo) * view.getUint16(at + a * 2, true)) / 65535
      positions.push(a === 2 ? -value : value)
    }
    normal.set(view.getInt8(at + 6), view.getInt8(at + 7), -view.getInt8(at + 8)).normalize()
    rawNrmX[i] = normal.x
    Vec3.transformQuat(normal, normal, lightRot)
    litNrm[i * 3] = normal.x
    litNrm[i * 3 + 1] = normal.y
    litNrm[i * 3 + 2] = normal.z
    const coords = view.getUint16(at + 9, true) | (view.getUint8(at + 11) << 16)
    uvs.push((coords & 4095) / 4095, (coords >>> 12) / 4095)
  }

  const indexBase = header + vc * stride
  for (let i = 0; i < ic; i++) indices.push(view.getUint16(indexBase + i * 2, true))
  const triCount = (ic / 3) | 0

  // 1. 3D position-welded components (separates handle, grip, hoses, clamps, gauge from main body)
  const posParent = new Int32Array(vc)
  const vParent = new Int32Array(vc)
  for (let i = 0; i < vc; i++) { posParent[i] = i; vParent[i] = i }
  const pFind = (x: number): number => {
    while (posParent[x] !== x) { posParent[x] = posParent[posParent[x]]; x = posParent[x] }
    return x
  }
  const pUnion = (a: number, b: number) => { a = pFind(a); b = pFind(b); if (a !== b) posParent[a] = b }
  const vFind = (x: number): number => {
    while (vParent[x] !== x) { vParent[x] = vParent[vParent[x]]; x = vParent[x] }
    return x
  }
  const vUnion = (a: number, b: number) => { a = vFind(a); b = vFind(b); if (a !== b) vParent[a] = b }

  const weldedFirst = new Map<string, number>()
  for (let i = 0; i < vc; i++) {
    const k = `${Math.round(positions[i * 3] * 10000)},${Math.round(positions[i * 3 + 1] * 10000)},${Math.round(positions[i * 3 + 2] * 10000)}`
    const prev = weldedFirst.get(k)
    if (prev !== undefined) pUnion(prev, i)
    else weldedFirst.set(k, i)
  }
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3], i1 = indices[t * 3 + 1], i2 = indices[t * 3 + 2]
    pUnion(i0, i1); pUnion(i0, i2)
    vUnion(i0, i1); vUnion(i0, i2)
  }

  const partTriCounts = new Map<number, number>()
  const shells = new Map<number, number[]>()
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3]
    const pr = pFind(i0)
    partTriCounts.set(pr, (partTriCounts.get(pr) || 0) + 1)
    const vr = vFind(i0)
    let list = shells.get(vr)
    if (!list) { list = []; shells.set(vr, list) }
    list.push(t)
  }

  // 2. Classify each smooth facet shell into a spotless hard-surface material
  const vertMat = new Uint8Array(vc)
  const sampleWeights: [number, number, number][] = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.6, 0.2, 0.2],
    [0.2, 0.6, 0.2],
    [0.2, 0.2, 0.6],
  ]
  const samplePx = (u: number, v: number): [number, number, number] => {
    if (!rawPixels || imgW <= 0 || imgH <= 0) return [40, 40, 40]
    const x = Math.min(imgW - 1, Math.max(0, Math.round(u * (imgW - 1))))
    const y = Math.min(imgH - 1, Math.max(0, Math.round(v * (imgH - 1))))
    const o = (y * imgW + x) * 4
    return [rawPixels[o], rawPixels[o + 1], rawPixels[o + 2]]
  }

  for (const tris of shells.values()) {
    const firstV = indices[tris[0] * 3]
    const partSize = partTriCounts.get(pFind(firstV)) || 0
    let xSum = 0, ySum = 0, zSum = 0, nxSum = 0
    let rSum = 0, gSum = 0, bSum = 0
    for (const t of tris) {
      const v0 = indices[t * 3], v1 = indices[t * 3 + 1], v2 = indices[t * 3 + 2]
      xSum += (positions[v0 * 3] + positions[v1 * 3] + positions[v2 * 3]) / 3
      ySum += (positions[v0 * 3 + 1] + positions[v1 * 3 + 1] + positions[v2 * 3 + 1]) / 3
      zSum += (positions[v0 * 3 + 2] + positions[v1 * 3 + 2] + positions[v2 * 3 + 2]) / 3
      nxSum += (rawNrmX[v0] + rawNrmX[v1] + rawNrmX[v2]) / 3
      if (rawPixels && imgW > 0) {
        const u0 = uvs[v0 * 2], w0v = uvs[v0 * 2 + 1]
        const u1 = uvs[v1 * 2], w1v = uvs[v1 * 2 + 1]
        const u2 = uvs[v2 * 2], w2v = uvs[v2 * 2 + 1]
        for (const [b0, b1, b2] of sampleWeights) {
          const [pr, pg, pb] = samplePx(u0 * b0 + u1 * b1 + u2 * b2, w0v * b0 + w1v * b1 + w2v * b2)
          rSum += pr * 0.25; gSum += pg * 0.25; bSum += pb * 0.25
        }
      }
    }
    const n = tris.length
    const xc = xSum / n, yc = ySum / n, zc = zSum / n, nxAvg = nxSum / n
    const rAvg = rSum / n, gAvg = gSum / n, bAvg = bSum / n

    let kind = OverloadMatKind.DARK_METAL
    if (partSize === 60) {
      kind = n >= 12 && nxAvg < -0.5 ? OverloadMatKind.GAUGE_DIAL : OverloadMatKind.DARK_METAL
    } else if (partSize >= 500 && zc >= -0.22) {
      if (rawPixels && imgW > 0) {
        if (rAvg >= 50 && rAvg > gAvg * 1.34 && rAvg - gAvg >= 13) {
          kind = OverloadMatKind.CYAN_CANISTER
        } else if (rAvg >= 60 && gAvg >= rAvg * 0.66 && rAvg - bAvg >= 16) {
          kind = OverloadMatKind.WHITE_BODY
        } else if (Math.max(rAvg, gAvg, bAvg) >= 66) {
          kind = OverloadMatKind.SILVER_CAP
        }
      } else {
        if (Math.abs(xc) > 0.105 && yc < 0.045 && zc > -0.15 && zc < 0.21) kind = OverloadMatKind.CYAN_CANISTER
        else if (Math.abs(xc) <= 0.14 && yc > -0.14) kind = OverloadMatKind.WHITE_BODY
      }
    }
    for (const t of tris) {
      vertMat[indices[t * 3]] = kind
      vertMat[indices[t * 3 + 1]] = kind
      vertMat[indices[t * 3 + 2]] = kind
    }
  }

  // 3. Crisp spotless studio per-vertex shading (zero blotchy texture sampling)
  for (let i = 0; i < vc; i++) {
    const nx = litNrm[i * 3], ny = litNrm[i * 3 + 1], nz = litNrm[i * 3 + 2]
    const key = Math.max(0, ny * 0.74 - nx * 0.42 + nz * 0.52)
    const fill = Math.max(0, -nx * 0.65 + ny * 0.30 + nz * 0.68)
    const spec = Math.pow(Math.max(0, ny * 0.62 - nx * 0.36 + nz * 0.70), 18)
    const kind = vertMat[i]
    let cr: number, cg: number, cb: number

    if (kind === OverloadMatKind.WHITE_BODY) {
      const sheen = spec * 0.09
      cr = 0.70 + 0.28 * key + 0.05 * fill + sheen
      cg = 0.75 + 0.24 * key + 0.05 * fill + sheen
      cb = 0.82 + 0.18 * key + 0.04 * fill + sheen * 0.6
    } else if (kind === OverloadMatKind.CYAN_CANISTER) {
      const coreFace = Math.max(0, nz * 0.62 - nx * 0.54 + ny * 0.56)
      const glow = Math.pow(coreFace, 1.25)
      cr = 0.14 + 0.66 * glow + spec * 0.22
      cg = 0.78 + 0.20 * glow + spec * 0.08
      cb = 0.99 + 0.01 * glow
    } else if (kind === OverloadMatKind.SILVER_CAP) {
      cr = 0.38 + 0.36 * key + 0.06 * fill + spec * 0.24
      cg = 0.44 + 0.38 * key + 0.07 * fill + spec * 0.26
      cb = 0.52 + 0.38 * key + 0.08 * fill + spec * 0.28
    } else if (kind === OverloadMatKind.GAUGE_DIAL) {
      cr = 0.78 + 0.18 * key
      cg = 0.94 + 0.06 * key
      cb = 1.0
    } else {
      cr = 0.105 + 0.155 * key + 0.025 * fill + spec * 0.20
      cg = 0.135 + 0.185 * key + 0.045 * fill + spec * 0.26
      cb = 0.185 + 0.235 * key + 0.075 * fill + spec * 0.34
    }
    colors.push(Math.min(1, cr), Math.min(1, cg), Math.min(1, cb), 1)
  }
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
  kind: 'hay' | 'hay_stalk' | 'fire' | 'blue_fire' | 'wood' | 'feather' | 'metal' | 'red'
}

interface SmokeParticle {
  x: number; y: number; z: number
  vx: number; vy: number; vz: number
  age: number; life: number; s0: number; s1: number
}

interface CuteCannonRig {
  ears: Node[]
  passengerRoot: Node
  animals: Node[]
}

interface ToolSlotNodes {
  node: Node
  tip: Node
  flame: Node
  dual?: Node
  dualTip?: Node
  dualFlame?: Node
  energyRings?: Node[]
  dualEnergyRings?: Node[]
  cuteCannon?: CuteCannonRig
  dualCuteCannon?: CuteCannonRig
  vacuum?: VacuumRig
  dualVacuum?: VacuumRig
}

export class Props {
  readonly models = new Map<PropModelName, { mesh: Mesh; tex: Texture2D; mat: Material }>()
  readonly fxTextures = new Map<FxTexName, Texture2D>()
  private readonly tintedMats = new Map<string, Material>()
  private readonly toolNodes = new Map<string, ToolSlotNodes>()
  private readonly extraMeshes: Mesh[] = []
  private readonly extraMats: Material[] = []
  private readonly extraTexs: Texture2D[] = []
  private heldNeedle: Node | null = null

  private fireBatch!: BillboardBatch
  private smokeBatch!: BillboardBatch
  private chaffBatch!: BillboardBatch
  private vortex: VortexFx | null = null
  private vacuumAngle = 0
  private readonly jetDualVec = new Vec3()

  private readonly chips: ChipParticle[] = []
  private readonly smokes: SmokeParticle[] = []
  private readonly orient = new Quat()
  private readonly lastPlayer = new Vec3()
  private readonly jetMainVec = new Vec3()
  private readonly jetSubVec = new Vec3()
  private current = ''
  private time = 0
  private swingAt = -1
  private plasmaShotAt = -10
  private animalLaunchAt = -10
  private animalShotCount = 0
  private nextSwing = 0
  private equipAt = 0
  private firing = false
  private bob = 0
  private seed = 27293

  constructor(private readonly world: Node, private readonly camera: Node) {}

  async load() {
    let incineratorRawBin: ArrayBuffer | null = null
    // 1. Load all 15 Prop 3D models & diffuse textures
    await Promise.all(ALL_PROPS.map(async name => {
      const [bin, tex] = await Promise.all([loadPropBin(name), loadPropImage('props/' + name)])
      if (name === 'incinerator') incineratorRawBin = bin.buffer()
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

    // 4. Build first-person ViewModel tools + Dual left-hand tools (T05_MECHA spotless per-part hard-surface shading + 3D barrel conduits)
    const incBase = this.models.get('incinerator')!
    const { data: rawIncPx, w: incW, h: incH } = extractImagePixels(incBase.tex)
    const blueIncMat = new Material()
    blueIncMat.initialize({ effectName: 'builtin-unlit', defines: { USE_TEXTURE: false, USE_VERTEX_COLOR: true } })
    blueIncMat.setProperty('mainColor', new Color(255, 255, 255, 255))
    this.extraMats.push(blueIncMat)

    const mechaLightRot = poseQuat(new Quat(), HOLDS.T05_MECHA.rotation)
    const overloadMesh = incineratorRawBin
      ? utils.MeshUtils.createMesh(unpackOverloadIncinerator(incineratorRawBin, mechaLightRot, rawIncPx, incW, incH), undefined, { calculateBounds: true })
      : incBase.mesh
    if (overloadMesh !== incBase.mesh) this.extraMeshes.push(overloadMesh)

    // Smooth 32-segment 3D glowing plasma conduits, rings & bore core along incinerator barrel axis (x=+0.0745, y=-0.081)
    const throatRailMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.0052, 0.0052, 0.086, { radialSegments: 12 }))
    const throatRingMesh = utils.MeshUtils.createMesh(primitives.torus(0.053, 0.0058, { radialSegments: 16, tubularSegments: 32 }))
    const shroudRingMesh = utils.MeshUtils.createMesh(primitives.torus(0.0762, 0.0046, { radialSegments: 14, tubularSegments: 32 }))
    const boreCoreMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.048, 0.040, 0.018, { radialSegments: 32 }))
    const matPlasmaCyan = new Material()
    matPlasmaCyan.initialize({ effectName: 'builtin-unlit' })
    matPlasmaCyan.setProperty('mainColor', new Color(56, 222, 255, 255))
    const matPlasmaCore = new Material()
    matPlasmaCore.initialize({ effectName: 'builtin-unlit' })
    matPlasmaCore.setProperty('mainColor', new Color(214, 251, 255, 255))
    this.extraMeshes.push(throatRailMesh, throatRingMesh, shroudRingMesh, boreCoreMesh)
    this.extraMats.push(matPlasmaCyan, matPlasmaCore)

    const mountOverloadAccents = (gunNode: Node): Node[] => {
      const rings: Node[] = []
      for (const deg of [36, 144, 216, 324]) {
        const rad = deg * DEG2RAD
        const rail = attachRenderer(gunNode, 'PlasmaThroatRail', throatRailMesh, matPlasmaCyan).node
        rail.setPosition(0.074 + Math.cos(rad) * 0.048, -0.081 + Math.sin(rad) * 0.048, -0.296)
        rail.setRotationFromEuler(90, 0, 0)
      }

      const collar = attachRenderer(gunNode, 'PlasmaThroatCollar', throatRingMesh, matPlasmaCore).node
      collar.setPosition(0.074, -0.081, -0.338)
      collar.setRotationFromEuler(90, 0, 0)
      rings.push(collar)

      for (const zPos of [-0.408, -0.476]) {
        const ring = attachRenderer(gunNode, 'BarrelEnergyRing', shroudRingMesh, matPlasmaCyan).node
        ring.setPosition(0.075, -0.082, zPos)
        ring.setRotationFromEuler(90, 0, 0)
        rings.push(ring)
      }

      const bore = attachRenderer(gunNode, 'MuzzlePlasmaCore', boreCoreMesh, matPlasmaCore).node
      bore.setPosition(0.075, -0.081, -0.508)
      bore.setRotationFromEuler(90, 0, 0)
      rings.push(bore)
      return rings
    }

    // 飓风吸草器：TapTap 原版程序化涡轮模型（主手 / 双持共用网格）
    const vacuumMeshes = buildVacuumMeshes(poseQuat(new Quat(), HOLDS.T06.rotation))
    const vacuumMat = new Material()
    vacuumMat.initialize({ effectName: 'builtin-unlit', defines: { USE_VERTEX_COLOR: true } })
    vacuumMat.setProperty('mainColor', new Color(255, 255, 255, 255))
    this.extraMeshes.push(vacuumMeshes.body, vacuumMeshes.rotor, vacuumMeshes.midRotor, vacuumMeshes.coreRing)
    this.extraMats.push(vacuumMat)

    const mkColorMat = (r: number, g: number, b: number, lit = false) => {
      const m = new Material()
      m.initialize({ effectName: 'builtin-unlit', defines: lit ? { USE_VERTEX_COLOR: true } : undefined })
      m.setProperty('mainColor', new Color(r, g, b, 255))
      this.extraMats.push(m)
      return m
    }
    const mkShadedMesh = (geo: any) => {
      const nrm = geo.normals as number[] | undefined
      const vc = (geo.positions.length / 3) | 0
      const colors: number[] = []
      for (let i = 0; i < vc; i++) {
        const nx = nrm ? nrm[i * 3] : 0
        const ny = nrm ? nrm[i * 3 + 1] : 1
        const nz = nrm ? nrm[i * 3 + 2] : 0
        const k = Math.max(0, Math.min(1, 0.5 + 0.5 * (ny * 0.72 - nx * 0.38 + nz * 0.36)))
        const shade = 0.70 + 0.32 * k
        colors.push(shade, shade * 0.99, shade * 0.98, 1)
      }
      return utils.MeshUtils.createMesh({ ...geo, colors })
    }

    const matLaserRed = mkColorMat(255, 68, 42)
    const matLaserHot = mkColorMat(255, 232, 196)
    const matLaserMetal = mkColorMat(56, 48, 56)
    const laserCollarMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.056, 0.062, 0.16, { radialSegments: 20 }))
    const laserTipOrbMesh = utils.MeshUtils.createMesh(primitives.sphere(0.028, { segments: 14 }))

    // Sleek Shaded Thunder Staff (Lightning Scepter) procedural meshes & materials
    const staffShaftMesh = mkShadedMesh(primitives.cylinder(0.015, 0.019, 0.44, { radialSegments: 16 }))
    const staffRingMesh = mkShadedMesh(primitives.torus(0.023, 0.006, { radialSegments: 10, tubularSegments: 20 }))
    const staffGuardMesh = mkShadedMesh(primitives.cylinder(0.044, 0.022, 0.045, { radialSegments: 8 }))
    const staffProngMesh = mkShadedMesh(primitives.box({ width: 0.011, height: 0.135, length: 0.018 }))
    const staffCrystalConeMesh = mkShadedMesh(primitives.cone(0.028, 0.062, { radialSegments: 6 }))
    const staffGyroMesh = utils.MeshUtils.createMesh(primitives.torus(0.056, 0.0042, { radialSegments: 8, tubularSegments: 24 }))
    const staffCoilMesh = utils.MeshUtils.createMesh(primitives.torus(0.032, 0.0045, { radialSegments: 8, tubularSegments: 22 }))

    // Cute Pastel Toy Animal Cannon procedural meshes (soft-toon vertex shaded!) & materials
    const cuteBarrelMesh = mkShadedMesh(primitives.cylinder(0.088, 0.106, 0.31, { radialSegments: 24 }))
    const cuteRearCapMesh = mkShadedMesh(primitives.sphere(0.105, { segments: 18 }))
    const cuteLipMesh = mkShadedMesh(primitives.torus(0.093, 0.024, { radialSegments: 16, tubularSegments: 28 }))
    const cuteBoreMesh = mkShadedMesh(primitives.cylinder(0.078, 0.078, 0.02, { radialSegments: 20 }))
    const cuteBandMesh = mkShadedMesh(primitives.torus(0.099, 0.012, { radialSegments: 12, tubularSegments: 28 }))
    const cuteEarMesh = mkShadedMesh(primitives.sphere(0.032, { segments: 14 }))
    const cuteDotMesh = mkShadedMesh(primitives.sphere(0.012, { segments: 10 }))
    this.extraMeshes.push(
      laserCollarMesh, laserTipOrbMesh,
      staffShaftMesh, staffRingMesh, staffGuardMesh, staffProngMesh, staffCrystalConeMesh, staffGyroMesh, staffCoilMesh,
      cuteBarrelMesh, cuteRearCapMesh, cuteLipMesh, cuteBoreMesh, cuteBandMesh, cuteEarMesh, cuteDotMesh,
    )

    const matStaffNavy = mkColorMat(44, 62, 102, true)
    const matStaffGold = mkColorMat(248, 198, 72, true)
    const matStaffSilver = mkColorMat(195, 224, 248, true)
    const matStaffCrystal = mkColorMat(210, 250, 255)
    const matStaffBolt = mkColorMat(72, 218, 255)
    const matStaffGoldGlow = mkColorMat(255, 232, 118)

    const buildThunderStaff = (root: Node): Node[] => {
      // Midnight-navy steel shaft with royal-gold grip bands and sculpted collar guard
      const shaft = attachRenderer(root, 'StaffShaft', staffShaftMesh, matStaffNavy).node
      shaft.setPosition(0, 0.02, 0)

      for (const gy of [-0.08, 0.04, 0.14]) {
        const gRing = attachRenderer(root, 'GripGold', staffRingMesh, matStaffGold).node
        gRing.setPosition(0, gy, 0)
      }
      const guard = attachRenderer(root, 'StaffGuard', staffGuardMesh, matStaffGold).node
      guard.setPosition(0, 0.225, 0)

      // Glowing cyan Tesla coil rings near the top of the shaft
      for (const cy of [0.175, 0.205]) {
        const coil = attachRenderer(root, 'TeslaCoil', staffCoilMesh, matStaffBolt).node
        coil.setPosition(0, cy, 0)
      }

      // Twin sculpted metallic-gold lightning cradle prongs curving around the storm crystal
      for (const side of [-1, 1]) {
        const lower = attachRenderer(root, 'ProngLow', staffProngMesh, matStaffGold).node
        lower.setPosition(side * 0.046, 0.275, 0)
        lower.setRotationFromEuler(0, 0, -side * 24)
        const upper = attachRenderer(root, 'ProngTip', staffProngMesh, matStaffSilver).node
        upper.setPosition(side * 0.056, 0.355, 0)
        upper.setRotationFromEuler(0, 0, side * 18)
        upper.setScale(0.85, 0.72, 0.85)
      }

      // Floating faceted diamond storm crystal core (octahedron = twin 6-sided cones)
      const crystalRoot = new Node('StormCrystal')
      crystalRoot.parent = root
      crystalRoot.setPosition(0, 0.315, 0)
      const topCone = attachRenderer(crystalRoot, 'Top', staffCrystalConeMesh, matStaffCrystal).node
      topCone.setPosition(0, 0.031, 0)
      const botCone = attachRenderer(crystalRoot, 'Bot', staffCrystalConeMesh, matStaffBolt).node
      botCone.setPosition(0, -0.031, 0)
      botCone.setRotationFromEuler(180, 0, 0)

      // Twin thin gyroscopic lightning rings orbiting the storm crystal
      const gyroA = attachRenderer(root, 'GyroCyan', staffGyroMesh, matStaffBolt).node
      gyroA.setPosition(0, 0.315, 0)
      const gyroB = attachRenderer(root, 'GyroGold', staffGyroMesh, matStaffGoldGlow).node
      gyroB.setPosition(0, 0.315, 0)
      gyroB.setScale(0.82, 0.82, 0.82)

      return [crystalRoot, gyroA, gyroB]
    }

    const matCutePink = mkColorMat(255, 148, 178, true)
    const matCuteBlush = mkColorMat(255, 204, 220, true)
    const matCuteCheek = mkColorMat(255, 102, 146, true)
    const matCuteCream = mkColorMat(255, 245, 232, true)
    const matCuteGold = mkColorMat(255, 212, 104, true)
    const matCuteBore = mkColorMat(72, 38, 56, true)
    const matCuteEye = mkColorMat(44, 26, 22, true)
    const matCuteMint = mkColorMat(152, 234, 210, true)

    const buildCuteAnimalCannon = (root: Node): CuteCannonRig => {
      // Plump pastel-pink rounded cannon barrel + cream rear cap + butter-gold belly ring
      const barrel = attachRenderer(root, 'CuteBarrel', cuteBarrelMesh, matCutePink).node
      barrel.setPosition(0, 0, -0.15)
      barrel.setRotationFromEuler(90, 0, 0)

      const rear = attachRenderer(root, 'CuteRearCap', cuteRearCapMesh, matCuteCream).node
      rear.setPosition(0, 0, 0.005)

      const band = attachRenderer(root, 'CuteGoldBand', cuteBandMesh, matCuteGold).node
      band.setPosition(0, 0, -0.13)
      band.setRotationFromEuler(90, 0, 0)

      const mintBand = attachRenderer(root, 'CuteMintBand', cuteBandMesh, matCuteMint).node
      mintBand.setPosition(0, 0, -0.22)
      mintBand.setRotationFromEuler(90, 0, 0)
      mintBand.setScale(0.95, 0.95, 0.95)

      const lip = attachRenderer(root, 'CuteCreamLip', cuteLipMesh, matCuteCream).node
      lip.setPosition(0, 0, -0.305)
      lip.setRotationFromEuler(90, 0, 0)

      const bore = attachRenderer(root, 'CuteBore', cuteBoreMesh, matCuteBore).node
      bore.setPosition(0, 0, -0.285)
      bore.setRotationFromEuler(90, 0, 0)

      // Adorable floppy bunny ears on top
      const ears: Node[] = []
      for (const side of [-1, 1]) {
        const earPivot = new Node(side < 0 ? 'CuteEarL' : 'CuteEarR')
        earPivot.parent = root
        earPivot.setPosition(side * 0.052, 0.088, -0.12)
        earPivot.setRotationFromEuler(-10, 0, -side * 18)
        const outer = attachRenderer(earPivot, 'Outer', cuteEarMesh, matCutePink).node
        outer.setPosition(0, 0.056, 0)
        outer.setScale(0.85, 2.35, 0.62)
        const inner = attachRenderer(earPivot, 'Inner', cuteEarMesh, matCuteBlush).node
        inner.setPosition(0, 0.054, -0.011)
        inner.setScale(0.56, 1.75, 0.36)
        ears.push(earPivot)
      }

      // Kawaii bead eyes, rosy blush cheeks & golden nose/star button on the side facing player
      for (const zEye of [-0.225, -0.160]) {
        const eye = attachRenderer(root, 'CuteEye', cuteDotMesh, matCuteEye).node
        eye.setPosition(-0.089, 0.036, zEye)
        eye.setScale(0.65, 0.95, 0.95)
        const glint = attachRenderer(root, 'CuteEyeGlint', cuteDotMesh, matCuteCream).node
        glint.setPosition(-0.095, 0.041, zEye - 0.004)
        glint.setScale(0.28, 0.32, 0.32)
      }
      for (const zCheek of [-0.244, -0.141]) {
        const cheek = attachRenderer(root, 'CuteCheek', cuteDotMesh, matCuteCheek).node
        cheek.setPosition(-0.091, 0.015, zCheek)
        cheek.setScale(0.45, 0.72, 1.32)
      }
      const nose = attachRenderer(root, 'CuteNose', cuteDotMesh, matCuteGold).node
      nose.setPosition(-0.094, 0.025, -0.193)
      nose.setScale(0.55, 0.65, 0.90)

      // Live cute 3D mini-animal peeking clearly right out of the cannon mouth!
      const passengerRoot = new Node('CannonPassenger')
      passengerRoot.parent = root
      passengerRoot.setPosition(0, 0.01, -0.35)
      const animals: Node[] = []
      const specs: { prop: PropModelName; sc: number; yOff: number }[] = [
        { prop: 'mech_mouse', sc: 0.78, yOff: -0.02 },
        { prop: 'wreck_duck', sc: 0.64, yOff: -0.03 },
        { prop: 'hungry_horse', sc: 0.44, yOff: -0.04 },
      ]
      for (let i = 0; i < specs.length; i++) {
        const sp = specs[i]
        const am = this.models.get(sp.prop)!
        const aNode = attachRenderer(passengerRoot, 'Mini_' + sp.prop, am.mesh, am.mat).node
        aNode.setPosition(0, sp.yOff, 0)
        aNode.setScale(sp.sc, sp.sc, sp.sc)
        aNode.setRotationFromEuler(0, 32, 0)
        aNode.active = i === 0
        animals.push(aNode)
      }
      return { ears, passengerRoot, animals }
    }

    const mountRogueAccents = (id: string, gunNode: Node): Node[] | undefined => {
      if (id === 'RW_LASER') {
        const bx = -0.019, by = 0.011
        const collar = attachRenderer(gunNode, 'LaserSleeve', laserCollarMesh, matLaserMetal).node
        collar.setPosition(bx, by, -0.41)
        collar.setRotationFromEuler(90, 0, 0)
        const coilA = attachRenderer(gunNode, 'LaserCoilA', throatRingMesh, matLaserRed).node
        coilA.setPosition(bx, by, -0.36)
        coilA.setRotationFromEuler(90, 0, 0)
        coilA.setScale(1.18, 1.18, 1.18)
        const coilB = attachRenderer(gunNode, 'LaserCoilB', shroudRingMesh, matLaserRed).node
        coilB.setPosition(bx, by, -0.46)
        coilB.setRotationFromEuler(90, 0, 0)
        coilB.setScale(0.92, 0.92, 0.92)
        const tipOrb = attachRenderer(gunNode, 'LaserTipOrb', laserTipOrbMesh, matLaserHot).node
        tipOrb.setPosition(bx, by, -0.505)
        return [coilA, coilB, tipOrb]
      }
      return undefined
    }

    for (const id of Object.keys(HOLDS)) {
      const h = HOLDS[id]
      const mdl = this.models.get(h.name)!
      const isOverload = id === 'T05_MECHA'
      const isVacuum = id === 'T06'
      const isCuteCannon = id === 'RW_ANIMAL'
      const isThunderStaff = id === 'RW_THUNDER'
      const mesh = isOverload ? overloadMesh : mdl.mesh
      const mat = isOverload
        ? blueIncMat
        : id === 'RW_LASER'
        ? this.tinted('flamethrower', 'laser_cannon', 225, 88, 82)
        : mdl.mat
      let node: Node
      let cuteCannon: CuteCannonRig | undefined
      let staffRings: Node[] | undefined
      let vacuum: VacuumRig | undefined
      if (isVacuum) {
        node = new Node('Tool_' + id)
        node.parent = this.camera
        vacuum = mountVacuum(node, vacuumMeshes, vacuumMat)
      } else if (isCuteCannon) {
        node = new Node('Tool_' + id)
        node.parent = this.camera
        cuteCannon = buildCuteAnimalCannon(node)
      } else if (isThunderStaff) {
        node = new Node('Tool_' + id)
        node.parent = this.camera
        staffRings = buildThunderStaff(node)
      } else {
        node = attachRenderer(this.camera, 'Tool_' + id, mesh, mat).node
      }
      const s = h.scale * VIEW_MODEL_SCALE
      node.setScale(s, s, s)
      node.active = false

      const tip = new Node('Tip')
      tip.parent = node
      tip.setPosition(h.muzzle[0], h.muzzle[1], -h.muzzle[2])
      const flame = makeMuzzleFlame(node, h.muzzle)
      const energyRings = isOverload
        ? mountOverloadAccents(node)
        : isVacuum
        ? undefined
        : isThunderStaff
        ? staffRings
        : mountRogueAccents(id, node)

      let dual: Node | undefined
      let dualTip: Node | undefined
      let dualFlame: Node | undefined
      let dualEnergyRings: Node[] | undefined
      let dualCuteCannon: CuteCannonRig | undefined
      let dualVacuum: VacuumRig | undefined
      if (id !== 'T00' && id !== 'T01') {
        let dualStaffRings: Node[] | undefined
        if (isVacuum) {
          dual = new Node('Dual_' + id)
          dual.parent = this.camera
          dualVacuum = mountVacuum(dual, vacuumMeshes, vacuumMat)
        } else if (isCuteCannon) {
          dual = new Node('Dual_' + id)
          dual.parent = this.camera
          dualCuteCannon = buildCuteAnimalCannon(dual)
        } else if (isThunderStaff) {
          dual = new Node('Dual_' + id)
          dual.parent = this.camera
          dualStaffRings = buildThunderStaff(dual)
        } else {
          dual = attachRenderer(this.camera, 'Dual_' + id, mesh, mat).node
        }
        dual.setScale(-s, s, s)
        dual.active = false
        dualTip = new Node('DualTip')
        dualTip.parent = dual
        dualTip.setPosition(h.muzzle[0], h.muzzle[1], -h.muzzle[2])
        dualFlame = makeMuzzleFlame(dual, h.muzzle)
        if (isOverload) dualEnergyRings = mountOverloadAccents(dual)
        else if (isVacuum) dualEnergyRings = undefined
        else if (isThunderStaff) dualEnergyRings = dualStaffRings
        else dualEnergyRings = mountRogueAccents(id, dual)
      }
      this.toolNodes.set(id, {
        node, tip, flame, dual, dualTip, dualFlame,
        energyRings, dualEnergyRings, cuteCannon, dualCuteCannon, vacuum, dualVacuum,
      })
    }

    // 5. Held needle on left side of camera when carried
    const needleMdl = this.models.get('needle')!
    const needleMat = this.tinted('needle', 'held', 248, 250, 255)
    this.heldNeedle = attachRenderer(this.camera, 'HeldNeedle', needleMdl.mesh, needleMat).node
    this.heldNeedle.setScale(1.3 * VIEW_MODEL_SCALE, 1.3 * VIEW_MODEL_SCALE, 1.3 * VIEW_MODEL_SCALE)
    this.heldNeedle.setRotation(poseQuat(new Quat(), [-38, 24, -10]))
    this.heldNeedle.active = false

    // 6. Particle billboard batches
    this.fireBatch = new BillboardBatch(this.world, 'FlameJetsAndSparks', 280, this.fxTextures.get('flame_puff'), false)
    this.smokeBatch = new BillboardBatch(this.world, 'SmokePuffs', 64, this.fxTextures.get('smoke_puff'), true)
    this.chaffBatch = new BillboardBatch(this.world, 'StrawAndDebris', 360, undefined, false)
    this.vortex = new VortexFx(this.world)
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

  burstHay(x: number, y: number, z: number, nx: number, ny: number, nz: number, fire: boolean, mobile = false, blueFlame = false) {
    const count = mobile ? (fire ? (blueFlame ? 5 : 3) : 6) : (fire ? (blueFlame ? 9 : 6) : 10)
    const cap = mobile ? 56 : 120
    const chipKind: ChipParticle['kind'] = fire ? (blueFlame ? 'blue_fire' : 'fire') : 'hay'
    for (let i = 0; i < count; i++) {
      while (this.chips.length >= cap) this.chips.shift()
      const yaw = this.random() * Math.PI * 2
      const side = this.random() * (blueFlame ? 1.8 : fire ? 1.3 : 0.9)
      this.chips.push({
        x: x + nx * 0.08 + (this.random() - 0.5) * 0.16,
        y: y + 0.06,
        z: -z - nz * 0.08 + (this.random() - 0.5) * 0.16,
        vx: nx * 0.75 + Math.cos(yaw) * side,
        vy: 1.0 + this.random() * (blueFlame ? 2.8 : fire ? 2.2 : 1.5),
        vz: -nz * 0.75 + Math.sin(yaw) * side,
        age: 0,
        life: 0.30 + this.random() * 0.38,
        spin: this.random() * 14 - 7,
        len: (blueFlame ? 0.036 : 0.028) + this.random() * 0.040,
        kind: chipKind,
      })
    }
    if (fire && this.random() < (mobile ? 0.22 : 0.38)) {
      this.puff(x + nx * 0.1, y + 0.12, z + nz * 0.1, mobile ? 0.48 : 0.55, mobile ? 18 : 44)
    }
  }

  sparksAt(x: number, y: number, z: number, count: number, up = 2.4, spread = 2.8, blue = false) {
    for (let i = 0; i < count; i++) {
      if (this.chips.length >= 300) this.chips.shift()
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
        kind: blue ? 'blue_fire' : 'fire',
      })
    }
  }

  plasmaKick() {
    this.plasmaShotAt = this.time
  }

  animalLaunchKick() {
    this.animalLaunchAt = this.time
    this.animalShotCount += 1
  }

  getMuzzleWorldPos(out: Vec3, dual = false): boolean {
    const slot = this.toolNodes.get(this.current)
    if (!slot || !slot.node.active) return false
    const tip = dual ? slot.dualTip : slot.tip
    if (!tip || (dual && (!slot.dual || !slot.dual.active))) return false
    out.set(tip.worldPosition)
    return true
  }

  debris(x: number, y: number, z: number, count: number, kind: ChipParticle['kind'], speed = 3.2) {
    for (let i = 0; i < count; i++) {
      if (this.chips.length >= 300) this.chips.shift()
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
        len: kind === 'hay_stalk' ? 0.12 + this.random() * 0.14 : 0.036 + this.random() * 0.03,
        kind,
      })
    }
  }

  blastHayFountain(x: number, y: number, z: number, r: number, mobile = false) {
    const stalkCount = mobile ? 58 : 96
    const emberCount = mobile ? 22 : 38
    const cap = mobile ? 220 : 340
    for (let i = 0; i < stalkCount; i++) {
      while (this.chips.length >= cap) this.chips.shift()
      const a = (i / stalkCount) * Math.PI * 2 + (this.random() - 0.5) * 0.45
      const ringDist = Math.sqrt(this.random()) * r * 0.68
      const radSpd = (2.2 + this.random() * 5.2) * (0.75 + 0.25 * r)
      this.chips.push({
        x: x + Math.cos(a) * ringDist,
        y: y + 0.08 + this.random() * 0.28,
        z: -(z + Math.sin(a) * ringDist),
        vx: Math.cos(a) * radSpd,
        vy: 5.4 + this.random() * 6.8,
        vz: -Math.sin(a) * radSpd,
        age: 0,
        life: 0.95 + this.random() * 0.78,
        spin: (this.random() < 0.5 ? -1 : 1) * (10 + this.random() * 16),
        len: 0.14 + this.random() * 0.20,
        kind: 'hay_stalk',
      })
    }
    for (let i = 0; i < emberCount; i++) {
      while (this.chips.length >= cap) this.chips.shift()
      const a = this.random() * Math.PI * 2
      const sp = 2.6 + this.random() * 5.8
      this.chips.push({
        x: x + (this.random() - 0.5) * r * 0.5,
        y: y + 0.14 + this.random() * 0.22,
        z: -(z + (this.random() - 0.5) * r * 0.5),
        vx: Math.cos(a) * sp,
        vy: 4.0 + this.random() * 5.8,
        vz: -Math.sin(a) * sp,
        age: 0,
        life: 0.52 + this.random() * 0.55,
        spin: (this.random() - 0.5) * 18,
        len: 0.065 + this.random() * 0.065,
        kind: 'blue_fire',
      })
    }
    for (let k = 0; k < 4; k++) {
      const pa = (k / 4) * Math.PI * 2 + this.random() * 0.5
      this.puff(x + Math.cos(pa) * r * 0.35, y + 0.25, z + Math.sin(pa) * r * 0.35, r * 0.72, 60)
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
    this.vortex?.hide()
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

    const toolDef = run.toolDef()
    // 抖音版的独立工具 T07 超载蓝焰复用 T05_MECHA 蓝焰焚烧器模型（233 没有 T07）
    const isMecha = Boolean(toolDef.mechaSkin && (run.eco.equipped === 'T05' || run.eco.equipped === 'T07' || toolDef.rogueHoldId === 'T05_MECHA'))
    const id = toolDef.rogueHoldId ? toolDef.rogueHoldId : (isMecha ? 'T05_MECHA' : run.eco.equipped)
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
    const push = id === 'RW_ANIMAL' ? 0 : Math.sin(s * Math.PI) * (1 - 0.3 * s)
    const pRecoilT = Math.min(1, Math.max(0, (time - this.plasmaShotAt) * 3.4))
    const pKick = pRecoilT > 0 && pRecoilT < 1 ? Math.sin(pRecoilT * Math.PI) * (1 - 0.5 * pRecoilT) : 0
    const aElapsed = Math.max(0, time - this.animalLaunchAt)
    const aTossT = id === 'RW_ANIMAL' ? Math.min(1, aElapsed / 0.34) : 1
    const aToss = aTossT < 1 ? Math.sin(aTossT * Math.PI) * (1 - 0.35 * aTossT) : 0
    const lift = Math.min(1, (time - this.equipAt) * 5) - 1
    const [bx, by, bz] = hold.position
    const bobY = Math.sin(this.bob) * 0.006 + (id === 'RW_ANIMAL' ? Math.sin(time * 4.2) * 0.004 : 0)
    const shake = firing && (hold.jet || id === 'RW_LASER') ? Math.sin(time * 52) * 0.45 : 0

    const baseScale = hold.scale * VIEW_MODEL_SCALE
    if (id === 'RW_ANIMAL') {
      const sqX = 1 + aToss * 0.14
      const sqY = 1 - aToss * 0.10
      const sqZ = 1 - aToss * 0.14
      slot.node.setScale(baseScale * sqX, baseScale * sqY, baseScale * sqZ)
      if (slot.dual && wantDual) slot.dual.setScale(-baseScale * sqX, baseScale * sqY, baseScale * sqZ)
    }

    slot.node.setPosition(
      VIEW_MODEL_SCALE * (bx - push * 0.03 + pKick * 0.015 - aToss * 0.012),
      VIEW_MODEL_SCALE * (by + bobY + lift * 0.12 - push * 0.02 + pKick * 0.018 + aToss * 0.042),
      -VIEW_MODEL_SCALE * (bz + push * 0.08 - pKick * 0.085 - aToss * 0.045),
    )
    slot.node.setRotation(poseQuat(this.orient, hold.rotation, 18 * push + shake - 11 * pKick - 22 * aToss))

    if (slot.dual && wantDual) {
      slot.dual.setPosition(
        VIEW_MODEL_SCALE * (-bx + push * 0.03 - pKick * 0.015 + aToss * 0.012),
        VIEW_MODEL_SCALE * (by - bobY + lift * 0.12 - push * 0.02 + pKick * 0.018 + aToss * 0.042),
        -VIEW_MODEL_SCALE * (bz + push * 0.08 - pKick * 0.085 - aToss * 0.045),
      )
      slot.dual.setRotation(poseQuat(this.orient, [hold.rotation[0], -hold.rotation[1], -hold.rotation[2]], 18 * push - shake - 11 * pKick - 22 * aToss))
    }

    if (isMecha && slot.energyRings) {
      const pulse = (firing ? 1.08 + 0.06 * Math.sin(time * 36) : 1.0 + 0.03 * Math.sin(time * 5)) + pKick * 0.18
      for (const rNode of slot.energyRings) rNode.setScale(pulse, 1, pulse)
      if (wantDual && slot.dualEnergyRings) {
        for (const rNode of slot.dualEnergyRings) rNode.setScale(pulse, 1, pulse)
      }
    } else if (id === 'T06' && slot.vacuum) {
      // 涡轮叶轮：开火 1950°/s，待机 220°/s（同 TapTap PlayerView.lua）
      this.vacuumAngle = (this.vacuumAngle + dt * (firing ? 1950 : 220)) % 360
      animateVacuum(slot.vacuum, this.vacuumAngle, time, firing)
      if (wantDual && slot.dualVacuum) animateVacuum(slot.dualVacuum, this.vacuumAngle, time, firing)
    } else if (id === 'RW_THUNDER' && slot.energyRings) {
      const surge = Math.max(0, 1 - (time - this.swingAt) * 4.5)
      const spin = (time * (firing || surge > 0 ? 640 : 210)) % 360
      const crystalPulse = 1.0 + 0.08 * Math.sin(time * 9) + surge * 0.42
      const gyroPulse = 1.0 + 0.05 * Math.sin(time * 12) + surge * 0.25
      for (const rings of wantDual && slot.dualEnergyRings ? [slot.energyRings, slot.dualEnergyRings] : [slot.energyRings]) {
        // rings[0] = floating faceted storm crystal; rings[1..2] = twin gyroscopic electric rings
        if (rings[0]) {
          rings[0].setPosition(0, 0.315 + Math.sin(time * 6.5) * 0.009 + surge * 0.015, 0)
          rings[0].setRotationFromEuler(0, (time * 160) % 360, 0)
          rings[0].setScale(crystalPulse, crystalPulse, crystalPulse)
        }
        if (rings[1]) {
          rings[1].setRotationFromEuler(32 + spin * 0.6, spin, 25)
          rings[1].setScale(gyroPulse, gyroPulse, gyroPulse)
        }
        if (rings[2]) {
          rings[2].setRotationFromEuler(-40 - spin * 0.8, -spin * 1.2, -35)
          rings[2].setScale(0.82 * gyroPulse, 0.82 * gyroPulse, 0.82 * gyroPulse)
        }
      }
    } else if (id === 'RW_LASER' && slot.energyRings) {
      const spin = (time * (firing ? 540 : 140)) % 360
      const ringPulse = firing ? 1.08 + 0.06 * Math.sin(time * 42) : 1.0 + 0.02 * Math.sin(time * 6)
      const tipPulse = firing ? 1.45 + 0.25 * Math.sin(time * 58) : 0.88 + 0.08 * Math.sin(time * 7)
      for (const rings of wantDual && slot.dualEnergyRings ? [slot.energyRings, slot.dualEnergyRings] : [slot.energyRings]) {
        if (rings[0]) {
          rings[0].setRotationFromEuler(90, 0, spin)
          rings[0].setScale(1.18 * ringPulse, 1.18 * ringPulse, 1.18 * ringPulse)
        }
        if (rings[1]) {
          rings[1].setRotationFromEuler(90, 0, -spin * 1.3)
          rings[1].setScale(0.92 * ringPulse, 0.92 * ringPulse, 0.92 * ringPulse)
        }
        if (rings[2]) {
          rings[2].setScale(tipPulse, tipPulse, tipPulse)
        }
      }
    } else if (id === 'RW_ANIMAL' && slot.cuteCannon) {
      // Cute bunny-ear flop + perched mini-animal popping out on fire & next animal hopping in!
      const lv = run.rogue?.build.weaponLv ?? 1
      const unlocked = lv >= 4 ? 3 : lv >= 2 ? 2 : 1
      const activeIdx = this.animalShotCount % unlocked
      const animateCuteRig = (rig: CuteCannonRig) => {
        const earWiggle = Math.sin(time * 5.2) * 5 + aToss * 26
        rig.ears[0]?.setRotationFromEuler(-10 - aToss * 22, 0, 18 + earWiggle)
        rig.ears[1]?.setRotationFromEuler(-10 - aToss * 22, 0, -18 - earWiggle)
        for (let i = 0; i < rig.animals.length; i++) {
          rig.animals[i].active = i === activeIdx
        }
        if (aElapsed < 0.14) {
          // Mini-animal visibly shoots forward & upward out of the cannon muzzle!
          const k = aElapsed / 0.14
          rig.passengerRoot.active = true
          rig.passengerRoot.setPosition(0, 0.01 + k * 0.14, -0.35 - k * 0.38)
          rig.passengerRoot.setRotationFromEuler(-k * 165, 0, k * 25)
          const sc = Math.max(0.3, 1.0 - k * 0.65)
          rig.passengerRoot.setScale(sc, sc, sc)
        } else if (aElapsed < 0.21) {
          rig.passengerRoot.active = false
        } else if (aElapsed < 0.46) {
          // Next cute animal hops up into the barrel with springy overshoot!
          const k = (aElapsed - 0.21) / 0.25
          const overshoot = 1 + Math.sin(k * Math.PI) * 0.22
          const sc = Math.min(1.22, k * 1.15) * overshoot
          rig.passengerRoot.active = true
          rig.passengerRoot.setPosition(0, -0.02 + k * 0.03, -0.24 - k * 0.11)
          rig.passengerRoot.setRotationFromEuler(0, 0, Math.sin(k * Math.PI * 2) * 10)
          rig.passengerRoot.setScale(sc, sc, sc)
        } else {
          // Cheerful idle bob peeking clearly out of the cannon!
          rig.passengerRoot.active = true
          rig.passengerRoot.setPosition(0, 0.01 + Math.sin(time * 6.5) * 0.014, -0.35)
          rig.passengerRoot.setRotationFromEuler(Math.sin(time * 3.2) * 4, 0, Math.sin(time * 3.8) * 7)
          rig.passengerRoot.setScale(1, 1, 1)
        }
      }
      animateCuteRig(slot.cuteCannon)
      if (wantDual && slot.dualCuteCannon) animateCuteRig(slot.dualCuteCannon)
    }

    // Muzzle small flame (suppress generic match flame on custom rogue weapons)
    const cont = id !== 'T00' && id !== 'T01' && id !== 'RW_ANIMAL' && id !== 'RW_LASER' && id !== 'RW_THUNDER'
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
      const scaleR = toolDef.rogueKind === 'wind'
        ? toolDef.radiusM / ROGUE_WEAPON_BY_ID.RW_VACUUM.baseRadius
        : 1 + 0.08 * toolDef.flameLevel
      const [ex, ey, ez] = run.player.eye()
      const [fx, fy, fz] = run.player.forward()
      if (run.aim) this.jetMainVec.set(run.aim.x, run.aim.y, -run.aim.z)
      else this.jetMainVec.set(ex + fx * toolDef.rangeM, ey + fy * toolDef.rangeM, -(ez + fz * toolDef.rangeM))
      const mainTo = this.jetMainVec
      const from1 = slot.tip.worldPosition
      const mainN = mobile ? 10 : 18
      const subN = mobile ? 8 : 14
      const puffScale = mobile ? 1.14 : 1.0
      this.emitJet(from1, mainTo, hold.jet.r * scaleR, hold.jet, time, 0, mainN, puffScale, isMecha)

      let dualFrom: Readonly<Vec3> | null = null
      if (wantDual && slot.dualTip) {
        const from2 = slot.dualTip.worldPosition
        if (run.aim2) this.jetDualVec.set(run.aim2.x, run.aim2.y, -run.aim2.z)
        else this.jetDualVec.set(mainTo.x + (from2.x - from1.x), mainTo.y + (from2.y - from1.y), mainTo.z + (from2.z - from1.z))
        this.emitJet(from2, this.jetDualVec, hold.jet.r * scaleR, hold.jet, time + 1.7, 2.3, subN, puffScale, isMecha)
        dualFrom = from2
      }

      // 飓风吸草器专属 3D 负压旋风（风丝 + 被吸入的干草秆 + 收缩气环），双持时两把各一半
      if (hold.jet.reverse && this.vortex) {
        this.vortex.update(from1, mainTo, hold.jet.r * scaleR, time, dualFrom, dualFrom ? this.jetDualVec : null)
      } else this.vortex?.hide()

      for (let sIdx = 0; sIdx < run.sideAims.length; sIdx++) {
        const sa = run.sideAims[sIdx]
        this.jetSubVec.set(sa.x, sa.y, -sa.z)
        this.emitJet(from1, this.jetSubVec, hold.jet.r * 0.58, hold.jet, time + sIdx * 0.9, sIdx + 1, subN, puffScale, isMecha)
      }
    } else this.vortex?.hide()

    // Chips & sparks
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const c = this.chips[i]
      c.age += dt
      if (c.age >= c.life) { this.chips.splice(i, 1); continue }
      c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt
      c.vy -= (c.kind === 'fire' || c.kind === 'blue_fire' ? 3.2 : 6.8) * dt
      const fade = 1 - c.age / c.life
      if (c.kind === 'fire') {
        this.fireBatch.quad(c.x, c.y, c.z, c.len * 0.36, c.len * 0.9, c.spin, 1, 0.45 + fade * 0.45, 0.14, fade)
      } else if (c.kind === 'blue_fire') {
        this.fireBatch.quad(c.x, c.y, c.z, c.len * 0.28, c.len * 1.15, c.spin, 0.14 + fade * 0.56, 0.68 + fade * 0.28, 1.0, fade * 0.92)
      } else {
        let cr = 0.88, cg = 0.76, cb = 0.45
        let w = 0.016
        if (c.kind === 'hay') {
          w = 0.0048
        } else if (c.kind === 'hay_stalk') {
          w = 0.0145
          cr = 0.96; cg = 0.82; cb = 0.43
        } else if (c.kind === 'wood') { cr = 0.82; cg = 0.52; cb = 0.24 }
        else if (c.kind === 'feather') { cr = 0.98; cg = 0.88; cb = 0.35 }
        else if (c.kind === 'metal') { cr = 0.72; cg = 0.74; cb = 0.78 }
        else if (c.kind === 'red') { cr = 0.95; cg = 0.24; cb = 0.14 }
        this.chaffBatch.quad(c.x, c.y, c.z, w, c.len, c.spin * (0.5 + c.age), cr, cg, cb, Math.min(1, fade * 1.35))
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
    bluePlasma = false,
  ) {
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z
    const dist = Math.hypot(dx, dy, dz) || 1
    const maxLen = jet.len * (r / jet.r)
    const extent = Math.min(1, maxLen / dist)
    const sx = dx * extent, sy = dy * extent, sz = dz * extent
    const [c0, c1, c2] = jet.core
    const [o0, o1, o2] = jet.outer
    if (bluePlasma) {
      const pulse = 0.068 + 0.014 * Math.sin(t * 44 + seed)
      this.fireBatch.quad(from.x, from.y, from.z, pulse, pulse, t * 3.5, 0.08, 0.56, 1.0, 0.45)
    }
    const JET_N = jetCount
    // 反向喷流（飓风吸草器）：烟团从远端旋入喷口，抖动更宽、更淡（同 TapTap PlayerView.lua setJet 的 reverse 分支）
    const rev = jet.reverse === true
    for (let i = 0; i < JET_N; i++) {
      const phase = ((i + 0.5) / JET_N + t * (rev ? 2.8 : 2.1) + seed * 0.17) % 1
      const u = rev ? 1 - phase : phase
      const w = 0.5 + 0.5 * Math.sin(t * 35 + i * 2.3 + seed)
      const jit = r * (rev ? 0.42 : 0.22) * u
      const px = from.x + sx * u + Math.sin(i * 7.1 + t * 13) * jit
      const py = from.y + sy * u + Math.cos(i * 5.3 + t * 11) * jit + u * u * (rev ? 0.15 : 0.12)
      const pz = from.z + sz * u + Math.sin(i * 3.7 + t * 17) * jit
      const size = rev
        ? (0.025 + r * (0.1 + 0.9 * u)) * (0.85 + 0.3 * w) * puffScale
        : (0.022 + r * (0.12 + 0.88 * u)) * (0.86 + 0.28 * w) * puffScale
      let cr: number, cg: number, cb: number
      if (u < 0.22) {
        const k = u / 0.22
        cr = c0 + (o0 - c0) * k; cg = c1 + (o1 - c1) * k; cb = c2 + (o2 - c2) * k
      } else if (bluePlasma) {
        const k = (u - 0.22) / 0.78
        cr = o0 * (1 - 0.95 * k); cg = o1 * (1 - 0.58 * k); cb = o2 * (1 - 0.05 * k)
      } else {
        const k = (u - 0.22) / 0.78
        cr = o0 * (1 - 0.35 * k); cg = o1 * (1 - 0.70 * k); cb = o2 * (1 - 0.88 * k)
      }
      const fade = u > 0.84 ? (1 - u) / 0.16 : 1
      const a = (rev ? 0.21 - 0.09 * u : bluePlasma ? 0.30 - 0.12 * u : 0.34 - 0.15 * u) * fade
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
    this.vortex?.hide()
  }

  dispose() {
    this.reset()
    this.fireBatch?.dispose()
    this.smokeBatch?.dispose()
    this.chaffBatch?.dispose()
    this.vortex?.dispose()
    this.vortex = null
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
    for (const item of [...this.extraMeshes, ...this.extraMats, ...this.extraTexs]) item.destroy()
  }
}
