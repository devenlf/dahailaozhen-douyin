import {
  Color, Layers, Material, Mesh, MeshRenderer, Node, Quat, Texture2D, Vec3,
  primitives, utils,
} from 'cc'
import {
  DISASTER_DATA, ESCAPE_DATA, MONSTER_DATA, SIEGE_DATA, WINDMILL_FARM,
} from './game/config'
import type { GameSession } from './game/session'

export interface SharedSceneTextures {
  woodFloor: Texture2D
  woodWall: Texture2D
  woodBeam: Texture2D
  roof: Texture2D
  straw: Texture2D
}

function makeUnlitMat(hex: number, tex?: Texture2D, vertexColor = true): Material {
  const m = new Material()
  m.initialize({
    effectName: 'builtin-unlit',
    defines: { USE_TEXTURE: !!tex, USE_VERTEX_COLOR: vertexColor },
  })
  m.setProperty('mainColor', new Color((hex >> 16) & 255, (hex >> 8) & 255, hex & 255, 255))
  if (tex) m.setProperty('mainTexture', tex)
  return m
}

function attachMesh(parent: Node, name: string, mesh: Mesh, mat: Material): MeshRenderer {
  const n = new Node(name)
  n.layer = Layers.Enum.DEFAULT
  n.parent = parent
  const r = n.addComponent(MeshRenderer)
  r.mesh = mesh
  r.setSharedMaterial(mat, 0)
  return r
}

interface BatchStream {
  positions: number[]
  uvs: number[]
  colors: number[]
  indices: number[]
}

// Batches static Maker-coordinate (left-handed +Z) geometry into single Cocos (-Z) meshes per material.
class MeshBatch {
  private readonly streams = new Map<string, BatchStream>()
  constructor(
    private readonly parent: Node,
    private readonly mats: Record<string, Material>,
    private readonly ownedMeshes: Mesh[],
  ) {}

  private stream(key: string): BatchStream {
    let s = this.streams.get(key)
    if (!s) {
      s = { positions: [], uvs: [], colors: [], indices: [] }
      this.streams.set(key, s)
    }
    return s
  }

  private shade(nx: number, ny: number, nz: number): [number, number, number] {
    const sun = Math.max(0, -0.42 * nx + 0.78 * ny - 0.46 * nz)
    const bounce = Math.max(0, 0.35 * nx - 0.5 * ny + 0.35 * nz) * 0.12
    const amb = 0.48 + 0.08 * Math.max(0, ny)
    const v = Math.min(1, amb + 0.48 * sun + bounce)
    return [v, v * 0.97, v * 0.92]
  }

