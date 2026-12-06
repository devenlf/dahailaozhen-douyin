import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const makerDir = existsSync(resolve('../大海捞针/game')) ? resolve('../大海捞针/game') : resolve('../game')

const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/game/config'
      export * from './assets/scripts/game/grid'
      export * from './assets/scripts/HayGeometry'
      export * from './assets/scripts/HayStrands'
      export * from './assets/scripts/HayScorch'
    `,
    resolveDir: resolve('.'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})
const {
  VENUES, LEVELS, GrassGrid, grassGeometry, strandGeometry, scorchedColors, markHay, ageMarks,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const grid = new GrassGrid(VENUES.barn.grid)
grid.generate(LEVELS.barn_main, 7)

const first = 1 + grid.chunksX * grid.chunksY * 3
let reference = null
if (existsSync(makerDir)) {
  try {
    reference = execFileSync('lua', ['-'], {
      cwd: makerDir,
      maxBuffer: 12 * 1024 * 1024,
      input: `
        package.path = 'scripts/?.lua;' .. package.path
        local s = require('game.session').new{levelId='barn_main', seed=7}
        local g, mesher = s.grid, require('hay.mesher')
        for pass=1,2 do
          if pass==2 then
            for k=55,59 do for j=0,6 do for i=30,33 do g.D[g:idx(i,j,k)]=0 end end end
          end
          for id=${first + 1},${first + 2} do
            local m = mesher.buildChunk(g, id, 2)
            io.write(string.pack('<I4',#m.idx))
            for t=1,#m.idx,3 do
              for _,slot in ipairs({t,t+2,t+1}) do
                local p=m.idx[slot]*3+1
                io.write(string.pack('<ffffff', m.pos[p],m.pos[p+1],-m.pos[p+2], m.nrm[p],m.nrm[p+1],-m.nrm[p+2]))
              end
            end
          end
        end`,
    })
  } catch {
    reference = null
  }
}

let offset = 0
let changed = 0
const initial = []
for (let pass = 0; pass < 2; pass++) {
  if (pass) {
    for (let k = 55; k <= 59; k++) {
      for (let j = 0; j <= 6; j++) {
        for (let i = 30; i <= 33; i++) {
          grid.D[grid.idx(i, j, k)] = 0
        }
      }
    }
  }
  for (let id = first; id <= first + 1; id++) {
    const geometry = grassGeometry(grid, id)
    assert.ok(geometry)
    const count = geometry.indices16.length
    if (reference) {
      const refCount = reference.readUInt32LE(offset)
      offset += 4
      assert.equal(count, refCount)
      for (const vi of geometry.indices16) {
        for (const data of [geometry.positions, geometry.normals]) {
          for (let d = 0; d < 3; d++) {
            assert.ok(Math.abs(data[vi * 3 + d] - reference.readFloatLE(offset)) < 1e-4, 'triangle or seam drift at ' + offset)
            offset += 4
          }
        }
      }
    }
    if (pass === 0) initial.push(count)
    else if (count !== initial[id - first]) changed++

    const strands = strandGeometry(geometry)
    assert.ok(strands?.indices16.length)
    const [cx, cy, cz] = grid.center(32, 4, 56)
    const gap = strandGeometry(geometry, [cx, cy, cz])
    assert.ok(gap.indices16.length <= strands.indices16.length)

    const vp = strands.positions
    const testPoint = [vp[0], vp[1], -vp[2]]
    const marks = []
    const regions = []
    const invalidated = mark => regions.push(mark.point)
    markHay(marks, testPoint, 0.7, 0, invalidated)
    const ember = scorchedColors(strands, marks)
    const emberBase = scorchedColors(geometry, marks)
    assert.notDeepEqual(ember, strands.colors)
    assert.notDeepEqual(emberBase, geometry.colors)
    markHay(marks, testPoint, 0.7, 0.1, invalidated)
    ageMarks(marks, 0.5, invalidated)
    assert.equal(regions.length, 1)
    ageMarks(marks, 1.35, invalidated)
    assert.equal(marks.length, 0)
  }
}
assert.equal(changed, 2)
if (reference) assert.equal(offset, reference.length)

// Verify 16-bit straw index budget under heavy triangle load
const repeated = new Uint16Array(36000)
for (let i = 0; i < repeated.length; i++) repeated[i] = i % 3
const flat = {
  positions: Float32Array.from([0, 0, 0, 0, 0, 0.25, 0.25, 0, 0]),
  normals: Float32Array.from([0, 1, 0, 0, 1, 0, 0, 1, 0]),
  colors: new Float32Array(12).fill(1),
  indices16: repeated,
  minPos: { x: 0, y: 0, z: 0 },
  maxPos: { x: 0.25, y: 0, z: 0.25 },
}
const stress = strandGeometry(flat)
assert.equal(stress.positions.length / 3, 14400)
assert.equal(Math.max(...stress.indices16), 14399)

// maxStems is the third argument; preserve the explicit WebGL1 budget and hard cap.
const maxBudget = strandGeometry(flat, undefined, 3000)
assert.equal(maxBudget.positions.length / 3, 18000)
assert.equal(Math.max(...maxBudget.indices16), 17999)
for (const requestedStems of [3001, 10000]) {
  const capped = strandGeometry(flat, undefined, requestedStems)
  assert.equal(capped.positions.length / 3, 18000)
  assert.equal(Math.max(...capped.indices16), 17999)
}

console.log('PASS Surface Nets hay geometry, 3D straw strands, scorch marks & WebGL1 16-bit index budget')
