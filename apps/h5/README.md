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
