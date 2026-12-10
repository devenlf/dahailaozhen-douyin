import {
  Asset, AssetManager, BufferAsset, Camera, Color, ImageAsset, Layers, Material, Mesh, MeshRenderer, Node,
  Quat, Texture2D, Vec3, assetManager, primitives, resources, utils,
} from 'cc'
import { barnGeometry, barnParts, grandParts, lightBarn, texturedParts } from './Barn'
import { CAMERA_CFG, HAY_CFG, PLAYER_CFG, SKILL_TREE, STEP_SEC, TOOLS, type Point3, type VenueId } from './game/config'
import type { AnimalEntity, BubblePickup, CrateItem } from './game/crates_animals'
import type { GrassGrid } from './game/grid'
import type { GameSession } from './game/session'
import { Player } from './game/systems'
import { grassGeometry } from './HayGeometry'
import { HayStalks } from './HayStalks'
import { attachRenderer, BillboardBatch, poseQuat, Props } from './Props'
import {
  createDisasterStage, createEscapeStage, createSiegeStage, createWindmillFarmStage,
  type SharedSceneTextures, type VenueStage,
} from './SceneWorlds'

const put = (node: Node, x: number, y: number, z: number) => node.setPosition(x, y, -z)

// 大谷仓模型单独成包（assets/grand），抖音小游戏里每个分包不能超过 4MB。
const SPLIT_BUNDLES = ['grand']
const bundleCache = new Map<string, Promise<AssetManager.Bundle>>()

function getBundle(name: string): Promise<AssetManager.Bundle> {
  let p = bundleCache.get(name)
  if (!p) {
    p = new Promise((resolve, reject) => assetManager.loadBundle(name, (err, b) => (err ? reject(err) : resolve(b))))
    p.catch(() => bundleCache.delete(name))
    bundleCache.set(name, p)
  }
  return p
}

export function loadAsset<T extends Asset>(path: string, type: new () => T): Promise<T> {
  const slash = path.indexOf('/')
  const head = slash > 0 ? path.slice(0, slash) : ''
  if (SPLIT_BUNDLES.includes(head)) {
    return getBundle(head).then(b => new Promise<T>((resolve, reject) => b.load(path.slice(slash + 1), type, (err, asset) => (err ? reject(err) : resolve(asset as T)))))
  }
  return new Promise((resolve, reject) => resources.load(path, type, (err, asset) => (err ? reject(err) : resolve(asset))))
}

async function loadTexture(path: string, repeat = true): Promise<Texture2D> {
  const tex = new Texture2D()
  if (repeat) tex.setWrapMode(Texture2D.WrapMode.REPEAT, Texture2D.WrapMode.REPEAT)
  tex.setMipFilter(Texture2D.Filter.LINEAR)
  tex.image = await loadAsset(path, ImageAsset)
  return tex
}

function unlitMat(hex: number, tex?: Texture2D, vertexColors = false, technique = 0): Material {
  const m = new Material()
  m.initialize({
    effectName: 'builtin-unlit',
    technique,
    defines: { USE_TEXTURE: !!tex, USE_VERTEX_COLOR: vertexColors },
  })
  m.setProperty('mainColor', new Color((hex >> 16) & 255, (hex >> 8) & 255, hex & 255, 255))
  if (tex) m.setProperty('mainTexture', tex)
  return m
}

interface HayChunkSlot {
  renderer: MeshRenderer
  vertices: number
  indices: number
  wide: boolean
}

const nextPow2 = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(64, n)))

interface RouletteSeqStep { t: number; buff: string }

function buildRouletteSchedule(order: string[], chosen: string, total: number): RouletteSeqStep[] {
  const gaps: number[] = []
  let t = 0.10, gap = 0.075
  while (t < total - 0.05) {
    gaps.push(t)
    t += gap
    if (t > total * 0.55) gap *= 1.16
  }
  const ci = Math.max(0, order.indexOf(chosen))
  const n = gaps.length
  return gaps.map((gt, idx) => ({
    t: gt,
    buff: order[((ci - (n - 1 - idx)) % order.length + order.length) % order.length],
  }))
}

export class World {
  private readonly playspace = new Node('Playspace')
  private readonly barnRoot = new Node('BarnVenue')
  private readonly grandRoot = new Node('GrandVenue')
  private readonly grass = new Node('HayField')
  private readonly fxRoot = new Node('WorldFx')
  readonly camera: Camera

  private props!: Props
  private stalks!: HayStalks
  private hayMaterial!: Material
  private sharedTex!: SharedSceneTextures

  private grandLoaded = false
  private grandLoading: Promise<void> | null = null
  private currentVenue: VenueId | '' = ''
  private dynamicStage: VenueStage | null = null
  private disasterStage: VenueStage | null = null

  private readonly hayChunks = new Map<number, HayChunkSlot>()
  private readonly ownedMeshes: Mesh[] = []
  private readonly ownedMats: Material[] = []
  private readonly ownedTextures: Texture2D[] = []

  // Needle & Stand
  private standRoot!: Node
  private standShownNeedle!: Node
  private standBeam!: Node
  private standRing!: Node
  private groundNeedle!: Node
  private groundNeedleRenderer!: MeshRenderer
  private matNeedleNormal!: Material
  private matNeedleGlint!: Material

  // Coins (world + flying, pooled to eliminate runtime Node/MeshRenderer churn)
  private readonly coinPool: { node: Node; renderer: MeshRenderer }[] = []
  private readonly coinMap = new Map<string, { slot: { node: Node; renderer: MeshRenderer }; t: number; scale: number; x: number; y: number; z: number }>()
  private readonly flyingCoins: { slot: { node: Node; renderer: MeshRenderer }; t: number; fx: number; fy: number; fz: number; scale: number }[] = []
  private matCoinGold!: Material
  private matCoinSilver!: Material

  // Crates & CrateFx
  private readonly crateViews = new Map<string, { node: Node; t: number }>()
  private readonly planks: {
    node: Node; x: number; y: number; z: number; vx: number; vy: number; vz: number;
    rx: number; ry: number; rz: number; spin: number; age: number; max: number; bounced: number; active: boolean
  }[] = []
  private plankIdx = 0
  private readonly fountainCoins: {
    node: Node; x: number; y: number; z: number; vx: number; vy: number; vz: number;
    rot: number; spin: number; age: number; max: number; active: boolean
  }[] = []
  private fountainIdx = 0
  private readonly rayFans: { node: Node; mat: Material; x: number; y: number; z: number; t: number; life: number; active: boolean }[] = []
  private rayIdx = 0
  private readonly glows: { x: number; y: number; z: number; size: number; t: number; life: number }[] = []
  private glowBatch!: BillboardBatch
  private bubbleBatch!: BillboardBatch
  private readonly pickupViews = new Map<string, {
    id: string; buff: string; node: Node; items: Record<string, Node>;
    seq: RouletteSeqStep[] | null; reveal: number; t: number; settleT: number;
    spin: number; x: number; y: number; z: number; picking?: number
  }>()

  // SkillFx (Animals, PlasmaOrbs, Flashes, Shockwaves, Lightning Arcs, Jetpack)
  private readonly animalViews = new Map<number, {
    node: Node; body: Node; shell: Node; spin: number; chewT: number; baseScale: number
  }>()
  private readonly plasmaOrbPool: {
    node: Node; halo: Node; ringA: Node; ringB: Node; trailT: number; arcT: number
  }[] = []
  private readonly plasmaOrbViews = new Map<number, {
    node: Node; halo: Node; ringA: Node; ringB: Node; trailT: number; arcT: number
  }>()
  private plasmaCoreMesh!: Mesh
  private plasmaRingMesh!: Mesh
  private matPlasmaCore!: Material
  private matPlasmaShell!: Material
  private tornadoConeMesh!: Mesh
  private matTornadoFire!: Material
  private matTornadoWind!: Material
  private readonly tornadoViews = new Map<number, { node: Node; outer: Node; inner: Node; sparkT: number }>()
  private readonly curioViews = new Map<string, { node: Node; body: Node; beam: Node }>()
  private readonly decoyViews = new Map<string, { node: Node }>()
  private curioMesh!: Mesh
  private curioBeamMesh!: Mesh
  private decoyMesh!: Mesh
  private matCurio!: Material
  private matCurioBeam!: Material
  private matDecoy!: Material
  private readonly aliveTornadoSet = new Set<number>()
  private readonly aliveCurioSet = new Set<string>()
  private readonly aliveDecoySet = new Set<string>()
  private rogueLaserBeam!: Node
  private rogueLaserBeamDual!: Node
  private rogueLaserSideBeams: Node[] = []
  private rogueLaserMuzzleOrb!: Node
  private rogueLaserHitOrb!: Node
  private laserSparkAcc = 0
  private matLaserCore!: Material
  private matLaserBeam!: Material
  private matLaserGlow!: Material
  private matLaserMark!: Material
  private matRollingHay!: Material
  private matBossShell!: Material
  private matNeedleBeacon!: Material
  private rogueSphereMesh!: Mesh
  private rogueBeamMesh!: Mesh
  private rogueBeamCoreMesh!: Mesh
  private rogueBeamOuterMesh!: Mesh
  private readonly laserMarkViews = new Map<number, Node>()
  private readonly rollingHayViews = new Map<number, Node>()
  private readonly fakeNeedleViews = new Map<string, Node>()
  private readonly fieldViews = new Map<number, Node>()
  private rogueBossShell!: Node
  private rogueNeedleBeacon!: Node
  private readonly aliveLaserSet = new Set<number>()
  private readonly aliveRollingSet = new Set<number>()
  private readonly aliveFakeSet = new Set<string>()
  private readonly aliveFieldSet = new Set<number>()
  private readonly hayClumps: {
    node: Node; x: number; y: number; z: number; vx: number; vy: number; vz: number;
    rx: number; ry: number; rz: number; spin: number; age: number; max: number; scale: number; bounced: number; active: boolean
  }[] = []
  private hayClumpIdx = 0
  private readonly flashes: { node: Node; mat: Material; t: number; life: number; r: number; col: Point3; active: boolean }[] = []
  private flashIdx = 0
  private readonly shockRings: { node: Node; mat: Material; t: number; life: number; r: number; col: Point3; active: boolean }[] = []
  private ringIdx = 0
  private readonly arcs: { node: Node; t: number; active: boolean }[] = []
  private arcIdx = 0
  private arcTimer = 0
  private readonly boltSegs: { node: Node; t: number; life: number; w: number; len: number; active: boolean }[] = []
  private boltSegIdx = 0
  private jetpackNode!: Node
  private jetFlames: Node[] = []
  private jetSparkAcc = 0

  // Clock & Hourglass shared meshes
  private clockDiscMesh!: Mesh
  private clockHandMesh!: Mesh
  private hgCapMesh!: Mesh
  private hgPostMesh!: Mesh
  private hgBulbTopMesh!: Mesh
  private hgBulbBotMesh!: Mesh
  private matBrass!: Material
  private matClockFace!: Material
  private matClockDark!: Material
  private matGlassAdd!: Material
  private matSand!: Material

  // Camera & frame-scratch state (zero per-frame allocations)
  private time = 0
  private fovKick = 0
  private camShake = 0
  private pull = 0
  private mobile = false
  lowQuality = false
  cameraDist = CAMERA_CFG.pullback
  private lastClearMode = -1
  private readonly lookTarget = new Vec3()
  private readonly scratchVecA = new Vec3()
  private readonly scratchVecB = new Vec3()
  private readonly scratchQuat = new Quat()
  private readonly zUnitVec = new Vec3(0, 0, 1)
  private readonly scratchColor = new Color(255, 255, 255, 255)
  private readonly aliveCoinsSet = new Set<string>()
  private readonly aliveCratesSet = new Set<string>()
  private readonly alivePickupsSet = new Set<string>()
  private readonly aliveAnimalsSet = new Set<number>()
  private readonly alivePlasmaSet = new Set<number>()
  private dirtyCap = 256
  private dirtyIds = new Int32Array(256)
  private dirtyD2 = new Float64Array(256)
  private dirtyOrd = new Int32Array(256)

  constructor(root: Node) {
    this.playspace.parent = root
    this.barnRoot.parent = this.playspace
    this.grandRoot.parent = this.playspace
    this.grandRoot.active = false
    this.grass.parent = this.playspace
    this.fxRoot.parent = this.playspace

    const camNode = new Node('PlayerCamera')
    camNode.parent = root
    this.camera = camNode.addComponent(Camera)
    this.camera.visibility = Layers.Enum.DEFAULT
    this.camera.fovAxis = Camera.FOVAxis.HORIZONTAL
    this.camera.fov = PLAYER_CFG.fovDefault
    this.camera.near = 0.02
    this.camera.far = 280
    this.camera.clearFlags = Camera.ClearFlag.SOLID_COLOR
    this.camera.clearColor = new Color(36, 31, 24, 255)

    const stalkMaterial = unlitMat(0xcbc5b7, undefined, true)
    this.ownedMats.push(stalkMaterial)
    this.stalks = new HayStalks(this.grass, stalkMaterial, id => this.hayChunks.get(id)?.renderer.mesh!)
    this.props = new Props(this.playspace, camNode)

    this.setMenuPose()
  }

  setMenuPose() {
    this.props?.hideViewModels()
    this.camera.fov = PLAYER_CFG.fovDefault
    this.camera.clearColor = new Color(36, 31, 24, 255)
    put(this.camera.node, -20.5, 1.8, -4.0)
    this.lookTarget.set(-8, 1.5, 0)
    this.camera.node.lookAt(this.lookTarget)
  }

  async load() {
    const texMap: Record<string, Texture2D> = {}
    await Promise.all([
      ...Object.entries(barnParts).map(async ([part, tint]) => {
        const [data, img] = await Promise.all([
          loadAsset('barn/' + part, BufferAsset),
          texturedParts.has(part) ? loadTexture('barn/' + part) : Promise.resolve(undefined),
        ])
        if (img) {
          this.ownedTextures.push(img)
          texMap[part] = img
        }
        const mat = unlitMat(tint, img, part !== 'WindowGlass')
        this.ownedMats.push(mat)
        for (const geo of barnGeometry(data.buffer())) {
          lightBarn(geo, part, false)
          const mesh = utils.MeshUtils.createMesh(geo, undefined, { calculateBounds: true })
          this.ownedMeshes.push(mesh)
          attachRenderer(this.barnRoot, part, mesh, mat)
        }
      }),
      loadTexture('straw').then(straw => {
        this.ownedTextures.push(straw)
        texMap.straw = straw
        this.hayMaterial = unlitMat(0xe8e2dc, straw, true)
        this.ownedMats.push(this.hayMaterial)
      }),
      this.props.load(),
    ])

    this.sharedTex = {
      woodFloor: texMap.WoodFloor,
      woodWall: texMap.WoodWall,
      woodBeam: texMap.WoodBeam,
      roof: texMap.Roof,
      straw: texMap.straw,
    }
    this.currentVenue = 'barn'
    this.initPropsAndFx()
  }

