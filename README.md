# 大海捞针：清草计划（233 乐园 H5 移植版）

基于 Cocos Creator `3.8.8` 构建的 233 乐园 H5 专属移植工程（免开发者认证创作者通道 `packageType = 1024`）。

## 已实装内容

- **三种独立存档模式**：新手教程（`barn_test`）、经典仓库（`barn_main` 十亿根干草）、爆爽模式（`barn_boom` 火柴开局 + 补给解锁）。
- **六阶主工具与草堆补给箱**：徒手 → 火柴 → 打火机 → 喷灯 → 火焰喷射器 → 焚烧器；草堆与二层走廊埋藏补给木箱，击碎可获金币及 30 秒限时强化（烈焰狂热、双倍金币、疾风冲刺二段跳）。
- **233 H5 激励视频广告（`window.MetaH5Ad`）**：
  - `coin-support`：工具商店按清草进度阶梯领取 `10 / 20 / 50 / 100 / 200` 金币支援
  - `boom-supply`：爆爽模式三步依次解锁火焰喷射器、全程双倍金币、终极焚烧器套装
  - `boom-firepower`：爆爽模式满配后激活 30 秒狂暴火力（120 秒冷却）
  - `needle-radar`：激活 45 秒寻针方位信标（3D 光柱 + 距离方向提示）
  - 严格仅在 `code === 0 && adType === 1 && data.status === 4` 时原子落盘发奖，维护 32 位 `requestId` 幂等记录。
- **233 平台适配**：横屏安全区退让（左右 ≥47 CSS px、底部 ≥21 CSS px）、`viewport-fit=cover`、Android Chrome/WebView 80 与 iOS Safari 15 兼容转译。

## 本地验证与构建

```bash
npm run check
npm test
npm run build -- web-mobile
./.233-agent/233 bundle-pack build/web-mobile build/233/game-20261129-203800.zip
./.233-agent/233 bundle-check build/233/game-20261129-203800.zip
./.233-agent/233 preview build/233/game-20261129-203800.zip --orientation landscape
```

## 上传创建新游戏（需 `*.mgsapi.online` 直连）

```bash
./.233-agent/233 auth
./.233-agent/233 upload-build build/233/game-20261129-203800.zip --compatibility-reviewed
./.233-agent/233 game/create
```