  quad(
    matKey: string,
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    uvScale = 2,
    doubleSided = false,
  ) {
    const s = this.stream(matKey)
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2]
    const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz) || 1
    nx /= nl; ny /= nl; nz /= nl
    const [cr, cg, cb] = this.shade(nx, ny, -nz)
    const uLen = Math.hypot(ux, uy, uz) / uvScale
    const vLen = Math.hypot(vx, vy, vz) / uvScale
    const base = s.positions.length / 3
    const pts = [p0, p1, p2, p3]
    const uvs = [[0, 0], [uLen, 0], [uLen, vLen], [0, vLen]]
    for (let i = 0; i < 4; i++) {
      s.positions.push(pts[i][0], pts[i][1], -pts[i][2])
      s.uvs.push(uvs[i][0], uvs[i][1])
      s.colors.push(cr, cg, cb, 1)
    }
    // Z reflection flips winding
    s.indices.push(base, base + 2, base + 1, base, base + 3, base + 2)
    if (doubleSided) {
      s.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
  }

  box(matKey: string, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, uvScale = 2) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5
    const x0 = cx - hx, x1 = cx + hx
    const y0 = cy - hy, y1 = cy + hy
    const z0 = cz - hz, z1 = cz + hz
    // +Y top
    this.quad(matKey, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], uvScale)
    // -Y bottom (skip tiny ground slabs)
    if (y0 > 0.05) this.quad(matKey, [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], uvScale)
    // +X
    this.quad(matKey, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], uvScale)
    // -X
    this.quad(matKey, [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], uvScale)
    // +Z
    this.quad(matKey, [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1], uvScale)
    // -Z
    this.quad(matKey, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0], uvScale)
  }

  beam(matKey: string, a: [number, number, number], b: [number, number, number], w: number, h: number) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-4) return
    const fx = dx / len, fy = dy / len, fz = dz / len
    let ux = 0, uy = 1, uz = 0
    if (Math.abs(fy) > 0.92) { ux = 1; uy = 0; uz = 0 }
    let rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx
    const rl = Math.hypot(rx, ry, rz) || 1
    rx = (rx / rl) * w * 0.5; ry = (ry / rl) * w * 0.5; rz = (rz / rl) * w * 0.5
    let tx = fy * rz - fz * ry, ty = fz * rx - fx * rz, tz = fx * ry - fy * rx
    const tl = Math.hypot(tx, ty, tz) || 1
    tx = (tx / tl) * h * 0.5; ty = (ty / tl) * h * 0.5; tz = (tz / tl) * h * 0.5

    const c = (base: [number, number, number], sr: number, st: number): [number, number, number] => [
      base[0] + rx * sr + tx * st,
      base[1] + ry * sr + ty * st,
      base[2] + rz * sr + tz * st,
    ]
    this.quad(matKey, c(a, -1, 1), c(b, -1, 1), c(b, 1, 1), c(a, 1, 1), 1.5)
    this.quad(matKey, c(a, 1, -1), c(b, 1, -1), c(b, -1, -1), c(a, -1, -1), 1.5)
    this.quad(matKey, c(a, 1, 1), c(b, 1, 1), c(b, 1, -1), c(a, 1, -1), 1.5)
    this.quad(matKey, c(a, -1, -1), c(b, -1, -1), c(b, -1, 1), c(a, -1, 1), 1.5)
  }

  cylinder(matKey: string, a: [number, number, number], b: [number, number, number], r0: number, r1: number, segs = 12, uvScale = 2) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    if (len < 1e-4) return
    const fx = dx / len, fy = dy / len, fz = dz / len
    let ux = 0, uy = 1, uz = 0
    if (Math.abs(fy) > 0.92) { ux = 0; uy = 0; uz = 1 }
    let rx = uy * fz - uz * fy, ry = uz * fx - ux * fz, rz = ux * fy - uy * fx
    const rl = Math.hypot(rx, ry, rz) || 1
    rx /= rl; ry /= rl; rz /= rl
    const tx = fy * rz - fz * ry, ty = fz * rx - fx * rz, tz = fx * ry - fy * rx

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2
      const a1 = ((i + 1) / segs) * Math.PI * 2
      const c0 = Math.cos(a0), s0 = Math.sin(a0)
      const c1 = Math.cos(a1), s1 = Math.sin(a1)
      const p0: [number, number, number] = [a[0] + (rx * c0 + tx * s0) * r0, a[1] + (ry * c0 + ty * s0) * r0, a[2] + (rz * c0 + tz * s0) * r0]
      const p1: [number, number, number] = [a[0] + (rx * c1 + tx * s1) * r0, a[1] + (ry * c1 + ty * s1) * r0, a[2] + (rz * c1 + tz * s1) * r0]
      const p2: [number, number, number] = [b[0] + (rx * c1 + tx * s1) * r1, b[1] + (ry * c1 + ty * s1) * r1, b[2] + (rz * c1 + tz * s1) * r1]
      const p3: [number, number, number] = [b[0] + (rx * c0 + tx * s0) * r1, b[1] + (ry * c0 + ty * s0) * r1, b[2] + (rz * c0 + tz * s0) * r1]
      this.quad(matKey, p0, p3, p2, p1, uvScale)
    }
  }

  finish() {
    for (const [key, s] of this.streams) {
      if (!s.indices.length) continue
      const mat = this.mats[key]
      if (!mat) continue
      // Split if vertices > 60000
      if (s.positions.length / 3 <= 60000) {
        const mesh = utils.MeshUtils.createMesh({
          positions: s.positions,
          uvs: s.uvs,
          colors: s.colors,
          indices: s.indices,
        }, undefined, { calculateBounds: true })
        this.ownedMeshes.push(mesh)
        attachMesh(this.parent, 'Batch_' + key, mesh, mat)
      }
    }
    this.streams.clear()
  }
}

export interface VenueStage {
  node: Node
  update(run: GameSession, time: number, dt: number): void
  dispose(): void
}

function createGradientSkyDome(
  parent: Node,
  zenith: [number, number, number],
  horizon: [number, number, number],
  ground: [number, number, number],
  skyExp: number,
  ownedMeshes: Mesh[],
  ownedMats: Material[],
): Node {
  const R = 195
  const rings = 18
  const segs = 28
  const positions: number[] = []
  const colors: number[] = []
  const indices: number[] = []

  for (let r = 0; r <= rings; r++) {
    const v = r / rings
    const phi = (v - 0.5) * Math.PI // -pi/2 .. +pi/2
    const y = Math.sin(phi)
    const cr = Math.cos(phi)
    let crCol: number, cgCol: number, cbCol: number
    if (y >= 0) {
      const k = Math.pow(y, skyExp)
      crCol = horizon[0] + (zenith[0] - horizon[0]) * k
      cgCol = horizon[1] + (zenith[1] - horizon[1]) * k
      cbCol = horizon[2] + (zenith[2] - horizon[2]) * k
    } else {
      const k = Math.min(1, Math.pow(-y, 0.55) * 1.4)
      crCol = horizon[0] + (ground[0] - horizon[0]) * k
      cgCol = horizon[1] + (ground[1] - horizon[1]) * k
      cbCol = horizon[2] + (ground[2] - horizon[2]) * k
    }
    const boost = 1.08
    crCol = Math.min(1, crCol * boost)
    cgCol = Math.min(1, cgCol * boost)
    cbCol = Math.min(1, cbCol * boost)

    for (let s = 0; s <= segs; s++) {
      const theta = (s / segs) * Math.PI * 2
      positions.push(Math.cos(theta) * cr * R, y * R, Math.sin(theta) * cr * R)
      colors.push(crCol, cgCol, cbCol, 1)
    }
  }
  const stride = segs + 1
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s
      const b = a + 1
      const c = a + stride
      const d = c + 1
      // Inverted winding so inside of sphere is visible
      indices.push(a, b, d, a, d, c)
    }
  }
  const mesh = utils.MeshUtils.createMesh({ positions, colors, indices }, undefined, { calculateBounds: true })
  const mat = makeUnlitMat(0xffffff, undefined, true)
  ownedMeshes.push(mesh)
  ownedMats.push(mat)
  return attachMesh(parent, 'GradientSkyDome', mesh, mat).node
}

