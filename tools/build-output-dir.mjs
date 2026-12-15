import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

/**
 * 仅允许安全的单级直接子目录名：
 * - 首字符必须为 ASCII 字母或数字（直接拒绝 `.`、`..`、`.` 开头隐藏名）
 * - 结尾必须为字母、数字、下划线或连字符（拒绝 Windows 末尾自动裁剪的点号如 `foo.`）
 * - 不允许连续点号 `..`、路径分隔符 `/` `\`、冒号 `:` 或空白字符
 */
export const SAFE_BUILD_OUTPUT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9_-]+)*$/
const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** 校验单级构建输出目录名，不合法直接抛错（不做任何文件操作）。 */
export function assertSafeBuildOutputName(rawName, label = 'BUILD_OUTPUT_NAME') {
  if (typeof rawName !== 'string') {
    throw new Error(`${label} 必须为字符串`)
  }
  const name = rawName.trim()
  if (!name || name === '.' || name === '..' || !SAFE_BUILD_OUTPUT_NAME_RE.test(name)) {
    throw new Error(`${label} 仅允许安全的单级子目录名（禁止 .、..、前导/尾随点号及路径分隔符）: ${JSON.stringify(rawName)}`)
  }
  if (WINDOWS_RESERVED_NAME_RE.test(name)) {
    throw new Error(`${label} 禁止使用 Windows 保留设备名: ${JSON.stringify(rawName)}`)
  }
  return name
}

/**
 * 确认 candidateDir 规范化后严格位于 parentDir 之内（不等于 parentDir 本身，不逃逸上级或跨盘符）。
 * directChild=true 时额外要求必须是单级直接子目录。
 */
export function assertStrictChildPath(parentDir, candidateDir, { directChild = true, label = '输出路径' } = {}) {
  const base = resolve(parentDir)
  const target = resolve(candidateDir)
  const rel = relative(base, target)
  if (!rel || rel === '.' || rel === '..' || isAbsolute(rel)) {
    throw new Error(`${label} 必须严格位于 ${base} 之内，实际解析为: ${target}`)
  }
  if (rel.startsWith('..' + sep) || rel.startsWith('../') || rel.startsWith('..\\')) {
    throw new Error(`${label} 越界逃逸出 ${base}，实际解析为: ${target}`)
  }
  if (directChild && (rel.includes('/') || rel.includes('\\') || dirname(target) !== base)) {
    throw new Error(`${label} 必须为 ${base} 下的单级直接子目录，实际解析为: ${target}`)
  }
  return target
}

/**
 * 在任何文件读写/删除前解析并校验构建输出目录及配置路径。
 * 若 rawOutputOverride 非空，会严格校验并拒绝所有非法/越界名称。
 */
export function resolveBuildPaths({ root, platform, rawOutputOverride = '', multiTarget = false }) {
  const safePlatform = assertSafeBuildOutputName(platform, 'platform')
  const trimmedOverride = typeof rawOutputOverride === 'string' ? rawOutputOverride.trim() : ''
  if (trimmedOverride) {
    assertSafeBuildOutputName(trimmedOverride, 'BUILD_OUTPUT_NAME')
    if (multiTarget) {
      throw new Error('多平台同时构建时不支持指定 BUILD_OUTPUT_NAME，避免不同平台覆盖同一目录')
    }
  }
  const outputName = trimmedOverride || safePlatform
  const buildRoot = resolve(root, 'build')
  const outDir = assertStrictChildPath(buildRoot, resolve(buildRoot, outputName), {
    directChild: true,
    label: '构建输出目录',
  })
  const subpackagesDir = assertStrictChildPath(outDir, resolve(outDir, 'subpackages'), {
    directChild: true,
    label: '分包清理目录',
  })
  const configDir = resolve(root, 'local', 'build-config')
  const configPath = assertStrictChildPath(configDir, resolve(configDir, `${outputName}.json`), {
    directChild: true,
    label: '构建配置文件',
  })
  return {
    outputName,
    buildRoot,
    outDir,
    subpackagesDir,
    configDir,
    configPath,
  }
}
