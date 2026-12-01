// Exact 32-bit Murmur3 fmix32 & Xorshift32 RNG matching Maker's scripts/game/rng.lua bit-for-bit.

export function mix(h: number): number {
  h = h >>> 0
  h = (h ^ (h >>> 16)) >>> 0
  h = Math.imul(h, 0x85ebca6b) >>> 0
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 0xc2b2ae35) >>> 0
  h = (h ^ (h >>> 16)) >>> 0
  return h
}

export function deriveSeed(seed: number, ...parts: (string | number)[]): number {
  let h = mix(seed >>> 0)
  for (let i = 0; i < parts.length; i++) {
    const v = parts[i]
    if (typeof v === 'string') {
      for (let c = 0; c < v.length; c++) {
        const term = (v.charCodeAt(c) + (c + 1) * 0x9e37) >>> 0
        h = mix((h ^ term) >>> 0)
      }
    } else {
      h = mix((h ^ (Math.floor(v) >>> 0)) >>> 0)
    }
  }
  return h
}

export function rollSeed(seed: number, ...parts: (string | number)[]): number {
  return deriveSeed(seed, ...parts) / 4294967296.0
}

export class RNG {
  s: number
  constructor(seed = 1) {
    const u = mix((seed ?? 1) >>> 0)
    this.s = u === 0 ? 0x6d2b79f5 : u
  }

  nextU32(): number {
    let x = this.s >>> 0
    x = (x ^ ((x << 13) >>> 0)) >>> 0
    x = (x ^ (x >>> 17)) >>> 0
    x = (x ^ ((x << 5) >>> 0)) >>> 0
    this.s = x >>> 0
    return this.s
  }

  float(): number {
    return this.nextU32() / 4294967296.0
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.float()
  }

  int(lo: number, hi: number): number {
    if (hi <= lo) return lo
    return lo + (this.nextU32() % (hi - lo + 1))
  }
}
