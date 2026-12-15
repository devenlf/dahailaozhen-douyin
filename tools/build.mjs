import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import { baiduBootstrap } from './analytics-bootstrap.mjs'
import { assertSafeBuildOutputName, assertStrictChildPath, resolveBuildPaths } from './build-output-dir.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const scene = JSON.parse(await readFile(join(root, 'assets/scene/Main.scene.meta'), 'utf8')).uuid
const executable = process.env.COCOS_CREATOR ?? '/Applications/Cocos/Creator/3.8.8/CocosCreator.app/Contents/MacOS/CocosCreator'
const platforms = {
  'web-mobile': { orientation: 'landscape' },
  wechatgame: {
    orientation: 'landscapeRight', appid: process.env.WECHAT_APPID || 'wx6ac3f5090a6b99c5', separateEngine: false,
  },
  'bytedance-mini-game': { orientation: 'landscape', appid: process.env.DOUYIN_APPID || 'testappid' },
  android: {
    packageName: 'com.dahailaozhen.game', apiLevel: '36', appABIs: ['arm64-v8a'],
    orientation: { landscapeLeft: true, landscapeRight: true, portrait: false, upsideDown: false },
    useDebugKeystore: true, isSoFileCompressed: false,
    renderBackEnd: { vulkan: false, gles3: true, gles2: true },
  },
}

async function listJsFiles(dir) {
  const entries = await readdir(dir)
  const out = []
  for (const name of entries) {
    const full = join(dir, name)
    const info = await stat(full)
    if (info.isDirectory()) out.push(...await listJsFiles(full))
    else if (name.endsWith('.js') || name.endsWith('.mjs')) out.push(full)
  }
  return out
}

const MINI_GAMES = new Set(['bytedance-mini-game', 'wechatgame'])
const MINI_PACKAGE_LIMIT = 4 * 1024 * 1024

async function dirSize(dir) {
  let total = 0
  for (const name of await readdir(dir)) {
    const full = join(dir, name)
    const info = await stat(full)
    total += info.isDirectory() ? await dirSize(full) : info.size
  }
  return total
}

