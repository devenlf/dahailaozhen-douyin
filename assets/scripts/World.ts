import {
  Asset, BufferAsset, Camera, Color, ImageAsset, Layers, Material, Mesh, MeshRenderer, Node,
  Quat, Texture2D, Vec3, primitives, resources, utils,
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

export function loadAsset<T extends Asset>(path: string, type: new () => T): Promise<T> {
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

  // Coins (world + flying)
  private readonly coinMap = new Map<string, { node: Node; t: number; scale: number; x: number; y: number; z: number }>()
  private readonly flyingCoins: { node: Node; t: number; fx: number; fy: number; fz: number; scale: number }[] = []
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

  // SkillFx (Animals, Flashes, Shockwaves, Lightning Arcs, Jetpack)
  private readonly animalViews = new Map<number, {
    node: Node; body: Node; shell: Node; spin: number; chewT: number; baseScale: number
  }>()
  private readonly flashes: { node: Node; mat: Material; t: number; life: number; r: number; col: Point3; active: boolean }[] = []
  private flashIdx = 0
  private readonly shockRings: { node: Node; mat: Material; t: number; life: number; r: number; col: Point3; active: boolean }[] = []
  private ringIdx = 0
  private readonly arcs: { node: Node; t: number; active: boolean }[] = []
  private arcIdx = 0
  private arcTimer = 0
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

  // Camera state
  private time = 0
  private fovKick = 0
  private pull = 0
  private mobile = false
  cameraDist = CAMERA_CFG.pullback
  private readonly lookTarget = new Vec3()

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

    for (let i = 0; i < 8; i++) {
      const mat = unlitMat(0xffaa44, undefined, false, 2)
      this.ownedMats.push(mat)
      const node = attachRenderer(this.fxRoot, 'BoomFlash', sphereMesh, mat).node
      node.active = false
      this.flashes.push({ node, mat, t: 0, life: 0.32, r: 1, col: [1, 0.65, 0.25], active: false })
    }
    for (let i = 0; i < 5; i++) {
      const mat = unlitMat(0xffcf66, undefined, false, 2)
      this.ownedMats.push(mat)
      const node = attachRenderer(this.fxRoot, 'ShockRing', shockTorus, mat).node
      node.active = false
      this.shockRings.push({ node, mat, t: 0, life: 0.48, r: 1, col: [1, 0.85, 0.45], active: false })
    }
    for (let i = 0; i < 18; i++) {
      const node = attachRenderer(this.fxRoot, 'LightningArc', arcBox, matArc).node
      node.active = false
      this.arcs.push({ node, t: 0, active: false })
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

    // Clear color (sky vs warm barn interior vs disaster blackout)
    if (run.disaster && run.disaster.blackout > 0) {
      this.camera.clearColor = new Color(12, 12, 16, 255)
    } else if (vid === 'barn' || vid === 'grand') {
      this.camera.clearColor = new Color(36, 31, 24, 255)
    } else {
      this.camera.clearColor = new Color(138, 168, 188, 255)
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
    for (const e of events) {
      switch (e.type) {
        case 'HayRemoved': {
          const isFire = e.fx === 'fire'
          this.props.burstHay(e.x, e.y, e.z, e.nx || 0, e.ny || 1, e.nz || 0, isFire, this.mobile)
          if (isFire) {
            this.stalks.scorch([e.x, e.y, e.z], (e.r || 0.3) + 0.32, this.time, this.mobile)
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
          sfxToPlay.push('confirm')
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
      this.flyingCoins.push({ node: existing.node, t: 0, fx: existing.x, fy: existing.y + 0.08, fz: existing.z, scale: existing.scale })
      return
    }
    const coinMdl = this.props.models.get('coin')!
    const mat = kind === 'gold' ? this.matCoinGold : kind === 'silver' ? this.matCoinSilver : coinMdl.mat
    const scale = kind === 'gold' ? 2.8 : 1.8
    const node = attachRenderer(this.fxRoot, 'FlyCoin', coinMdl.mesh, mat).node
    node.setScale(scale, scale, scale)
    this.flyingCoins.push({ node, t: 0, fx: x, fy: y + 0.08, fz: z, scale })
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

    const camX = ix - fx * this.pull
    const camY = ey - fy * this.pull
    const camZ = iz - fz * this.pull
    put(this.camera.node, camX, camY, camZ)
    this.lookTarget.set(camX + fx, camY + fy, -(camZ + fz))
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
      this.groundNeedle.setRotation(poseQuat(new Quat(), [-run.needle.pitch, run.needle.yaw, 0]))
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
    this.props.draw(run, time, firing, true, mobile)

    // 5. World Coins + Flying Coins
    const coinMdl = this.props.models.get('coin')!
    const aliveCoins = new Set<string>()
    for (const c of run.loot.coins) {
      aliveCoins.add(c.id)
      let entry = this.coinMap.get(c.id)
      if (!entry) {
        const mat = c.kind === 'gold' ? this.matCoinGold : c.kind === 'silver' ? this.matCoinSilver : coinMdl.mat
        const scale = c.kind === 'gold' ? 2.8 : 1.8
        const node = attachRenderer(this.playspace, 'Coin_' + c.id, coinMdl.mesh, mat).node
        node.setScale(scale, scale, scale)
        entry = { node, t: Math.random() * 6, scale, x: c.x, y: c.y, z: c.z }
        this.coinMap.set(c.id, entry)
      }
      entry.t += dt
      entry.x = c.x; entry.y = c.y; entry.z = c.z
      put(entry.node, c.x, c.y + 0.07 + Math.sin(entry.t * 2.4) * 0.012, c.z)
      entry.node.setRotationFromEuler(90, (entry.t * 95) % 360, 0)
    }
    for (const [id, entry] of this.coinMap) {
      if (!aliveCoins.has(id)) {
        entry.node.destroy()
        this.coinMap.delete(id)
      }
    }
    for (let i = this.flyingCoins.length - 1; i >= 0; i--) {
      const f = this.flyingCoins[i]
      f.t += dt * 4.2
      if (f.t >= 1) {
        f.node.destroy()
        this.flyingCoins.splice(i, 1)
      } else {
        const k = f.t * f.t
        const tx = camX, ty = camY - 0.22, tz = camZ
        put(f.node, f.fx + (tx - f.fx) * k, f.fy + (ty - f.fy) * k, f.fz + (tz - f.fz) * k)
        const s = f.scale * (1 - f.t * 0.7)
        f.node.setScale(s, s, s)
        f.node.setRotationFromEuler(90, (time * 360) % 360, 0)
      }
    }

    // 6. Crates (Prop_crate.mdl + STAR gold + Timer blue & clock faces)
    const crateMdl = this.props.models.get('crate')!
    const aliveCrates = new Set<string>()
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
    this.stalks.update([ix, ey, iz], ns === 'exposed' ? [run.needle.x, run.needle.y, run.needle.z] : undefined, time, firing, mobile)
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
      r.mat.setProperty('mainColor', new Color(Math.round(255 * k), Math.round(215 * k), Math.round(128 * k), 255))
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
    const alivePickups = new Set<string>()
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
    const aliveIds = new Set<number>()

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
        const grow = Math.min(1, 0.25 + a.t / 0.28)
        v.node.setScale(s * grow, s * grow, s * grow)
        v.node.setRotationFromEuler((a.t * v.spin) % 360, -a.yaw, 0)
        v.shell.active = false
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

    // 2. Flashes & ShockRings
    for (const f of this.flashes) {
      if (!f.active) continue
      f.t += dt
      const k = f.t / f.life
      if (k >= 1) { f.active = false; f.node.active = false; continue }
      const r = f.r * (0.35 + 0.9 * Math.sqrt(k))
      f.node.setScale(r, r, r)
      const a = (1 - k) * (1 - k)
      f.mat.setProperty('mainColor', new Color(Math.round(255 * f.col[0] * a), Math.round(255 * f.col[1] * a), Math.round(255 * f.col[2] * a), 255))
    }
    for (const g of this.shockRings) {
      if (!g.active) continue
      g.t += dt
      const k = g.t / g.life
      if (k >= 1) { g.active = false; g.node.active = false; continue }
      const r = g.r * (0.25 + 0.85 * k)
      g.node.setScale(r, 1, r)
      const a = 1 - k
      g.mat.setProperty('mainColor', new Color(Math.round(255 * g.col[0] * a), Math.round(255 * g.col[1] * a), Math.round(255 * g.col[2] * a), 255))
    }

    // 3. M02 Electric Aura Lightning Arcs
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
            const pts: Point3[] = [
              [px + dx * 0.18, oy + dy * 0.18, pz + dz * 0.18],
              [px + (h.x - px) * 0.5 + (Math.random() - 0.5) * 0.16, oy + (h.y - oy) * 0.5 + (Math.random() - 0.5) * 0.16, pz + (h.z - pz) * 0.5 + (Math.random() - 0.5) * 0.16],
              [h.x, h.y, h.z],
            ]
            for (let k = 0; k < 2; k++) {
              const arc = this.arcs[this.arcIdx]
              this.arcIdx = (this.arcIdx + 1) % this.arcs.length
              const p0 = pts[k], p1 = pts[k + 1]
              const mx = (p0[0] + p1[0]) * 0.5, my = (p0[1] + p1[1]) * 0.5, mz = (p0[2] + p1[2]) * 0.5
              const dir = new Vec3(p1[0] - p0[0], p1[1] - p0[1], -(p1[2] - p0[2]))
              const len = dir.length()
              if (len > 0.02) {
                put(arc.node, mx, my, mz)
                dir.multiplyScalar(1 / len)
                const q = new Quat()
                Quat.rotationTo(q, new Vec3(0, 0, 1), dir)
                arc.node.setRotation(q)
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
    const ndc = new Vec3()
    this.camera.worldToScreen(new Vec3(x, y, -z), ndc)
    // Cocos camera.worldToScreen returns GL screen pixels (0..drawingBufferWidth, Y up)
    const glW = Math.max(1, this.camera.camera.width || screenW)
    const glH = Math.max(1, this.camera.camera.height || screenH)
    return {
      x: (ndc.x / glW) * screenW,
      y: (1 - ndc.y / glH) * screenH,
      front: dot > 0.15,
    }
  }

  private rebuildHay(grid: GrassGrid, eye: Point3, firing = false) {
    const chunk = HAY_CFG.chunkCells
    const dist2 = (id: number) => {
      const [cx, cy, cz] = grid.chunkAxes(id)
      const [wx, wy, wz] = grid.center(cx * chunk + chunk * 0.5, cy * chunk + chunk * 0.5, cz * chunk + chunk * 0.5)
      return (wx - eye[0]) ** 2 + (wy - eye[1]) ** 2 + (wz - eye[2]) ** 2
    }
    const queue = Array.from(grid.dirty).map(id => ({ id, d: dist2(id) })).sort((a, b) => a.d - b.d)
    const budget = this.mobile ? (firing ? 3 : 4) : 5
    const maxChunks = this.mobile ? (firing ? 1 : 2) : 99
    const deadline = Date.now() + budget
    let built = 0
    for (const { id } of queue) {
      this.updateHayChunk(grid, id)
      grid.dirty.delete(id)
      built++
      if (built >= maxChunks || Date.now() >= deadline) break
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

    for (const c of this.coinMap.values()) c.node.destroy()
    this.coinMap.clear()
    for (const f of this.flyingCoins) f.node.destroy()
    this.flyingCoins.length = 0

    for (const c of this.crateViews.values()) c.node.destroy()
    this.crateViews.clear()
    for (const p of this.pickupViews.values()) p.node.destroy()
    this.pickupViews.clear()
    for (const a of this.animalViews.values()) a.node.destroy()
    this.animalViews.clear()

    for (const p of this.planks) { p.active = false; p.node.active = false }
    for (const c of this.fountainCoins) { c.active = false; c.node.active = false }
    for (const r of this.rayFans) { r.active = false; r.node.active = false }
    for (const f of this.flashes) { f.active = false; f.node.active = false }
    for (const g of this.shockRings) { g.active = false; g.node.active = false }
    for (const a of this.arcs) { a.active = false; a.node.active = false }
    this.glows.length = 0
    this.glowBatch?.hide()
    this.bubbleBatch?.hide()
    if (this.jetpackNode) this.jetpackNode.active = false

    this.disasterStage?.dispose()
    this.disasterStage = null
    this.pull = 0
    this.fovKick = 0
  }

  dispose() {
    this.reset()
    this.dynamicStage?.dispose()
    this.props.dispose()
    this.glowBatch?.dispose()
    this.bubbleBatch?.dispose()
    for (const asset of [...this.ownedMeshes, ...this.ownedMats, ...this.ownedTextures]) asset.destroy()
  }
}