function createFarmPalette(tex: SharedSceneTextures, ownedMats: Material[]) {
  const add = (hex: number, t?: Texture2D, vc = true) => {
    const m = makeUnlitMat(hex, t, vc)
    ownedMats.push(m)
    return m
  }
  const siding = add(0xd6be9e, tex.woodWall)
  return {
    wood: add(0xc8a478, tex.woodBeam),
    planks: add(0xdcc29a, tex.woodFloor),
    siding,
    red: add(0xa83824),
    roof: add(0xb8c2c8, tex.roof),
    grass: add(0x7c7448),
    earth: add(0xa88f6c),
    field: add(0x7c6445),
    stone: add(0x9c9586),
    metal: add(0xa8b4b8),
    cream: add(0x566c49),
    pale: add(0xe5d4b4, tex.woodBeam),
    dark: add(0x232622),
    window: add(0x4b6a7a),
    hay: add(0xe5d3a8, tex.straw),
    leaf1: add(0x4f6d2e),
    leaf2: add(0x6c7c36),
    leaf3: add(0x887436),
    // Non-vertex-color materials for primitives.* dynamic nodes
    haySolid: add(0xe8d7ab, tex.straw, false),
    redSolid: add(0xa82e1b, undefined, false),
    darkSolid: add(0x1f140d, undefined, false),
    creamSolid: add(0xf2dca0, undefined, false),
    woodSolid: add(0x6e3b18, tex.woodBeam, false),
    gold: add(0xe6b64c, undefined, false),
    white: add(0xf5efe2, undefined, false),
    signal: add(0xff7a18, undefined, false),
    glint: add(0xffe872, undefined, false),
  }
}

