import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { MeshoptSimplifier } from 'meshoptimizer'
import { makerRoot } from './maker-project.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const source = join(makerRoot, 'assets')
const output = join(project, 'assets/resources/props')
const sizes = [4, 4, 8, 12, 16, 4, 4]
await MeshoptSimplifier.ready
await mkdir(output, { recursive: true })

function readOriginal(buffer, label) {
  if (buffer.toString('ascii', 0, 4) !== 'UMD2') throw new Error(`Expected Urho UMD2 for ${label}`)
  let cursor = 4
  const readInt = () => { const value = buffer.readUInt32LE(cursor); cursor += 4; return value }
  const vbCount = readInt()
  const vbs = []
  for (let v = 0; v < vbCount; v++) {
    const count = readInt(), fields = new Map()
    let stride = 0
    for (let n = readInt(); n; n--) {
      const element = readInt()
      if (!(element >>> 16)) fields.set((element >>> 8) & 255, stride)
      stride += sizes[element & 255]
    }
    cursor += 8
    const attributes = (field, n) => {
      if (!fields.has(field)) return null
      return Float32Array.from({ length: count * n }, (_, k) =>
        buffer.readFloatLE(cursor + Math.floor(k / n) * stride + fields.get(field) + (k % n) * 4))
    }
    const positions = attributes(0, 3)
    const normals = attributes(1, 3) ?? new Float32Array(count * 3)
    const uvs = attributes(4, 2) ?? new Float32Array(count * 2)
    if (!positions) throw new Error(`Missing position attribute in ${label}`)
    cursor += count * stride
    vbs.push({ count, positions, normals, uvs })
  }
  const ibCount = readInt()
  const ibs = []
  for (let b = 0; b < ibCount; b++) {
    const length = readInt(), width = readInt()
    const indices = Uint32Array.from({ length }, (_, i) => buffer.readUIntLE(cursor + i * width, width))
    cursor += length * width
    ibs.push(indices)
  }
  const geomCount = readInt()
  const allPos = [], allNorm = [], allUv = [], allIdx = []
  let baseVert = 0
  for (let g = 0; g < geomCount; g++) {
    const bones = readInt()
    cursor += bones * 4
    const lods = readInt()
    cursor += 4
    const prim = readInt(), vbIdx = readInt(), ibIdx = readInt(), first = readInt(), used = readInt()
    cursor += (lods - 1) * 24
    if (prim !== 0) throw new Error(`Expected triangle geometry in ${label}`)
    const vb = vbs[vbIdx], ib = ibs[ibIdx]
    const remap = new Map()
    for (let k = first; k < first + used; k++) {
      const orig = ib[k]
      let mapped = remap.get(orig)
      if (mapped === undefined) {
        mapped = baseVert++
        remap.set(orig, mapped)
        allPos.push(vb.positions[orig * 3], vb.positions[orig * 3 + 1], vb.positions[orig * 3 + 2])
        allNorm.push(vb.normals[orig * 3], vb.normals[orig * 3 + 1], vb.normals[orig * 3 + 2])
        allUv.push(vb.uvs[orig * 2], vb.uvs[orig * 2 + 1])
      }
      allIdx.push(mapped)
    }
  }
  return {
    positions: Float32Array.from(allPos),
    normals: Float32Array.from(allNorm),
    uvs: Float32Array.from(allUv),
    indices: Uint32Array.from(allIdx),
  }
}

function pack({ positions, normals, uvs, indices }, targetTris) {
  const [triangles] = MeshoptSimplifier.simplifyWithAttributes(
    indices, positions, 3, uvs, 2, [0.22, 0.22], null,
    Math.min(targetTris * 3, indices.length), 0.024, [])
  const [remap, vertices] = MeshoptSimplifier.compactMesh(triangles)
  if (vertices > 65535) throw new Error('Prop needs 32-bit indices')
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3
    lo[axis] = Math.min(lo[axis], positions[i])
    hi[axis] = Math.max(hi[axis], positions[i])
  }
  const stride = 12, header = 32
  const packed = Buffer.alloc(header + vertices * stride + triangles.length * 2)
  packed.writeUInt32LE(vertices, 0)
  packed.writeUInt32LE(triangles.length, 4)
  for (const [i, value] of [...lo, ...hi].entries()) packed.writeFloatLE(value, 8 + i * 4)
  for (let i = 0; i < remap.length; i++) {
    if (remap[i] === 0xffffffff) continue
    const at = header + remap[i] * stride
    for (let axis = 0; axis < 3; axis++) {
      const extent = hi[axis] - lo[axis]
      packed.writeUInt16LE(Math.round(65535 * (positions[i * 3 + axis] - lo[axis]) / (extent || 1)), at + axis * 2)
      packed.writeInt8(Math.round(127 * Math.max(-1, Math.min(1, normals[i * 3 + axis]))), at + 6 + axis)
    }
    const quantizeUV = value => {
      let v = Number.isFinite(value) ? value : 0
      if (v < -0.02 || v > 1.02) v = ((v % 1) + 1) % 1
      return Math.round(Math.min(1, Math.max(0, v)) * 4095)
    }
    packed.writeUIntLE(quantizeUV(uvs[i * 2]) | (quantizeUV(uvs[i * 2 + 1]) << 12), at + 9, 3)
  }
  let alignment = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    alignment += (uy * vz - uz * vy) * normals[a] + (uz * vx - ux * vz) * normals[a + 1] + (ux * vy - uy * vx) * normals[a + 2]
  }
  const indexBase = header + vertices * stride
  for (let t = 0; t < triangles.length; t += 3) {
    const order = alignment > 0 ? [0, 2, 1] : [0, 1, 2]
    for (let k = 0; k < 3; k++) packed.writeUInt16LE(triangles[t + order[k]], indexBase + (t + k) * 2)
  }
  return packed
}

const models = [
  ['hand', 1600, 256],
  ['match', 420, 128],
  ['lighter', 800, 256],
  ['blowtorch', 1200, 256],
  ['flamethrower', 1400, 256],
  ['incinerator', 1400, 256],
  ['coin', 520, 192],
  ['needle', 420, 192],
  ['needle_stand', 1200, 256],
  ['crate', 900, 256],
  ['mech_mouse', 1400, 256],
  ['wreck_duck', 1400, 256],
  ['hungry_horse', 1600, 256],
  ['bomb', 900, 256],
  ['fan_nozzle', 1100, 256],
]

for (const [name, budget, pixels] of models) {
  const path = join(source, 'blender/Props', name)
  const original = readOriginal(await readFile(join(path, 'Meshes', 'Prop_' + name + '.mdl')), name)
  const packed = pack(original, budget)
  await writeFile(join(output, name + '.bin'), packed)
  execFileSync('ffmpeg', [
    '-nostdin', '-v', 'error', '-y',
    '-i', join(path, 'Textures', 'M_' + name + '_D.png'),
    '-vf', 'scale=' + pixels + ':' + pixels + ':flags=lanczos',
    '-q:v', '4',
    join(output, name + '.jpg'),
  ])
}

await writeFile(join(output, 'flame.png'), await readFile(join(source, 'Textures/Fx/flame_puff.png')))
console.log(`Synced ${models.length} 3D prop models & diffuse textures -> assets/resources/props/`)
