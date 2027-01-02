# EasyEvents H5 观众选座端 (`@ep/h5`)

基于 **Vue 3 + TypeScript（严格模式）+ Vite + Vant 4 + Pinia + Vue Router 4** 构建的独立移动端观众选座应用，底层通过 `@itagan/venue-engine` 与 `@itagan/venue-engine/viewer` 复用共享座位图渲染与触摸手势能力。

详细架构与接口约定见 [H5 技术架构与开发交接](../../docs/h5-handoff.md)。

## 画布座号和缩放性能

自 `@itagan/venue-engine@0.39.0-rc.1` 起，H5 默认启用 `lod: { deferDetailDuringTransition: true, seatLabelPolicy: "settle", detailLabelMinScale: 1.65 }`（移除了原有的 `Number.MAX_VALUE` 临时方案）：动画和连续手势期间保持概览与隐藏普通座号以确保流畅缩放，停稳后自然恢复数字显示，并保留排号、无障碍与陪同标识及选中顺序。

可通过 `VITE_H5_SEAT_NUMBERS` 环境变量按部署需要切换策略：
- 默认 / `settle`：过渡期暂缓，停稳后显示纯数字座号（推荐）
- `auto`：沿用 SDK 默认显示策略
- `never`（兼容 `off`）：始终隐藏普通座号（低端真机兜底开关）

例如在仓库根执行 `VITE_H5_SEAT_NUMBERS=never npm run build:h5` 可构建隐藏普通座号版本。

从 `apps/h5` 运行 `node tests/bench-zoom.mjs`，在 Chrome 390×844、DPR 2 下交替测试 `settle`、`auto`、`never` 三种配置各 5 次。脚本用 demo-a 连续两次触摸放大，检查选中数量和金额，审计未选普通席数字像素对比度及缩小再放大恢复，记录动画期与动画后帧间隔。结果用于同机对照，不能代表手机实测。

## 多场景座位风格皮肤

PC 端共用同一套座位搭建器，不同演出形态的座位视觉风格全部由 **H5 应用层**（[seatSkins.ts](src/map/seatSkins.ts) 与 [SeatSkinIcon.vue](src/components/SeatSkinIcon/SeatSkinIcon.vue)）按场次 `sceneMode` 决定，并通过 SDK `ViewerTheme.seat.shape` 与 `ViewerRenderHooks` 注入，**零 SDK 业务硬编码**。

| 皮肤 ID | 对应默认 `sceneMode` | 视觉形态与选中态 | 渲染路径 / 规模策略 |
| --- | --- | --- | --- |
| `solid` | `general` / `auto`（及超大演唱会） | 实心圆角矩形 | SDK 原生快路径 |
| `circle` | `theater`（话剧 / 剧场） | 纯圆形，选中态同半径翠绿实心圆 + 白色对勾 | 未选中走 SDK 原生圆形快路径；选中仅覆盖 `drawSelection` 消除默认外扩描边 |
| `hollow` | `cinema`（电影院） | 白底彩边真圆角正方形（未选内缩半线宽与选中同尺寸），选中态翠绿实心 + 白色对勾 | 应用层 `renderHooks`（旋转态四角圆弧采样，避免斜切八边形） |
| `armchair` | `concert`（演唱会） | 大麦风扶手靠背沙发椅，已售/弱化灰态为白底浅灰细描边，选中态深棕 + 白色对勾 | 席位数 `≤ 15,000` 默认启用；超过阈值自动回退 `solid` 快路径 |

顶部价位筛选 chips、底部已选座位 chips 和图例均随当前 `seatSkin` 自动同步图标形状与状态文案。

### 预览示例与 URL 覆盖

- **话剧（`circle`）**：`http://127.0.0.1:5181/#/shows/demo-a/seats`（「小剧院」，`sceneMode: "theater"`）
- **演唱会（`armchair`）**：`http://127.0.0.1:5181/#/shows/demo-b/seats`（「体育场」，`sceneMode: "concert"`）
- **电影院（`hollow`）**：切换到「IMAX影院」演示（`sceneMode: "cinema"`）
- **手动覆盖任意场次**：在 URL 后附加 `?skin=solid`、`?skin=circle`、`?skin=hollow` 或 `?skin=armchair`（优先级最高，便于验收对比）

## 本地启动与预览

在仓库根目录执行：

```sh
npm run dev:h5
```

打开内置浏览器或移动端调试工具访问：
- **小剧院（直接选座模式）**：`http://127.0.0.1:5181/#/shows/demo-a/seats`
- **大型体育场（先看台后选座模式）**：`http://127.0.0.1:5181/#/shows/demo-b/seats`
- **WebGL 降级列表模式演示**：`http://127.0.0.1:5181/#/shows/demo-a/seats?mockFailWebgl=1`

## 环境变量

- `VITE_DATA_SOURCE`：`mock`（默认）或 `http`
- `VITE_API_BASE_URL`：HTTP 适配器基址，默认 `/api/v1`

## 验证命令

```sh
npm run build:h5   # 构建共享 SDK、生成 OpenAPI 类型并执行 vue-tsc + vite build
npm run test:h5    # 运行领域规则/Mock 交易单测与 Playwright 移动端回归 (360/390/430px)
npm run test:e2e:mobile -w @ep/h5   # 跑 Android Chrome (Pixel 7) 与 iOS WebKit (iPhone 15 / SE) 设备矩阵（含触摸、DPR 与双指缩放）
```

运行设备矩阵前如未安装 Playwright WebKit，请先在 `apps/h5` 执行 `npx playwright install webkit`；可用 `E2E_PROFILES=ios-iphone-15` 筛选单个机型。脚本截图输出在本地 `apps/h5/test-results/`（不入库）。

> 提示：Playwright WebKit 可近似验证 Safari 布局与触摸，但仍不能替代真机/iOS 模拟器上的 `safe-area-inset-bottom`、地址栏伸缩及真实 WebGL 显存限制。