// ==================== Windmill Farm Stage ====================
export function createWindmillFarmStage(parent: Node, tex: SharedSceneTextures, includeMonster = false): VenueStage {
  const root = new Node(includeMonster ? 'StrawMonsterFarm' : 'WindmillFarm')
  root.parent = parent
  const ownedMeshes: Mesh[] = []
  const ownedMats: Material[] = []
  const mats = createFarmPalette(tex, ownedMats)

  createGradientSkyDome(root, [0.23, 0.34, 0.48], [0.74, 0.76, 0.72], [0.29, 0.32, 0.25], 0.65, ownedMeshes, ownedMats)

  const groundY = (x: number, z: number) => {
    const edge = Math.max(0, Math.hypot(x, z) - 58)
    const rise = Math.min(1, edge / 55)
    return rise * (7 + 5 * Math.sin(x / 47 + 0.8) * Math.cos(z / 61) + 3 * Math.sin((x + z) / 24) + 1.4 * Math.cos(z / 13)) - 0.02
  }

  const b = new MeshBatch(root, mats, ownedMeshes)
  const step = 12
  for (let x = -180; x < 180; x += step) {
    for (let z = -180; z < 180; z += step) {
      b.quad(
        'grass',
        [x, groundY(x, z), z],
        [x, groundY(x, z + step), z + step],
        [x + step, groundY(x + step, z + step), z + step],
        [x + step, groundY(x + step, z), z],
        6,
      )
    }
  }
  for (const o of WINDMILL_FARM.objects) {
    if (o.name === 'FarmGround') continue
    const [cx, cy, cz] = o.center
    const [sx, sy, sz] = o.size
    b.box(o.material === 'red' ? 'siding' : o.material, cx, cy, cz, sx, sy, sz, o.material === 'earth' || o.material === 'field' ? 4 : 2)
  }
  // Deck cross-braces
  for (const sign of [-1, 1]) {
    const z = sign * 20.5
    for (const x of [3.3, 10.0, 16.7]) {
      for (const edge of [-1, 1]) {
        const pz = z + edge * 1.55
        b.beam('wood', [x - 3, 2.6, pz], [x + 3, 5.65, pz], 0.17, 0.17)
        b.beam('wood', [x + 3, 2.6, pz], [x - 3, 5.65, pz], 0.17, 0.17)
      }
    }
  }
  // Octagonal Windmill at (43, 0, 0)
  const wx = 43, wz = 0
  b.cylinder('stone', [wx, 0, wz], [wx, 1.1, wz], 4.0, 3.8, 8, 2)
  b.cylinder('siding', [wx, 1.1, wz], [wx, 14.5, wz], 3.5, 2.3, 8, 3)
  b.cylinder('roof', [wx, 14.45, wz], [wx, 18.0, wz], 3.6, 0.08, 8, 2)
  for (let i = 0; i < 8; i++) {
    const a0 = (i * Math.PI) / 4, a1 = ((i + 1) * Math.PI) / 4
    const x0 = Math.cos(a0), z0 = Math.sin(a0), x1 = Math.cos(a1), z1 = Math.sin(a1)
    b.beam('wood', [wx + x0 * 3.5, 1.1, wz + z0 * 3.5], [wx + x0 * 2.3, 14.5, wz + z0 * 2.3], 0.18, 0.18)
    b.quad('planks', [wx + x0 * 3.1, 6, wz + z0 * 3.1], [wx + x0 * 4.4, 6, wz + z0 * 4.4], [wx + x1 * 4.4, 6, wz + z1 * 4.4], [wx + x1 * 3.1, 6, wz + z1 * 3.1], 2, true)
    b.beam('cream', [wx + x0 * 4.3, 7.0, wz + z0 * 4.3], [wx + x1 * 4.3, 7.0, wz + z1 * 4.3], 0.12, 0.12)
  }
  // Two galvanized silos
  for (let i = 0; i < 2; i++) {
    const sx = 42 + i * 7, sz = 15, sh = 12 + i * 2
    b.cylinder('metal', [sx, 0, sz], [sx, sh, sz], 2.7, 2.7, 20, 2)
    b.cylinder('roof', [sx, sh, sz], [sx, sh + 2.2, sz], 2.85, 0.2, 16, 2)
  }
  // Side barn shed & hay shed
  b.box('siding', 12, 2.4, -34, 16, 4.8, 8, 3)
  b.quad('roof', [3.4, 4.8, -38.6], [20.6, 4.8, -38.6], [20.6, 7.2, -34], [3.4, 7.2, -34], 2, true)
  b.quad('roof', [20.6, 4.8, -29.4], [3.4, 4.8, -29.4], [3.4, 7.2, -34], [20.6, 7.2, -34], 2, true)
  b.box('roof', -17, 5.2, -32, 15, 0.2, 7, 2)
  for (const x of [-24, -17, -10]) {
    b.box('wood', x, 2.6, -29, 0.3, 5.2, 0.3, 1)
    b.box('wood', x, 2.6, -35, 0.3, 5.2, 0.3, 1)
  }
  for (let i = 0; i < 8; i++) {
    b.box('hay', -22 + (i % 4) * 3.2, 0.8 + Math.floor(i / 4) * 1.5, -32, 2.4, 1.4, 2.2, 1.5)
  }
  // Surrounding trees
  const treeCoords: [number, number, number][] = [
    [-46, -28, 1], [-48, 18, 2], [-30, 34, 3], [0, 36, 1], [28, 34, 2],
    [52, -24, 3], [50, 28, 1], [-22, -44, 2], [32, -40, 1],
  ]
  treeCoords.forEach(([tx, tz, kind], idx) => {
    const h = 7 + (idx % 3) * 1.8
    b.cylinder('wood', [tx, 0, tz], [tx, 2.6, tz], 0.42, 0.32, 7, 1)
    b.cylinder(('leaf' + kind) as any, [tx, 2.2, tz], [tx, h, tz], 3.2, 0.2, 7, 2)
  })
  b.finish()

  // Animated Windmill Rotor at (39, 12.3, 0)
  const rotor = new Node('WindmillRotor')
  rotor.parent = root
  rotor.setPosition(39.0, 12.3, 0)
  const rb = new MeshBatch(rotor, mats, ownedMeshes)
  rb.cylinder('metal', [-0.5, 0, 0], [1.0, 0, 0], 0.42, 0.42, 12, 1)
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2
    const cy = Math.cos(ang), cz = Math.sin(ang)
    rb.beam('wood', [0, 0, 0], [0, cy * 8.4, cz * 8.4], 0.22, 0.24)
    for (let s = 2.6; s <= 8.0; s += 0.65) {
      rb.beam('pale', [-0.1, cy * s - cz * 0.1, cz * s + cy * 0.1], [-0.1, cy * s + cz * 1.5, cz * s - cy * 1.5], 0.08, 0.28)
    }
  }
  rb.finish()

  // Optional StrawMonster animated character parts
  let monsterView: ReturnType<typeof createMonsterParts> | null = null
  if (includeMonster) {
    monsterView = createMonsterParts(root, mats, ownedMeshes)
  }

  return {
    node: root,
    update(run, time) {
      rotor.setRotationFromEuler((time * 15) % 360, 0, 0)
      if (monsterView && run.monster) monsterView.update(run, time)
    },
    dispose() {
      root.destroy()
      for (const m of [...ownedMeshes, ...ownedMats]) m.destroy()
    },
  }
}

