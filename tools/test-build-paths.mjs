import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertSafeBuildOutputName,
  assertStrictChildPath,
  resolveBuildPaths,
} from './build-output-dir.mjs'

// 纯路径与静态校验回归测试：不执行任何目录创建、文件写入或删除操作。
const root = fileURLToPath(new URL('../', import.meta.url))
const buildRoot = resolve(root, 'build')

// 1. 合法的单级直接子目录名必须通过并解析到 build/<name>
for (const valid of [
  'bytedance-mini-game',
  'bytedance-mini-game-rank-diag',
  'web-mobile',
  'douyin_v1.2.3',
  'build01',
]) {
  assert.equal(assertSafeBuildOutputName(valid), valid)
  const paths = resolveBuildPaths({ root, platform: 'bytedance-mini-game', rawOutputOverride: valid })
  assert.equal(paths.outputName, valid)
  assert.equal(paths.buildRoot, buildRoot)
  assert.equal(paths.outDir, resolve(buildRoot, valid))
  assert.equal(paths.subpackagesDir, resolve(buildRoot, valid, 'subpackages'))
  assert.equal(paths.configPath, resolve(root, 'local', 'build-config', `${valid}.json`))
}

// 2. 空 override 回退到默认平台名
{
  const paths = resolveBuildPaths({ root, platform: 'bytedance-mini-game', rawOutputOverride: '   ' })
  assert.equal(paths.outputName, 'bytedance-mini-game')
  assert.equal(paths.outDir, resolve(buildRoot, 'bytedance-mini-game'))
}

// 3. 危险/非法目录名必须在任何文件操作前被拒绝（含 .、..、前导/尾随点、连续点、路径分隔符、保留名）
for (const bad of [
  '.',
  '..',
  '...',
  '.hidden',
  '..hidden',
  'foo.',
  'foo..bar',
  '../outside',
  '..\\outside',
  'sub/dir',
  'sub\\dir',
  '/abs',
  'C:\\temp',
  'C:foo',
  'has space',
  '-leading-dash',
  '_leading-underscore',
  'CON',
  'nul',
  'COM1',
  'lpt9.txt',
]) {
  assert.throws(
    () => assertSafeBuildOutputName(bad),
    /BUILD_OUTPUT_NAME/,
    `assertSafeBuildOutputName must reject ${JSON.stringify(bad)}`,
  )
  assert.throws(
    () => resolveBuildPaths({ root, platform: 'bytedance-mini-game', rawOutputOverride: bad }),
    /BUILD_OUTPUT_NAME/,
    `resolveBuildPaths must reject ${JSON.stringify(bad)}`,
  )
}

// 4. 多平台构建时禁止传 BUILD_OUTPUT_NAME，防止不同平台覆写同一输出目录
assert.throws(
  () => resolveBuildPaths({
    root,
    platform: 'bytedance-mini-game',
    rawOutputOverride: 'shared-out',
    multiTarget: true,
  }),
  /多平台/,
)

// 5. assertStrictChildPath 必须拦截 build 本身、仓库根目录、上级目录、多级嵌套目录
assert.throws(() => assertStrictChildPath(buildRoot, buildRoot), /严格位于/)
assert.throws(() => assertStrictChildPath(buildRoot, resolve(buildRoot, '.')), /严格位于/)
assert.throws(() => assertStrictChildPath(buildRoot, resolve(buildRoot, '..')), /严格位于/)
assert.throws(() => assertStrictChildPath(buildRoot, root), /严格位于/)
assert.throws(() => assertStrictChildPath(buildRoot, resolve(root, 'assets')), /越界|严格位于/)
assert.throws(() => assertStrictChildPath(buildRoot, resolve(buildRoot, 'a', 'b')), /单级直接子目录/)
assert.equal(
  assertStrictChildPath(buildRoot, resolve(buildRoot, 'bytedance-mini-game-rank-diag')),
  resolve(buildRoot, 'bytedance-mini-game-rank-diag'),
)

// 6. 静态核对 tools/build.mjs：必须在首个 mkdir/writeFile/rm 之前调用校验，且每次 rm 前均带严格子路径断言
{
  const src = await readFile(join(root, 'tools/build.mjs'), 'utf8')
  const idxValidate = src.indexOf('resolveBuildPaths(')
  const idxMkdir = src.indexOf('await mkdir(')
  const idxWrite = src.indexOf('await writeFile(')
  const idxRm = src.indexOf('await rm(')
  assert.ok(idxValidate > 0, 'tools/build.mjs must call resolveBuildPaths')
  assert.ok(idxValidate < idxMkdir && idxValidate < idxWrite && idxValidate < idxRm,
    'path validation must happen before any mkdir/writeFile/rm')
  assert.ok(src.includes('assertStrictChildPath(buildRoot, outDir'), 'must assert outDir under buildRoot before cleanup')
  assert.ok(src.includes('assertStrictChildPath(outDir, subpackagesDir'), 'must assert subpackagesDir under outDir before cleanup')
}

console.log('PASS build output path guards (rejects ./../traversal/reserved names, enforces strict child under build/, zero fs side effects)')
