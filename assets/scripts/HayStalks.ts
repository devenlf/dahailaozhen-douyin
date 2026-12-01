import { gfx, Layers, Material, Mesh, MeshRenderer, Node, primitives, sys, utils } from 'cc'
import type { Point3 as Point } from './game/config'
import { ageMarks, markHay, scorchedColors, surfaceDistance, type Scorch } from './HayScorch'
import { strandGeometry } from './HayStrands'

interface Tint {
  buffer?: Float32Array
  visible?: boolean
}
interface Patch {
  surface: primitives.IDynamicGeometry
  dirty: boolean
  tintDirty: boolean
  surfaceTint: Tint
  detailTint: Tint
  detail?: primitives.IDynamicGeometry
  renderer?: MeshRenderer
  capacity: number
}

function tint(geometry: primitives.IDynamicGeometry, state: Tint, marks: Scorch[]) {
  const colors = scorchedColors(geometry, marks, state.buffer)
  state.visible = colors !== geometry.colors
  if (state.visible) state.buffer = colors
  return colors
}

// Dynamic meshes created by MeshUtils have one attribute per GPU stream. Update
// the public colour buffer and CPU backing slice together, preserving positions,
// indices and bounds. Native JSB owns its buffers; use its public mesh update API.
function uploadTint(mesh: Mesh, geometry: primitives.IDynamicGeometry, state: Tint, marks: Scorch[]) {
  const wasVisible = state.visible
  const colors = tint(geometry, state, marks)
  if (!wasVisible && !state.visible) return
  if (sys.isNative) {
    mesh.updateSubMesh(0, { ...geometry, colors })
    return
  }
  const sub = mesh.renderingSubMeshes[0]
  const stream = sub.attributes.find(a => a.name === gfx.AttributeName.ATTR_COLOR).stream
  const index = mesh.struct.primitives[0].vertexBundelIndices[stream]
  const bytes = new Uint8Array(colors.buffer as ArrayBuffer, colors.byteOffset, colors.byteLength)
  mesh.data.set(bytes, mesh.struct.vertexBundles[index].view.offset)
  sub.vertexBuffers[stream].update(bytes.byteOffset ? bytes.slice().buffer : bytes.buffer, bytes.byteLength)
}

// Keep one merged opaque draw per near chunk. GPU storage follows the player;
// distant chunks retain only their source surface. Rebuild at most one detail mesh per frame.
export class HayStalks {
  private readonly patches = new Map<number, Patch>()
  private readonly marks: Scorch[] = []
  private keepClear?: Point
  constructor(private readonly parent: Node, private readonly material: Material, private readonly surfaceMesh: (id: number) => Mesh) {}

  surfaceChanged(id: number, surface?: primitives.IDynamicGeometry) {
    let patch = this.patches.get(id)
    if (!surface) {
      if (patch) this.release(patch)
      this.patches.delete(id)
      return
    }
    if (!patch) {
      patch = { surface, dirty: true, capacity: 0, tintDirty: false, surfaceTint: {}, detailTint: {} }
      this.patches.set(id, patch)
    }
    patch.surface = surface
    patch.dirty = true
    // Tint fresh geometry before World's upload. Preserve the undamaged geometry
    // as the common baseline for recolouring and placing the strand layer.
    patch.tintDirty = false
    const colors = tint(surface, patch.surfaceTint, this.marks)
    return colors === surface.colors ? surface : { ...surface, colors }
  }

  private release(patch: Patch) {
    const renderer = patch.renderer
    if (!renderer) return
    const mesh = renderer.mesh
    renderer.node.active = false
    renderer.mesh = null
    mesh?.destroy()
    renderer.node.destroy()
    patch.detail = patch.renderer = undefined
    patch.detailTint = {}
    patch.capacity = 0
  }

  private invalidateColor = (mark: Scorch) => {
    for (const patch of this.patches.values()) {
      if (surfaceDistance(patch.detail ?? patch.surface, mark.point) <= mark.radius * mark.radius) patch.tintDirty = true
    }
  }

  scorch(point: Point, radius: number, time: number) {
    markHay(this.marks, point, radius, time, this.invalidateColor)
  }

  update(eye: Point, keepClear?: Point, time = 0) {
    if (keepClear !== this.keepClear) {
      for (const patch of this.patches.values()) {
        if ((keepClear && surfaceDistance(patch.surface, keepClear) < 0.5 ** 2)
          || (this.keepClear && surfaceDistance(patch.surface, this.keepClear) < 0.5 ** 2)) patch.dirty = true
      }
      this.keepClear = keepClear
    }
    ageMarks(this.marks, time, this.invalidateColor)
    let nearest: Patch | undefined, best = Infinity
    for (const [id, patch] of this.patches) {
      const d = surfaceDistance(patch.surface, eye)
      // Hysteresis avoids repeated allocation at a chunk boundary.
      if (d > (patch.renderer ? 6.8 : 6.0) ** 2) {
        if (patch.renderer) { this.release(patch); patch.dirty = true }
      } else if (patch.dirty && d < best) {
        nearest = patch
        best = d
      }
      if (patch.tintDirty) {
        const mesh = this.surfaceMesh(id)
        if (mesh) uploadTint(mesh, patch.surface, patch.surfaceTint, this.marks)
        if (patch.detail && patch.renderer && !patch.dirty) uploadTint(patch.renderer.mesh, patch.detail, patch.detailTint, this.marks)
        patch.tintDirty = false
      }
    }
    if (!nearest) return
    nearest.dirty = false
    const geometry = strandGeometry(nearest.surface, keepClear)
    if (!geometry) {
      this.release(nearest)
      return
    }
    nearest.detail = geometry
    const colors = tint(geometry, nearest.detailTint, this.marks)
    const draw = colors === geometry.colors ? geometry : { ...geometry, colors }
    let renderer = nearest.renderer
    if (!renderer) {
      const node = new Node('Near straw')
      node.layer = Layers.Enum.DEFAULT
      node.parent = this.parent
      renderer = nearest.renderer = node.addComponent(MeshRenderer)
      renderer.setSharedMaterial(this.material, 0)
    }
    const count = geometry.positions.length / 3
    if (count > nearest.capacity) {
      const old = renderer.mesh
      nearest.capacity = Math.ceil(count / 384) * 384
      renderer.mesh = utils.MeshUtils.createDynamicMesh(0, draw, undefined, {
        maxSubMeshes: 1, maxSubMeshVertices: nearest.capacity, maxSubMeshIndices: nearest.capacity * 2,
      })
      old?.destroy()
    } else {
      renderer.mesh.updateSubMesh(0, draw)
      renderer.onGeometryChanged()
    }
  }

  reset() {
    for (const patch of this.patches.values()) this.release(patch)
    this.patches.clear()
    this.marks.length = 0
    this.keepClear = undefined
  }
}
