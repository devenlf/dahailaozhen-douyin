// 抖音版界面验收：同一份构建分别用真 DOM 和 minidom（?minidom=1）打开，按同样的按钮序列截图对比。
// 用法：先 PORT=8899 node tools/dev-preview-mock.mjs，再 node tools/browser/minidom-shots.mjs <输出目录> [步骤名…]
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const require = createRequire(resolve(here, '../../../../拔萝卜模拟器/233/package.json'))
const puppeteer = require('puppeteer-core')
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const out = resolve(process.argv[2] || 'minidom-shots')
const only = process.argv.slice(3)
const base = process.env.URL || 'http://127.0.0.1:8899/?mock233=1'
const viewport = { width: Number(process.env.VW || 852), height: Number(process.env.VH || 393), deviceScaleFactor: 2, isMobile: true, hasTouch: true }

// 步骤：[名字, 要点击的按钮文字（包含匹配）…]
const STEPS = [
  ['01-home'],
  ['02-settings', '设置'],
  ['03-help', '返回', '玩法'],
  ['04-scenes', '返回', '经典'],
  ['05-scenes-p2', '下一页'],
  ['06-records', '返回', '成绩'],
  ['07-titles', '称号墙'],
  ['08-saves', '返回', '游戏进度'],
  ['09-intro', '返回', '新手教程'],
  ['10-playing', '@first'],
  ['11-pause', '菜单'],
  ['12-shop', '继续', '商店'],
]
const STEPS_SIDEBAR = [
  ['20-home', ],
  ['21-sidebar', '侧边栏礼包'],
  ['22-claimed', '立即领奖'],
  ['23-playing', '返回', '新手教程', '@first'],
]

await mkdir(out, { recursive: true })
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: viewport,
})

async function run(mode) {
  const page = await browser.newPage()
  const logs = []
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warn') logs.push(`[${m.type()}] ${m.text()}`) })
  page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`))
  if (process.env.MOCK_TT) {
    // 模拟抖音侧边栏：支持侧边栏、本次从侧边栏进入
    await page.evaluateOnNewDocument(() => {
      window.tt = {
        checkScene: o => setTimeout(() => o.success && o.success({ isExist: true }), 50),
        getLaunchOptionsSync: () => ({ scene: '021036', location: 'sidebar_card', launch_from: 'homepage' }),
        onShow: () => {},
        navigateToScene: o => o.success && o.success(),
      }
    })
  }
  await page.setUserAgent('Mozilla/5.0 (Linux; Android 12; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36')
  const url = base + (mode === 'mini' ? '&minidom=1' : '') + (process.env.EXTRA || '')
  await page.goto(url, { waitUntil: 'load' })
  if (process.env.SPLASH) { await new Promise(r => setTimeout(r, Number(process.env.SPLASH))); await page.screenshot({ path: join(out, `00-start-${mode}.png`) }) }
  // wait for home page
  const t0 = Date.now()
  while (Date.now() - t0 < 30000) {
    const ok = await page.evaluate(() => {
      const d = globalThis.__minidom ? globalThis.__minidom.doc : document
      return Array.from(d.querySelectorAll('button')).some(b => /教程|经典|开始/.test(b.textContent || ''))
    })
    if (ok) break
    await new Promise(r => setTimeout(r, 500))
  }
  await new Promise(r => setTimeout(r, 1500))
  for (const [name, ...clicks] of (process.env.MOCK_TT ? STEPS_SIDEBAR : STEPS)) {
    for (const c of clicks) {
      const res = await page.evaluate(label => {
        const d = globalThis.__minidom ? globalThis.__minidom.doc : document
        const btns = Array.from(d.querySelectorAll('button, .hay-hud-tile, .hay-hud-bonus, .hay-interactive'))
        let b
        if (label === '@close') b = btns.find(x => /^(×|✕|关闭|返回)$/.test((x.textContent || '').trim())) || btns.find(x => /关闭|返回/.test(x.textContent || ''))
        else if (label === '@home') b = btns.find(x => /返回|首页|关闭/.test(x.textContent || ''))
        else if (label === '@first') b = btns.find(x => x.tagName === 'BUTTON' && /primary/.test(x.className))
        else b = btns.find(x => (x.textContent || '').includes(label))
        if (!b) return 'miss: ' + label + ' | ' + btns.map(x => (x.textContent || '').trim()).filter(Boolean).slice(0, 30).join(',')
        b.click()
        return 'ok'
      }, c)
      if (res !== 'ok') logs.push(`[step ${name}] ${res}`)
      await new Promise(r => setTimeout(r, Number(process.env.STEP_MS || 1200)))
    }
    if (only.length && !only.includes(name)) continue
    await page.screenshot({ path: join(out, `${name}-${mode}.png`) })
  }
  await writeFile(join(out, `log-${mode}.txt`), logs.join('\n'))
  await page.close()
  return logs
}

for (const mode of (process.env.MODES || 'dom,mini').split(',')) {
  const logs = await run(mode)
  console.log(`== ${mode}: ${logs.length} log lines`)
  for (const l of logs.slice(0, 15)) console.log('  ' + l.slice(0, 300))
}
await browser.close()