function createMonsterParts(root: Node, mats: Record<string, Material>, ownedMeshes: Mesh[]) {
  const sphereMesh = utils.MeshUtils.createMesh(primitives.sphere(0.5, { segments: 14 }))
  const boxMesh = utils.MeshUtils.createMesh(primitives.box({ width: 1, height: 1, length: 1 }))
  const brimMesh = utils.MeshUtils.createMesh(primitives.cylinder(2.35, 2.35, 0.16, { radialSegments: 24 }))
  const crownMesh = utils.MeshUtils.createMesh(primitives.cylinder(1.05, 1.35, 0.8, { radialSegments: 20 }))
  const bandMesh = utils.MeshUtils.createMesh(primitives.cylinder(1.30, 1.34, 0.18, { radialSegments: 20 }))
  ownedMeshes.push(sphereMesh, boxMesh, brimMesh, crownMesh, bandMesh)

  const face = new Node('MonsterFace')
  face.parent = root
  const eyes: Node[] = []
  for (const sign of [-1, 1]) {
    const eye = attachMesh(face, 'Eye', sphereMesh, mats.creamSolid).node
    eye.setPosition(-1.64, 0.18, -sign * 0.7)
    eye.setScale(0.36, 0.86, 0.76)
    const pupil = attachMesh(eye, 'Pupil', sphereMesh, mats.darkSolid).node
    pupil.setPosition(-0.42, 0, 0)
    pupil.setScale(0.5, 0.55, 0.58)
    eyes.push(eye)
    const brow = attachMesh(face, 'Brow', boxMesh, mats.darkSolid).node
    brow.setPosition(-1.73, 0.72, -sign * 0.7)
    brow.setScale(0.10, 0.13, 0.80)
    brow.setRotationFromEuler(-sign * 18, 0, 0)
  }
  const nose = attachMesh(face, 'Nose', sphereMesh, mats.redSolid).node
  nose.setPosition(-1.83, -0.18, 0)
  nose.setScale(0.64, 0.46, 0.48)
  for (let i = -3; i <= 3; i++) {
    const st = attachMesh(face, 'Stitch', boxMesh, mats.darkSolid).node
    st.setPosition(-1.68, -0.60 + Math.abs(i) * 0.05, -i * 0.23)
    st.setScale(0.08, 0.19, 0.07)
  }
  const tuftBatch = new MeshBatch(face, mats, ownedMeshes)
  for (let i = 1; i <= 18; i++) {
    const a = i * 2.399
    const z = Math.sin(a) * 1.7
    tuftBatch.beam('hay', [Math.cos(a) * 1.5, 0.85, z], [Math.cos(a) * 2.0, 1.55 + (i % 3) * 0.13, z * 1.25], 0.055, 0.045)
  }
  tuftBatch.finish()

  const hat = new Node('StrawHat')
  hat.parent = root
  attachMesh(hat, 'Brim', brimMesh, mats.haySolid)
  const crown = attachMesh(hat, 'Crown', crownMesh, mats.haySolid).node
  crown.setPosition(0, 0.43, 0)
  const band = attachMesh(hat, 'Band', bandMesh, mats.redSolid).node
  band.setPosition(0, 0.18, 0)

  const mouth = attachMesh(root, 'InhaleMouth', sphereMesh, mats.darkSolid).node
  mouth.setPosition(0.88, 3.8 + MONSTER_DATA.baseY, 0)

  const frame = new Node('BreakableFrame')
  frame.parent = root
  const frameBatch = new MeshBatch(frame, mats, ownedMeshes)
  frameBatch.box('wood', 4, 4.5, 0, 0.24, 9, 0.24, 1)
  frameBatch.box('wood', 4, 4.9 + MONSTER_DATA.baseY, 0, 0.20, 0.20, 8, 1)
  frameBatch.finish()

  const arm = attachMesh(root, 'ReachingArm', boxMesh, mats.haySolid).node
  const hand = attachMesh(root, 'GrabbingHand', sphereMesh, mats.haySolid).node
  hand.setScale(1.2, 0.84, 1.2)
  const weak = attachMesh(root, 'Weakpoint', sphereMesh, mats.signal).node

  const warnMarks: Node[] = []
  for (let i = 0; i < 20; i++) {
    const m = attachMesh(root, 'Warn', boxMesh, mats.signal).node
    m.setScale(0.22, 0.08, 0.48)
    m.active = false
    warnMarks.push(m)
  }

  return {
    update(run: GameSession, time: number) {
      const m = run.monster!
      const awake = m.phase !== 'grace'
      const defeated = m.phase === 'defeated'
      const blink = time % 4.6 > 4.4 ? 0.15 : 1
      for (const e of eyes) e.setScale(0.36, awake ? 0.86 * blink : 0.16, 0.76)

      let top = 0
      for (const [px, pz] of [[4, 0], [4, -0.8], [4, 0.8], [3.4, 0], [4.6, 0]]) {
        top = Math.max(top, run.grid.supportY(px, 13, pz))
      }
      const headY = Math.max(0.8, Math.min(7.3 + MONSTER_DATA.baseY, top - 1.45))
      frame.setScale(1, Math.max(0.05, Math.min(1, top / 9)), 1)
      face.active = !defeated && m.bodyRatio > 0.08
      face.setPosition(4, headY, 0)
      face.setRotationFromEuler(awake ? Math.sin(time * 1.8) * 2 : 0, 0, m.phase === 'stunned' ? Math.sin(time * 22) * 5 : 0)

      const sucking = m.phase === 'refill'
      mouth.active = awake && !defeated && m.bodyRatio > 0.12
      mouth.setScale(0.26, sucking ? 1.4 + Math.sin(time * 12) * 0.12 : 0.44, sucking ? 1.5 : 1.16)

      const drop = defeated ? Math.min(1, m.timer / 1.3) : 0
      hat.setPosition(4 - drop * 2, Math.max(0.14, top + 0.1) * (1 - drop) + 0.14 * drop, 0)
      hat.setRotationFromEuler(-5 + drop * 18, 0, 7 + (1 - m.bodyRatio) * 15)

      const active = m.active()
      const reach = active || m.phase === 'stunned'
      const w = MONSTER_DATA.weakpoint
      weak.active = active
      weak.setPosition(w.x, w.y, -w.z)
      const pulse = 1.3 * (1.05 + Math.sin(time * 9) * 0.14)
      weak.setScale(pulse, pulse, pulse)

      arm.active = reach
      hand.active = reach
      if (reach) {
        const sx = 4, sy = 7.4, sz = (m.target?.z ?? 0) < 0 ? -3.2 : 3.2
        hand.setPosition(w.x, w.y, -w.z)
        arm.setPosition((sx + w.x) * 0.5, (sy + w.y) * 0.5, -(sz + w.z) * 0.5)
        const len = Math.hypot(w.x - sx, w.y - sy, w.z - sz)
        arm.setScale(0.36, Math.max(0.2, len), 0.36)
        const dir = new Vec3(w.x - sx, w.y - sy, -(w.z - sz)).normalize()
        const q = new Quat()
        Quat.rotationTo(q, Vec3.UP, dir)
        arm.setRotation(q)
      }

      const showWarn = m.target !== null && (m.phase === 'refill_windup' || m.phase === 'refill')
      for (let i = 0; i < warnMarks.length; i++) {
        const node = warnMarks[i]
        node.active = showWarn
        if (showWarn && m.target) {
          const a = (i / warnMarks.length) * Math.PI * 2
          const wx = m.target.x + Math.cos(a) * MONSTER_DATA.refillRadius
          const wz = m.target.z + Math.sin(a) * MONSTER_DATA.refillRadius
          const wy = run.grid.supportY(wx, 4, wz) + 0.08
          node.setPosition(wx, wy, -wz)
          node.setRotationFromEuler(0, (-a * 180) / Math.PI, 0)
        }
      }
    },
  }
}

