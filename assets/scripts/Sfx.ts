import { AudioClip, AudioSource, Node, resources } from 'cc'

export type SfxName =
  | 'ui'
  | 'jump'
  | 'hit'
  | 'coin'
  | 'chest'
  | 'confirm'
  | 'success'
  | 'launch'
  | 'landing'
  | 'explosion'
  | 'flame'

const GAINS: Record<SfxName, number> = {
  ui: 0.22,
  jump: 0.38,
  hit: 0.30,
  coin: 0.36,
  chest: 0.48,
  confirm: 0.38,
  success: 0.48,
  launch: 0.44,
  landing: 0.48,
  explosion: 0.52,
  flame: 0.36,
}

const ALL_SFX: SfxName[] = [
  'ui', 'jump', 'hit', 'coin', 'chest', 'confirm',
  'success', 'launch', 'landing', 'explosion', 'flame',
]

export class Sfx {
  private readonly clips: Partial<Record<SfxName, AudioClip>> = {}
  private readonly pool: AudioSource[] = []
  private readonly flameSource: AudioSource
  private poolIdx = 0
  private lastPlayed: Partial<Record<SfxName, number>> = {}
  muted = false
  volume = 1.0

  constructor(root: Node) {
    const sfxNode = new Node('SfxPool')
    sfxNode.parent = root
    for (let i = 0; i < 8; i++) {
      const ch = new Node('Ch' + i)
      ch.parent = sfxNode
      const src = ch.addComponent(AudioSource)
      src.playOnAwake = false
      this.pool.push(src)
    }
    const flameNode = new Node('FlameLoop')
    flameNode.parent = sfxNode
    this.flameSource = flameNode.addComponent(AudioSource)
    this.flameSource.playOnAwake = false
    this.flameSource.loop = true
  }

  async load() {
    await Promise.all(ALL_SFX.map(name => new Promise<void>(resolve => {
      resources.load('sound/' + name, AudioClip, (_err, clip) => {
        if (clip) this.clips[name] = clip
        resolve()
      })
    })))
    if (this.clips.flame) {
      this.flameSource.clip = this.clips.flame
    }
  }

  play(name: SfxName, pitchScale = 1) {
    if (this.muted || this.volume <= 0.01) return
    const clip = this.clips[name]
    if (!clip) return
    const now = performance.now()
    const minGap = name === 'hit' || name === 'coin' ? 55 : name === 'ui' ? 35 : 80
    if (this.lastPlayed[name] && now - this.lastPlayed[name]! < minGap) return
    this.lastPlayed[name] = now

    const src = this.pool[this.poolIdx]
    this.poolIdx = (this.poolIdx + 1) % this.pool.length
    const gain = Math.min(1, GAINS[name] * this.volume * pitchScale)
    src.playOneShot(clip, gain)
  }

  setFlame(active: boolean) {
    if (this.muted || this.volume <= 0.01 || !active || !this.clips.flame) {
      if (this.flameSource.playing) this.flameSource.stop()
      return
    }
    this.flameSource.volume = Math.min(1, GAINS.flame * this.volume)
    if (!this.flameSource.playing) {
      this.flameSource.play()
    }
  }

  stopAll() {
    for (const s of this.pool) s.stop()
    if (this.flameSource.playing) this.flameSource.stop()
  }
}
