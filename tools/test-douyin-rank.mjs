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
  DOUYIN_RANK_STORE_KEY,
  DouyinRankService,
  buildEndlessPayload,
  buildRoguePayload,
  buildTimePayload,
  compareSemver,
  detectDouyinRankHostEnv,
  endlessToPriority,
  extractProfilePayloads,
  formatRankDuration,
  modeToRankBoardId,
  quantizeTimeCs,
  timeToPriority,
  ProfileStore,
  emptyProfile,
  dailyDateKey,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

const memStorage = () => {
  const m = new Map()
  return {
    map: m,
    getItem(k) { return m.has(k) ? m.get(k) : null },
    setItem(k, v) { m.set(k, String(v)) },
    removeItem(k) { m.delete(k) },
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

// 2. 数值编码与展示/排序/去重精度严格统一（百分秒 10ms 量化）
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
  assert.equal(formatRankDuration(3_661_050), '1:01:01.05')

  // 回归 #3：60140ms -> 60110ms 必须有不同的 priority/score 且与展示一致
  const t140 = buildTimePayload('classic', 60_140)
  const t110 = buildTimePayload('classic', 60_110)
  assert.equal(t140.value, '01:00.14')
  assert.equal(t110.value, '01:00.11')
  assert.ok(t110.priority > t140.priority, '60110ms must strictly outrank 60140ms')
  assert.ok(t110.score > t140.score)

  // 同百分秒槽内的两个毫秒值：展示、priority、score 严格一致
  const sA = buildTimePayload('classic', 60_114)
  const sB = buildTimePayload('classic', 60_111)
  assert.equal(quantizeTimeCs(60_114), quantizeTimeCs(60_111))
  assert.equal(sA.value, sB.value)
  assert.equal(sA.priority, sB.priority)
  assert.equal(sA.score, sB.score)

  assert.ok(timeToPriority(60_000) > timeToPriority(60_010))

  // 无尽挑战：拒绝非法关数与 <=0 用时；先比关数再比总用时（同为百分秒精度）
  assert.equal(buildEndlessPayload(5, 0), null)
  assert.equal(buildEndlessPayload(5, -50), null)
  assert.equal(buildEndlessPayload(0, 100_000), null)
  assert.equal(buildEndlessPayload(8, 100_000), null)
  assert.equal(buildEndlessPayload(5.5, 100_000), null)
  assert.equal(buildEndlessPayload(Number.NaN, 100_000), null)
  assert.equal(buildEndlessPayload(Number.POSITIVE_INFINITY, 100_000), null)
  assert.equal(endlessToPriority(5, 0), 0)
  assert.equal(endlessToPriority(8, 100_000), 0)
  assert.equal(endlessToPriority(Number.POSITIVE_INFINITY, 100_000), 0)
  const e4 = buildEndlessPayload(4, 300_000)
  const e5Slow = buildEndlessPayload(5, 600_140)
  const e5Fast = buildEndlessPayload(5, 600_110)
  const e7 = buildEndlessPayload(7, 1_200_000)
  assert.ok(e4.priority < e5Slow.priority)
  assert.ok(e5Slow.priority < e5Fast.priority)
  assert.ok(e5Fast.priority < e7.priority)
  assert.equal(e5Slow.value, '第5关 10:00.14')
  assert.equal(e5Fast.value, '第5关 10:00.11')
  assert.equal(e7.value, '通关 20:00.00')
  assert.ok(endlessToPriority(7, 10) < 2_147_483_647)
}

// 3. 回归 #1：真实 ProfileStore 无尽挑战不跨局拼凑用时、recent 挤掉不退化、旧档缺可靠用时跳过
{
  const pStore = memStorage()
  const profile = new ProfileStore(pStore)

  // 先过 5 关 600000ms，再过 1 关 40000ms，均 ranked=true
  profile.recordEndless('e-run-1', 5, 600_000, false, true, 1_800_000_001_000)
  profile.recordEndless('e-run-2', 1, 40_000, false, true, 1_800_000_002_000)
  profile.save()

  let payloads = extractProfilePayloads(profile.data)
  assert.equal(payloads.endless.value, '第5关 10:00.00', 'must NOT combine stage 5 with 1-stage 40s')

  // 用 20 条其他模式记录挤掉 recent
  for (let i = 0; i < 20; i++) {
    profile.recordClear({
      mode: 'barn_boom',
      runId: `filler-${i}`,
      ms: 120_000 + i * 1000,
      at: 1_800_000_010_000 + i * 1000,
      hour: 12,
      needle: true,
      clearedPct: 60,
    })
  }
  profile.save()

  // 从存储重载 Profile，验证持久化字段依然完整
  const reloaded = new ProfileStore(pStore)
  payloads = extractProfilePayloads(reloaded.data)
  assert.equal(payloads.endless.value, '第5关 10:00.00')

  // 之后打出一局更快的 5 关 450000ms，必须可更新并严格优于 600000ms
  const prevScore = payloads.endless.score
  reloaded.recordEndless('e-run-3', 5, 450_000, false, true, 1_800_000_050_000)
  payloads = extractProfilePayloads(reloaded.data)
  assert.equal(payloads.endless.value, '第5关 07:30.00')
  assert.ok(payloads.endless.score > prevScore)

  // 旧档仅有 bestStages=5 但缺 bestStageMs（无可靠用时）：必须跳过，绝不产出 --:-- 或 0 用时虚高分
  const legacyProfile = emptyProfile()
  legacyProfile.best.endless = { clears: 0, bestMs: null, bestStages: 5, lastAt: 1_800_000_000_000 }
  assert.equal(extractProfilePayloads(legacyProfile).endless, undefined)

  // 回归 #1 补充：真实 ProfileStore(null) 存档层在 rememberRun 前拒绝无效用时/关数，不破坏原有 5 关 10 分钟、不误解锁称号且不占去重槽
  const strictProfile = new ProfileStore(null)
  assert.equal(strictProfile.recordEndless('a', 5, 600_000, false, true, 1_800_000_000_000).recorded, true)
  assert.equal(extractProfilePayloads(strictProfile.data).endless.value, '第5关 10:00.00')
  const snap = JSON.stringify(strictProfile.data)
  for (const [st, ms] of [
    [7, 0], [7, -1], [7, Number.NaN], [7, Number.POSITIVE_INFINITY],
    [0, 600_000], [-2, 600_000], [8, 600_000], [4.5, 600_000], [Number.NaN, 600_000], [Number.POSITIVE_INFINITY, 600_000],
  ]) {
    const res = strictProfile.recordEndless('c', st, ms, false, true, 1_800_000_001_000)
    assert.equal(res.recorded, false, `ProfileStore.recordEndless must reject stages=${st}, ms=${ms}`)
    assert.deepEqual(res.titles, [])
    assert.equal(JSON.stringify(strictProfile.data), snap)
    assert.equal(extractProfilePayloads(strictProfile.data).endless.value, '第5关 10:00.00')
  }
  const retried = strictProfile.recordEndless('c', 7, 700_000, false, true, 1_800_000_002_000)
  assert.equal(retried.recorded, true, 'retrying runId c with valid 7 stages 700000ms must succeed')
  assert.equal(strictProfile.data.best.endless.clears, 1)
  assert.equal(strictProfile.data.best.endless.bestStages, 7)
  assert.equal(strictProfile.data.best.endless.bestStageMs, 700_000)
  assert.equal(strictProfile.data.best.endless.bestMs, 700_000)
  assert.equal(extractProfilePayloads(strictProfile.data).endless.value, '通关 11:40.00')
}

// 4. 回归 #2：每日一针按北京时间关卡日期保存当日最快，挤掉 recent 不串昨日最佳，旧图跨零点绝不直报/补报今日日榜
{
  const day1 = Date.UTC(2026, 11, 14, 4, 0, 0) // 北京时间 2026-12-14 12:00
  const day2 = Date.UTC(2026, 11, 15, 4, 0, 0) // 北京时间 2026-12-15 12:00
  const dk1 = dailyDateKey(day1)
  const dk2 = dailyDateKey(day2)

  const pStore = memStorage()
  const profile = new ProfileStore(pStore)
  // 昨天 30 秒，今天 90 秒
  profile.recordClear({
    mode: 'daily_challenge', runId: 'd-yest', ms: 30_000, at: day1, hour: 12,
    needle: true, clearedPct: 50, dailyDateKey: dk1,
  })
  profile.recordClear({
    mode: 'daily_challenge', runId: 'd-today', ms: 90_000, at: day2, hour: 12,
    needle: true, clearedPct: 50, dailyDateKey: dk2,
  })
  // 再玩 20 局别的模式挤掉 recent
  for (let i = 0; i < 20; i++) {
    profile.recordClear({
      mode: 'barn_boom', runId: `daily-fill-${i}`, ms: 100_000, at: day2 + (i + 1) * 1000,
      hour: 12, needle: true, clearedPct: 50,
    })
  }
  // 昨天旧图在今天（跨零点后）通关 20 秒：不得覆盖今天 90 秒
  profile.recordClear({
    mode: 'daily_challenge', runId: 'd-yest-late', ms: 20_000, at: day2 + 30_000, hour: 12,
    needle: true, clearedPct: 50, dailyDateKey: dk1,
  })
  profile.save()

  const reloaded = new ProfileStore(pStore)
  const onDay2 = extractProfilePayloads(reloaded.data, day2)
  assert.equal(onDay2.daily.value, '01:30.00', 'today daily board must use today 90s, not yesterday 30s/20s')
  assert.equal(onDay2.daily.dateKey, dk2)

  // 检验直报：在 day2 传入昨天的 dk1 必须被拒绝，不能发出 tt.setImRankData
  const savedTt = globalThis.tt
  const setCalls = []
  globalThis.tt = {
    login(opts) { opts.success({ isLogin: true }) },
    setImRankData(opts) { setCalls.push(opts); opts.success({}) },
    getImRankList(opts) { opts.success({}) },
  }
  try {
    const svc = new DouyinRankService(memStorage(), () => {}, { douyinMode: true, now: () => day2 })
    svc.submitModeClear('daily_challenge', 20_000, dk1)
    assert.equal(setCalls.length, 0, 'yesterday daily map cleared after midnight must never submit to today board')

    svc.syncProfile(reloaded.data, { nowMs: day2 })
    const dailyCall = setCalls.find(c => c.zoneId === 'daily_time')
    assert.ok(dailyCall, 'today daily 90s should sync')
    assert.equal(dailyCall.value, '01:30.00')
  } finally {
    globalThis.tt = savedTt
  }
}

// 5. 回归 #3 + #4 + 存量 v2 脏缓存作废：60140->60110 二次上报、同榜并发串行合并、跨日迟到回调防污染、旧 v2 缓存清理
{
  const savedTt = globalThis.tt
  let nowVal = Date.UTC(2026, 11, 14, 15, 59, 55) // 北京时间 2026-12-14 23:59:55
  const pendingReqs = []
  const listCalls = []

  globalThis.tt = {
    login(opts) { opts.success({ isLogin: true }) },
    setImRankData(opts) { pendingReqs.push(opts) },
    getImRankList(opts) { listCalls.push(opts); opts.success({}) },
  }

  try {
    const store = memStorage()
    // 预埋旧版本 v2 的错误缓存（如 "第5关 --:--" 虚高 priority 5999999）
    store.setItem('needle-haystack.v2.dy_rank', JSON.stringify({
      endless: { score: 5_999_999, value: '第5关 --:--' },
      rogue: { score: 99, value: '99' },
    }))

    const svc = new DouyinRankService(store, () => {}, { douyinMode: true, now: () => nowVal })
    assert.equal(store.getItem('needle-haystack.v2.dy_rank'), null, 'legacy v2 dirty cache should be purged')

    // 旧 v2 脏缓存不再阻塞真实 5 关 450000ms 上报
    svc.submitEndless(5, 450_000)
    assert.equal(pendingReqs.length, 1)
    assert.equal(pendingReqs[0].zoneId, 'endless_v2')
    assert.equal(pendingReqs[0].value, '第5关 07:30.00')
    pendingReqs.shift().success({})

    // 回归 #3：经典先 60140ms 再 60110ms，第二次必须发出请求且 UI 同步状态准确
    const p = emptyProfile()
    p.best.barn_main = { clears: 1, bestMs: 60_140, lastAt: nowVal }
    svc.submitModeClear('barn_main', 60_140)
    assert.equal(pendingReqs.length, 1)
    assert.equal(pendingReqs[0].value, '01:00.14')
    pendingReqs.shift().success({})
    assert.equal(svc.view(p).boards.find(b => b.board.id === 'classic').synced, true)

    p.best.barn_main.bestMs = 60_110
    assert.equal(svc.view(p).boards.find(b => b.board.id === 'classic').myValue, '01:00.11')
    assert.equal(svc.view(p).boards.find(b => b.board.id === 'classic').synced, false, '60110ms must not claim synced before uploading')
    svc.submitModeClear('barn_main', 60_110)
    assert.equal(pendingReqs.length, 1, '60110ms must trigger a second upload')
    assert.equal(pendingReqs[0].value, '01:00.11')
    pendingReqs.shift().success({})
    assert.equal(svc.view(p).boards.find(b => b.board.id === 'classic').synced, true)

    // 回归 #4a：同榜并发（先报 3、再报 4、再报 5、再报 4），串行合并且绝不回退也不重复发
    svc.submitRogueFloor(3)
    svc.submitRogueFloor(4)
    svc.submitRogueFloor(5)
    svc.submitRogueFloor(4)
    assert.equal(pendingReqs.length, 1, 'same board must serialize in-flight requests')
    assert.equal(pendingReqs[0].value, '3')

    // 3 层回调完成后，队列只续发最优的 5 层（中间的 4 层已合并）
    const req3 = pendingReqs.shift()
    req3.success({})
    assert.equal(pendingReqs.length, 1)
    assert.equal(pendingReqs[0].value, '5')

    // 5 层完成后，再重放 req3 的重复旧回调（模拟异常重复/迟到回调），绝不回退
    const req5 = pendingReqs.shift()
    req5.success({})
    req3.success({})
    svc.submitRogueFloor(5)
    svc.submitRogueFloor(4)
    assert.equal(pendingReqs.length, 0, 'synced=5 must not roll back or resend 4/5')

    // 验证持久化的是 v3 schema
    const savedV3 = JSON.parse(store.getItem(DOUYIN_RANK_STORE_KEY))
    assert.equal(savedV3.version, 3)
    assert.equal(savedV3.entries.rogue.score, 5)

    // 回归 #4b：跨零点迟到回调不污染次日 daily 缓存
    const dkDay1 = dailyDateKey(nowVal) // 20261214
    svc.submitModeClear('daily_challenge', 90_000, dkDay1)
    assert.equal(pendingReqs.length, 1)
    const lateDailyReq = pendingReqs.shift()
    // 时钟跨零点进入 2026-12-15 00:00:05
    nowVal = Date.UTC(2026, 11, 14, 16, 0, 5)
    const dkDay2 = dailyDateKey(nowVal) // 20261215
    assert.notEqual(dkDay1, dkDay2)
    lateDailyReq.success({})
    // 次日打 120 秒（慢于昨天的 90 秒）仍必须允许上传到次日日榜
    svc.submitModeClear('daily_challenge', 120_000, dkDay2)
    assert.equal(pendingReqs.length, 1)
    assert.equal(pendingReqs[0].value, '02:00.00')
    pendingReqs.shift().success({})

    // 拉起全服榜与好友榜，核对官方 getImRankList 参数（不传 pageNum/pageSize，保留独立 zoneId）
    p.counters.rogueBestFloor = 6
    svc.openBoard('rogue', 'all', p)
    assert.equal(pendingReqs.length, 1)
    assert.equal(pendingReqs[0].value, '6')
    assert.equal(pendingReqs[0].zoneId, 'rogue_floor')
    assert.equal(pendingReqs[0].dataType, 0)
    pendingReqs.shift().success({})
    assert.equal(listCalls.length, 1)
    assert.equal(listCalls[0].relationType, 'all')
    assert.equal(listCalls[0].zoneId, 'rogue_floor')
    assert.equal(listCalls[0].dataType, 0)
    assert.equal(listCalls[0].rankType, 'all')
    assert.equal('pageNum' in listCalls[0], false, 'getImRankList must not pass getImRankData-only pageNum')
    assert.equal('pageSize' in listCalls[0], false, 'getImRankList must not pass getImRankData-only pageSize')

    svc.openBoard('classic', 'friend', p)
    assert.equal(listCalls.length, 2)
    assert.equal(listCalls[1].relationType, 'friend')
    assert.equal(listCalls[1].zoneId, 'classic_time')
    assert.equal(listCalls[1].dataType, 1)
    assert.equal(listCalls[1].rankType, 'all')
  } finally {
    globalThis.tt = savedTt
  }
}

// 6. 模拟器限制（devtools SDK 4.33.0, errNo=21102）、真机状态、旧基础库（<3.5.0）与六榜读写分区一致性
{
  // 六榜均使用各自独立自定义分区，且不与 default/test 混用
  for (const b of DOUYIN_RANK_BOARDS) {
    assert.ok(b.zoneId && b.zoneId !== 'default' && b.zoneId !== 'test', `${b.id} must use isolated custom zoneId`)
  }
  assert.equal(compareSemver('4.33.0', '3.5.0'), 1)
  assert.equal(compareSemver('3.5.0', '3.5.0'), 0)
  assert.equal(compareSemver('3.4.9', '3.5.0'), -1)
  assert.equal(compareSemver('2.70.0', '2.70.0'), 0)

  const savedTt = globalThis.tt
  try {
    // 6a. 抖音 IDE 模拟器：platform='devtools', SDKVersion='4.33.0'，自定义 zoneId 报 21102，绝不能显示绿字“抖音排行榜已就绪”
    const ideListCalls = []
    const ideWriteCalls = []
    globalThis.tt = {
      getSystemInfoSync() { return { platform: 'devtools', SDKVersion: '4.33.0', appName: 'Douyin' } },
      login(opts) { opts.success({ isLogin: true }) },
      setImRankData(opts) {
        ideWriteCalls.push(opts)
        opts.fail({ errNo: 21102, errMsg: 'setImRankData:fail invalid params' })
      },
      getImRankList(opts) {
        ideListCalls.push(opts)
        if (opts.zoneId && opts.zoneId !== 'default' && opts.zoneId !== 'test') {
          opts.fail({ errNo: 21102, errMsg: 'getImRankList:fail invalid params' })
          return
        }
        opts.success({ errMsg: 'getImRankList:ok' })
      },
    }
    const env = detectDouyinRankHostEnv(globalThis.tt)
    assert.equal(env.isDevtools, true)
    assert.equal(env.sdkVersion, '4.33.0')
    assert.equal(env.customZoneSupported, true)

    const p = emptyProfile()
    const svc = new DouyinRankService(memStorage(), () => {}, { douyinMode: true })
    const v0 = svc.view(p)
    assert.equal(v0.readiness, 'devtools')
    assert.equal(v0.nativeReady, false, 'devtools must NOT report nativeReady=true')
    assert.equal(v0.badgeTone, 'warn')
    assert.ok(!v0.badgeText.includes('已就绪'), 'devtools must not claim 已就绪')

    // 点击围攻爆爽全服榜与海草塔好友榜：保持各自独立 zoneId，不混入 default/test，也不伪造成功
    svc.openBoard('siege_boom', 'all', p)
    svc.openBoard('rogue', 'friend', p)
    assert.equal(ideListCalls.length, 2)
    assert.equal(ideListCalls[0].zoneId, 'siege_boom')
    assert.equal(ideListCalls[1].zoneId, 'rogue_floor')
    const vErr = svc.view(p)
    assert.equal(vErr.readiness, 'error')
    assert.equal(vErr.nativeReady, false)
    assert.equal(vErr.badgeTone, 'error')
    assert.ok(vErr.badgeText.includes('21102'))
    assert.ok(vErr.statusText.includes('rogue_floor') && vErr.statusText.includes('21102') && vErr.statusText.includes('devtools'))
    const diag = svc.getDiagnostics()
    assert.equal(diag.lastError.api, 'getImRankList')
    assert.equal(diag.lastError.zoneId, 'rogue_floor')
    assert.equal(diag.lastError.errNo, 21102)
    assert.equal(diag.lastError.isDevtools, true)

    // 写入遇到 21102 时同样不标记已同步，并记录诊断
    svc.submitRogueFloor(8)
    assert.equal(ideWriteCalls.length, 1)
    assert.equal(ideWriteCalls[0].zoneId, 'rogue_floor')
    assert.equal(svc.getDiagnostics().lastWriteError.errNo, 21102)
    p.counters.rogueBestFloor = 8
    assert.equal(svc.view(p).boards.find(b => b.board.id === 'rogue').synced, false)

    // 6b. 真机（android, SDK 4.33.0）：区分初始可用 -> 失败转 error -> 成功转已就绪；cancel 不标 error
    let failNext = true
    globalThis.tt = {
      getSystemInfoSync() { return { platform: 'android', SDKVersion: '4.33.0', appName: 'Douyin' } },
      login(opts) { opts.success({ isLogin: true }) },
      setImRankData(opts) { opts.success({ errMsg: 'setImRankData:ok' }) },
      getImRankList(opts) {
        if (failNext === 'cancel') { opts.fail({ errMsg: 'getImRankList:fail cancel' }); return }
        if (failNext) { opts.fail({ errNo: 21102, errMsg: 'getImRankList:fail invalid params' }); return }
        opts.success({ errMsg: 'getImRankList:ok' })
      },
    }
    const realSvc = new DouyinRankService(memStorage(), () => {}, { douyinMode: true })
    assert.equal(realSvc.view(p).readiness, 'ready')
    assert.equal(realSvc.view(p).badgeText, '抖音客户端可用')
    realSvc.openBoard('siege_boom', 'all')
    assert.equal(realSvc.view(p).readiness, 'error')
    assert.equal(realSvc.view(p).nativeReady, false)
    assert.ok(!realSvc.view(p).statusText.includes('devtools'), 'real device 21102 must not blame devtools')
    assert.ok(realSvc.view(p).statusText.includes('siege_boom') && realSvc.view(p).statusText.includes('21102'))

    failNext = false
    realSvc.openBoard('siege_boom', 'all')
    assert.equal(realSvc.view(p).readiness, 'ready')
    assert.equal(realSvc.view(p).nativeReady, true)
    assert.equal(realSvc.view(p).badgeTone, 'ok')
    assert.equal(realSvc.view(p).badgeText, '抖音排行榜已就绪')
    assert.equal(realSvc.getDiagnostics().verifiedOpen, true)

    failNext = 'cancel'
    realSvc.openBoard('siege_boom', 'all')
    assert.equal(realSvc.view(p).readiness, 'ready', 'user cancel must not turn readiness into error')

    // 6c. 旧基础库（< 3.5.0）：禁止静默降级写入 default 导致六榜混区
    let oldCalls = 0
    globalThis.tt = {
      getSystemInfoSync() { return { platform: 'ios', SDKVersion: '3.4.9', appName: 'Douyin' } },
      login(opts) { oldCalls++; opts.success({ isLogin: true }) },
      setImRankData(opts) { oldCalls++; opts.success({}) },
      getImRankList(opts) { oldCalls++; opts.success({}) },
    }
    const oldSvc = new DouyinRankService(memStorage(), () => {}, { douyinMode: true })
    assert.equal(oldSvc.view(p).readiness, 'sdk_too_old')
    assert.equal(oldSvc.view(p).nativeReady, false)
    oldSvc.init()
    oldSvc.syncProfile(p)
    oldSvc.submitRogueFloor(10)
    oldSvc.openBoard('rogue', 'all', p)
    assert.equal(oldCalls, 0, 'SDK < 3.5.0 must block custom-zone read/write to prevent mixing into default')
    assert.ok(oldSvc.view(p).statusText.includes('3.5.0'))
  } finally {
    globalThis.tt = savedTt
  }
}

// 7. 233 / 非抖音环境下完全静默降级，不暴露排行榜入口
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

console.log('PASS Douyin native leaderboard (all & friend, 6 zones, centisecond precision, same-run endless, Beijing daily isolation, serialized monotonic queue & v3 cache)')