// ==================== Escape Field Stage ====================
export function createEscapeStage(parent: Node, tex: SharedSceneTextures): VenueStage {
  const root = new Node('EscapeStage')
  root.parent = parent
  const ownedMeshes: Mesh[] = []
  const ownedMats: Material[] = []
  const add = (hex: number, t?: Texture2D, vc = true) => {
    const m = makeUnlitMat(hex, t, vc)
    ownedMats.push(m)
    return m
  }
  const mats = {
    wood: add(0xc49c6e, tex.woodBeam),
    plank: add(0xb88c60, tex.woodWall),
    dirt: add(0x7c6244),
    grass: add(0x6d8749),
    trim: add(0x7d3b28),
    exit: add(0xffd668, undefined, false),
    copper: add(0xd87e3a),
    steel: add(0x9ab0ba),
    white: add(0xf2dfb8),
    red: add(0xc44327),
    marker: add(0xff6b22, undefined, false),
    side: add(0xffbe3b, undefined, false),
  }

  const map = new MeshBatch(root, mats, ownedMeshes)
  createGradientSkyDome(root, [0.26, 0.44, 0.67], [0.76, 0.81, 0.76], [0.40, 0.40, 0.25], 0.65, ownedMeshes, ownedMats)
  map.box('dirt', 0, -0.15, 0, 120, 0.30, 68, 5)
  map.box('grass', 75, -0.16, 0, 42, 0.30, 82, 5)
  for (const b of ESCAPE_DATA.boxes) {
    const w = b[3] - b[0], h = b[4] - b[1], d = b[5] - b[2]
    const cx = b[0] + w * 0.5, cy = b[1] + h * 0.5, cz = b[2] + d * 0.5
    map.box('plank', cx, cy, cz, w, h, d, 2.5)
    if (h > 5) {
      map.box('wood', cx, b[4] - 0.13, cz, w + 0.08, 0.25, d + 0.08, 2)
      map.box('trim', cx, b[4] - 1.3, cz, w + 0.04, 0.36, d + 0.04, 2)
    }
  }
  for (const z of [-2.15, 2.15]) {
    map.box('wood', 56.25, 2.6, z, 0.68, 5.2, 0.45, 1.5)
    map.box('exit', 55.89, 3.3, z, 0.08, 0.26, 0.38, 1)
  }
  map.box('trim', 56.25, 5.0, 0, 0.7, 0.45, 4.8, 2)
  map.box('exit', 55.88, 5.04, 0, 0.05, 0.12, 1.5, 1)
  map.finish()

  const markerNodes = new Map<string, Node>()
  for (const g of ESCAPE_DATA.groups) {
    const n = new Node('Ignite_' + g.id)
    n.parent = root
    const mb = new MeshBatch(n, mats, ownedMeshes)
    mb.box(g.side ? 'side' : 'marker', g.x - 0.05, 1.4, g.z, 0.06, 0.22, 0.88, 1)
    mb.finish()
    markerNodes.set(g.id, n)
  }

  const partNodes = new Map<number, Node>()
  for (const p of ESCAPE_DATA.points) {
    const n = new Node('Salvage_' + p.id)
    n.parent = root
    n.setPosition(p.x, p.y, -(p.z + (p.lip || 0)))
    const pb = new MeshBatch(n, mats, ownedMeshes)
    if (p.kind === 1) pb.cylinder('copper', [-0.14, 0.05, 0], [0.17, 0.05, 0], 0.10, 0.065, 10, 1)
    else if (p.kind === 2) {
      pb.cylinder('steel', [0, -0.04, 0], [0, 0.13, 0], 0.065, 0.065, 8, 1)
      pb.cylinder('white', [0, 0.10, 0], [0, 0.24, 0], 0.05, 0.034, 8, 1)
    } else if (p.kind === 3) {
      pb.cylinder('steel', [0, -0.02, 0], [0, 0.05, 0], 0.15, 0.15, 12, 1)
    } else {
      pb.cylinder('red', [-0.14, 0.065, 0], [0.14, 0.065, 0], 0.09, 0.09, 10, 1)
      pb.cylinder('white', [-0.03, 0.065, 0], [0.03, 0.065, 0], 0.10, 0.10, 10, 1)
    }
    pb.finish()
    partNodes.set(p.id, n)
  }

  return {
    node: root,
    update(run, time) {
      const esc = run.escape
      if (!esc) return
      for (const g of ESCAPE_DATA.groups) {
        const mn = markerNodes.get(g.id)
        if (mn) mn.active = esc.active[g.id] === undefined
      }
      for (const p of ESCAPE_DATA.points) {
        const pn = partNodes.get(p.id)
        if (!pn) continue
        const show = !esc.collected.has(p.id) && (esc.visible.has(p.id) || p.lip !== undefined || p.depth === 'open')
        pn.active = show
        if (show) pn.setRotationFromEuler(0, (time * 55 + p.id * 29) % 360, 0)
      }
    },
    dispose() {
      root.destroy()
      for (const m of [...ownedMeshes, ...ownedMats]) m.destroy()
    },
  }
}