  private async ensureGrandBarn() {
    if (this.grandLoaded) return
    if (this.grandLoading) return this.grandLoading
    this.grandLoading = (async () => {
      await Promise.all(Object.entries(grandParts).map(async ([part, tint]) => {
        const data = await loadAsset('grand/' + part, BufferAsset)
        const img = part === 'HayBale'
          ? this.sharedTex.straw
          : part === 'WoodFloor' ? this.sharedTex.woodFloor
          : part === 'WoodWall' ? this.sharedTex.woodWall
          : part === 'WoodBeam' ? this.sharedTex.woodBeam
          : part === 'Roof' ? this.sharedTex.roof
          : part === 'WindowGlass' ? await loadTexture('barn/WindowGlass').then(t => { this.ownedTextures.push(t); return t })
          : undefined
        const mat = unlitMat(tint, img, part !== 'WindowGlass')
        this.ownedMats.push(mat)
        for (const geo of barnGeometry(data.buffer())) {
          lightBarn(geo, part, true)
          const mesh = utils.MeshUtils.createMesh(geo, undefined, { calculateBounds: true })
          this.ownedMeshes.push(mesh)
          attachRenderer(this.grandRoot, 'Grand_' + part, mesh, mat)
        }
      }))
      this.grandLoaded = true
    })()
    return this.grandLoading
  }

