import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { build } from 'esbuild'

const js = await build({ entryPoints: ['assets/scripts/Ads.ts'], bundle: true, format: 'esm', platform: 'node', write: false })
const {
  ACTIVE_PLACEMENTS, boomFirepower, boomSupply, coinSupport, coinSupportAmount,
  disasterAid, endlessRevive, escapeSupply, loadRewardedAds, mechaTrial, newAdRewardRequest, persistAdReward,
  rogueFireSupply, rogueGodUnlock, rogueFreeUpgrade, rogueRevive, stormTrial,
} = await import('data:text/javascript;base64,' + Buffer.from(js.outputFiles[0].contents).toString('base64'))

assert.deepEqual([0, 0.0099, 0.01, 0.05, 0.1, 0.16, 1].map(coinSupportAmount), [10, 10, 20, 50, 100, 200, 200])
assert.equal((await loadRewardedAds()).available(coinSupport), false)

const script = new EventTarget()
globalThis.document = { getElementById: id => (id === '233-reward-sdk' ? script : null), readyState: 'loading' }
globalThis.window = { crypto: webcrypto }
const withoutSdk = loadRewardedAds()
script.dispatchEvent(new Event('error'))
assert.equal((await withoutSdk).available(coinSupport), false)

let adCallback
let adCount = 0
const sdk = {
  isAdSupport(type, done) { assert.equal(type, 1); done({ code: 0, data: 1 }) },
  showAd(type, done) { assert.equal(type, 1); adCount++; adCallback = done },
}
const loading = loadRewardedAds()
window.MetaH5Ad = sdk
script.dispatchEvent(new Event('load'))
const ads = await loading

assert.equal(ACTIVE_PLACEMENTS.length, 12)
for (const p of [coinSupport, boomSupply, boomFirepower, escapeSupply, endlessRevive, disasterAid, mechaTrial, stormTrial, rogueFireSupply, rogueGodUnlock, rogueFreeUpgrade, rogueRevive]) {
  assert.equal(ads.available(p), true)
}
assert.equal(ads.available('unknown-placement'), false)
assert.equal(await ads.show('unknown-placement'), 'unavailable')
assert.equal(adCount, 0)

window.MetaH5Ad = { ...sdk, isAdSupport(_type, done) { done({ code: 0, data: 0 }) } }
assert.equal((await loadRewardedAds()).available(coinSupport), false)
window.MetaH5Ad = { ...sdk, isAdSupport(_type, done) { done({ code: -1, data: 1 }) } }
assert.equal((await loadRewardedAds()).available(coinSupport), false)
window.MetaH5Ad = sdk

const callback = (status, code = 0, adType = 1) => adCallback({ code, adType, data: { status } })
for (const [status, code, adType, expected] of [
  [-1, 0, 1, 'failed'],
  [1, 0, 1, 'dismissed'],
  [2, 0, 1, 'dismissed'],
  [4, -1, 1, 'failed'],
  [4, 0, 2, 'failed'],
  [4, 0, 1, 'completed'],
]) {
  let settled = false
  const result = ads.show(coinSupport).then(outcome => { settled = true; return outcome })
  assert.equal(await ads.show(boomSupply), 'failed')
  callback(0)
  callback(3)
  await Promise.resolve()
  assert.equal(settled, false)
  callback(status, code, adType)
  callback(4)
  assert.equal(await result, expected)
}

// Manual cancel unlocks waiting state cleanly without granting reward
const pending = ads.show(endlessRevive)
ads.cancel()
assert.equal(await pending, 'failed')

// Durable idempotency across reward types
let stored = { balance: 0, steps: 0, revives: 0 }
let writes = 0
const write = next => { stored = JSON.parse(JSON.stringify(next)); writes++ }

const rCoinClassic = newAdRewardRequest(coinSupport, 50)
const rCoinEndless = newAdRewardRequest(coinSupport, 5)
const rBoom = newAdRewardRequest(boomSupply, 1)
const rFire = newAdRewardRequest(boomFirepower, 30)
const rEscape = newAdRewardRequest(escapeSupply, 2)
const rRevive = newAdRewardRequest(endlessRevive, 60)
const rAid = newAdRewardRequest(disasterAid, 3)
const rMecha = newAdRewardRequest(mechaTrial, 60)
const rStorm = newAdRewardRequest(stormTrial, 60)
const draftRewards = [rogueGodUnlock, rogueFreeUpgrade].map(p => {
  assert.throws(() => newAdRewardRequest(p, 2))
  return newAdRewardRequest(p, 1)
})
// 海草塔火种补给：1.0.16 起固定 quantity 4（直接领喷火神器），旧版 2 / 3 仍合法
assert.throws(() => newAdRewardRequest(rogueFireSupply, 1))
assert.throws(() => newAdRewardRequest(rogueFireSupply, 5))
draftRewards.push(newAdRewardRequest(rogueFireSupply, 2))

assert.throws(() => newAdRewardRequest(coinSupport, 13))
assert.throws(() => newAdRewardRequest(boomSupply, 4))
assert.throws(() => newAdRewardRequest(boomFirepower, 45))
assert.throws(() => newAdRewardRequest(endlessRevive, 30))
assert.throws(() => newAdRewardRequest(mechaTrial, 30))
assert.throws(() => newAdRewardRequest(stormTrial, 30))

stored = persistAdReward(stored, rCoinClassic, d => { d.balance += 50 }, write)
assert.equal(stored.balance, 50)
assert.equal(writes, 1)
// Duplicate status=4 callback with same requestId must be idempotent no-op
stored = persistAdReward(stored, rCoinClassic, d => { d.balance += 50 }, write)
assert.equal(stored.balance, 50)
assert.equal(writes, 1)

for (const req of [rCoinEndless, rBoom, rFire, rEscape, rRevive, rAid, rMecha, rStorm, ...draftRewards]) {
  stored = persistAdReward(stored, req, d => { d.steps += 1 }, write)
}
assert.equal(stored.steps, 11)
assert.equal(writes, 12)

// Replaying any historical requestId is still blocked
stored = persistAdReward(stored, rBoom, d => { d.steps += 99 }, write)
assert.equal(stored.steps, 11)
assert.equal(writes, 12)

// 海草塔续时：每次 +60 秒
assert.doesNotThrow(() => newAdRewardRequest(rogueRevive, 60))
assert.throws(() => newAdRewardRequest(rogueRevive, 45))

console.log('PASS all 12 233 IAA placements, status=4 gate, cancel, rollback, and multi-request idempotency')