// ==================== Siege Stage ====================
export function createSiegeStage(parent: Node, tex: SharedSceneTextures): VenueStage {
  const root = new Node('SiegeStage')
  root.parent = parent
  const ownedMeshes: Mesh[] = []
  const ownedMats: Material[] = []
  const mats = createFarmPalette(tex, ownedMats)

  const b = new MeshBatch(root, mats, ownedMeshes)
  createGradientSkyDome(root, [0.24, 0.40, 0.58], [0.72, 0.75, 0.72], [0.29, 0.31, 0.19], 0.60, ownedMeshes, ownedMats)
  b.box('grass', 0, -0.18, 0, 210, 0.32, 190, 8)
  b.box('earth', 0, -0.015, 0, 160, 0.03, 140, 4)
  b.box('field', 0, 0.004, 0, 152, 0.01, 10, 3)
  b.box('field', 0, 0.005, 0, 10, 0.01, 132, 3)

  for (const sign of [-1, 1]) {
    for (let x = -78; x <= 78; x += 6) {
      if (Math.abs(x) > 7) {
        b.box('wood', x, 1, sign * 70, 0.22, 2, 0.22, 1)
        b.box('wood', x + 2.8, 0.65, sign * 70, 5.6, 0.13, 0.13, 1)
        b.box('wood', x + 2.8, 1.5, sign * 70, 5.6, 0.13, 0.13, 1)
      }
    }
    for (let z = -66; z <= 66; z += 6) {
      if (Math.abs(z) > 7) {
        b.box('wood', sign * 80, 1, z, 0.22, 2, 0.22, 1)
        b.box('wood', sign * 80, 0.65, z + 2.8, 0.13, 0.13, 5.6, 1)
        b.box('wood', sign * 80, 1.5, z + 2.8, 0.13, 0.13, 5.6, 1)
      }
    }
  }
  for (const ln of SIEGE_DATA.lanes) {
    const sideways = ln.x === 0
    for (const sign of [-1, 1]) {
      b.box('wood', ln.x + (sideways ? sign * 5 : 0), 2.8, ln.z + (sideways ? 0 : sign * 5), 0.35, 5.6, 0.35, 1)
    }
    b.box('red', ln.x, 5.4, ln.z, sideways ? 10.5 : 0.3, 0.7, sideways ? 0.3 : 10.5, 2)
    for (let i = 1; i <= 7; i++) {
      const t = i / 8
      const x = ln.x + (ln.tx - ln.x) * t, z = ln.z + (ln.tz - ln.z) * t
      b.box('gold', x, 0.02, z, sideways ? 3 : 0.6, 0.02, sideways ? 0.6 : 3, 1)
    }
  }
  b.finish()

  // Reusable scarecrow runner mesh
  const runnerNode = new Node('TempRunner')
  const runnerBatch = new MeshBatch(runnerNode, mats, ownedMeshes)
  runnerBatch.cylinder('hay', [0, 0, 0], [0, 2.3, 0], 0.65, 0.85, 10, 1.5)
  runnerBatch.beam('hay', [-1.35, 1.85, 0], [1.35, 1.85, 0], 0.32, 0.32)
  runnerBatch.cylinder('hay', [0, 2.3, 0], [0, 3.05, 0], 0.48, 0.42, 10, 1)
  runnerBatch.cylinder('wood', [0, 3.02, 0], [0, 3.14, 0], 0.95, 0.95, 12, 1)
  runnerBatch.cylinder('red', [0, 3.14, 0], [0, 3.55, 0], 0.52, 0.36, 10, 1)
  // Collect meshes from temp runner into a prototype
  const bodyMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.65, 0.8, 2.5, { radialSegments: 10 }))
  const armMesh = utils.MeshUtils.createMesh(primitives.box({ width: 2.6, height: 0.34, length: 0.34 }))
  const headMesh = utils.MeshUtils.createMesh(primitives.sphere(0.46, { segments: 10 }))
  const hatMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.15, 0.98, 0.55, { radialSegments: 12 }))
  const ringMesh = utils.MeshUtils.createMesh(primitives.torus(2.6, 0.06, { radialSegments: 8, tubularSegments: 28 }))
  ownedMeshes.push(bodyMesh, armMesh, headMesh, hatMesh, ringMesh)
  runnerNode.destroy()

  const scorchMat = makeUnlitMat(0x5c361a, tex.straw, false)
  ownedMats.push(scorchMat)

  const runnerViews = new Map<number, { root: Node; body: MeshRenderer; arms: MeshRenderer }>()
  const hintRing = attachMesh(root, 'SearchHintRing', ringMesh, mats.gold).node
  hintRing.active = false

  return {
    node: root,
    update(run, time) {
      const sg = run.siege
      if (!sg) return
      for (const r of sg.runners) {
        let v = runnerViews.get(r.id)
        if (!v) {
          const rn = new Node('Scarecrow_' + r.id)
          rn.parent = root
          const body = attachMesh(rn, 'Torso', bodyMesh, mats.haySolid)
          body.node.setPosition(0, 1.25, 0)
          const arms = attachMesh(rn, 'Arms', armMesh, mats.haySolid)
          arms.node.setPosition(0, 1.95, 0)
          const head = attachMesh(rn, 'Head', headMesh, mats.haySolid).node
          head.setPosition(0, 2.8, 0)
          const hat = attachMesh(rn, 'Hat', hatMesh, mats.redSolid).node
          hat.setPosition(0, 3.25, 0)
          for (const sx of [-0.16, 0.16]) {
            const eye = attachMesh(head, 'Eye', headMesh, mats.signal).node
            eye.setPosition(sx, 0.06, -0.40)
            eye.setScale(0.16, 0.16, 0.12)
          }
          v = { root: rn, body, arms }
          runnerViews.set(r.id, v)
        }
        v.root.active = r.state !== 'merged' && r.left > 0
        if (!v.root.active) continue
        v.root.setPosition(r.x, 0, -r.z)
        const yaw = (Math.atan2(r.dx, r.dz) * 180) / Math.PI
        const hpRatio = Math.max(0.25, r.left / SIEGE_DATA.bodyTicks)
        const hot = run.playTime - r.scorchAt < 0.45
        v.body.setSharedMaterial(hot ? scorchMat : mats.haySolid, 0)
        if (r.state === 'fallen') {
          v.root.setRotationFromEuler(82, -yaw, 0)
          v.root.setScale(1, hpRatio, 1)
        } else {
          const waddle = Math.sin(time * 7 + r.id) * 6
          v.root.setRotationFromEuler(0, -yaw, waddle)
          v.root.setScale(0.85 + 0.15 * hpRatio, 0.75 + 0.25 * hpRatio, 0.85 + 0.15 * hpRatio)
        }
      }

      const hint = sg.needleHint()
      hintRing.active = Boolean(hint)
      if (hint) {
        hintRing.setPosition(hint.x, 0.12, -hint.z)
        const s = 1 + 0.05 * Math.sin(time * 4)
        hintRing.setScale(s, 1, s)
      }
    },
    dispose() {
      root.destroy()
      for (const m of [...ownedMeshes, ...ownedMats]) m.destroy()
    },
  }
}

