import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// The GitHub monorepo, the per-platform workspace, and the original standalone checkout.
const candidates = ['../../game/', '../../TapTap/原版/game/', '../../大海捞针/game/']
  .map(path => fileURLToPath(new URL(path, import.meta.url)))

export const makerRoot = candidates.find(path => existsSync(join(path, 'scripts/data/barn_collision.lua'))) ?? candidates[0]
