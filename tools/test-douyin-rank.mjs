import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `
      export * from './assets/scripts/DouyinRank'
      export * from './assets/scripts/game/profile'
      export * from './assets/scripts/game/storm_season'
    `,
    resolveDir: resolve('.'),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
})

const {
  DOUYIN_RANK_BOARDS,
  DouyinRankService,
  buildEndlessPayload,
  buildRoguePayload,
  buildTimePayload,
  endlessToPriority,
  extractProfilePayloads,
  formatRankDuration,
  modeToRankBoardId,
  timeToPriority,
  emptyProfile,
  dailyDateKey,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const memStorage = () => {
  const m = new Map()
  return {
    map: m,
    getItem(k) { return m.has(k) ? m.get(k) : null },
    setItem(k, v) { m.set(k, String(v)) },
  }
}

// 1. 分区配置：唯一且 <= 10 个（抖音自定义分区上限）
{
  assert.ok(DOUYIN_RANK_BOARDS.length <= 10, 'within Douyin custom zoneId limit')
  assert.equal(new Set(DOUYIN_RANK_BOARDS.map(b => b.id)).size, DOUYIN_RANK_BOARDS.length)
  assert.equal(new Set(DOUYIN_RANK_BOARDS.map(b => b.zoneId)).size, DOUYIN_RANK_BOARDS.length)
  assert.equal(modeToRankBoardId('barn_main'), 'classic')
  assert.equal(modeToRankBoardId('daily_challenge'), 'daily')
  assert.equal(modeToRankBoardId('siege_classic'), 'siege_classic')
  assert.equal(modeToRankBoardId('siege_boom'), 'siege_boom')
  assert.equal(modeToRankBoardId('barn_test'), null)
}

// 2. 数值编码与排序单调性
{
  assert.equal(buildRoguePayload(0), null)
  assert.equal(buildRoguePayload(-3), null)
  const r12 = buildRoguePayload(12)
  assert.equal(r12.dataType, 0)
  assert.equal(r12.value, '12')
  assert.equal(r12.priority, 0)
  assert.ok(buildRoguePayload(15).score > r12.score)

  assert.equal(buildTimePayload('classic', 0), null)
  assert.equal(buildTimePayload('classic', -100), null)
  assert.equal(formatRankDuration(512_150), '08:32.15')
  assert.equal(formatRankDuration(3_661_000), '1:01:01')
  const fast = buildTimePayload('classic', 180_000)
  const slow = buildTimePayload('classic', 600_000)
  assert.equal(fast.dataType, 1)
  assert.ok(fast.priority > slow.priority, 'faster clear must have higher priority')
  assert.ok(slow.priority > 0 && fast.priority <= 1_000_000)
  assert.ok(timeToPriority(60_000) > timeToPriority(61_000))

  const e4 = buildEndlessPayload(4, 300_000)
  const e5Slow = buildEndlessPayload(5, 900_000)
  const e5Fast = buildEndlessPayload(5, 500_000)
  const e7 = buildEndlessPayload(7, 1_200_000)
  assert.ok(e4.priority < e5Slow.priority)
  assert.ok(e5Slow.priority < e5Fast.priority)
  assert.ok(e5Fast.priority < e7.priority)
  assert.equal(e4.value, '第4关 05:00')
  assert.equal(e7.value, '通关 20:00')
  assert.ok(endlessToPriority(7, 0) < 2_147_483_647)
}

// 3. Profile 提取：老存档成绩提取 + 每日一针跨日隔离
{
  const day1 = Date.UTC(2026, 11, 14, 4, 0, 0) // 北京时间 2026-12-14 12:00
  const day2 = Date.UTC(2026, 11, 15, 4, 0, 0) // 北京时间 2026-12-15 12:00
  const p = emptyProfile()
  p.counters.rogueBestFloor = 9
  p.best.barn_main = { clears: 2, bestMs: 420_000, lastAt: day1 }
  p.best.siege_classic = { clears: 1, bestMs: 250_000, lastAt: day1 }
  p.best.daily_challenge = { clears: 1, bestMs: 310_000, lastAt: day1 }
  p.recent.push({ mode: 'daily_challenge', ms: 310_000, at: day1, pb: true, detail: '' })
  p.best.endless = { clears: 1, bestMs: 1_100_000, bestStages: 7, lastAt: day1 }

  const onDay1 = extractProfilePayloads(p, day1)
  assert.equal(onDay1.rogue.value, '9')
  assert.equal(onDay1.classic.value, '07:00.00')
  assert.equal(onDay1.siege_classic.value, '04:10.00')
  assert.equal(onDay1.daily.value, '05:10.00')
  assert.equal(onDay1.daily.dateKey, dailyDateKey(day1))
  assert.equal(onDay1.endless.value, '通关 18:20')

  const onDay2 = extractProfilePayloads(p, day2)
  assert.equal(onDay2.daily, undefined, 'yesterday daily record must not leak into today board')
  assert.equal(onDay2.rogue.value, '9')
}

// 4. 抖音 SDK 完整流程：登录、防重复写入、破纪录更新、全服榜 & 好友榜拉起、补同步
{
  const savedTt = globalThis.tt
  const calls = { login: [], set: [], list: [] }
  let loggedIn = false
  globalThis.tt = {
    login(opts) {
      calls.login.push(opts.force)
      if (!opts.force && !loggedIn) {
        opts.success({ isLogin: false })
        return
      }
      loggedIn = true
      opts.success({ isLogin: true, code: 'mock-code' })
    },
    setImRankData(opts) {
      calls.set.push(opts)
      opts.success({})
    },
    getImRankList(opts) {
      calls.list.push(opts)
      opts.success({})
    },
  }

  try {
    const store = memStorage()
    let changes = 0
    const svc = new DouyinRankService(store, () => { changes++ }, { douyinMode: true })
    assert.equal(svc.isSupported(), true)
    assert.equal(svc.hasNativeApi(), true)

    // 静默初始化：未登录时不弹 force=true，也不写数据
    svc.init()
    assert.deepEqual(calls.login, [false])
    svc.submitRogueFloor(8)
    assert.equal(calls.set.length, 0)

    // 用户主动点开「全服榜」：触发 force=true 登录 -> 自动补同步 Profile 历史最好成绩 -> 拉起全服榜
    const p = emptyProfile()
    p.counters.rogueBestFloor = 8
    p.best.barn_main = { clears: 1, bestMs: 500_000, lastAt: Date.now() }
    svc.openBoard('rogue', 'all', p)
    assert.equal(calls.login[calls.login.length - 1], true)
    assert.equal(calls.set.length, 1)
    assert.equal(calls.set[0].zoneId, 'rogue_floor')
    assert.equal(calls.set[0].dataType, 0)
    assert.equal(calls.set[0].value, '8')
    assert.equal(calls.list.length, 1)
    assert.equal(calls.list[0].relationType, 'all')
    assert.equal(calls.list[0].zoneId, 'rogue_floor')
    assert.equal(calls.list[0].suffix, '层')
    assert.equal(calls.list[0].pageNum, 1)
    assert.ok(calls.list[0].pageSize > 0 && calls.list[0].pageSize < 40)

    // 重复上报未破纪录（第 6 层 / 第 8 层）应幂等跳过
    svc.submitRogueFloor(6)
    svc.submitRogueFloor(8)
    assert.equal(calls.set.length, 1)

    // 破纪录（第 10 层）应立即上报
    svc.submitRogueFloor(10)
    assert.equal(calls.set.length, 2)
    assert.equal(calls.set[1].value, '10')

    // 点开经典谷仓「好友榜」：补写经典纪录并拉起 relationType: 'friend'
    svc.openBoard('classic', 'friend', p)
    assert.equal(calls.set.length, 3)
    assert.equal(calls.set[2].zoneId, 'classic_time')
    assert.equal(calls.set[2].dataType, 1)
    assert.equal(calls.set[2].value, '08:20.00')
    assert.ok(calls.set[2].priority > 0)
    assert.equal(calls.list.length, 2)
    assert.equal(calls.list[1].relationType, 'friend')
    assert.equal(calls.list[1].zoneId, 'classic_time')
    assert.equal(calls.list[1].dataType, 1)
    assert.equal(calls.list[1].rankType, 'all')

    // view() 反映同步状态
    const v = svc.view(p)
    assert.equal(v.supported, true)
    assert.equal(v.nativeReady, true)
    const classicItem = v.boards.find(x => x.board.id === 'classic')
    assert.equal(classicItem.myValue, '08:20.00')
    assert.equal(classicItem.synced, true)
    assert.ok(changes > 0)
  } finally {
    globalThis.tt = savedTt
  }
}

// 5. 233 / 非抖音环境下完全静默降级，不暴露排行榜入口
{
  const savedTt = globalThis.tt
  globalThis.tt = undefined
  try {
    const svc = new DouyinRankService(memStorage(), () => {}, { douyinMode: false })
    assert.equal(svc.isSupported(), false)
    assert.equal(svc.hasNativeApi(), false)
    let fb = ''
    svc.openBoard('rogue', 'all', emptyProfile(), msg => { fb = msg })
    assert.ok(fb.includes('抖音小游戏'))
  } finally {
    globalThis.tt = savedTt
  }
}

console.log('PASS Douyin native leaderboard (all & friend, 6 zones, time/endless/rogue encoding, daily rollover, login & idempotent sync)')
