import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { makerRoot } from './maker-project.mjs'

const source = join(makerRoot, 'assets/Textures/UI')
const hudOut = fileURLToPath(new URL('../assets/resources/hud/', import.meta.url))
const uiOut = fileURLToPath(new URL('../static-ui/', import.meta.url))
await mkdir(hudOut, { recursive: true })
await mkdir(uiOut, { recursive: true })
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...args])

// 1. Export all 21 full-quality UI assets into static-ui/ for HTML5 DOM + Canvas2D UI.
ffmpeg('-i', join(source, 'home_barn.png'), '-vf', 'scale=1600:900:flags=lanczos', '-q:v', '3', join(uiOut, 'home_barn.jpg'))
ffmpeg('-i', join(source, 'scene_farm.png'), '-vf', 'scale=800:450:flags=lanczos', '-q:v', '3', join(uiOut, 'scene_farm.jpg'))
ffmpeg('-i', join(source, 'scene_monster.png'), '-vf', 'scale=800:450:flags=lanczos', '-q:v', '3', join(uiOut, 'scene_monster.jpg'))

const pngIcons = [
  'icon_blowtorch', 'icon_bomb', 'icon_coin', 'icon_crate', 'icon_flamethrower',
  'icon_hand', 'icon_incinerator', 'icon_lighter', 'icon_match', 'icon_mech_mouse',
  'ui_dash', 'ui_grab', 'ui_jump', 'ui_look', 'ui_loop', 'ui_menu', 'ui_pause', 'ui_shop',
]
for (const name of pngIcons) {
  ffmpeg('-i', join(source, name + '.png'), '-vf', 'scale=128:128:flags=lanczos,format=rgba', '-frames:v', '1', join(uiOut, name + '.png'))
}

// 2. Keep legacy 4x3 sprite sheet & home.jpg in assets/resources/hud/ intact.
const legacyIcons = [
  'icon_hand', 'icon_match', 'icon_lighter', 'icon_blowtorch', 'icon_flamethrower',
  'icon_incinerator', 'icon_coin', 'ui_shop', 'ui_menu', 'ui_jump', 'ui_grab', 'ui_look',
]
const inputs = legacyIcons.flatMap(name => ['-i', join(source, name + '.png')])
const filters = legacyIcons.map((_, i) => `[${i}:v]scale=48:48:flags=lanczos,format=rgba[v${i}]`)
const cells = legacyIcons.map((_, i) => `${(i % 4) * 48}_${Math.floor(i / 4) * 48}`).join('|')
filters.push(legacyIcons.map((_, i) => `[v${i}]`).join('') + `xstack=inputs=12:layout=${cells}`)
ffmpeg(...inputs, '-filter_complex', filters.join(';'), '-frames:v', '1', join(hudOut, 'icons.png'))

const blend = "blend=all_expr='A*(0.09+0.80*X/W)+B*(0.91-0.80*X/W)'"
ffmpeg('-i', join(source, 'home_barn.png'), '-f', 'lavfi', '-i', 'color=0x180f08:s=864x486',
  '-filter_complex', '[0:v]scale=864:486:flags=lanczos,format=yuvj420p[photo];[1:v]format=yuvj420p[base];[photo][base]' + blend,
  '-frames:v', '1', '-q:v', '8', join(hudOut, 'home.jpg'))

console.log(`Synced ${pngIcons.length + 3} UI textures -> static-ui/`)
