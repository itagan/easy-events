# EasyEvents H5 观众选座端 (`@ep/h5`)

基于 **Vue 3 + TypeScript（严格模式）+ Vite + Vant 4 + Pinia + Vue Router 4** 构建的独立移动端观众选座应用，底层通过 `@itagan/venue-engine` 与 `@itagan/venue-engine/viewer` 复用共享座位图渲染与触摸手势能力。

详细架构与接口约定见 [H5 技术架构与开发交接](../../docs/h5-handoff.md)。

## 画布座号和缩放性能

H5 默认隐藏普通座位上的数字，避免第二级点击放大时集中创建文字。排号、无障碍与陪同标识、选中顺序保留。可在已选明细、列表和票种面板核对具体排座。

需要逐座数字时，在仓库根执行 `VITE_H5_SEAT_NUMBERS=auto npm run build:h5`，或在 `apps/h5/.env.local` 设置 `VITE_H5_SEAT_NUMBERS=auto` 后重启开发服务。此时沿用 SDK 的细节阈值。删除该变量或设为 `off` 后重新构建即可恢复默认。配置只作用于 H5 观众选座画布。

从 `apps/h5` 运行 `node tests/bench-zoom.mjs`，在 Chrome 390×844、DPR 2 下交替测试两种配置各 5 次。脚本用 demo-a 连续两次触摸放大，检查选中数量和金额，记录数字绘制调用及帧间隔。结果用于同机对照，不能代表手机实测。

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
```
