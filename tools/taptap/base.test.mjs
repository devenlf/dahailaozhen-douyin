// 开关与草来源记账（GridProvenance）基础测试。
import assert from 'node:assert/strict'
import { loadTapTap } from './_load.mjs'

const on = await loadTapTap(['./assets/scripts/platform.ts', './assets/scripts/game/grid.ts', './assets/scripts/game/config.ts'])
assert.equal(on.TAPTAP_RULES, true, '测试加载时 TAPTAP_RULES 应打开')
assert.equal(on.IS_DOUYIN, false)

// 挂上来源记账后：奖励按 remove() 的返回值结算，进度按 original 计算，且不扫尾数。
const g = new on.GrassGrid()
g.generate(on.LEVELS.barn_main ?? Object.values(on.LEVELS)[0], 7)
const before = g.remaining
let seen = 0
g.provenance = {
  original: before,
  remove(id, take) { seen += take; this.original -= take; return Math.floor(take / 5) },
}
const [cx, cy, cz] = g.center(Math.floor(g.nx / 2), 1, Math.floor(g.nz / 2))
const res = g.removeSphere(cx, cy, cz, 0.6, 400)
assert.ok(res.removed > 0, '应清掉一些草')
assert.equal(seen, res.removed, 'remove() 收到的刻度应等于实际清掉的量')
assert.ok(res.reward <= Math.ceil(res.removed / 5) + 1, '奖励按记账返回值结算')
assert.ok(Math.abs(g.clearedRatio() - (1 - g.provenance.original / g.initialTicks)) < 1e-9)
g.provenance = null
const res2 = g.removeSphere(cx, cy, cz, 0.9, 400)
assert.equal(res2.reward, res2.removed, '不挂记账时奖励等于清理量')

console.log('PASS taptap/base')
