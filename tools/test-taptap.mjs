// 依次运行 tools/taptap/*.test.mjs（每个文件单独进程，开关互不影响）。
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(process.cwd(), 'tools/taptap')
const files = readdirSync(dir).filter(n => n.endsWith('.test.mjs')).sort()
let failed = 0
for (const name of files) {
  const r = spawnSync(process.execPath, [join(dir, name)], { stdio: 'inherit' })
  if (r.status !== 0) { failed++; console.error(`FAIL taptap/${name}`) }
}
if (failed) { console.error(`${failed} 个抖音（TapTap 规则）测试失败`); process.exit(1) }
console.log(`PASS 抖音（TapTap 规则）测试 ${files.length} 个`)
