# minidom：让 DomUi 跑在没有 DOM 的小游戏里

抖音 / 微信小游戏只有一块 WebGL 画布，没有 HTML/CSS。`assets/scripts/minidom/` 是一个只覆盖 DomUi 用到的那部分
DOM + CSS 的小型渲染器：DomUi 照常 `createElement` / `innerHTML` / `style` / `addEventListener`，minidom 负责排版、
画到一块 2D canvas 上，再由 Cocos 当贴图叠在 3D 画面上。**界面代码只有一份，233 / 虎扑 / 抖音共用。**

## 什么时候启用

`assets/scripts/ui/dom-env.ts`：

| 环境 | document / window |
|---|---|
| 浏览器（233、虎扑 H5） | 真实 DOM，行为与以前完全一样 |
| 抖音 / 微信小游戏 | minidom |
| 浏览器加 `?minidom=1` | minidom（用于对比测试） |

DomUi.ts 顶部用 `const document = uiDocument` / `const window = uiWindow` 取这两个对象；TouchPadCanvas / SkillTreeCanvas
的 canvas 用 `createUiCanvas()` 创建（小游戏里自带事件表，能收到 minidom 派发的指针事件）。

## 结构

| 文件 | 作用 |
|---|---|
| `minidom/css.ts` | 样式表解析、选择器、长度（px/%/em/vw/vh/calc/min/max）、渐变、阴影 |
| `minidom/dom.ts` | 虚拟节点、内联样式（`el.style.x`、`cssText`、`setProperty`）、`innerHTML` 解析、`querySelector`、事件冒泡 |
| `minidom/style.ts` | 层叠（优先级、`!important`、继承、`var()`、`env(safe-area-inset-*)`、简写展开） |
| `minidom/layout.ts` | 块级流、行内换行（中文逐字断行、省略号、`-webkit-line-clamp`）、flex（含 wrap / grow / shrink / auto margin）、grid（`repeat()`、`auto-fill`、`minmax`）、绝对 / 固定定位、`translate` |
| `minidom/paint.ts` | 背景色 / 线性和径向渐变 / 背景图、圆角、边框、外阴影与内阴影、文字阴影、图片 `object-fit`、滑块、滚动条；同时生成命中列表 |
| `minidom/runtime.ts` | 布局 / 绘制调度、点击、拖动滚动（含惯性）、滑块拖动、把指针事件转给宿主 canvas（技能树）、`getComputedStyle` |
| `ui/MiniDomLayer.ts` | Cocos 侧：UI 摄像机 + 两层精灵（触控面板 canvas、UI canvas），每帧有变化才上传贴图 |

已知不支持：`:hover` / `:active` 等交互伪类（不影响触屏）、CSS 动画 / 过渡、`grid-column` 跨列、小游戏里的 `filter`
（灰度用降低透明度代替）。

## 验收

```bash
PORT=8899 node tools/dev-preview-mock.mjs &                 # 233 预览服务
npm run build -- web-mobile
node tools/browser/minidom-shots.mjs <输出目录>              # 同一套按钮序列，真 DOM 与 minidom 各截一组图
MODES=mini EXTRA='&platform=douyin' SPLASH=4200 node tools/browser/minidom-shots.mjs <目录> 00-start 01-home   # 抖音版文案
MOCK_TT=1 MODES=mini EXTRA='&platform=douyin' node tools/browser/minidom-shots.mjs <目录>                      # 侧边栏礼包
```

2026-12-07 对比结果：首页、设置、玩法、选关两页、成绩、称号墙、游戏进度、局内 HUD、暂停、商店（技能树）与真 DOM 基本一致。
