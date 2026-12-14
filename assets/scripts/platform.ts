// 平台差异：玩法各端一致，这里只放商业化与合规文案的差别。
// - 233 / 虎扑（H5）：激励视频 + 内购（虎扑另由转换脚本处理）。
// - 抖音小游戏：个人主体不能开虚拟支付 → 关闭内购，只保留激励视频；开始画面需显示《健康游戏忠告》与软著登记号。
// 浏览器里可用 ?platform=douyin 预览抖音版文案。

const g = globalThis as any

function detectDouyin(): boolean {
  if (typeof g.tt !== 'undefined' && typeof g.tt.getSystemInfoSync === 'function') return true
  try {
    return new URLSearchParams(g.location?.search || '').get('platform') === 'douyin'
  } catch {
    return false
  }
}

export const IS_DOUYIN = detectDouyin()

/**
 * 玩法、数值与广告奖励是否按 TapTap 版（Maker 工程，Lua）的规则。
 * 抖音版打开；233 / 虎扑暂时保持原 233 规则，决定三端统一后把这里改成 true 即可。
 * 差异清单见 大海捞针/抖音/TapTap对齐-差异清单.md。测试里可在加载前设 globalThis.__TAPTAP_RULES__ = true。
 */
export const TAPTAP_RULES = IS_DOUYIN || g.__TAPTAP_RULES__ === true

/** 是否开放内购（免广告卡 / 蓝焰皮肤）。 */
export const IAP_ENABLED = !IS_DOUYIN

/** 首页标题上方的小字。 */
export const HOME_EYEBROW = IS_DOUYIN
  ? '<span style="font-size:15px;letter-spacing:8px;color:#f6d696;">清草计划</span>'
  : 'H A Y S T A C K &nbsp; S I M U L A T O R'

/** 激励视频不可用时的提示。 */
export const AD_UNAVAILABLE_TIP = IS_DOUYIN
  ? '激励视频暂时无法播放，直接点击「返回游戏」即可继续游玩。'
  : '提示：当前网页环境未检测到 233 乐园激励视频服务，直接点击「返回游戏」即可正常游玩。'

export const AD_UNAVAILABLE_REWARD_TIP = IS_DOUYIN
  ? '激励视频暂时无法播放；当前可直接清草收集金币。'
  : '需在 233 乐园 App 内观看激励视频领取奖励；当前可直接清草收集金币。'

/** 《健康游戏忠告》全文（抖音开始画面必须完整展示）。 */
export const HEALTH_NOTICE_TITLE = '健康游戏忠告'
export const HEALTH_NOTICE_TEXT = '抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。'

/** 开始画面显示的著作权信息（与抖音后台填写的登记号一致）。 */
export const COPYRIGHT_LINE = '软件著作权登记号：2026SA0241348'
export const AGE_TIP = '适龄提示：8+'

/** 开始画面（加载页）至少停留多久，保证健康游戏忠告能被看到。 */
export const MIN_SPLASH_MS = IS_DOUYIN ? 3000 : 0

export const SHOW_START_NOTICE = IS_DOUYIN

/**
 * 抖音激励视频广告位 ID（流量主开通后在「流量主 → 广告管理」创建激励视频广告位，把 ID 填在这里）。
 * 为空时游戏按“广告暂不可用”处理，所有看视频入口会显示提示并可直接继续游玩。
 */
export const DOUYIN_REWARDED_AD_UNIT_ID = '1b8m9qnh9e35ida5dg'