  private initPropsAndFx() {
    // 1. Needle & NeedleStand
    const standMdl = this.props.models.get('needle_stand')!
    const needleMdl = this.props.models.get('needle')!
    this.matNeedleNormal = this.props.tinted('needle', 'ground', 238, 242, 255)
    this.matNeedleGlint = this.props.tinted('needle', 'glint', 255, 252, 220)

    this.standRoot = new Node('NeedleStand')
    this.standRoot.parent = this.playspace
    attachRenderer(this.standRoot, 'Pedestal', standMdl.mesh, standMdl.mat)

    this.standShownNeedle = attachRenderer(this.standRoot, 'ShownNeedle', needleMdl.mesh, this.matNeedleGlint).node
    this.standShownNeedle.setPosition(0, 1.004, 0)
    this.standShownNeedle.setScale(1.9, 1.9, 1.9)
    this.standShownNeedle.setRotationFromEuler(0, -8, 0)
    this.standShownNeedle.active = false

    const beamMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.16, 0.16, 6.2, { radialSegments: 14 }))
    const ringMesh = utils.MeshUtils.createMesh(primitives.torus(0.52, 0.035, { radialSegments: 8, tubularSegments: 24 }))
    const matBeam = unlitMat(0xffd66b, undefined, false, 2)
    this.ownedMeshes.push(beamMesh, ringMesh)
    this.ownedMats.push(matBeam)

    this.standBeam = attachRenderer(this.standRoot, 'BeaconBeam', beamMesh, matBeam).node
    this.standBeam.setPosition(0, 4.1, 0)
    this.standBeam.active = false
    this.standRing = attachRenderer(this.standRoot, 'BeaconRing', ringMesh, matBeam).node
    this.standRing.setPosition(0, 0.04, 0)
    this.standRing.active = false

    this.groundNeedle = new Node('GroundNeedle')
    this.groundNeedle.parent = this.playspace
    this.groundNeedleRenderer = attachRenderer(this.groundNeedle, 'Mesh', needleMdl.mesh, this.matNeedleGlint)
    this.groundNeedle.setScale(1.35, 1.35, 1.35)
    this.groundNeedle.active = false

    // 2. Coin materials
    this.matCoinGold = this.props.tinted('coin', 'gold', 255, 212, 74)
    this.matCoinSilver = this.props.tinted('coin', 'silver', 214, 222, 232)

    // 3. CrateFx pools (planks, coin fountain, 5-beam ray fans, glow & bubble batches)
    const plankMeshes = [
      utils.MeshUtils.createMesh(primitives.box({ width: 0.48, height: 0.075, length: 0.024 })),
      utils.MeshUtils.createMesh(primitives.box({ width: 0.28, height: 0.075, length: 0.024 })),
      utils.MeshUtils.createMesh(primitives.box({ width: 0.20, height: 0.18, length: 0.022 })),
    ]
    const plankMats = [unlitMat(0xec9a42), unlitMat(0xd17e32)]
    this.ownedMeshes.push(...plankMeshes)
    this.ownedMats.push(...plankMats)

    for (let i = 0; i < 32; i++) {
      const node = attachRenderer(this.fxRoot, 'Plank', plankMeshes[i % 3], plankMats[i % 2]).node
      node.active = false
      this.planks.push({ node, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, spin: 0, age: 0, max: 1, bounced: 0, active: false })
    }

    const coinMdl = this.props.models.get('coin')!
    for (let i = 0; i < 36; i++) {
      const mat = i % 3 === 0 ? this.matCoinSilver : i % 3 === 1 ? this.matCoinGold : coinMdl.mat
      const node = attachRenderer(this.fxRoot, 'FountainCoin', coinMdl.mesh, mat).node
      node.active = false
      this.fountainCoins.push({ node, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rot: 0, spin: 0, age: 0, max: 1, active: false })
    }
    for (let i = 0; i < 88; i++) {
      const renderer = attachRenderer(this.playspace, 'PooledCoin', coinMdl.mesh, coinMdl.mat)
      renderer.node.active = false
      this.coinPool.push({ node: renderer.node, renderer })
    }

    // 5-beam golden fan mesh (double-sided)
    const fanPos: number[] = [], fanUv: number[] = [], fanIdx: number[] = []
    const fanSpecs: [number, number, number][] = [[-42, 1.8, 0.75], [-20, 2.3, 0.85], [0, 2.6, 0.72], [20, 2.2, 0.85], [42, 1.7, 0.75]]
    for (const [deg, len, w] of fanSpecs) {
      const a = (deg * Math.PI) / 180
      const dx = Math.sin(a), dy = Math.cos(a)
      const px = Math.cos(a), py = -Math.sin(a)
      const b0 = 0.04, b1 = w * 0.5
      const base = fanPos.length / 3
      fanPos.push(
        -px * b0, -py * b0, 0,
        px * b0, py * b0, 0,
        dx * len + px * b1, dy * len + py * b1, 0,
        dx * len - px * b1, dy * len - py * b1, 0,
      )
      fanUv.push(0, 0, 1, 0, 1, 1, 0, 1)
      fanIdx.push(base, base + 1, base + 2, base, base + 2, base + 3, base, base + 2, base + 1, base, base + 3, base + 2)
    }
    const fanMesh = utils.MeshUtils.createMesh({ positions: fanPos, uvs: fanUv, indices: fanIdx })
    this.ownedMeshes.push(fanMesh)
    const rayTex = this.props.fxTextures.get('ray')!
    for (let i = 0; i < 3; i++) {
      const mat = unlitMat(0xffd878, rayTex, false, 2)
      this.ownedMats.push(mat)
      const node = attachRenderer(this.fxRoot, 'RayFan', fanMesh, mat).node
      node.active = false
      this.rayFans.push({ node, mat, x: 0, y: 0, z: 0, t: 0, life: 0, active: false })
    }

    this.glowBatch = new BillboardBatch(this.fxRoot, 'CrateGlows', 12, this.props.fxTextures.get('glow'), false)
    this.bubbleBatch = new BillboardBatch(this.fxRoot, 'PickupBubbles', 12, this.props.fxTextures.get('bubble'), true)

    // 4. Shared ClockFace & Hourglass procedural meshes
    this.clockDiscMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.15, 0.15, 0.02, { radialSegments: 18 }))
    this.clockHandMesh = utils.MeshUtils.createMesh(primitives.box({ width: 0.018, height: 0.11, length: 0.014 }))
    this.hgCapMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.42, 0.42, 0.09, { radialSegments: 18 }))
    this.hgPostMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.035, 0.035, 0.90, { radialSegments: 8 }))
    this.hgBulbTopMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.05, 0.34, 0.42, { radialSegments: 16 }))
    this.hgBulbBotMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.34, 0.05, 0.42, { radialSegments: 16 }))
    this.matBrass = unlitMat(0xdba84c)
    this.matClockFace = unlitMat(0xf5eed8)
    this.matClockDark = unlitMat(0x1f1a16)
    this.matGlassAdd = unlitMat(0x6ec2e6, undefined, false, 2)
    this.matSand = unlitMat(0xf5be58)
    this.ownedMeshes.push(this.clockDiscMesh, this.clockHandMesh, this.hgCapMesh, this.hgPostMesh, this.hgBulbTopMesh, this.hgBulbBotMesh)
    this.ownedMats.push(this.matBrass, this.matClockFace, this.matClockDark, this.matGlassAdd, this.matSand)

    // 5. SkillFx pools (explosion flashes, shockwaves, electric arcs, jetpack)
    const sphereMesh = utils.MeshUtils.createMesh(primitives.sphere(0.5, { segments: 14 }))
    const shockTorus = utils.MeshUtils.createMesh(primitives.torus(0.5, 0.055, { radialSegments: 8, tubularSegments: 22 }))
    const arcBox = utils.MeshUtils.createMesh(primitives.box({ width: 0.024, height: 0.024, length: 1 }))
    const jetCone = utils.MeshUtils.createMesh(primitives.cone(0.08, 0.42, { radialSegments: 10 }))
    const matArc = unlitMat(0x78c8ff, undefined, false, 2)
    const matJet = unlitMat(0xff8c2e, undefined, false, 2)
    this.ownedMeshes.push(sphereMesh, shockTorus, arcBox, jetCone)
    this.ownedMats.push(matArc, matJet)

    for (let i = 0; i < 12; i++) {
      const mat = unlitMat(0xffaa44, undefined, false, 2)
      this.ownedMats.push(mat)
      const node = attachRenderer(this.fxRoot, 'BoomFlash', sphereMesh, mat).node
      node.active = false
      this.flashes.push({ node, mat, t: 0, life: 0.32, r: 1, col: [1, 0.65, 0.25], active: false })
    }
    for (let i = 0; i < 8; i++) {
      const mat = unlitMat(0xffcf66, undefined, false, 2)
      this.ownedMats.push(mat)
      const node = attachRenderer(this.fxRoot, 'ShockRing', shockTorus, mat).node
      node.active = false
      this.shockRings.push({ node, mat, t: 0, life: 0.48, r: 1, col: [1, 0.85, 0.45], active: false })
    }
    for (let i = 0; i < 28; i++) {
      const node = attachRenderer(this.fxRoot, 'LightningArc', arcBox, matArc).node
      node.active = false
      this.arcs.push({ node, t: 0, active: false })
    }

    // Two-layer jagged Lightning Bolt segment pool (opaque pure-white core + electric sky-blue glow sheath)
    const boltCoreMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.011, 0.011, 1.0, { radialSegments: 8 }))
    const boltHaloMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.032, 0.032, 1.0, { radialSegments: 10 }))
    const matBoltCore = unlitMat(0xf4feff, undefined, false, 0)
    const matBoltHalo = unlitMat(0x38ceff, undefined, false, 2)
    this.ownedMeshes.push(boltCoreMesh, boltHaloMesh)
    this.ownedMats.push(matBoltCore, matBoltHalo)
    for (let i = 0; i < 72; i++) {
      const root = new Node('ThunderSeg_' + i)
      root.parent = this.fxRoot
      attachRenderer(root, 'Core', boltCoreMesh, matBoltCore).node.setRotationFromEuler(90, 0, 0)
      attachRenderer(root, 'Halo', boltHaloMesh, matBoltHalo).node.setRotationFromEuler(90, 0, 0)
      root.active = false
      this.boltSegs.push({ node: root, t: 0, life: 0.25, w: 1, len: 1, active: false })
    }

    // 3D tumbling golden hay clumps blasted sky-high on PlasmaBoom
    const clumpMeshes = [
      utils.MeshUtils.createMesh(primitives.box({ width: 0.34, height: 0.16, length: 0.22 })),
      utils.MeshUtils.createMesh(primitives.box({ width: 0.26, height: 0.20, length: 0.24 })),
      utils.MeshUtils.createMesh(primitives.box({ width: 0.42, height: 0.11, length: 0.15 })),
    ]
    const stalkBundleMesh = utils.MeshUtils.createMesh(primitives.box({ width: 0.46, height: 0.045, length: 0.055 }))
    const clumpMats = [
      unlitMat(0xf4d47c, this.sharedTex.straw),
      unlitMat(0xe5be62, this.sharedTex.straw),
    ]
    this.ownedMeshes.push(...clumpMeshes, stalkBundleMesh)
    this.ownedMats.push(...clumpMats)
    for (let i = 0; i < 22; i++) {
      const root = new Node('HayClump_' + i)
      root.parent = this.fxRoot
      const cMat = clumpMats[i % 2]
      attachRenderer(root, 'Core', clumpMeshes[i % 3], cMat)
      const crossA = attachRenderer(root, 'StalkA', stalkBundleMesh, clumpMats[(i + 1) % 2]).node
      crossA.setRotationFromEuler(22, 38, -18)
      const crossB = attachRenderer(root, 'StalkB', stalkBundleMesh, cMat).node
      crossB.setRotationFromEuler(-26, -44, 24)
      root.active = false
      this.hayClumps.push({
        node: root, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0, spin: 0, age: 0, max: 1, scale: 1, bounced: 0, active: false,
      })
    }

    this.jetpackNode = new Node('JetpackFx')
    this.jetpackNode.parent = this.fxRoot
    this.jetpackNode.active = false
    for (const sx of [-0.14, 0.14]) {
      const jf = attachRenderer(this.jetpackNode, 'JetFlame', jetCone, matJet).node
      jf.setPosition(sx, -0.25, 0.22)
      jf.setRotationFromEuler(180, 0, 0)
      this.jetFlames.push(jf)
    }

    this.plasmaCoreMesh = utils.MeshUtils.createMesh(primitives.sphere(0.16, { segments: 20 }))
    this.plasmaRingMesh = utils.MeshUtils.createMesh(primitives.torus(0.24, 0.022, { radialSegments: 12, tubularSegments: 28 }))
    this.matPlasmaCore = unlitMat(0xdcfaff, undefined, false, 0)
    this.matPlasmaShell = unlitMat(0x28b8ff, undefined, false, 2)
    this.ownedMeshes.push(this.plasmaCoreMesh, this.plasmaRingMesh)
    this.ownedMats.push(this.matPlasmaCore, this.matPlasmaShell)
    for (let i = 0; i < 4; i++) {
      this.plasmaOrbPool.push(this.createPlasmaOrbView())
    }

    // 1.1 Fire Tornado & Treasure Hunt (Curio / Rusty Decoy) shared meshes/materials
    this.tornadoConeMesh = utils.MeshUtils.createMesh(primitives.cone(0.85, 3.4, { radialSegments: 14 }))
    this.matTornadoFire = unlitMat(0xff7e28, undefined, false, 2)
    this.matTornadoWind = unlitMat(0x52e0d4, undefined, false, 2)
    this.curioMesh = utils.MeshUtils.createMesh(primitives.box({ width: 0.44, height: 0.36, length: 0.36 }))
    this.curioBeamMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.11, 0.16, 4.2, { radialSegments: 10 }))
    this.decoyMesh = utils.MeshUtils.createMesh(primitives.box({ width: 0.42, height: 0.30, length: 0.40 }))
    this.matCurio = unlitMat(0xd47eff)
    this.matCurioBeam = unlitMat(0xe5a4ff, undefined, false, 2)
    this.matDecoy = unlitMat(0x7c5138)
    this.ownedMeshes.push(this.tornadoConeMesh, this.curioMesh, this.curioBeamMesh, this.decoyMesh)
    this.ownedMats.push(this.matTornadoFire, this.matTornadoWind, this.matCurio, this.matCurioBeam, this.matDecoy)

    // Rogue Tower 3D VFX (Sleek Multi-layer Laser beam & 1-3s melt marks, Rolling hay balls, Stasis fields, Boss shell, Needle beacon)
    this.rogueSphereMesh = utils.MeshUtils.createMesh(primitives.sphere(0.5, { segments: 14 }))
    this.rogueBeamCoreMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.0085, 0.0085, 1.0, { radialSegments: 10 }))
    this.rogueBeamMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.020, 0.020, 1.0, { radialSegments: 12 }))
    this.rogueBeamOuterMesh = utils.MeshUtils.createMesh(primitives.cylinder(0.036, 0.036, 1.0, { radialSegments: 12 }))
    this.matLaserCore = unlitMat(0xfff9de, undefined, false, 0)
    this.matLaserBeam = unlitMat(0xff2618, undefined, false, 2)
    this.matLaserGlow = unlitMat(0xff5e1f, undefined, false, 2)
    this.matLaserMark = unlitMat(0xff5a22, undefined, false, 2)
    this.matRollingHay = unlitMat(0xc89a44)
    this.matBossShell = unlitMat(0xffaa38, undefined, false, 2)
    this.matNeedleBeacon = unlitMat(0xffe066, undefined, false, 2)
    this.ownedMeshes.push(this.rogueSphereMesh, this.rogueBeamCoreMesh, this.rogueBeamMesh, this.rogueBeamOuterMesh)
    this.ownedMats.push(this.matLaserCore, this.matLaserBeam, this.matLaserGlow, this.matLaserMark, this.matRollingHay, this.matBossShell, this.matNeedleBeacon)

    const makeLaserBeam = (name: string) => {
      const root = new Node(name)
      root.parent = this.fxRoot
      const core = attachRenderer(root, 'Core', this.rogueBeamCoreMesh, this.matLaserCore).node
      core.setRotationFromEuler(90, 0, 0)
      const mid = attachRenderer(root, 'Inner', this.rogueBeamMesh, this.matLaserBeam).node
      mid.setRotationFromEuler(90, 0, 0)
      const outer = attachRenderer(root, 'Outer', this.rogueBeamOuterMesh, this.matLaserGlow).node
      outer.setRotationFromEuler(90, 0, 0)
      root.active = false
      return root
    }

    this.rogueLaserBeam = makeLaserBeam('RogueLaserBeam')
    this.rogueLaserBeamDual = makeLaserBeam('RogueLaserBeamDual')
    this.rogueLaserSideBeams = [makeLaserBeam('RogueLaserSideA'), makeLaserBeam('RogueLaserSideB')]

    this.rogueLaserMuzzleOrb = new Node('RogueLaserMuzzleOrb')
    this.rogueLaserMuzzleOrb.parent = this.fxRoot
    attachRenderer(this.rogueLaserMuzzleOrb, 'Core', this.rogueSphereMesh, this.matLaserCore).node.setScale(0.024, 0.024, 0.024)
    attachRenderer(this.rogueLaserMuzzleOrb, 'Halo', this.rogueSphereMesh, this.matLaserBeam).node.setScale(0.058, 0.058, 0.058)
    this.rogueLaserMuzzleOrb.active = false

    this.rogueLaserHitOrb = new Node('RogueLaserHitOrb')
    this.rogueLaserHitOrb.parent = this.fxRoot
    attachRenderer(this.rogueLaserHitOrb, 'Core', this.rogueSphereMesh, this.matLaserCore).node.setScale(0.095, 0.095, 0.095)
    attachRenderer(this.rogueLaserHitOrb, 'Halo', this.rogueSphereMesh, this.matLaserGlow).node.setScale(0.24, 0.24, 0.24)
    this.rogueLaserHitOrb.active = false

    this.rogueBossShell = attachRenderer(this.fxRoot, 'RogueBossShell', this.rogueSphereMesh, this.matBossShell).node
    this.rogueBossShell.active = false
    this.rogueNeedleBeacon = attachRenderer(this.fxRoot, 'RogueNeedleBeacon', this.curioBeamMesh, this.matNeedleBeacon).node
    this.rogueNeedleBeacon.active = false
  }

  private createPlasmaOrbView() {
    const root = new Node('PooledPlasmaOrb')
    root.parent = this.fxRoot
    attachRenderer(root, 'Core', this.plasmaCoreMesh, this.matPlasmaCore)
    const halo = attachRenderer(root, 'Halo', this.plasmaCoreMesh, this.matPlasmaShell).node
    halo.setScale(1.65, 1.65, 1.65)
    const ringA = attachRenderer(root, 'RingA', this.plasmaRingMesh, this.matPlasmaShell).node
    const ringB = attachRenderer(root, 'RingB', this.plasmaRingMesh, this.matPlasmaShell).node
    root.active = false
    return { node: root, halo, ringA, ringB, trailT: 0, arcT: 0 }
  }

  private acquireCoinSlot(mat: Material, scale: number) {
    let slot = this.coinPool.pop()
    if (!slot) {
      const coinMdl = this.props.models.get('coin')!
      const renderer = attachRenderer(this.playspace, 'PooledCoin', coinMdl.mesh, mat)
      slot = { node: renderer.node, renderer }
    } else {
      slot.renderer.setSharedMaterial(mat, 0)
    }
    slot.node.setScale(scale, scale, scale)
    slot.node.active = true
    return slot
  }

  private releaseCoinSlot(slot: { node: Node; renderer: MeshRenderer }) {
    slot.node.active = false
    this.coinPool.push(slot)
  }

  private releasePlasmaOrbView(pv: { node: Node; halo: Node; ringA: Node; ringB: Node; trailT: number; arcT: number }) {
    pv.node.active = false
    this.plasmaOrbPool.push(pv)
  }

  private syncVenue(run: GameSession) {
    const vid = run.venue.id
    if (vid !== this.currentVenue) {
      this.dynamicStage?.dispose()
      this.dynamicStage = null
      this.barnRoot.active = vid === 'barn'
      this.grandRoot.active = vid === 'grand'

      if (vid === 'grand') {
        void this.ensureGrandBarn()
      } else if (vid === 'farm') {
        this.dynamicStage = createWindmillFarmStage(this.playspace, this.sharedTex, false)
      } else if (vid === 'straw') {
        this.dynamicStage = createWindmillFarmStage(this.playspace, this.sharedTex, true)
      } else if (vid === 'escape') {
        this.dynamicStage = createEscapeStage(this.playspace, this.sharedTex)
      } else if (vid === 'siege') {
        this.dynamicStage = createSiegeStage(this.playspace, this.sharedTex)
      }
      this.currentVenue = vid
    }

    // Disaster devices inside barn
    if (run.disaster && !this.disasterStage) {
      this.disasterStage = createDisasterStage(this.playspace)
    } else if (!run.disaster && this.disasterStage) {
      this.disasterStage.dispose()
      this.disasterStage = null
    }

    // Clear color (sky vs warm barn interior vs disaster blackout — update only when changed)
    const clearMode = run.disaster && run.disaster.blackout > 0 ? 2 : (vid === 'barn' || vid === 'grand') ? 0 : 1
    if (clearMode !== this.lastClearMode) {
      this.lastClearMode = clearMode
      if (clearMode === 2) this.camera.clearColor = new Color(12, 12, 16, 255)
      else if (clearMode === 0) this.camera.clearColor = new Color(36, 31, 24, 255)
      else this.camera.clearColor = new Color(138, 168, 188, 255)
    }

    // Stand visibility & position
    if (this.standRoot) {
      this.standRoot.active = !run.level.escape
      if (this.standRoot.active) {
        put(this.standRoot, run.stand.x, 0, run.stand.z)
        this.standRoot.setRotationFromEuler(0, -run.stand.yaw, 0)
      }
    }
  }

  // ==================== Event Visual Triggers ====================
  handleEvents(run: GameSession, events: any[]): string[] {
    const sfxToPlay: string[] = []
    let scorchCount = 0
    const maxScorchPerFrame = this.mobile || this.lowQuality ? 2 : 3
    for (const e of events) {
      switch (e.type) {
        case 'HayRemoved': {
          // 烈焰龙卷（TAPTAP_RULES 下 fx 为 'tornado'，A-53）照 TapTap 按火焰表现：火花 + 焦痕（LUA/app/Game.lua:1450-1452）。
          const isFire = e.fx === 'fire' || e.fx === 'tornado'
          const isWind = e.fx === 'wind'
          const blueFlame = e.fx === 'fire' && Boolean(run.toolDef().mechaSkin)
          this.props.burstHay(e.x, e.y, e.z, e.nx || 0, e.ny || 1, e.nz || 0, isFire, this.mobile || this.lowQuality, blueFlame || isWind)
          if (isFire) {
            if (scorchCount < maxScorchPerFrame) {
              scorchCount++
              this.stalks.scorch([e.x, e.y, e.z], (e.r || 0.3) + 0.32, this.time, this.mobile || this.lowQuality)
            }
          } else if (e.fx === 'hand') {
            sfxToPlay.push('hit')
          }
          break
        }
        case 'Swing': {
          this.props.swing()
          const t = TOOLS.find(x => x.id === e.tool)
          sfxToPlay.push(t?.fire ? 'flame' : 'hit')
          break
        }
        case 'Jump':
          sfxToPlay.push('jump')
          break
        case 'CoinsGranted':
          sfxToPlay.push('coin')
          if (e.reason === 'pickup' || e.reason === 'auto') {
            this.flyCoinToCamera(e.id, e.x, e.y, e.z, e.kind)
          }
          break
        case 'CrateOpened':
          sfxToPlay.push('chest')
          this.burstCrate(e.crate)
          break
        case 'BuffPicked':
          sfxToPlay.push('confirm')
          this.popPickupBubble(e.pickup)
          break
        case 'CannonFired':
          sfxToPlay.push('launch')
          this.props.animalLaunchKick()
          if (this.props.getMuzzleWorldPos(this.scratchVecB, false)) {
            const mx = this.scratchVecB.x, my = this.scratchVecB.y, mz = -this.scratchVecB.z
            this.props.puff(mx, my, mz, 0.34, 48)
            this.props.sparksAt(mx, my, mz, 7, 1.4, 1.5, false)
            this.props.debris(mx, my, mz, 5, 'feather', 2.0)
          }
          break
        case 'PlasmaFired':
          sfxToPlay.push('launch')
          this.fovKick = Math.min(12, this.fovKick + 4.2)
          this.props.plasmaKick()
          this.props.sparksAt(e.x, e.y, e.z, 8, 1.4, 2.2, true)
          break
        case 'PlasmaLatched':
          sfxToPlay.push('flame')
          this.stalks.scorch([e.bx ?? e.x, e.by ?? e.y, e.bz ?? e.z], 0.95, this.time, this.mobile)
          this.spawnShockRing(e.x, e.y - 0.04, e.z, 1.15, [0.22, 0.88, 1.0])
          this.props.sparksAt(e.x, e.y + 0.05, e.z, 12, 2.2, 2.4, true)
          this.props.debris(e.x, e.y, e.z, 8, 'hay_stalk', 2.8)
          break
        case 'PlasmaBoom':
          sfxToPlay.push('explosion')
          this.burstPlasmaBoom(e)
          this.stalks.scorch([e.bx ?? e.x, e.by ?? e.y, e.bz ?? e.z], (e.r || 2.35) + 0.85, this.time, this.mobile)
          break
        case 'AnimalLanded':
          sfxToPlay.push('landing')
          break
        case 'AnimalStomp':
          this.spawnShockRing(e.x, e.y, e.z, (e.r || 0.9) * 1.5, [0.9, 0.78, 0.45])
          this.props.debris(e.x, e.y, e.z, 8, 'hay', 3.5)
          break
        case 'AnimalBoom':
          sfxToPlay.push('explosion')
          this.burstAnimalBoom(e)
          this.stalks.scorch([e.x, e.y, e.z], (e.r || 1) + 0.45, this.time, this.mobile)
          break
        case 'NeedleStateChanged':
          if (e.to === 'exposed') sfxToPlay.push('confirm')
          else if (e.to === 'picked') sfxToPlay.push('confirm')
          else if (e.to === 'placed') {
            sfxToPlay.push('success')
            this.props.sparksAt(run.stand.x, run.stand.topY + 0.05, run.stand.z, 18, 3.0, 1.8)
            this.props.puff(run.stand.x, run.stand.topY, run.stand.z, 0.6)
          }
          break
        case 'TimeAdded':
        case 'EscapePickup':
        case 'MonsterInterrupted':
        case 'CurioExposed':
          sfxToPlay.push('confirm')
          break
        case 'RelicFound':
          sfxToPlay.push('success')
          this.spawnShockRing(e.x, e.y + 0.12, e.z, 1.8, [0.85, 0.52, 1.0])
          this.props.sparksAt(e.x, e.y + 0.25, e.z, 18, 2.8, 2.2, true)
          break
        case 'DecoyBlasted':
          sfxToPlay.push('explosion')
          this.spawnShockRing(e.x, e.y + 0.1, e.z, (e.r || 1.45) * 1.2, [0.95, 0.62, 0.25])
          this.props.debris(e.x, e.y + 0.15, e.z, 12, 'metal', 3.4)
          break
        case 'TornadoSpawned':
          sfxToPlay.push('launch')
          this.spawnShockRing(e.x, e.y + 0.1, e.z, (e.radius || 1.75) * 1.1, [1.0, 0.56, 0.20])
          break
        case 'LaserBurnDetonate':
          sfxToPlay.push('explosion')
          this.spawnShockRing(e.x, e.y + 0.1, e.z, (e.r || 1.1) * 1.25, e.evo ? [1.0, 0.85, 0.30] : [1.0, 0.32, 0.20])
          this.props.sparksAt(e.x, e.y + 0.2, e.z, e.evo ? 16 : 9, 2.5, 2.2, false)
          break
        case 'ThunderArc': {
          sfxToPlay.push('confirm')
          this.spawnFlash(e.x, e.y + 0.08, e.z, 0.9, [0.58, 0.94, 1.0])
          this.spawnShockRing(e.x, e.y + 0.1, e.z, (e.r || 1.5) * 1.15, [0.45, 0.85, 1.0])
          this.props.sparksAt(e.x, e.y + 0.25, e.z, 12, 2.8, 2.5, true)
          const hasTip = this.props.getMuzzleWorldPos(this.scratchVecB, false)
          if (hasTip) {
            const mx = this.scratchVecB.x, my = this.scratchVecB.y, mz = this.scratchVecB.z
            this.spawnLightningBolt(mx, my, mz, e.x, e.y, e.z, e.evo ? 1.5 : 1.15, 0.26, 2, true)
            this.props.sparksAt(mx, my, -mz, 5, 1.1, 1.2, true)
          } else {
            this.spawnLightningBolt(run.player.x, run.player.y + 1.45, run.player.z, e.x, e.y, e.z, 1.1, 0.26, 2, false)
          }
          if (e.dual && this.props.getMuzzleWorldPos(this.scratchVecB, true)) {
            this.spawnLightningBolt(
              this.scratchVecB.x, this.scratchVecB.y, this.scratchVecB.z,
              e.x, e.y, e.z, e.evo ? 1.35 : 1.0, 0.24, 1, true,
            )
          }
          if (Array.isArray(e.hops)) {
            for (let hi = 0; hi < Math.min(3, e.hops.length); hi++) {
              const hp = e.hops[hi]
              this.spawnLightningBolt(e.x, e.y, e.z, hp.x, hp.y, hp.z, 0.72, 0.20, 0, false)
            }
          }
          break
        }
        case 'ThunderBolt':
          sfxToPlay.push('explosion')
          this.spawnFlash(e.x, e.y + 0.3, e.z, 1.6, [0.75, 0.96, 1.0])
          this.spawnShockRing(e.x, e.y + 0.15, e.z, (e.r || 1.8) * 1.5, [0.65, 0.94, 1.0])
          this.props.sparksAt(e.x, e.y + 1.2, e.z, 22, 3.6, 3.5, true)
          this.spawnLightningBolt(
            e.x + (Math.random() - 0.5) * 0.7, e.y + 8.5, e.z + (Math.random() - 0.5) * 0.7,
            e.x, e.y, e.z, 2.1, 0.34, 3, false,
          )
          break
        case 'RollingHayDestroyed':
        case 'FakeNeedleBroken':
        case 'RogueBlast':
          sfxToPlay.push('explosion')
          this.spawnShockRing(e.x, e.y + 0.1, e.z, (e.r || 1.4) * 1.2, [1.0, 0.72, 0.25])
          this.props.debris(e.x, e.y + 0.2, e.z, 10, 'hay_stalk', 3.0)
          break
        case 'MagnetPulse':
          sfxToPlay.push('confirm')
          this.spawnShockRing(e.x, e.y + 0.1, e.z, (e.r || 1.8) * 1.2, [0.35, 0.82, 1.0])
          break
        case 'NeedleTrail':
          this.props.sparksAt(e.x, e.y, e.z, 4, 0.9, 1.2, false)
          break
        case 'NeedleBlinked':
          sfxToPlay.push('launch')
          this.spawnShockRing(e.fromX, e.fromY + 0.1, e.fromZ, 1.5, [1.0, 0.85, 0.35])
          this.props.sparksAt(e.fromX, e.fromY + 0.2, e.fromZ, 14, 2.2, 2.2, false)
          break
        case 'BossShellBroken':
        case 'DualNeedleNext':
          sfxToPlay.push('success')
          break
        case 'ToolPurchased':
          sfxToPlay.push('confirm')
          break
      }
    }
    return sfxToPlay
  }

  private flyCoinToCamera(id: string, x: number, y: number, z: number, kind?: string) {
    const existing = this.coinMap.get(id)
    if (existing) {
      this.coinMap.delete(id)
      this.flyingCoins.push({ slot: existing.slot, t: 0, fx: existing.x, fy: existing.y + 0.08, fz: existing.z, scale: existing.scale })
      return
    }
    const coinMdl = this.props.models.get('coin')!
    const mat = kind === 'gold' ? this.matCoinGold : kind === 'silver' ? this.matCoinSilver : coinMdl.mat
    const scale = kind === 'gold' ? 2.8 : 1.8
    const slot = this.acquireCoinSlot(mat, scale)
    this.flyingCoins.push({ slot, t: 0, fx: x, fy: y + 0.08, fz: z, scale })
  }

  private burstCrate(crate: CrateItem) {
    const cx = crate.x, cy = crate.y, cz = crate.z
    const half = SKILL_TREE.crates.size * 0.5

    // 1. 22 pine planks
    for (let i = 0; i < 22; i++) {
      const p = this.planks[this.plankIdx]
      this.plankIdx = (this.plankIdx + 1) % this.planks.length
      const ang = (i / 22) * Math.PI * 2 + Math.random() * 0.3
      const sp = 2.2 + Math.random() * 2.5
      p.x = cx + Math.cos(ang) * half * 0.85
      p.y = cy + (Math.random() - 0.4) * half * 1.5
      p.z = cz + Math.sin(ang) * half * 0.85
      p.vx = Math.cos(ang) * sp
      p.vz = Math.sin(ang) * sp
      p.vy = 2.2 + Math.random() * 3.0
      p.rx = Math.random() * 360; p.ry = Math.random() * 360; p.rz = Math.random() * 360
      p.spin = (420 + Math.random() * 600) * (i % 2 === 0 ? 1 : -1)
      p.age = 0; p.max = 1.9 + Math.random() * 0.5; p.bounced = 0
      p.active = true
      p.node.active = true
      p.node.setScale(1, 1, 1)
    }

    // 2. 22 coin fountain
    for (let i = 0; i < 22; i++) {
      const c = this.fountainCoins[this.fountainIdx]
      this.fountainIdx = (this.fountainIdx + 1) % this.fountainCoins.length
      const ang = Math.random() * Math.PI * 2
      const hs = 0.4 + Math.random() * 1.3
      c.x = cx; c.y = cy; c.z = cz
      c.vx = Math.cos(ang) * hs; c.vz = Math.sin(ang) * hs
      c.vy = 3.5 + Math.random() * 2.6
      c.rot = Math.random() * 360
      c.spin = (Math.random() - 0.5) * 1400
      c.age = -Math.random() * 0.22
      c.max = 1.45 + Math.random() * 0.35
      c.active = true
      c.node.active = false
    }

    // 3. 5-beam golden ray fan + 2 glows
    const ray = this.rayFans[this.rayIdx]
    this.rayIdx = (this.rayIdx + 1) % this.rayFans.length
    ray.x = cx; ray.y = cy - half + 0.02; ray.z = cz
    ray.t = 0; ray.life = SKILL_TREE.crates.revealSec + 0.55
    ray.active = true; ray.node.active = true

    this.addGlow(cx, cy, cz, 2.5, 0.48)
    this.addGlow(cx, cy - half + 0.06, cz, 1.3, SKILL_TREE.crates.revealSec + 0.4)
    this.props.sparksAt(cx, cy + 0.15, cz, 14, 3.2, 3.0)
    this.props.puff(cx, cy, cz, 0.65)
  }

  private addGlow(x: number, y: number, z: number, size: number, life: number) {
    if (this.glows.length >= 10) this.glows.shift()
    this.glows.push({ x, y, z, size, t: 0, life })
  }

  private popPickupBubble(p: BubblePickup) {
    const v = this.pickupViews.get(p.id)
    if (v) {
      v.picking = 0
      v.x = p.x; v.y = p.y; v.z = p.z
    }
    this.addGlow(p.x, p.y, p.z, 1.1, 0.30)
    this.props.sparksAt(p.x, p.y, p.z, 10, 1.6, 2.2)
  }

  private spawnFlash(x: number, y: number, z: number, r: number, col: Point3) {
    const f = this.flashes[this.flashIdx]
    this.flashIdx = (this.flashIdx + 1) % this.flashes.length
    put(f.node, x, y, z)
    f.t = 0; f.life = 0.32; f.r = r; f.col = col
    f.active = true; f.node.active = true
  }

  private spawnShockRing(x: number, y: number, z: number, r: number, col: Point3) {
    const g = this.shockRings[this.ringIdx]
    this.ringIdx = (this.ringIdx + 1) % this.shockRings.length
    put(g.node, x, y + 0.08, z)
    g.t = 0; g.life = 0.48; g.r = r; g.col = col
    g.active = true; g.node.active = true
  }

  private emitBoltSegmentCocos(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    w: number, life: number,
  ) {
    const dx = bx - ax, dy = by - ay, dz = bz - az
    this.scratchVecA.set(dx, dy, dz)
    const len = this.scratchVecA.length()
    if (len < 0.025) return
    const seg = this.boltSegs[this.boltSegIdx]
    this.boltSegIdx = (this.boltSegIdx + 1) % this.boltSegs.length
    seg.node.setPosition((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5)
    this.scratchVecA.multiplyScalar(1 / len)
    Quat.rotationTo(this.scratchQuat, this.zUnitVec, this.scratchVecA)
    seg.node.setRotation(this.scratchQuat)
    seg.node.setScale(w, w, len * 1.04)
    seg.node.active = true
    seg.active = true
    seg.t = 0
    seg.life = life
    seg.w = w
    seg.len = len * 1.04
  }

  private spawnLightningBolt(
    fx: number, fy: number, fz: number,
    tx: number, ty: number, tz: number,
    thickness: number, life: number, branches: number, fromCocos = false,
  ) {
    const sx = fx, sy = fy, sz = fromCocos ? fz : -fz
    const ex = tx, ey = ty, ez = -tz
    const dx = ex - sx, dy = ey - sy, dz = ez - sz
    const dist = Math.hypot(dx, dy, dz)
    if (dist < 0.08) return
    const nx = dx / dist, ny = dy / dist, nz = dz / dist
    // Orthonormal basis (u, v) perpendicular to bolt direction
    let ux = Math.abs(ny) < 0.9 ? -nz : 0
    let uy = Math.abs(ny) < 0.9 ? 0 : -nz
    let uz = Math.abs(ny) < 0.9 ? nx : ny
    const ul = Math.hypot(ux, uy, uz) || 1
    ux /= ul; uy /= ul; uz /= ul
    const vx = ny * uz - nz * uy
    const vy = nz * ux - nx * uz
    const vz = nx * uy - ny * ux

    const steps = Math.max(5, Math.min(9, Math.round(dist * 2.0)))
    const amp = Math.min(0.42, 0.11 + dist * 0.045)
    const pts: [number, number, number][] = [[sx, sy, sz]]
    for (let i = 1; i < steps; i++) {
      const k = i / steps
      const env = Math.sin(k * Math.PI)
      const jitterU = (Math.random() - 0.5) * 2 * amp * env
      const jitterV = (Math.random() - 0.5) * 2 * amp * env
      pts.push([
        sx + dx * k + ux * jitterU + vx * jitterV,
        sy + dy * k + uy * jitterU + vy * jitterV,
        sz + dz * k + uz * jitterU + vz * jitterV,
      ])
    }
    pts.push([ex, ey, ez])

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1]
      const segW = thickness * (0.85 + 0.3 * Math.sin(((i + 0.5) / steps) * Math.PI))
      this.emitBoltSegmentCocos(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], segW, life)
    }

    // Crackling side fork branches splitting off interior vertices
    for (let b = 0; b < branches; b++) {
      const idx = 1 + Math.floor(Math.random() * Math.max(1, pts.length - 3))
      const base = pts[idx]
      const bLen = dist * (0.20 + Math.random() * 0.18)
      const sideU = (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.6)
      const sideV = (Math.random() - 0.5) * 0.9
      const mx = base[0] + (nx * 0.55 + ux * sideU + vx * sideV) * bLen * 0.5
      const my = base[1] + (ny * 0.55 + uy * sideU + vy * sideV) * bLen * 0.5
      const mz = base[2] + (nz * 0.55 + uz * sideU + vz * sideV) * bLen * 0.5
      const tipX = mx + (nx * 0.4 + ux * sideU * 0.7 + vx * (Math.random() - 0.5)) * bLen * 0.5
      const tipY = my + (ny * 0.4 + uy * sideU * 0.7 + vy * (Math.random() - 0.5)) * bLen * 0.5
      const tipZ = mz + (nz * 0.4 + uz * sideU * 0.7 + vz * (Math.random() - 0.5)) * bLen * 0.5
      this.emitBoltSegmentCocos(base[0], base[1], base[2], mx, my, mz, thickness * 0.62, life * 0.85)
      this.emitBoltSegmentCocos(mx, my, mz, tipX, tipY, tipZ, thickness * 0.42, life * 0.75)
    }
  }

  private burstPlasmaBoom(e: any) {
    const r = e.r || 2.35
    this.camShake = 0.38
    this.fovKick = Math.min(13.5, this.fovKick + 7.8)

    // 1. Elevated twin plasma flash domes & twin shockwave rings above the hay surface
    this.spawnFlash(e.x, e.y + 0.22, e.z, r * 1.75, [0.08, 0.66, 1.0])
    this.spawnFlash(e.x, e.y + 0.32, e.z, r * 1.05, [0.78, 0.96, 1.0])
    this.spawnShockRing(e.x, e.y + 0.16, e.z, r * 2.25, [0.16, 0.82, 1.0])
    this.spawnShockRing(e.x, e.y + 0.52, e.z, r * 1.55, [0.72, 0.95, 1.0])
    this.addGlow(e.x, e.y + 0.35, e.z, r * 1.65, 0.52)

    // 2. Massive golden straw geyser + electric-blue plasma embers
    this.props.blastHayFountain(e.x, e.y, e.z, r, this.mobile || this.lowQuality)

    // 3. Chunky 3D tumbling golden hay bundles blasted sky-high
    const clumpCount = this.lowQuality ? 9 : this.mobile ? 12 : 20
    for (let i = 0; i < clumpCount; i++) {
      const hc = this.hayClumps[this.hayClumpIdx]
      this.hayClumpIdx = (this.hayClumpIdx + 1) % this.hayClumps.length
      const ang = (i / clumpCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.35
      const rad = Math.sqrt(Math.random()) * r * 0.55
      const hSpd = 2.4 + Math.random() * 4.4
      hc.x = e.x + Math.cos(ang) * rad
      hc.y = e.y + 0.12 + Math.random() * 0.28
      hc.z = e.z + Math.sin(ang) * rad
      hc.vx = Math.cos(ang) * hSpd
      hc.vz = Math.sin(ang) * hSpd
      hc.vy = 5.6 + Math.random() * 5.2
      hc.rx = Math.random() * 360; hc.ry = Math.random() * 360; hc.rz = Math.random() * 360
      hc.spin = (480 + Math.random() * 620) * (i % 2 === 0 ? 1 : -1)
      hc.age = 0
      hc.max = 1.35 + Math.random() * 0.65
      hc.scale = 0.72 + Math.random() * 0.58
      hc.bounced = 0
      hc.active = true
      hc.node.active = true
      hc.node.setScale(hc.scale, hc.scale, hc.scale)
    }

    // 4. Radial crackling 3D cyan lightning bolts
    const boltCount = this.lowQuality ? 7 : 12
    for (let k = 0; k < boltCount; k++) {
      const ang = (k / boltCount) * Math.PI * 2 + Math.random() * 0.35
      const el = 0.08 + Math.random() * 0.85
      const len = r * (0.78 + Math.random() * 0.55)
      const dx = Math.cos(ang) * Math.cos(el) * len
      const dy = Math.sin(el) * len + 0.28
      const dz = Math.sin(ang) * Math.cos(el) * len
      const arc = this.arcs[this.arcIdx]
      this.arcIdx = (this.arcIdx + 1) % this.arcs.length
      put(arc.node, e.x + dx * 0.5, e.y + 0.18 + dy * 0.5, e.z + dz * 0.5)
      this.scratchVecA.set(dx, dy, -dz)
      const dLen = this.scratchVecA.length()
      if (dLen > 0.02) {
        this.scratchVecA.multiplyScalar(1 / dLen)
        Quat.rotationTo(this.scratchQuat, this.zUnitVec, this.scratchVecA)
        arc.node.setRotation(this.scratchQuat)
        arc.node.setScale(2.0, 2.0, dLen)
        arc.node.active = true
        arc.active = true
        arc.t = 0.22
      }
    }
  }

  private burstAnimalBoom(e: any) {
    const r = e.r || 1
    const col: Point3 = e.red ? [1, 0.28, 0.14] : e.kind === 'A03' ? [0.75, 1, 0.42] : [1, 0.65, 0.25]
    this.spawnFlash(e.x, e.y, e.z, r * 1.8, col)
    this.spawnShockRing(e.x, e.y - 0.1, e.z, r * 1.9, col)
    this.props.debris(e.x, e.y, e.z, e.stampede ? 6 : 12, 'hay', 4.5)
    const debKind = e.red ? 'red' : e.kind === 'A02' ? 'feather' : e.kind === 'A01' || e.kind === 'BOMB' ? 'metal' : 'wood'
    this.props.debris(e.x, e.y, e.z, 7, debKind, 4.0)
    this.props.sparksAt(e.x, e.y, e.z, 10, 3.4, 4.5)
    this.props.puff(e.x, e.y + 0.2, e.z, r * 0.95)
  }

  private buildClockFaces(parent: Node) {
    const half = SKILL_TREE.crates.size * 0.5 + 0.012
    for (let k = 0; k < 4; k++) {
      const side = new Node('Clock_' + k)
      side.parent = parent
      side.setRotationFromEuler(0, k * 90, 0)
      const disc = attachRenderer(side, 'Brass', this.clockDiscMesh, this.matBrass).node
      disc.setPosition(0, 0.02, -half)
      disc.setRotationFromEuler(90, 0, 0)
      const face = attachRenderer(side, 'Face', this.clockDiscMesh, this.matClockFace).node
      face.setPosition(0, 0.02, -(half + 0.008))
      face.setRotationFromEuler(90, 0, 0)
      face.setScale(0.8, 0.6, 0.8)
      const h1 = attachRenderer(side, 'H1', this.clockHandMesh, this.matClockDark).node
      h1.setPosition(0, 0.04, -(half + 0.02))
      const h2 = attachRenderer(side, 'H2', this.clockHandMesh, this.matClockDark).node
      h2.setPosition(0.02, 0.01, -(half + 0.02))
      h2.setRotationFromEuler(0, 0, -120)
      h2.setScale(1, 0.72, 1)
    }
  }

  private makeRouletteItem(parent: Node, buffId: string): Node {
    const n = new Node('Item_' + buffId)
    n.parent = parent
    const mType = SKILL_TREE.buffs[buffId]?.model || 'coins'
    if (mType === 'bomb') {
      const mdl = this.props.models.get('bomb')!
      const child = attachRenderer(n, 'Bomb', mdl.mesh, mdl.mat).node
      const s = 1 / 0.30
      child.setScale(s, s, s)
    } else if (mType === 'fan_nozzle') {
      const mdl = this.props.models.get('fan_nozzle')!
      const child = attachRenderer(n, 'Fan', mdl.mesh, mdl.mat).node
      const s = 1 / 0.40
      child.setScale(s, s, s)
      child.setRotationFromEuler(0, -90, 0)
    } else if (mType === 'dual') {
      const mdl = this.props.models.get('flamethrower')!
      for (const y of [0.20, -0.20]) {
        const child = attachRenderer(n, 'DualGun', mdl.mesh, mdl.mat).node
        const s = 1.05 / 0.80
        child.setPosition(-0.05, y, 0)
        child.setScale(s, s, s)
        child.setRotationFromEuler(0, -90, 0)
      }
    } else if (mType === 'coins') {
      const mdl = this.props.models.get('coin')!
      const offsets: Point3[] = [[-0.16, 0.08, -0.04], [0.16, -0.05, 0.04]]
      offsets.forEach((o, k) => {
        const child = attachRenderer(n, 'TwinCoin', mdl.mesh, this.matCoinSilver).node
        child.setPosition(o[0], o[1], o[2])
        child.setRotationFromEuler(90, k * 25, 0)
        const s = 0.62 / 0.06
        child.setScale(s, s, s)
      })
    } else if (mType === 'rat') {
      const mdl = this.props.models.get('mech_mouse')!
      const redMat = this.props.tinted('mech_mouse', 'red', 255, 118, 96)
      const child = attachRenderer(n, 'Rat', mdl.mesh, redMat).node
      const s = 1 / 0.28
      child.setPosition(0, -0.28, 0)
      child.setScale(s, s, s)
      child.setRotationFromEuler(0, 90, 0)
    } else if (mType === 'duck') {
      const mdl = this.props.models.get('wreck_duck')!
      const redMat = this.props.tinted('wreck_duck', 'red', 255, 118, 96)
      const child = attachRenderer(n, 'Duck', mdl.mesh, redMat).node
      const s = 1 / 0.32
      child.setPosition(0, -0.32, 0)
      child.setScale(s, s, s)
      child.setRotationFromEuler(0, 90, 0)
    } else {
      // Procedural brass hourglass (B07)
      for (const y of [0.46, -0.46]) {
        attachRenderer(n, 'Cap', this.hgCapMesh, this.matBrass).node.setPosition(0, y, 0)
      }
      for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI * 2) / 3
        attachRenderer(n, 'Post', this.hgPostMesh, this.matBrass).node.setPosition(Math.cos(a) * 0.35, 0, Math.sin(a) * 0.35)
      }
      attachRenderer(n, 'BulbT', this.hgBulbTopMesh, this.matGlassAdd).node.setPosition(0, 0.22, 0)
      attachRenderer(n, 'BulbB', this.hgBulbBotMesh, this.matGlassAdd).node.setPosition(0, -0.22, 0)
      const sand = attachRenderer(n, 'Sand', this.hgBulbBotMesh, this.matSand).node
      sand.setPosition(0, -0.28, 0)
      sand.setScale(0.75, 0.55, 0.75)
    }
    return n
  }

  // ==================== Main Frame Draw ====================
  draw(run: GameSession, time: number, firing = false, mobile = false) {
    const dt = Math.min(0.1, Math.max(0, time - this.time))
    this.time = time
    this.mobile = mobile
    this.syncVenue(run)

    // 1. Interpolated first-person camera + collision-aware pullback + sprint FOV kick
    const alpha = Math.min(1, Math.max(0, run.acc / STEP_SEC))
    const p = run.player
    const ix = p.prevX + (p.x - p.prevX) * alpha
    const iy = p.prevY + (p.y - p.prevY) * alpha
    const iz = p.prevZ + (p.z - p.prevZ) * alpha
    const ey = iy + PLAYER_CFG.eye
    const [fx, fy, fz] = p.forward()

    const room = this.cameraDist > 0.01
      ? Player.cameraBack(run.grid, p.boxes, ix, ey, iz, fx, fy, fz, this.cameraDist, CAMERA_CFG.clearance, p.perks.ceilingY + PLAYER_CFG.eye)
      : 0
    if (room < this.pull) this.pull = room
    else this.pull = Math.min(room, this.pull + dt * CAMERA_CFG.extendSpeed)

    let shakeX = 0, shakeY = 0
    if (this.camShake > 0) {
      const k = this.camShake / 0.38
      const amp = 0.075 * k * k
      shakeX = Math.sin(time * 67) * amp
      shakeY = Math.cos(time * 83) * amp * 1.15
      this.camShake = Math.max(0, this.camShake - dt)
    }

    const camX = ix - fx * this.pull + shakeX
    const camY = ey - fy * this.pull + shakeY
    const camZ = iz - fz * this.pull
    put(this.camera.node, camX, camY, camZ)
    this.lookTarget.set(camX + fx, camY + fy + shakeY * 0.35, -(camZ + fz))
    this.camera.node.lookAt(this.lookTarget)

    const wantKick = p.charging ? 9 : 0
    if (Math.abs(this.fovKick - wantKick) > 0.04) {
      this.fovKick += (wantKick - this.fovKick) * Math.min(1, dt * 8)
    }
    this.camera.fov = PLAYER_CFG.fovDefault + this.fovKick

    // 2. Dynamic venue stage & disaster stage
    this.dynamicStage?.update(run, time, dt)
    this.disasterStage?.update(run, time, dt)

    // 3. Needle & NeedleStand
    const ns = run.needle.state
    this.groundNeedle.active = ns === 'buried' || ns === 'exposed'
    if (this.groundNeedle.active) {
      put(this.groundNeedle, run.needle.x, run.needle.y, run.needle.z)
      this.groundNeedle.setRotation(poseQuat(this.scratchQuat, [-run.needle.pitch, run.needle.yaw, 0]))
      if (ns === 'exposed') {
        const pulse = 1.35 + 0.18 * Math.sin(time * 6)
        this.groundNeedle.setScale(pulse, pulse, pulse)
        this.groundNeedleRenderer.setSharedMaterial(this.matNeedleGlint, 0)
      } else {
        this.groundNeedle.setScale(1.15, 1.15, 1.15)
        this.groundNeedleRenderer.setSharedMaterial(this.matNeedleNormal, 0)
      }
    }

    if (this.standRoot && this.standRoot.active) {
      this.standShownNeedle.active = ns === 'placed'
      this.standBeam.active = ns === 'picked'
      this.standRing.active = ns === 'picked'
      if (ns === 'picked') {
        const rk = (time * 0.85) % 1
        const rs = 0.8 + rk * 1.1
        this.standRing.setScale(rs, 1, rs)
      }
    }

    // 4. First-person tools, dual-wield, flame jets & debris
    this.props.draw(run, time, firing, true, mobile || this.lowQuality)

    // 5. World Coins + Flying Coins (pooled)
    const coinMdl = this.props.models.get('coin')!
    const aliveCoins = this.aliveCoinsSet
    aliveCoins.clear()
    for (const c of run.loot.coins) {
      aliveCoins.add(c.id)
      let entry = this.coinMap.get(c.id)
      if (!entry) {
        const mat = c.kind === 'gold' ? this.matCoinGold : c.kind === 'silver' ? this.matCoinSilver : coinMdl.mat
        const scale = c.kind === 'gold' ? 2.8 : 1.8
        const slot = this.acquireCoinSlot(mat, scale)
        entry = { slot, t: Math.random() * 6, scale, x: c.x, y: c.y, z: c.z }
        this.coinMap.set(c.id, entry)
      }
      entry.t += dt
      entry.x = c.x; entry.y = c.y; entry.z = c.z
      put(entry.slot.node, c.x, c.y + 0.07 + Math.sin(entry.t * 2.4) * 0.012, c.z)
      entry.slot.node.setRotationFromEuler(90, (entry.t * 95) % 360, 0)
    }
    for (const [id, entry] of this.coinMap) {
      if (!aliveCoins.has(id)) {
        this.releaseCoinSlot(entry.slot)
        this.coinMap.delete(id)
      }
    }
    for (let i = this.flyingCoins.length - 1; i >= 0; i--) {
      const f = this.flyingCoins[i]
      f.t += dt * 4.2
      if (f.t >= 1) {
        this.releaseCoinSlot(f.slot)
        this.flyingCoins.splice(i, 1)
      } else {
        const k = f.t * f.t
        const tx = camX, ty = camY - 0.22, tz = camZ
        put(f.slot.node, f.fx + (tx - f.fx) * k, f.fy + (ty - f.fy) * k, f.fz + (tz - f.fz) * k)
        const s = f.scale * (1 - f.t * 0.7)
        f.slot.node.setScale(s, s, s)
        f.slot.node.setRotationFromEuler(90, (time * 360) % 360, 0)
      }
    }

    // 6. Crates (Prop_crate.mdl + STAR gold + Timer blue & clock faces)
    const crateMdl = this.props.models.get('crate')!
    const aliveCrates = this.aliveCratesSet
    aliveCrates.clear()
    for (const c of run.crates.list) {
      aliveCrates.add(c.id)
      let cv = this.crateViews.get(c.id)
      if (!cv) {
        const root = new Node('Crate_' + c.id)
        root.parent = this.playspace
        const mat = c.id === 'STAR'
          ? this.props.tinted('crate', 'star', 255, 214, 98)
          : c.timer
          ? this.props.tinted('crate', 'timer', 125, 190, 255)
          : crateMdl.mat
        attachRenderer(root, 'Mesh', crateMdl.mesh, mat)
        if (c.timer) this.buildClockFaces(root)
        root.setRotationFromEuler(0, -c.yaw, 0)
        cv = { node: root, t: c.popped ? 0 : 1 }
        this.crateViews.set(c.id, cv)
      }
      cv.t = Math.min(1, cv.t + dt * 3)
      const pop = cv.t < 1 ? 1 + Math.sin(cv.t * Math.PI) * 0.32 : 1
      const aimed = run.aimCrate === c ? 1 + 0.05 * Math.sin(time * 10) : 1
      const s = cv.t * pop * aimed
      cv.node.setScale(s, s, s)
      put(cv.node, c.x, c.y, c.z)
    }
    for (const [id, cv] of this.crateViews) {
      if (!aliveCrates.has(id)) {
        cv.node.destroy()
        this.crateViews.delete(id)
      }
    }

    // 7. CrateFx (planks, coin fountain, ray fans, glows, roulette & bubbles)
    this.updateCrateFx(run, dt, camX, camY, camZ)

    // 8. SkillFx (animals, bombs, explosions, aura lightning, jetpack)
    this.updateSkillFx(run, dt, alpha)

    // 9. Hay Surface Nets + Near Straw Stalks
    if (run.grid.dirty.size) this.rebuildHay(run.grid, [ix, ey, iz], firing)
    this.stalks.update([ix, ey, iz], ns === 'exposed' ? [run.needle.x, run.needle.y, run.needle.z] : undefined, time, firing, mobile, this.lowQuality)
  }

  private updateCrateFx(run: GameSession, dt: number, camX: number, camY: number, camZ: number) {
    const G = 9.8
    for (const p of this.planks) {
      if (!p.active) continue
      p.age += dt
      if (p.age >= p.max) { p.active = false; p.node.active = false; continue }
      p.vy -= G * dt
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt
      const floor = run.grid.supportY(p.x, p.y + 0.15, p.z)
      if (p.y < floor + 0.02 && p.vy < 0) {
        p.y = floor + 0.02
        if (p.bounced < 2) { p.vy = -p.vy * 0.3; p.bounced += 1 } else p.vy = 0
        p.vx *= 0.45; p.vz *= 0.45; p.spin *= 0.4
      }
      p.rx += p.spin * dt; p.ry += p.spin * 0.6 * dt
      put(p.node, p.x, p.y, p.z)
      p.node.setRotationFromEuler(p.rx % 360, p.ry % 360, p.rz % 360)
      const rem = p.max - p.age
      if (rem < 0.3) {
        const s = rem / 0.3
        p.node.setScale(s, s, s)
      }
    }

    for (const hc of this.hayClumps) {
      if (!hc.active) continue
      hc.age += dt
      if (hc.age >= hc.max) { hc.active = false; hc.node.active = false; continue }
      hc.vy -= G * 1.12 * dt
      hc.x += hc.vx * dt; hc.y += hc.vy * dt; hc.z += hc.vz * dt
      const floor = run.grid.supportY(hc.x, hc.y + 0.18, hc.z)
      if (hc.y < floor + 0.05 && hc.vy < 0) {
        hc.y = floor + 0.05
        if (hc.bounced < 2) { hc.vy = -hc.vy * 0.34; hc.bounced += 1 } else hc.vy = 0
        hc.vx *= 0.52; hc.vz *= 0.52; hc.spin *= 0.45
      }
      hc.rx += hc.spin * dt; hc.ry += hc.spin * 0.72 * dt; hc.rz += hc.spin * 0.48 * dt
      put(hc.node, hc.x, hc.y, hc.z)
      hc.node.setRotationFromEuler(hc.rx % 360, hc.ry % 360, hc.rz % 360)
      const rem = hc.max - hc.age
      const s = rem < 0.32 ? hc.scale * (rem / 0.32) : hc.scale
      hc.node.setScale(s, s, s)
    }

    for (const c of this.fountainCoins) {
      if (!c.active) continue
      c.age += dt
      if (c.age >= c.max) { c.active = false; c.node.active = false; continue }
      if (c.age >= 0) {
        c.node.active = true
        c.vy -= G * dt
        c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt
        c.rot += c.spin * dt
        put(c.node, c.x, c.y, c.z)
        c.node.setRotationFromEuler(c.rot % 360, 0, 90)
        const s = 2.4 * Math.min(1, (c.max - c.age) / 0.25)
        c.node.setScale(s, s, s)
      }
    }

    for (const r of this.rayFans) {
      if (!r.active) continue
      r.t += dt
      if (r.t >= r.life) { r.active = false; r.node.active = false; continue }
      put(r.node, r.x, r.y, r.z)
      const yaw = (Math.atan2(camX - r.x, -(camZ - r.z)) * 180) / Math.PI
      r.node.setRotationFromEuler(0, yaw, 0)
      const sc = 0.75 + 0.35 * Math.min(1, r.t / 0.3)
      r.node.setScale(sc, sc, sc)
      const a = Math.min(1, r.t / 0.12) * (r.t > r.life - 0.45 ? (r.life - r.t) / 0.45 : 1)
      const k = Math.min(1, a * (0.9 + 0.1 * Math.sin(this.time * 31)))
      this.scratchColor.set(Math.round(255 * k), Math.round(215 * k), Math.round(128 * k), 255)
      r.mat.setProperty('mainColor', this.scratchColor)
    }

    this.glowBatch.begin(this.camera.node)
    for (let i = this.glows.length - 1; i >= 0; i--) {
      const g = this.glows[i]
      g.t += dt
      if (g.t >= g.life) { this.glows.splice(i, 1); continue }
      const k = g.t / g.life
      const a = k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88
      const sz = g.size * (0.35 + 0.25 * k)
      this.glowBatch.quad(g.x, g.y, -g.z, sz, sz, 0, 1, 0.90, 0.65, a * 0.85)
    }
    this.glowBatch.end()

    // Roulette & Floating Bubbles
    this.bubbleBatch.begin(this.camera.node)
    const alivePickups = this.alivePickupsSet
    alivePickups.clear()
    for (const p of run.crates.pickups) {
      alivePickups.add(p.id)
      let v = this.pickupViews.get(p.id)
      if (!v) {
        const node = new Node('Pickup_' + p.id)
        node.parent = this.fxRoot
        const reveal = run.crates.revealOf(p)
        const items: Record<string, Node> = {}
        let seq: RouletteSeqStep[] | null = null
        if (p.age < reveal) {
          const order = SKILL_TREE.buffOrder.filter(id => !SKILL_TREE.buffs[id].endless || Boolean(run.level.endless))
          for (const id of order) {
            const it = this.makeRouletteItem(node, id)
            it.active = false
            items[id] = it
          }
          seq = buildRouletteSchedule(order, p.buff, reveal)
        } else {
          items[p.buff] = this.makeRouletteItem(node, p.buff)
        }
        v = { id: p.id, buff: p.buff, node, items, seq, reveal, t: p.age, settleT: p.age >= reveal ? 1 : 0, spin: Math.random() * 360, x: p.x, y: p.y, z: p.z }
        this.pickupViews.set(p.id, v)
      }
      this.stepPickupView(v, p, dt, camX, camY, camZ, run.aimPickup === p)
    }
    for (const [id, v] of this.pickupViews) {
      if (!alivePickups.has(id)) {
        if (v.picking !== undefined) {
          v.picking += dt
          this.stepPickupView(v, null, dt, camX, camY, camZ, false)
          if (v.picking >= 0.24) {
            v.node.destroy()
            this.pickupViews.delete(id)
          }
        } else {
          v.node.destroy()
          this.pickupViews.delete(id)
        }
      }
    }
    this.bubbleBatch.end()
  }

  private stepPickupView(
    v: NonNullable<ReturnType<typeof this.pickupViews.get>>,
    p: BubblePickup | null,
    dt: number,
    camX: number, camY: number, camZ: number,
    aimed: boolean,
  ) {
    v.t += dt
    v.spin = (v.spin + dt * (v.t < v.reveal ? 620 : 55)) % 360
    if (p) { v.x = p.x; v.y = p.y; v.z = p.z }

    if (v.t < v.reveal && v.seq) {
      const k = Math.min(1, v.t / v.reveal)
      const ease = 1 - (1 - Math.min(1, k * 1.4)) ** 2
      put(v.node, v.x, v.y + 0.12 + 0.18 * ease, v.z)
      let cur = ''
      for (const s of v.seq) if (v.t >= s.t) cur = s.buff
      for (const id of Object.keys(v.items)) v.items[id].active = id === cur
      const sc = 0.52 * Math.min(1, v.t / 0.15)
      v.node.setScale(sc, sc, sc)
      v.node.setRotationFromEuler(Math.sin(v.t * 9) * 10, v.spin, 0)
      return
    }

    if (v.seq) {
      for (const id of Object.keys(v.items)) {
        if (id !== v.buff) { v.items[id].destroy(); delete v.items[id] }
      }
      if (!v.items[v.buff]) v.items[v.buff] = this.makeRouletteItem(v.node, v.buff)
      v.items[v.buff].active = true
      v.seq = null
      v.settleT = 0
    }

    v.settleT += dt
    const k = 1 - (1 - Math.min(1, v.settleT / 0.28)) ** 2
    const bob = Math.sin(this.time * 2.3 + v.id.length) * 0.03
    const cy = v.y + bob
    const lift = 0.28 * (1 - k)

    let itemScale = 0.52 + (0.36 - 0.52) * k
    let bubbleScale = (1.7 - 0.7 * k) * (aimed ? 1 + 0.05 * Math.sin(this.time * 9) : 1)
    let bubbleAlpha = k * 0.92

    if (v.picking !== undefined) {
      const q = Math.min(1, v.picking / 0.24)
      const q2 = q * q
      put(v.node, v.x + (camX - v.x) * q2, cy + (camY - 0.25 - cy) * q2, v.z + (camZ - v.z) * q2)
      itemScale = 0.36 * (1 - q)
      bubbleScale = 1 + q * 0.75
      bubbleAlpha = (1 - q) * 0.9
    } else {
      put(v.node, v.x, cy + lift, v.z)
    }
    v.node.setScale(itemScale, itemScale, itemScale)
    v.node.setRotationFromEuler(0, v.spin, 0)

    if (bubbleAlpha > 0.01) {
      const rad = SKILL_TREE.crates.bubbleR * bubbleScale * 1.15
      this.bubbleBatch.quad(v.x, cy + lift * 0.5, -v.z, rad, rad, 0, 1, 1, 1, bubbleAlpha)
    }
  }

  private updateSkillFx(run: GameSession, dt: number, alpha: number) {
    // 1. Animals & Bombs
    const kindProp: Record<AnimalEntity['kind'], 'mech_mouse' | 'wreck_duck' | 'hungry_horse' | 'bomb'> = {
      A01: 'mech_mouse',
      A02: 'wreck_duck',
      A03: 'hungry_horse',
      BOMB: 'bomb',
    }
    const sphereMesh = this.flashes[0]?.node.getComponent(MeshRenderer)!.mesh!
    const warnMat = this.flashes[0]?.mat!
    const aliveIds = this.aliveAnimalsSet
    aliveIds.clear()

    for (const a of run.animals.list) {
      aliveIds.add(a.id)
      let v = this.animalViews.get(a.id)
      if (!v) {
        const root = new Node('Animal_' + a.id)
        root.parent = this.fxRoot
        const body = new Node('Body')
        body.parent = root
        const pName = kindProp[a.kind]
        const mdl = this.props.models.get(pName)!
        const mat = a.red ? this.props.tinted(pName, 'red', 255, 118, 96) : mdl.mat
        const meshNode = attachRenderer(body, 'Mesh', mdl.mesh, mat).node
        const baseScale = a.kind === 'BOMB' ? 1.3 : 1.0
        if (a.kind === 'BOMB') meshNode.setPosition(0, 0.15, 0)
        const shell = attachRenderer(root, 'WarnShell', sphereMesh, warnMat).node
        shell.active = false
        v = { node: root, body, shell, spin: (a.id % 2 === 0 ? 1 : -1) * 620, chewT: 0, baseScale }
        this.animalViews.set(a.id, v)
      }

      const x = a.px + (a.x - a.px) * alpha
      const y = a.py + (a.y - a.py) * alpha
      const z = a.pz + (a.z - a.pz) * alpha
      const s = a.scale * v.baseScale
      put(v.node, x, y, z)

      if (a.phase === 'fly') {
        const flyProg = Math.min(1, a.t / Math.max(0.18, a.flight))
        const popArc = 1.25 + 0.85 * Math.sin(flyProg * Math.PI)
        v.node.setScale(s * popArc, s * popArc, s * popArc)
        v.node.setRotationFromEuler((a.t * 480) % 360, -a.yaw, Math.sin(a.t * 14 + a.id) * 24)
        v.shell.active = false
        v.chewT -= dt
        if (v.chewT <= 0) {
          v.chewT = 0.048
          this.props.sparksAt(x, y + 0.12, z, 1, 0.6, 0.7, false)
          if (a.kind !== 'BOMB') this.props.debris(x, y + 0.08, z, 1, 'feather', 1.1)
        }
      } else {
        let bob = 0, sq = 1
        if (a.phase === 'warn') {
          const k = Math.min(1, a.t / Math.max(0.05, a.warnSec))
          const blink = Math.floor(this.time * 14) % 2 === 0
          sq = 1 + k * 0.42 + (blink ? 0.06 : 0)
          v.shell.active = blink
          const sr = 0.55 * s * sq
          v.shell.setScale(sr, sr, sr)
          v.shell.setPosition(0, 0.16 * s, 0)
        } else {
          v.shell.active = false
          bob = a.kind === 'A01'
            ? Math.abs(Math.sin(this.time * 18 + a.id)) * 0.04 * s
            : a.kind === 'A02'
            ? Math.sin(this.time * 6 + a.id) * 0.03 * s
            : Math.abs(Math.sin(this.time * 9 + a.id)) * 0.08 * s
        }
        v.node.setScale(s * sq, s * sq, s * sq)
        v.node.setRotationFromEuler(a.kind === 'A02' ? Math.sin(this.time * 5 + a.id) * 10 : 0, -a.yaw, Math.sin(this.time * 20 + a.id) * 4)
        v.body.setPosition(0, bob, 0)

        v.chewT -= dt
        if (a.kind === 'BOMB' && v.chewT <= 0) {
          v.chewT = 0.06
          this.props.sparksAt(x, y + 0.34 * s, z, 2, 1.2, 0.7)
        } else if (a.kind !== 'BOMB' && a.phase !== 'warn' && v.chewT <= 0) {
          v.chewT = a.phase === 'run' ? 0.14 : 0.24
          this.props.debris(x + a.dx * 0.15 * s, y + 0.15 * s, z + a.dz * 0.15 * s, 1, 'hay', 1.6)
        }
      }
    }
    for (const [id, v] of this.animalViews) {
      if (!aliveIds.has(id)) {
        v.node.destroy()
        this.animalViews.delete(id)
      }
    }

    // 1b. Overload Plasma Orbs (flying projectile + 0.5s surface-latched overload buildup)
    // 1b. Overload Plasma Orbs (pooled flying projectile + 0.5s surface-latched overload buildup)
    const alivePlasma = this.alivePlasmaSet
    alivePlasma.clear()
    for (const orb of run.plasmaOrbs) {
      alivePlasma.add(orb.id)
      let pv = this.plasmaOrbViews.get(orb.id)
      if (!pv) {
        pv = this.plasmaOrbPool.pop() ?? this.createPlasmaOrbView()
        pv.trailT = 0
        pv.arcT = 0
        pv.node.active = true
        this.plasmaOrbViews.set(orb.id, pv)
      }
      const ox = orb.px + (orb.x - orb.px) * alpha
      const oy = orb.py + (orb.y - orb.py) * alpha
      const oz = orb.pz + (orb.z - orb.pz) * alpha
      put(pv.node, ox, oy, oz)

      if (orb.phase === 'arming') {
        const p = Math.min(1, orb.armTime / Math.max(0.05, orb.armDuration))
        const strobe = Math.sin(this.time * (38 + p * 96))
        const swell = 1.25 + p * 1.48 + 0.16 * strobe
        pv.node.setScale(swell, swell, swell)
        const haloSc = 1.75 + p * 0.65 + 0.12 * strobe
        pv.halo.setScale(haloSc, haloSc, haloSc)
        const spinRate = 680 + p * 760
        pv.ringA.setRotationFromEuler((this.time * spinRate) % 360, (this.time * 480) % 360, 35)
        pv.ringB.setRotationFromEuler(-(this.time * spinRate * 0.85) % 360, (this.time * 620) % 360, -55)

        pv.trailT -= dt
        if (pv.trailT <= 0) {
          pv.trailT = 0.045
          this.props.sparksAt(ox, oy + 0.05, oz, 4, 2.0 + p * 2.2, 1.6 + p * 1.8, true)
          this.props.debris(ox, oy - 0.08, oz, 3, 'hay_stalk', 2.2 + p * 2.0)
        }
        pv.arcT -= dt
        if (pv.arcT <= 0) {
          pv.arcT = 0.055
          for (let k = 0; k < 2; k++) {
            const ang = Math.random() * Math.PI * 2
            const rad = 0.55 + p * 0.85 + Math.random() * 0.45
            const dx = Math.cos(ang) * rad
            const dy = -0.18 + (Math.random() - 0.35) * 0.45
            const dz = Math.sin(ang) * rad
            const arc = this.arcs[this.arcIdx]
            this.arcIdx = (this.arcIdx + 1) % this.arcs.length
            put(arc.node, ox + dx * 0.5, oy + dy * 0.5, oz + dz * 0.5)
            this.scratchVecA.set(dx, dy, -dz)
            const dLen = this.scratchVecA.length()
            if (dLen > 0.02) {
              this.scratchVecA.multiplyScalar(1 / dLen)
              Quat.rotationTo(this.scratchQuat, this.zUnitVec, this.scratchVecA)
              arc.node.setRotation(this.scratchQuat)
              arc.node.setScale(1.4 + p * 0.8, 1.4 + p * 0.8, dLen)
              arc.node.active = true
              arc.active = true
              arc.t = 0.075
            }
          }
        }
      } else {
        const pulse = 1.08 + 0.14 * Math.sin(this.time * 40 + orb.id)
        pv.node.setScale(pulse, pulse, pulse)
        pv.halo.setScale(1.65, 1.65, 1.65)
        pv.ringA.setRotationFromEuler((this.time * 540) % 360, (this.time * 320) % 360, 35)
        pv.ringB.setRotationFromEuler(-(this.time * 420) % 360, (this.time * 480) % 360, -55)
        pv.trailT -= dt
        if (pv.trailT <= 0) {
          pv.trailT = 0.025
          this.props.sparksAt(ox, oy, oz, 2, 0.6, 1.1, true)
        }
      }
    }
    for (const [id, pv] of this.plasmaOrbViews) {
      if (!alivePlasma.has(id)) {
        this.releasePlasmaOrbView(pv)
        this.plasmaOrbViews.delete(id)
      }
    }

    // 1c. 1.1 Storm Fire Tornadoes
    const aliveT = this.aliveTornadoSet
    aliveT.clear()
    for (const tor of run.storm.list) {
      aliveT.add(tor.id)
      let tv = this.tornadoViews.get(tor.id)
      if (!tv) {
        const root = new Node('Tornado_' + tor.id)
        root.parent = this.fxRoot
        const outer = attachRenderer(root, 'Outer', this.tornadoConeMesh, this.matTornadoFire).node
        outer.setPosition(0, 1.7, 0)
        outer.setRotationFromEuler(180, 0, 0)
        const inner = attachRenderer(root, 'Inner', this.tornadoConeMesh, this.matTornadoWind).node
        inner.setPosition(0, 1.6, 0)
        inner.setRotationFromEuler(180, 0, 0)
        inner.setScale(0.65, 1.05, 0.65)
        tv = { node: root, outer, inner, sparkT: 0 }
        this.tornadoViews.set(tor.id, tv)
      }
      put(tv.node, tor.x, tor.y, tor.z)
      const s = Math.max(0.6, tor.radiusM / 1.5) * (0.92 + 0.1 * Math.sin(this.time * 18 + tor.id))
      tv.node.setScale(s, 1.0, s)
      tv.outer.setRotationFromEuler(180, (this.time * 420) % 360, 0)
      tv.inner.setRotationFromEuler(180, -(this.time * 640) % 360, 0)
      tv.sparkT -= dt
      if (tv.sparkT <= 0) {
        tv.sparkT = 0.08
        this.props.sparksAt(tor.x, tor.y + 0.9, tor.z, 3, 1.8, 2.2, false)
        this.props.debris(tor.x, tor.y + 0.6, tor.z, 2, 'hay_stalk', 2.4)
      }
    }
    for (const [id, tv] of this.tornadoViews) {
      if (!aliveT.has(id)) {
        tv.node.destroy()
        this.tornadoViews.delete(id)
      }
    }

    // 1d. 1.1 Treasure Hunt Curios & Rusty Decoys
    const aliveCurios = this.aliveCurioSet
    aliveCurios.clear()
    const aliveDecoys = this.aliveDecoySet
    aliveDecoys.clear()
    if (run.treasure) {
      for (const curio of run.treasure.curios) {
        if (curio.state !== 'exposed') continue
        aliveCurios.add(curio.id)
        let cv = this.curioViews.get(curio.id)
        if (!cv) {
          const root = new Node('Curio_' + curio.id)
          root.parent = this.playspace
          const body = attachRenderer(root, 'Chest', this.curioMesh, this.matCurio).node
          const beam = attachRenderer(root, 'Beam', this.curioBeamMesh, this.matCurioBeam).node
          beam.setPosition(0, 2.1, 0)
          cv = { node: root, body, beam }
          this.curioViews.set(curio.id, cv)
        }
        put(cv.node, curio.x, curio.y + 0.2 + Math.sin(this.time * 3.5 + curio.x) * 0.06, curio.z)
        cv.body.setRotationFromEuler(0, (this.time * 75) % 360, 0)
      }
      for (const decoy of run.treasure.decoys) {
        if (decoy.state !== 'exposed') continue
        aliveDecoys.add(decoy.id)
        let dv = this.decoyViews.get(decoy.id)
        if (!dv) {
          const root = new Node('Decoy_' + decoy.id)
          root.parent = this.playspace
          attachRenderer(root, 'Rust', this.decoyMesh, this.matDecoy)
          dv = { node: root }
          this.decoyViews.set(decoy.id, dv)
        }
        put(dv.node, decoy.x, decoy.y + 0.15, decoy.z)
        dv.node.setRotationFromEuler(12, 34, -8)
      }
    }
    for (const [id, cv] of this.curioViews) {
      if (!aliveCurios.has(id)) { cv.node.destroy(); this.curioViews.delete(id) }
    }
    for (const [id, dv] of this.decoyViews) {
      if (!aliveDecoys.has(id)) { dv.node.destroy(); this.decoyViews.delete(id) }
    }

    // 1e. Rogue Tower 3D VFX (Laser Beam, 1-3s Melt Marks, Rolling Hay, Fake Needles, Stasis Fields, Boss Shell, Beacon)
    const rt = run.rogue
    const placeBeamCocos = (node: Node, fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, width: number) => {
      const dx = tx - fx, dy = ty - fy, dz = tz - fz
      this.scratchVecA.set(dx, dy, dz)
      const len = this.scratchVecA.length()
      if (len > 0.04) {
        node.setPosition((fx + tx) * 0.5, (fy + ty) * 0.5, (fz + tz) * 0.5)
        this.scratchVecA.multiplyScalar(1 / len)
        Quat.rotationTo(this.scratchQuat, this.zUnitVec, this.scratchVecA)
        node.setRotation(this.scratchQuat)
        node.setScale(width, width, len)
        node.active = true
      } else {
        node.active = false
      }
    }
    if (rt) {
      // Active Laser Beam (shooting straight from real first-person gun muzzle!)
      if (rt.activeBeam) {
        const bm = rt.activeBeam
        const hasMuzzle = this.props.getMuzzleWorldPos(this.scratchVecB, false)
        const fx = hasMuzzle ? this.scratchVecB.x : bm.ox
        const fy = hasMuzzle ? this.scratchVecB.y : bm.oy
        const fz = hasMuzzle ? this.scratchVecB.z : -bm.oz
        const tx = bm.tx, ty = bm.ty, tz = -bm.tz
        const pulse = 0.92 + 0.18 * Math.sin(this.time * 58)
        const w = (bm.evo ? 1.65 : 1.05) * pulse
        placeBeamCocos(this.rogueLaserBeam, fx, fy, fz, tx, ty, tz, w)

        this.rogueLaserMuzzleOrb.setPosition(fx, fy, fz)
        const ms = (bm.evo ? 1.35 : 1.0) * (0.88 + 0.24 * Math.sin(this.time * 66))
        this.rogueLaserMuzzleOrb.setScale(ms, ms, ms)
        this.rogueLaserMuzzleOrb.active = true

        this.rogueLaserHitOrb.setPosition(tx, ty, tz)
        const hs = (bm.evo ? 1.45 : 1.0) * (0.90 + 0.25 * Math.sin(this.time * 54 + 1.1))
        this.rogueLaserHitOrb.setScale(hs, hs, hs)
        this.rogueLaserHitOrb.active = true

        this.laserSparkAcc -= dt
        if (this.laserSparkAcc <= 0) {
          this.laserSparkAcc = 0.055
          this.props.sparksAt(bm.tx, bm.ty + 0.06, bm.tz, bm.evo ? 4 : 2, 1.5, 1.8, false)
        }

        // Optional dual beam when RS_DUAL is active
        if (bm.dualTarget && this.props.getMuzzleWorldPos(this.scratchVecB, true)) {
          placeBeamCocos(
            this.rogueLaserBeamDual,
            this.scratchVecB.x, this.scratchVecB.y, this.scratchVecB.z,
            bm.dualTarget.x, bm.dualTarget.y, -bm.dualTarget.z,
            w * 0.92,
          )
        } else {
          this.rogueLaserBeamDual.active = false
        }

        // Optional Lv6 Tri-Prism / RS_SPLIT flanking beams
        const sides = bm.sideTargets
        for (let si = 0; si < this.rogueLaserSideBeams.length; si++) {
          const stTarget = sides && sides[si]
          if (stTarget) {
            placeBeamCocos(this.rogueLaserSideBeams[si], fx, fy, fz, stTarget.x, stTarget.y, -stTarget.z, w * 0.62)
          } else {
            this.rogueLaserSideBeams[si].active = false
          }
        }
      } else {
        this.rogueLaserBeam.active = false
        this.rogueLaserBeamDual.active = false
        for (const sb of this.rogueLaserSideBeams) sb.active = false
        this.rogueLaserMuzzleOrb.active = false
        this.rogueLaserHitOrb.active = false
      }

      // 1-3s Thermal Melt Marks (glowing molten ember core + outer burn halo pulsing faster as timer -> 0!)
      const aliveL = this.aliveLaserSet
      aliveL.clear()
      for (const m of rt.laserMarks) {
        aliveL.add(m.id)
        let node = this.laserMarkViews.get(m.id)
        if (!node) {
          node = new Node('LaserMark_' + m.id)
          node.parent = this.fxRoot
          attachRenderer(node, 'Outer', this.rogueSphereMesh, this.matLaserMark)
          attachRenderer(node, 'Core', this.rogueSphereMesh, this.matLaserCore).node.setScale(0.45, 0.45, 0.45)
          this.laserMarkViews.set(m.id, node)
        }
        put(node, m.x, m.y + 0.08, m.z)
        const prog = 1 - Math.max(0, Math.min(1, m.timer / Math.max(0.1, m.delay)))
        const sc = (0.42 + prog * 0.82) * (0.9 + 0.20 * Math.sin(this.time * (14 + prog * 34)))
        node.setScale(sc, sc * 0.58, sc)
      }
      for (const [id, node] of this.laserMarkViews) {
        if (!aliveL.has(id)) { node.destroy(); this.laserMarkViews.delete(id) }
      }

      // Rolling Hay Balls
      const aliveR = this.aliveRollingSet
      aliveR.clear()
      for (const b of rt.rollingHay) {
        aliveR.add(b.id)
        let node = this.rollingHayViews.get(b.id)
        if (!node) {
          node = attachRenderer(this.playspace, 'RollingHay_' + b.id, this.rogueSphereMesh, this.matRollingHay).node
          this.rollingHayViews.set(b.id, node)
        }
        put(node, b.x, b.y, b.z)
        const d = b.r * 2
        node.setScale(d, d, d)
        node.setRotationFromEuler((this.time * 210) % 360, (b.id * 47) % 360, 0)
      }
      for (const [id, node] of this.rollingHayViews) {
        if (!aliveR.has(id)) { node.destroy(); this.rollingHayViews.delete(id) }
      }

      // Exposed Fake Needles
      const aliveF = this.aliveFakeSet
      aliveF.clear()
      for (const fn of rt.fakeNeedles) {
        if (fn.state !== 'exposed') continue
        aliveF.add(fn.id)
        let node = this.fakeNeedleViews.get(fn.id)
        if (!node) {
          node = attachRenderer(this.playspace, 'FakeNeedle_' + fn.id, this.decoyMesh, this.matDecoy).node
          this.fakeNeedleViews.set(fn.id, node)
        }
        put(node, fn.x, fn.y + 0.14, fn.z)
        node.setScale(0.22, 0.22, 1.35)
        node.setRotationFromEuler(0, (this.time * 65) % 360, 12)
      }
      for (const [id, node] of this.fakeNeedleViews) {
        if (!aliveF.has(id)) { node.destroy(); this.fakeNeedleViews.delete(id) }
      }

      // Plasma Stasis Fields
      const aliveP = this.aliveFieldSet
      aliveP.clear()
      for (const pf of rt.plasmaFields) {
        aliveP.add(pf.id)
        let node = this.fieldViews.get(pf.id)
        if (!node) {
          node = attachRenderer(this.fxRoot, 'PlasmaField_' + pf.id, this.plasmaRingMesh, this.matPlasmaShell).node
          this.fieldViews.set(pf.id, node)
        }
        put(node, pf.x, pf.y + 0.35, pf.z)
        const sc = pf.r * 3.8
        node.setScale(sc, 2.2, sc)
        node.setRotationFromEuler(0, (this.time * 180) % 360, 0)
      }
      for (const [id, node] of this.fieldViews) {
        if (!aliveP.has(id)) { node.destroy(); this.fieldViews.delete(id) }
      }

      // Boss Shell around Needle
      if (rt.bossShellHp > 0 && (run.needle.state === 'buried' || run.needle.state === 'exposed')) {
        put(this.rogueBossShell, run.needle.x, run.needle.y + 0.35, run.needle.z)
        const pulse = 1.6 + 0.14 * Math.sin(this.time * 10)
        this.rogueBossShell.setScale(pulse, pulse, pulse)
        this.rogueBossShell.active = true
      } else {
        this.rogueBossShell.active = false
      }

      // RB_NEEDLE_EYE Golden Beacon visible through hay when within needleGlowRange!
      const st = rt.build.computeStats()
      const nd = Math.hypot(run.needle.x - run.player.x, run.needle.z - run.player.z)
      if (st.needleGlowRange > 0 && (run.needle.state === 'buried' || run.needle.state === 'exposed') && nd <= st.needleGlowRange) {
        put(this.rogueNeedleBeacon, run.needle.x, run.needle.y + 1.8, run.needle.z)
        const s = 0.8 + 0.18 * Math.sin(this.time * 8)
        this.rogueNeedleBeacon.setScale(s, 1.0, s)
        this.rogueNeedleBeacon.active = true
      } else {
        this.rogueNeedleBeacon.active = false
      }
    } else {
      this.rogueLaserBeam.active = false
      this.rogueLaserBeamDual.active = false
      for (const sb of this.rogueLaserSideBeams) sb.active = false
      this.rogueLaserMuzzleOrb.active = false
      this.rogueLaserHitOrb.active = false
      this.rogueBossShell.active = false
      this.rogueNeedleBeacon.active = false
    }

    // 2. Flashes & ShockRings
    for (const f of this.flashes) {
      if (!f.active) continue
      f.t += dt
      const k = f.t / f.life
      if (k >= 1) { f.active = false; f.node.active = false; continue }
      const r = f.r * (0.35 + 0.9 * Math.sqrt(k))
      f.node.setScale(r, r, r)
      const a = (1 - k) * (1 - k)
      this.scratchColor.set(Math.round(255 * f.col[0] * a), Math.round(255 * f.col[1] * a), Math.round(255 * f.col[2] * a), 255)
      f.mat.setProperty('mainColor', this.scratchColor)
    }
    for (const g of this.shockRings) {
      if (!g.active) continue
      g.t += dt
      const k = g.t / g.life
      if (k >= 1) { g.active = false; g.node.active = false; continue }
      const r = g.r * (0.25 + 0.85 * k)
      g.node.setScale(r, 1, r)
      const a = 1 - k
      this.scratchColor.set(Math.round(255 * g.col[0] * a), Math.round(255 * g.col[1] * a), Math.round(255 * g.col[2] * a), 255)
      g.mat.setProperty('mainColor', this.scratchColor)
    }

    // 3. M02 Electric Aura Lightning Arcs + Jagged Thunder Staff Lightning Bolts
    for (const seg of this.boltSegs) {
      if (!seg.active) continue
      seg.t += dt
      if (seg.t >= seg.life) {
        seg.active = false
        seg.node.active = false
        continue
      }
      const fade = 1 - seg.t / seg.life
      const flicker = 0.78 + 0.38 * Math.sin(this.time * 95 + seg.len * 17)
      const sc = seg.w * fade * flicker
      seg.node.setScale(sc, sc, seg.len)
    }
    for (const s of this.arcs) {
      if (!s.active) continue
      s.t -= dt
      if (s.t <= 0) { s.active = false; s.node.active = false }
    }
    if (run.eco.level('M02') > 0) {
      this.arcTimer -= dt
      if (this.arcTimer <= 0) {
        this.arcTimer = 0.08
        const px = run.player.x, py = run.player.y, pz = run.player.z
        for (let trial = 0; trial < 2; trial++) {
          const ang = Math.random() * Math.PI * 2
          const el = (Math.random() - 0.6) * 1.2
          const dx = Math.cos(ang) * Math.cos(el), dy = Math.sin(el), dz = Math.sin(ang) * Math.cos(el)
          const oy = py + 0.9 + (Math.random() - 0.5) * 0.5
          const h = run.grid.raycast(px, oy, pz, dx, dy, dz, 1.25)
          if (h) {
            const p0x = px + dx * 0.18, p0y = oy + dy * 0.18, p0z = pz + dz * 0.18
            const p1x = px + (h.x - px) * 0.5 + (Math.random() - 0.5) * 0.16
            const p1y = oy + (h.y - oy) * 0.5 + (Math.random() - 0.5) * 0.16
            const p1z = pz + (h.z - pz) * 0.5 + (Math.random() - 0.5) * 0.16
            for (let k = 0; k < 2; k++) {
              const ax0 = k === 0 ? p0x : p1x, ay0 = k === 0 ? p0y : p1y, az0 = k === 0 ? p0z : p1z
              const ax1 = k === 0 ? p1x : h.x, ay1 = k === 0 ? p1y : h.y, az1 = k === 0 ? p1z : h.z
              const arc = this.arcs[this.arcIdx]
              this.arcIdx = (this.arcIdx + 1) % this.arcs.length
              const mx = (ax0 + ax1) * 0.5, my = (ay0 + ay1) * 0.5, mz = (az0 + az1) * 0.5
              this.scratchVecA.set(ax1 - ax0, ay1 - ay0, -(az1 - az0))
              const len = this.scratchVecA.length()
              if (len > 0.02) {
                put(arc.node, mx, my, mz)
                this.scratchVecA.multiplyScalar(1 / len)
                Quat.rotationTo(this.scratchQuat, this.zUnitVec, this.scratchVecA)
                arc.node.setRotation(this.scratchQuat)
                arc.node.setScale(1, 1, len)
                arc.node.active = true
                arc.active = true
                arc.t = 0.09
              }
            }
          }
        }
      }
    }

    // 4. J02 Jetpack Flames
    const jetOn = run.player.jetting
    this.jetpackNode.active = jetOn
    if (jetOn) {
      put(this.jetpackNode, run.player.x, run.player.y + 1.0, run.player.z)
      this.jetpackNode.setRotationFromEuler(0, -run.player.yaw, 0)
      const k = 0.9 + 0.22 * Math.sin(this.time * 42)
      for (const jf of this.jetFlames) jf.setScale(1, k, 1)
      this.jetSparkAcc += dt
      if (this.jetSparkAcc >= 0.06) {
        this.jetSparkAcc = 0
        this.props.sparksAt(run.player.x, run.player.y + 0.4, run.player.z, 2, -2.2, 1.1)
      }
    }
  }

  // Project Maker world point (x, y, z) to screen CSS coordinates [sx, sy, inFront]
  projectToScreen(x: number, y: number, z: number, screenW: number, screenH: number): { x: number; y: number; front: boolean } {
    const camPos = this.camera.node.worldPosition
    const camFwd = this.camera.node.forward // Cocos camera forward points toward lookTarget
    const wx = x - camPos.x, wy = y - camPos.y, wz = -z - camPos.z
    const dot = wx * camFwd.x + wy * camFwd.y + wz * camFwd.z
    this.scratchVecA.set(x, y, -z)
    this.camera.worldToScreen(this.scratchVecA, this.scratchVecB)
    // Cocos camera.worldToScreen returns GL screen pixels (0..drawingBufferWidth, Y up)
    const glW = Math.max(1, this.camera.camera.width || screenW)
    const glH = Math.max(1, this.camera.camera.height || screenH)
    return {
      x: (this.scratchVecB.x / glW) * screenW,
      y: (1 - this.scratchVecB.y / glH) * screenH,
      front: dot > 0.15,
    }
  }

  private rebuildHay(grid: GrassGrid, eye: Point3, firing = false) {
    const dirtyCount = grid.dirty.size
    if (!dirtyCount) return
    if (dirtyCount > this.dirtyCap) {
      this.dirtyCap = Math.max(dirtyCount, this.dirtyCap * 2)
      this.dirtyIds = new Int32Array(this.dirtyCap)
      this.dirtyD2 = new Float64Array(this.dirtyCap)
      this.dirtyOrd = new Int32Array(this.dirtyCap)
    }
    const chunk = HAY_CFG.chunkCells
    const cs = grid.cs
    const x0 = grid.x0, y0 = grid.y0, z0 = grid.z0
    const chX = grid.chunksX, chXY = grid.chunksX * grid.chunksY
    const ex = eye[0], ey = eye[1], ez = eye[2]
    let n = 0
    for (const id of grid.dirty) {
      const cx = id % chX
      const cy = Math.floor(id / chX) % grid.chunksY
      const cz = Math.floor(id / chXY)
      const wx = x0 + (cx * chunk + chunk * 0.5) * cs
      const wy = y0 + (cy * chunk + chunk * 0.5) * cs
      const wz = z0 + (cz * chunk + chunk * 0.5) * cs
      this.dirtyIds[n] = id
      this.dirtyD2[n] = (wx - ex) ** 2 + (wy - ey) ** 2 + (wz - ez) ** 2
      this.dirtyOrd[n] = n
      n++
    }
    const ord = this.dirtyOrd.subarray(0, n)
    if (n > 1) ord.sort((a, b) => this.dirtyD2[a] - this.dirtyD2[b])

    const initialLoad = this.hayChunks.size === 0
    const budget = initialLoad
      ? 14
      : this.mobile || this.lowQuality
      ? (firing ? 2.2 : 3.2)
      : (firing ? 3.5 : 5.0)
    const maxChunks = initialLoad
      ? 48
      : this.lowQuality
      ? (firing ? 1 : 2)
      : this.mobile
      ? (firing ? 1 : 3)
      : (firing ? 3 : 6)
    const nowFn = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now()
    const deadline = nowFn() + budget
    let built = 0
    for (let k = 0; k < n; k++) {
      const id = this.dirtyIds[ord[k]]
      this.updateHayChunk(grid, id)
      grid.dirty.delete(id)
      built++
      if (built >= maxChunks || nowFn() >= deadline) break
    }
  }

  private updateHayChunk(grid: GrassGrid, id: number) {
    const geometry = this.stalks.surfaceChanged(id, grassGeometry(grid, id))
    let slot = this.hayChunks.get(id)
    if (!geometry) {
      if (slot) slot.renderer.node.active = false
      return
    }
    const vertices = geometry.positions.length / 3
    const indices = (geometry.indices16 ?? geometry.indices32)!.length
    const wide = Boolean(geometry.indices32)
    if (!slot || vertices > slot.vertices || indices > slot.indices || wide !== slot.wide) {
      const node = slot?.renderer.node ?? new Node('Hay_' + id)
      if (!slot) {
        node.layer = Layers.Enum.DEFAULT
        node.parent = this.grass
      }
      const renderer = slot?.renderer ?? node.addComponent(MeshRenderer)
      renderer.setSharedMaterial(this.hayMaterial, 0)
      const old = renderer.mesh
      slot = { renderer, vertices: nextPow2(vertices), indices: nextPow2(indices), wide }
      renderer.mesh = utils.MeshUtils.createDynamicMesh(0, geometry, undefined, {
        maxSubMeshes: 1, maxSubMeshVertices: slot.vertices, maxSubMeshIndices: slot.indices,
      })
      this.hayChunks.set(id, slot)
      old?.destroy()
    } else {
      slot.renderer.mesh!.updateSubMesh(0, geometry)
      slot.renderer.onGeometryChanged()
    }
    slot.renderer.node.active = true
  }

  reset() {
    for (const { renderer } of this.hayChunks.values()) {
      renderer.node.active = false
      renderer.mesh?.destroy()
      renderer.node.destroy()
    }
    this.hayChunks.clear()
    this.stalks.reset()
    this.props.reset()

    if (this.groundNeedle) this.groundNeedle.active = false
    if (this.standShownNeedle) this.standShownNeedle.active = false
    if (this.standBeam) this.standBeam.active = false
    if (this.standRing) this.standRing.active = false

    for (const c of this.coinMap.values()) this.releaseCoinSlot(c.slot)
    this.coinMap.clear()
    for (const f of this.flyingCoins) this.releaseCoinSlot(f.slot)
    this.flyingCoins.length = 0

    for (const c of this.crateViews.values()) c.node.destroy()
    this.crateViews.clear()
    for (const p of this.pickupViews.values()) p.node.destroy()
    this.pickupViews.clear()
    for (const a of this.animalViews.values()) a.node.destroy()
    this.animalViews.clear()
    for (const pv of this.plasmaOrbViews.values()) this.releasePlasmaOrbView(pv)
    this.plasmaOrbViews.clear()
    for (const tv of this.tornadoViews.values()) tv.node.destroy()
    this.tornadoViews.clear()
    for (const cv of this.curioViews.values()) cv.node.destroy()
    this.curioViews.clear()
    for (const dv of this.decoyViews.values()) dv.node.destroy()
    this.decoyViews.clear()
    for (const n of this.laserMarkViews.values()) n.destroy()
    this.laserMarkViews.clear()
    for (const n of this.rollingHayViews.values()) n.destroy()
    this.rollingHayViews.clear()
    for (const n of this.fakeNeedleViews.values()) n.destroy()
    this.fakeNeedleViews.clear()
    for (const n of this.fieldViews.values()) n.destroy()
    this.fieldViews.clear()
    if (this.rogueLaserBeam) this.rogueLaserBeam.active = false
    if (this.rogueLaserBeamDual) this.rogueLaserBeamDual.active = false
    for (const sb of this.rogueLaserSideBeams) sb.active = false
    if (this.rogueLaserMuzzleOrb) this.rogueLaserMuzzleOrb.active = false
    if (this.rogueLaserHitOrb) this.rogueLaserHitOrb.active = false
    if (this.rogueBossShell) this.rogueBossShell.active = false
    if (this.rogueNeedleBeacon) this.rogueNeedleBeacon.active = false

    for (const p of this.planks) { p.active = false; p.node.active = false }
    for (const hc of this.hayClumps) { hc.active = false; hc.node.active = false }
    for (const c of this.fountainCoins) { c.active = false; c.node.active = false }
    for (const r of this.rayFans) { r.active = false; r.node.active = false }
    for (const f of this.flashes) { f.active = false; f.node.active = false }
    for (const g of this.shockRings) { g.active = false; g.node.active = false }
    for (const a of this.arcs) { a.active = false; a.node.active = false }
    for (const seg of this.boltSegs) { seg.active = false; seg.node.active = false }
    this.glows.length = 0
    this.glowBatch?.hide()
    this.bubbleBatch?.hide()
    if (this.jetpackNode) this.jetpackNode.active = false

    this.disasterStage?.dispose()
    this.disasterStage = null
    this.pull = 0
    this.fovKick = 0
    this.camShake = 0
    this.lastClearMode = -1
  }

  dispose() {
    this.reset()
    for (const slot of this.coinPool) slot.node.destroy()
    this.coinPool.length = 0
    for (const pv of this.plasmaOrbPool) pv.node.destroy()
    this.plasmaOrbPool.length = 0
    this.dynamicStage?.dispose()
    this.props.dispose()
    this.glowBatch?.dispose()
    this.bubbleBatch?.dispose()
    for (const asset of [...this.ownedMeshes, ...this.ownedMats, ...this.ownedTextures]) asset.destroy()
  }
}