// ==================== Disaster Overlay Stage (inside Barn) ====================
export function createDisasterStage(parent: Node): VenueStage {
  const root = new Node('DisasterDevices')
  root.parent = parent
  const boxMesh = utils.MeshUtils.createMesh(primitives.box({ width: 0.46, height: 0.68, length: 0.36 }))
  const beaconMesh = utils.MeshUtils.createMesh(primitives.sphere(0.16, { segments: 10 }))
  const frameMesh = utils.MeshUtils.createMesh(primitives.torus(0.75, 0.04, { radialSegments: 6, tubularSegments: 18 }))

  const matLocked = makeUnlitMat(0x52585c, undefined, false)
  const matActive = makeUnlitMat(0xffae2b, undefined, false)
  const matDone = makeUnlitMat(0x47c96a, undefined, false)
  const matBody = makeUnlitMat(0x3a464e, undefined, false)
  const matClump = makeUnlitMat(0xf5f2e8, undefined, false)

  const devMap = new Map<string, { root: Node; lamp: MeshRenderer }>()
  for (const id of Object.keys(DISASTER_DATA.devices)) {
    const d = DISASTER_DATA.devices[id]
    const n = new Node('Dev_' + id)
    n.parent = root
    n.setPosition(d.x, 0.75, -d.z)
    attachMesh(n, 'Box', boxMesh, matBody)
    const lamp = attachMesh(n, 'Lamp', beaconMesh, matLocked)
    lamp.node.setPosition(0, 0.52, 0)
    devMap.set(id, { root: n, lamp })
  }

  const clumpMap = new Map<string, Node>()
  for (const c of DISASTER_DATA.clumps) {
    const n = attachMesh(root, 'Clump_' + c.id, frameMesh, matClump).node
    n.setPosition(c.x, 0.14, -c.z)
    clumpMap.set(c.id, n)
  }

  return {
    node: root,
    update(run, time) {
      const ds = run.disaster
      if (!ds) return
      for (const [id, view] of devMap) {
        const d = DISASTER_DATA.devices[id]
        const task = ds.tasks[d.round - 1]
        const done = Boolean(task?.parts[id])
        const active = d.round <= ds.round && !done
        view.root.active = d.round <= ds.round || d.round <= 7
        view.lamp.setSharedMaterial(done ? matDone : active && ds.ready(id) ? matActive : matLocked, 0)
        const pulse = active && ds.ready(id) ? 1 + 0.25 * Math.sin(time * 7) : 1
        view.lamp.node.setScale(pulse, pulse, pulse)
      }
      for (const c of DISASTER_DATA.clumps) {
        const cn = clumpMap.get(c.id)
        if (!cn) continue
        const task = ds.tasks[c.round - 1]
        cn.active = c.round <= ds.round && !task?.clumps[c.id]
      }
    },
    dispose() {
      root.destroy()
      for (const m of [boxMesh, beaconMesh, frameMesh, matLocked, matActive, matDone, matBody, matClump]) {
        m.destroy()
      }
    },
  }
}
