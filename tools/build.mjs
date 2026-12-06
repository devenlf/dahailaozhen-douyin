import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'esbuild'
import { baiduBootstrap } from './analytics-bootstrap.mjs'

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

const args = process.argv.slice(2)
const targets = args.length ? args : ['web-mobile']
const configDir = join(root, 'local/build-config')
await mkdir(configDir, { recursive: true })
for (const platform of targets) {
  if (!Object.prototype.hasOwnProperty.call(platforms, platform)) throw new Error('未知平台 ' + platform)
  const path = join(configDir, platform + '.json')
  await writeFile(path, JSON.stringify({
    name: '大海捞针：清草计划', platform, buildPath: 'project://build', outputName: platform, taskName: platform,
    startScene: scene, scenes: [{ url: 'db://assets/scene/Main.scene', uuid: scene }],
    debug: false, md5Cache: false, sourceMaps: false, mangleProperties: false,
    engineModulesConfigKey: 'defaultConfig',
    packages: { [platform]: platforms[platform] },
  }, null, 2))
  const result = spawnSync(executable, ['--project', resolve(root), '--build', 'configPath=' + path], { stdio: 'inherit' })
  if (result.error) throw result.error
  // Cocos Creator CLI documents 36 as its successful build exit code.
  if (result.status !== 36) throw new Error(`Cocos 构建 ${platform} 退出状态 ${result.status ?? result.signal}`)
  if (platform === 'web-mobile') {
    const webDir = join(root, 'build/web-mobile')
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
  if (platform === 'android') {
    const project = join(root, 'build/android/proj')
    for (const name of ['gradle.properties', 'local.properties']) {
      const file = join(project, name)
      const content = await readFile(file, 'utf8')
      const escaped = content.replace(/[^\x00-\x7f]/g, unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
      if (escaped !== content) await writeFile(file, escaped)
    }
  }
  console.log(`PASS ${platform}: ${join(root, 'build', platform)}`)
}
