// 抖音版（TAPTAP_RULES）测试的公共加载器：先打开开关，再用 esbuild 打包 TS 源码并加载。
// 用法：const mod = await loadTapTap(['./assets/scripts/game/session.ts', ...])
import { build } from 'esbuild'

export async function loadTapTap(entries, { rules = true } = {}) {
  globalThis.__TAPTAP_RULES__ = rules
  const bundle = await build({
    stdin: {
      contents: entries.map(p => `export * from ${JSON.stringify(p)}`).join('\n'),
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
  })
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
}

export const mkInput = (patch = {}) => ({
  moveX: 0, moveZ: 0, sprint: false,
  jump: false, jumpHeld: false,
  fireHeld: false, firePressed: false,
  interactPressed: false, interactHeld: false,
  cannonPressed: false, plasmaPressed: false,
  pickRadius: 0.2,
  ...patch,
})