const args = process.argv.slice(2)
const targets = args.length ? args : ['web-mobile']
const rawOutputOverride = (process.env.BUILD_OUTPUT_NAME || '').trim()
// 在任何目录创建、写文件或清理操作前，先完成全部平台名与输出目录名校验。
if (rawOutputOverride) {
  assertSafeBuildOutputName(rawOutputOverride, 'BUILD_OUTPUT_NAME')
}
const plan = targets.map(platform => {
  if (!Object.prototype.hasOwnProperty.call(platforms, platform)) throw new Error('未知平台 ' + platform)
  return {
    platform,
    ...resolveBuildPaths({
      root,
      platform,
      rawOutputOverride,
      multiTarget: targets.length > 1,
    }),
  }
})
const configDir = resolve(root, 'local/build-config')
await mkdir(configDir, { recursive: true })
for (const { platform, outputName, buildRoot, outDir, subpackagesDir, configPath: path } of plan) {
  await writeFile(path, JSON.stringify({
    name: '大海捞针：清草计划', platform, buildPath: 'project://build', outputName, taskName: outputName,
    startScene: scene, scenes: [{ url: 'db://assets/scene/Main.scene', uuid: scene }],
    debug: false, md5Cache: false, sourceMaps: false, mangleProperties: false,
    engineModulesConfigKey: 'defaultConfig',
    packages: { [platform]: platforms[platform] },
  }, null, 2))
  const realRoot = process.env.COCOS_REAL_ROOT
  if (realRoot) {
    // 通过系统启动器（open / LaunchServices）在桌面会话里跑 Cocos 命令行构建。
    // Agent 后台直接起 Cocos 时资源导入器注册不全，会把 .meta 改成 importer "*" 并写坏 library 缓存，打出空脚本包；
    // 走 open 启动则与手动打开一样正常。open 拿不到 Cocos 的退出码，改为检查产物。
    const app = executable.replace(/\/Contents\/MacOS\/[^/]+$/, '')
    const safeOutDir = assertStrictChildPath(buildRoot, outDir, { directChild: true, label: '清理目标目录' })
    await rm(safeOutDir, { recursive: true, force: true })
    const realConfig = assertStrictChildPath(
      resolve(realRoot, 'local/build-config'),
      resolve(realRoot, 'local/build-config', outputName + '.json'),
      { directChild: true, label: 'realRoot 构建配置' },
    )
    const result = spawnSync('open', ['-W', '-n', '-a', app, '--args', '--project', realRoot, '--build', 'configPath=' + realConfig], { stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(`open 启动 Cocos 失败，状态 ${result.status}`)
    const mainJs = join(safeOutDir, 'assets/main/index.js')
    const size = await stat(mainJs).then(s => s.size, () => 0)
    if (size < 500 * 1024) throw new Error(`Cocos 构建 ${platform} 的脚本包只有 ${size} 字节，资源导入失败（检查 git status 里的 .meta 并还原）`)
  } else {
    const result = spawnSync(executable, ['--project', resolve(root), '--build', 'configPath=' + path], { stdio: 'inherit' })
    if (result.error) throw result.error
    // Cocos Creator CLI documents 36 as its successful build exit code.
    if (result.status !== 36) throw new Error(`Cocos 构建 ${platform} 退出状态 ${result.status ?? result.signal}`)
  }
  if (platform === 'web-mobile') {
    const webDir = outDir
    const entry = join(webDir, 'index.html')
    let html = await readFile(entry, 'utf8')
    if (!html.includes('</head>')) throw new Error('H5 页面缺少 </head>，无法加载 233 广告 SDK')
    html = html.replace(/<title>[\s\S]*?<\/title>/, '<title>大海捞针：清草计划</title>')
    html = html.replace('tabindex="99"', 'tabindex="-1"')
    html = html.replace(
      /(<meta\s+name="viewport"\s+content="[^"]*)"/i,
      (_match, prefix) => (prefix.includes('viewport-fit=cover') ? `${prefix}"` : `${prefix},viewport-fit=cover"`),
    )
    const safeCss = '<style id="233-safe-style">html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#1f261f;}</style>'
    const sdk = '<script id="233-reward-sdk" async src="https://cdn.233xyx.com/h5ad/metah5ad_v1.min.js"></script>'
    const iapSdk = '<script id="233-iap-sdk" type="module" src="https://wstatic-01-ali.233leyuan.com/common/h5API/mta-h5-api.js"></script>'
    const baiduTongjiId = (process.env.BAIDU_TONGJI_ID ?? '68e2b499270de2c40bdc036265d8d687').trim()
    const baiduSdk = baiduTongjiId
      ? `<script id="baidu-tongji-sdk">${baiduBootstrap(baiduTongjiId)}</script>`
      : ''
    const additions = [
      ...(!html.includes('id="233-safe-style"') ? [`  ${safeCss}`] : []),
      ...(baiduSdk && !html.includes('id="baidu-tongji-sdk"') ? [`  ${baiduSdk}`] : []),
      ...(!html.includes('id="233-reward-sdk"') ? [`  ${sdk}`] : []),
      ...(!html.includes('id="233-iap-sdk"') ? [`  ${iapSdk}`] : []),
    ]
    if (additions.length) {
      html = html.replace('</head>', `${additions.join('\n')}\n</head>`)
    }
    await writeFile(entry, html)

    // Copy static UI textures (pure ASCII filenames) into build/web-mobile/ui/
    const staticUiDir = join(root, 'static-ui')
    const outUiDir = join(webDir, 'ui')
    await mkdir(outUiDir, { recursive: true })
    const uiFiles = await readdir(staticUiDir)
    await Promise.all(uiFiles.map(name => copyFile(join(staticUiDir, name), join(outUiDir, name))))

    // Ensure all generated JS bundles target Android Chrome/WebView 80 and iOS Safari 15+.
    const jsFiles = await listJsFiles(webDir)
    for (const file of jsFiles) {
      const source = await readFile(file, 'utf8')
      const transformed = await transform(source, {
        loader: 'js',
        target: ['chrome80', 'safari15'],
        minify: false,
        legalComments: 'inline',
      })
      if (transformed.code !== source) await writeFile(file, transformed.code)
    }
  }
  if (MINI_GAMES.has(platform)) {
    assertStrictChildPath(buildRoot, outDir, { directChild: true, label: '小游戏构建目录' })
    // minidom 画 UI 用到的静态图（./ui/*.png）放进主包
    if (process.env.DOUYIN_AUTOTEST === '1') {
      // 自动化冒烟测试包（见 assets/scripts/dev/AutoTest.ts），不要拿来提审
      const gameJs = join(outDir, 'game.js')
      await writeFile(gameJs, 'globalThis.__DY_AUTOTEST__ = 1;\n' + await readFile(gameJs, 'utf8'))
      console.log('  ⚠️ 已打开自动化测试开关（测试包）')
    }
    const outUiDir = join(outDir, 'ui')
    await mkdir(outUiDir, { recursive: true })
    for (const name of await readdir(join(root, 'static-ui'))) await copyFile(join(root, 'static-ui', name), join(outUiDir, name))
    // 分包：单个包不能超过 4MB，把 resources（模型/贴图/音效）和 grand（大谷仓）挪成小游戏分包。
    // 引擎在小游戏里按 settings.assets.subpackages 找 subpackages/<名字>/config.json，并先 loadSubpackage。
    const SPLIT = ['resources', 'grand']
    const safeSubpackagesDir = assertStrictChildPath(outDir, subpackagesDir, { directChild: true, label: '分包清理目录' })
    await rm(safeSubpackagesDir, { recursive: true, force: true })
    await mkdir(safeSubpackagesDir, { recursive: true })
    for (const name of SPLIT) {
      await rename(join(outDir, 'assets', name), join(outDir, 'subpackages', name))
      await writeFile(join(outDir, 'subpackages', name, 'game.js'), "require('./index.js');\n")
    }
    const settingsPath = join(outDir, 'src/settings.json')
    const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
    settings.assets.subpackages = SPLIT
    await writeFile(settingsPath, JSON.stringify(settings))
    const gj = JSON.parse(await readFile(join(outDir, 'game.json'), 'utf8'))
    gj.deviceOrientation = 'landscape'
    gj.subpackages = SPLIT.map(name => ({ name, root: `subpackages/${name}/` }))
    await writeFile(join(outDir, 'game.json'), JSON.stringify(gj, null, 2))
    // 包体检查：主包 = 除分包目录外的全部文件
    const gameJson = JSON.parse(await readFile(join(outDir, 'game.json'), 'utf8'))
    const subRoots = (gameJson.subpackages || gameJson.subPackages || []).map(p => p.root.replace(/\/$/, ''))
    let total = await dirSize(outDir)
    let subTotal = 0
    for (const r of subRoots) {
      const size = await dirSize(join(outDir, r))
      subTotal += size
      console.log(`  分包 ${r}: ${(size / 1048576).toFixed(2)} MB`)
      if (size > MINI_PACKAGE_LIMIT) throw new Error(`分包 ${r} 超过 4MB`)
    }
    const main = total - subTotal
    console.log(`  主包: ${(main / 1048576).toFixed(2)} MB，总计 ${(total / 1048576).toFixed(2)} MB`)
    if (main > MINI_PACKAGE_LIMIT) throw new Error('主包超过 4MB')
  }
  if (platform === 'android') {
    const project = join(outDir, 'proj')
    for (const name of ['gradle.properties', 'local.properties']) {
      const file = join(project, name)
      const content = await readFile(file, 'utf8')
      const escaped = content.replace(/[^\x00-\x7f]/g, unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
      if (escaped !== content) await writeFile(file, escaped)
    }
  }
  console.log(`PASS ${platform}: ${outDir}`)
}
