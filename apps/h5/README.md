# EasyEvents H5 观众选座端 (`@ep/h5`)

基于 **Vue 3 + TypeScript（严格模式）+ Vite + Vant 4 + Pinia + Vue Router 4** 构建的独立移动端观众选座应用，底层通过 `@itagan/venue-engine` 与 `@itagan/venue-engine/viewer` 复用共享座位图渲染与触摸手势能力。

详细架构与接口约定见 [H5 技术架构与开发交接](../../docs/h5-handoff.md)。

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
