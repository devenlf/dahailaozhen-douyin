import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { mock } from 'node:test'
import { build } from 'esbuild'

const js = await build({
  entryPoints: ['assets/scripts/Iap.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
})
const {
  AD_FREE_PRODUCT,
  H5IapClient,
  IAP_APP_KEY,
  IAP_CP_ID,
  IAP_PRODUCTS,
  IAP_SDK_SCRIPT_ID,
  IAP_SDK_URL,
  MECHA_SKIN_PRODUCT,
  STORM_VACUUM_PRODUCT,
  buildClientPayInfo,
  classifyPayResult,
  extractPayResultCode,
  hasAdFreeEntitlement,
  hasMechaSkinEntitlement,
  hasStormVacuumEntitlement,
  iapAccountKey,
  persistAdFreeEntitlement,
  persistMechaSkinEntitlement,
  persistStormVacuumEntitlement,
} = await import('data:text/javascript;base64,' + Buffer.from(js.outputFiles[0].contents).toString('base64'))

function memoryStorage() {
  const data = new Map()
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
}

// 1. Real identifiers and product configuration
assert.equal(IAP_APP_KEY, '10000079638')
assert.equal(IAP_CP_ID, '112068707')
assert.equal(IAP_PRODUCTS.length, 3)
assert.equal(AD_FREE_PRODUCT.productCode, 'ad_free_permanent')
assert.equal(AD_FREE_PRODUCT.price, 290)
assert.equal(AD_FREE_PRODUCT.priceText, '¥2.9')
assert.equal(MECHA_SKIN_PRODUCT.productCode, 'mecha_blue_flame')
assert.equal(MECHA_SKIN_PRODUCT.price, 190)
assert.equal(MECHA_SKIN_PRODUCT.priceText, '¥1.9')
assert.ok(MECHA_SKIN_PRODUCT.description.includes(`买 ${AD_FREE_PRODUCT.priceText} 永久免广告卡`))
assert.equal(STORM_VACUUM_PRODUCT.productCode, 'storm_vacuum')
assert.equal(STORM_VACUUM_PRODUCT.price, 190)
assert.equal(STORM_VACUUM_PRODUCT.priceText, '¥1.9')
assert.ok(STORM_VACUUM_PRODUCT.description.includes(`买 ${AD_FREE_PRODUCT.priceText} 永久免广告卡`))
assert.equal(IAP_SDK_URL, 'https://wstatic-01-ali.233leyuan.com/common/h5API/mta-h5-api.js')

// 2. Strict SDK result code extraction & classification (Section 7)
assert.equal(extractPayResultCode(0), 0)
assert.equal(extractPayResultCode(8), 8)
assert.equal(extractPayResultCode(10), 10)
assert.equal(extractPayResultCode({ code: 0 }), 0)
assert.equal(extractPayResultCode({ code: 8 }), 8)
assert.equal(extractPayResultCode({ code: 10 }), 10)
for (const invalid of ['0', '8', '10', { code: '0' }, { success: true }, { data: { code: 0 } }, true, null, undefined, NaN]) {
  assert.equal(extractPayResultCode(invalid), undefined, `Expected undefined for ${JSON.stringify(invalid)}`)
  assert.equal(classifyPayResult(invalid, 'ord_1').kind, 'unknown')
}
assert.equal(classifyPayResult(0, 'ord_ok').kind, 'success')
assert.equal(classifyPayResult({ code: 0 }, 'ord_ok2').kind, 'success')
assert.equal(classifyPayResult(8, 'ord_fail').kind, 'failed')
assert.equal(classifyPayResult({ code: 8 }, 'ord_fail2').kind, 'failed')
assert.equal(classifyPayResult(10, 'ord_cancel').kind, 'cancelled')
assert.equal(classifyPayResult({ code: 10 }, 'ord_cancel2').kind, 'cancelled')
assert.equal(classifyPayResult(99, 'ord_unk').kind, 'unknown')

// 3. Graceful degradation when SDK is unavailable (non-233 browser)
globalThis.window = { crypto: webcrypto }
globalThis.document = { getElementById: () => null }
const unavailableClient = new H5IapClient(memoryStorage())
assert.equal(await unavailableClient.ensureReady(), 'unavailable')
const unavailableOutcome = await unavailableClient.purchase(AD_FREE_PRODUCT)
assert.equal(unavailableOutcome.kind, 'unavailable')

// 4. Full init -> login -> pay lifecycle + duplicate click guard + all outcome variants
const calls = []
let resolvePendingPay
const scriptEl = new EventTarget()
globalThis.document = { getElementById: id => (id === IAP_SDK_SCRIPT_ID ? scriptEl : null) }

const mockApi = {
  async init(appKey, cpId) {
    calls.push(['init', appKey, cpId])
  },
  async login() {
    calls.push(['login'])
    return { uid: 'u_233_999', sid: 'secret_sid_do_not_log', userName: 'tester', age: 20, isRealName: true }
  },
  pay(payInfo) {
    calls.push(['pay', payInfo.productCode, payInfo.price, payInfo.cpExtra])
    return new Promise(resolve => {
      resolvePendingPay = resolve
    })
  },
}
globalThis.window = { crypto: webcrypto, H5MetaApi: mockApi }

const client = new H5IapClient(memoryStorage())
assert.equal(await client.ensureReady(), 'ready')
assert.equal(client.uid, 'u_233_999')
assert.deepEqual(calls, [
  ['init', '10000079638', '112068707'],
  ['login'],
])

// Verify cpExtra never includes sid and stays <= 128 chars
const samplePay = buildClientPayInfo(AD_FREE_PRODUCT, client.uid)
assert.ok(samplePay.cpExtra.length <= 128)
assert.ok(!samplePay.cpExtra.includes('secret_sid'))
assert.match(samplePay.cpOrderId, /^adfree_[a-z0-9]+_[a-f0-9]{32}$/)

const mechaPay = buildClientPayInfo(MECHA_SKIN_PRODUCT, client.uid)
assert.equal(mechaPay.productCode, 'mecha_blue_flame')
assert.equal(mechaPay.price, 190)
assert.ok(mechaPay.cpExtra.length <= 128)
assert.ok(!mechaPay.cpExtra.includes('secret_sid'))
assert.match(mechaPay.cpOrderId, /^mecha_[a-z0-9]+_[a-f0-9]{32}$/)

// Duplicate click while pay() is in flight must return 'busy' without a second pay() call
const p1 = client.purchase(AD_FREE_PRODUCT)
for (let i = 0; i < 30 && !resolvePendingPay; i++) await Promise.resolve()
assert.equal(typeof resolvePendingPay, 'function')
const dup = await client.purchase(AD_FREE_PRODUCT)
assert.equal(dup.kind, 'busy')
resolvePendingPay({ code: 0 })
const r1 = await p1
assert.equal(r1.kind, 'success')
assert.equal(r1.code, 0)
assert.ok(r1.cpOrderId)

// Rejecting pay() returns normalized error without leaking sensitive session words
mockApi.pay = async () => {
  throw new Error('bridge failed with sid=abc123')
}
const errOutcome = await new H5IapClient(memoryStorage()).purchase(AD_FREE_PRODUCT)
assert.equal(errOutcome.kind, 'unknown')
assert.ok(!/sid/i.test(errOutcome.message))

// Login failure degrades cleanly
mockApi.login = async () => {
  throw new Error('login rejected')
}
const loginFailClient = new H5IapClient(memoryStorage())
assert.equal(await loginFailClient.ensureReady(), 'login_failed')
assert.equal((await loginFailClient.purchase(AD_FREE_PRODUCT)).kind, 'unavailable')

// 5. Durable entitlement persistence, idempotency, and rollback on write failure
let stored = {}
let writes = 0
const writeOk = next => {
  stored = JSON.parse(JSON.stringify(next))
  writes++
}
assert.equal(hasAdFreeEntitlement(stored, 'u_233_999'), false)
assert.equal(hasMechaSkinEntitlement(stored, 'u_233_999'), false)
stored = persistAdFreeEntitlement(stored, r1.cpOrderId, 'u_233_999', writeOk)
assert.equal(hasAdFreeEntitlement(stored, 'u_233_999'), true)
assert.equal(hasMechaSkinEntitlement(stored, 'u_233_999'), true, 'ad-free pass must gift mecha skin')
assert.equal(hasAdFreeEntitlement(stored, ''), false)
assert.equal(hasAdFreeEntitlement(stored, 'different_account'), false)
assert.equal(hasMechaSkinEntitlement(stored, 'different_account'), false)
assert.equal(stored.adFreeOrderId, r1.cpOrderId)
assert.equal(writes, 1)

// Standalone mecha purchase grants the weapon and allows a later ad-free purchase.
let mechaOnly = {}
let mechaWrites = 0
mechaOnly = persistMechaSkinEntitlement(mechaOnly, 'mecha_ord_1', 'u_233_999', next => {
  mechaOnly = JSON.parse(JSON.stringify(next))
  mechaWrites++
})
assert.equal(hasMechaSkinEntitlement(mechaOnly, 'u_233_999'), true)
assert.equal(hasAdFreeEntitlement(mechaOnly, 'u_233_999'), false)
assert.equal(mechaWrites, 1)
mechaOnly = persistMechaSkinEntitlement(mechaOnly, 'mecha_ord_1', 'u_233_999', () => { mechaWrites++ })
assert.equal(mechaWrites, 1)
mechaOnly = persistAdFreeEntitlement(mechaOnly, 'adfree_upgrade_1', 'u_233_999', next => {
  mechaOnly = JSON.parse(JSON.stringify(next))
  mechaWrites++
})
assert.equal(hasAdFreeEntitlement(mechaOnly, 'u_233_999'), true)
assert.equal(hasMechaSkinEntitlement(mechaOnly, 'u_233_999'), true)
assert.equal(hasStormVacuumEntitlement(mechaOnly, 'u_233_999'), true)
assert.equal(mechaOnly.mechaOrderId, 'mecha_ord_1')
assert.equal(mechaWrites, 2)

// Storm-only purchase grants storm_vacuum only (not ad-free, not mecha), while ad-free grants BOTH weapons
let stormOnly = {}
stormOnly = persistStormVacuumEntitlement(stormOnly, 'storm_ord_1', 'u_233_storm', next => {
  stormOnly = JSON.parse(JSON.stringify(next))
})
assert.equal(hasStormVacuumEntitlement(stormOnly, 'u_233_storm'), true)
assert.equal(hasMechaSkinEntitlement(stormOnly, 'u_233_storm'), false)
assert.equal(hasAdFreeEntitlement(stormOnly, 'u_233_storm'), false)
assert.equal(hasStormVacuumEntitlement(stormOnly, 'other_uid'), false)
const stormPay = buildClientPayInfo(STORM_VACUUM_PRODUCT, 'u_233_storm')
assert.equal(stormPay.productCode, 'storm_vacuum')
assert.equal(stormPay.price, 190)
assert.match(stormPay.cpOrderId, /^storm_[a-z0-9]+_[a-f0-9]{32}$/)
// Legacy ad-free account (adFreePermanent without stormVacuum field) automatically receives BOTH weapons
const legacyAdFree = { adFreePermanent: true, adFreeUid: 'u_legacy', adFreeOrderId: 'adfree_legacy_1' }
assert.equal(hasMechaSkinEntitlement(legacyAdFree, 'u_legacy'), true)
assert.equal(hasStormVacuumEntitlement(legacyAdFree, 'u_legacy'), true)

// Idempotent replay with same cpOrderId does not write again
stored = persistAdFreeEntitlement(stored, r1.cpOrderId, 'u_233_999', writeOk)
assert.equal(writes, 1)

// Storage failure throws and does not mutate original snapshot
const untouched = {}
assert.throws(() => {
  persistAdFreeEntitlement(untouched, 'ord_fail_write', 'u_233_999', () => {
    throw new Error('QuotaExceededError')
  })
})
assert.equal(hasAdFreeEntitlement(untouched, 'u_233_999'), false)

// 6. Verify build.mjs injects official mta-h5-api.js and publish.json declares IAP+IAA [1, 2]
const buildSrc = await readFile('tools/build.mjs', 'utf8')
assert.ok(buildSrc.includes(IAP_SDK_URL), 'build.mjs must inject official mta-h5-api.js URL')
assert.ok(buildSrc.includes('type="module"'), 'mta-h5-api.js must be loaded as type="module"')

const publishJson = JSON.parse(await readFile('publish.json', 'utf8'))
assert.deepEqual(publishJson.revenueTypes, [1, 2])

// 7. Verify no AppSecret configuration or static import of official SDK in frontend files
for (const f of ['assets/scripts/Iap.ts', 'assets/scripts/Boot.ts', 'assets/scripts/ui/DomUi.ts', 'tools/build.mjs']) {
  const txt = await readFile(f, 'utf8')
  assert.ok(!/appSecret/i.test(txt), `AppSecret must never appear in ${f}`)
  assert.ok(!/import\s+.*mta-h5-api/.test(txt), `must never statically import mta-h5-api in ${f}`)
}

async function drainUntil(predicate, explanation) {
  for (let index = 0; index < 100 && !predicate(); index++) await Promise.resolve()
  assert.ok(predicate(), explanation)
}

function deferred() {
  let resolve, reject
  const promise = new Promise((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

// All callers wait for the newest requested login. Requests within one round
// coalesce, while a force request during the replacement round queues another.
{
  const attempts = []
  window.H5MetaApi = {
    async init() {},
    login() { const attempt = deferred(); attempts.push(attempt); return attempt.promise },
    async pay() { throw new Error('authentication tests must not pay') },
  }
  const storage = memoryStorage()
  for (const uid of ['login_a', 'login_b']) {
    storage.setItem(iapAccountKey(uid), JSON.stringify({ adFreePermanent: true, adFreeUid: uid, adFreeOrderId: `owned_${uid}` }))
  }
  const observed = []
  const auth = new H5IapClient(storage, () => observed.push({ uid: auth.uid, owned: auth.hasAdFreePass }))
  let firstSettled = false
  const first = auth.ensureReady().then(value => { firstSettled = true; return value })
  await drainUntil(() => attempts.length === 1, 'first login should begin')
  const forced = auth.ensureReady(true)
  const sameRound = auth.ensureReady(true)
  const ordinaryWaiter = auth.ensureReady()
  attempts[0].resolve({ uid: 'login_a' })
  await drainUntil(() => attempts.length === 2, 'force during first login must start a replacement login')
  assert.equal(firstSettled, false)
  assert.equal(auth.uid, '')
  assert.equal(auth.hasAdFreePass, false)
  const forcedAgain = auth.ensureReady(true)
  attempts[1].resolve({ uid: 'login_b' })
  await drainUntil(() => attempts.length === 3, 'force during replacement login must queue a third login')
  assert.equal(firstSettled, false)
  assert.equal(auth.uid, '')
  assert.equal(auth.hasAdFreePass, false)
  attempts[2].resolve({ uid: 'login_c' })
  assert.deepEqual(await Promise.all([first, forced, sameRound, ordinaryWaiter, forcedAgain]), Array(5).fill('ready'))
  assert.equal(auth.uid, 'login_c')
  assert.ok(observed.every(value => !value.owned && (!value.uid || value.uid === 'login_c')), 'superseded paid accounts must never become visible')
  assert.equal(await auth.ensureReady(), 'ready')
  assert.equal(attempts.length, 3, 'ordinary calls reuse the established login')
}

// Failed initialization/login must not drop an already queued force request.
for (const phase of ['init', 'login']) {
  const attempts = []
  window.H5MetaApi = {
    async init() {},
    async login() { return { uid: 'after_failure' } },
    async pay() { throw new Error('authentication tests must not pay') },
  }
  window.H5MetaApi[phase] = () => {
    const attempt = deferred()
    attempts.push(attempt)
    return attempt.promise
  }
  const auth = new H5IapClient(memoryStorage())
  const first = auth.ensureReady()
  await drainUntil(() => attempts.length === 1, `${phase} should begin`)
  const forced = auth.ensureReady(true)
  attempts[0].reject(new Error(`${phase} interrupted`))
  await drainUntil(() => attempts.length === 2, `queued refresh should survive failed ${phase}`)
  attempts[1].resolve(phase === 'login' ? { uid: 'after_failure' } : undefined)
  assert.deepEqual(await Promise.all([first, forced]), ['ready', 'ready'])
  assert.equal(auth.uid, 'after_failure')
}

// A timed-out old login also drains the queued refresh. Its late reply cannot
// temporarily grant the old account or overwrite the replacement account.
{
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const attempts = []
    window.H5MetaApi = {
      async init() {},
      login() { const attempt = deferred(); attempts.push(attempt); return attempt.promise },
      async pay() { throw new Error('authentication tests must not pay') },
    }
    const auth = new H5IapClient(memoryStorage())
    const first = auth.ensureReady()
    await drainUntil(() => attempts.length === 1, 'old login should start before timeout')
    const forced = auth.ensureReady(true)
    mock.timers.tick(15000)
    await drainUntil(() => attempts.length === 2, 'queued refresh should survive a login timeout')
    attempts[0].resolve({ uid: 'timed_out_account' })
    for (let index = 0; index < 10; index++) await Promise.resolve()
    assert.equal(auth.uid, '')
    attempts[1].resolve({ uid: 'current_account' })
    assert.deepEqual(await Promise.all([first, forced]), ['ready', 'ready'])
    assert.equal(auth.uid, 'current_account')
  } finally {
    mock.timers.reset()
  }
}

console.log('PASS 233 H5 IAP lifecycle, strict codes, duplicate guard, persistence, secret hygiene and queued account refresh')
