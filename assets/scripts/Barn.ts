import type { primitives } from 'cc'

const vertexSizes = [4, 4, 8, 12, 16, 4, 4]
export const barnParts: Record<string, number> = {
  WoodFloor: 0xffffff, WoodWall: 0xffffff, WoodBeam: 0xffffff, Roof: 0xffffff,
  WindowFrame: 0xd3b88a, WindowGlass: 0xffdda1, Iron: 0x272e27, RailGreen: 0x526746,
}
export const grandParts: Record<string, number> = {
  ...barnParts,
  HayBale: 0xebdcc0,
}
export const texturedParts = new Set(['WoodFloor', 'WoodWall', 'WoodBeam', 'Roof', 'WindowGlass'])

export function barnGeometry(data: ArrayBuffer) {
  const view = new DataView(data)
  if (view.getUint32(0) !== 0x554d4432) throw new Error('仓库模型格式错误')
  let offset = 4
  const u32 = () => { const n = view.getUint32(offset, true); offset += 4; return n }
  const vertices = Array.from({ length: u32() }, () => {
    const count = u32()
    const elements = Array.from({ length: u32() }, u32)
    offset += 8
    let stride = 0
    const fields = new Map<number, number>()
    for (const e of elements) {
      if ((e >>> 16) === 0) fields.set((e >>> 8) & 255, stride)
      stride += vertexSizes[e & 255]
    }
    const geometry: Partial<primitives.IGeometry> = {}
    for (const [semantic, name, size] of [[0, 'positions', 3], [1, 'normals', 3], [4, 'uvs', 2]] as const) {
      const field = fields.get(semantic)
      if (field === undefined) continue
      const values = new Array<number>(count * size)
      for (let i = 0; i < count; i++) {
        const at = offset + stride * i + field
        if (size === 3) {
          values[i * 3] = view.getFloat32(at + 8, true)
          values[i * 3 + 1] = view.getFloat32(at + 4, true)
          values[i * 3 + 2] = view.getFloat32(at, true)
        } else {
          values[i * 2] = view.getFloat32(at, true)
          values[i * 2 + 1] = view.getFloat32(at + 4, true)
        }
      }
      geometry[name] = values
    }
    offset += count * stride
    return geometry
  })
  const indices = Array.from({ length: u32() }, () => {
    const count = u32(), width = u32()
    const values = Array.from({ length: count }, (_v, i) => width === 2
      ? view.getUint16(offset + i * width, true) : view.getUint32(offset + i * width, true))
    offset += count * width
    return values
  })
  const geometries = Array.from({ length: u32() }, () => {
    const boneCount = u32()
    offset += boneCount * 4
    const lodCount = u32()
    offset += 4
    const primitive = u32(), vertex = u32(), ib = u32(), start = u32(), count = u32()
    offset += (lodCount - 1) * 24
    if (primitive !== 0 || count % 3 !== 0) throw new Error('仓库模型不是三角形网格')
    const triangles = indices[ib].slice(start, start + count)
    for (let i = 0; i < triangles.length; i += 3) {
      ;[triangles[i + 1], triangles[i + 2]] = [triangles[i + 2], triangles[i + 1]]
    }
    const geometry = vertices[vertex]
    if (!geometry.positions) throw new Error('仓库模型缺少顶点')
    return { ...geometry, indices: triangles } as primitives.IGeometry
  })
  return geometries
}

const barnLights = [
  { x: -20.5, y: 3.5, z: 0, range: 11, color: [0.81, 0.86, 0.94] },
  { x: -8, y: 10.5, z: 0, range: 22, color: [0.74, 0.62, 0.49] },
  { x: 9, y: 10.5, z: 0, range: 22, color: [0.74, 0.59, 0.46] },
]

const grandLights = [
  { x: -33.0, y: 4.5, z: 0, range: 14, color: [0.81, 0.86, 0.94] },
  { x: -18, y: 13.2, z: -9, range: 26, color: [0.72, 0.60, 0.46] },
  { x: -18, y: 13.2, z: 9, range: 26, color: [0.72, 0.60, 0.46] },
  { x: 0, y: 13.2, z: -9, range: 26, color: [0.70, 0.58, 0.44] },
  { x: 0, y: 13.2, z: 9, range: 26, color: [0.70, 0.58, 0.44] },
  { x: 18, y: 13.2, z: -9, range: 26, color: [0.68, 0.56, 0.42] },
  { x: 18, y: 13.2, z: 9, range: 26, color: [0.68, 0.56, 0.42] },
]

export function lightBarn(geometry: primitives.IGeometry, part: string, grand = false) {
  const { positions, normals } = geometry
  if (!normals || part === 'WindowGlass') return
  const lights = grand ? grandLights : barnLights
  const roofBase = grand ? 10.0 : 6.5
  const sideSpan = grand ? 24 : 15
  const colors = new Array<number>((positions.length / 3) * 4)
  for (let p = 0, c = 0; p < positions.length; p += 3, c += 4) {
    const x = positions[p], y = positions[p + 1], z = positions[p + 2]
    const nx = normals[p], ny = normals[p + 1], nz = normals[p + 2]
    const daylight = Math.max(0, -0.48 * nx + 0.73 * ny - 0.49 * nz)
    const roof = Math.min(1, Math.max(0, (y - roofBase) / 5))
    const side = Math.min(1, Math.abs(z) / sideSpan)
    const ambient = 0.34 - 0.12 * roof + 0.08 * side
    let r = ambient + 0.26 * daylight
    let g = ambient * 0.92 + 0.24 * daylight
    let b = ambient * 0.82 + 0.22 * daylight
    for (const lamp of lights) {
      const dx = lamp.x - x, dy = lamp.y - y, dz = -lamp.z - z
      const d = Math.max(0.01, Math.hypot(dx, dy, dz))
      const falloff = Math.max(0, 1 - d / lamp.range)
      const diffuse = Math.max(0, (dx * nx + dy * ny + dz * nz) / d)
      const bounce = falloff * falloff * (0.12 + 0.88 * diffuse)
      r += lamp.color[0] * bounce
      g += lamp.color[1] * bounce
      b += lamp.color[2] * bounce
    }
    colors[c] = Math.min(1, r)
    colors[c + 1] = Math.min(1, g)
    colors[c + 2] = Math.min(1, b)
    colors[c + 3] = 1
  }
  geometry.colors = colors
}
