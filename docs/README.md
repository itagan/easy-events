# EasyEvents 开发手册

[开发规范](development.md) · [Agent 协作要求](../AGENTS.md) · 合并前运行 `npm run verify`。

适用范围为仓库中的 PC 编辑器、本机票务模拟和 Vue 2.7 接入示例。PC 默认使用 Mock，可切换到 [HTTP 适配器](../apps/pc/src/data/http/index.ts)。文中“现状”可在源码或本机复现，“提案”供前后端评审。

|现在要做什么|从这里开始|对应代码|
|---|---|---|
|M0–M6 实现核对|[阶段证据和剩余工作](venue-milestones.md)|[五类样本基线](venue-baseline.md)|
|H5 观众选座端开发交接|[技术架构、SDK 示例与验收任务](h5-handoff.md)|[H5 应用目录](../apps/h5/README.md)|
|H5 无 SSE 部署|[前端定时轮询方案](h5-inventory-polling.md)|[库存同步](../apps/h5/src/pages/Seats/useInventorySync.ts)|
|PC 设计产出到 H5 选座全链路 & 第三方接入|[表设计、业务扩展与未来字段演进](pc-to-h5-integration-guide.md)|[schema.sql](../apps/server/schema.sql) · `@ep/venue-sdk`|
|第一次运行、定位页面|[架构与代码导航](architecture.md)|[PC 入口](../apps/pc/src/main.ts)|
|确认已经支持哪些操作、怎样验收|[功能与交互](interactions.md)|[编辑器](../apps/pc/src/App.vue) · [票务](../apps/pc/src/tickets/TicketStudio/TicketStudio.vue)|
|理解排座、三维参数、定价和库存|[数据字典](model.md) · [后端架构与表字段设计](../apps/server/ARCHITECTURE.md)|`Plan` · [Show](../apps/pc/src/tickets/sales.ts) · [Stock](../apps/pc/src/tickets/stock.ts)|
|修改模拟接口、接入后端|[PC 数据访问层](data-access.md)|[接口类型](../apps/pc/src/data/types.ts) · [Mock](../apps/pc/src/data/mock/index.ts)|
|排查保存、抢座、换座问题|[数据流和状态](flows.md)|[库存读写](../apps/pc/src/tickets/useStock.ts)|
|高并发抢票、SSE 实时刷新与冲突提示|[技术方案](high-concurrency-ticketing.md)|[SSE 推送](../apps/server/src/routes/events.ts) · [H5 选座](../apps/h5/src/pages/Seats/Seats.vue)|
|讨论后端边界、编写客户端|[接口说明](api/README.md) · [OpenAPI 3.1](api/openapi.yaml)|[可编译转换示例](api/mapping.ts) · [请求响应样例](api/flow.json)|
|排查与参考产品的差异|[Hi.Events 实测](Hi.Events座位票务实测与对齐.md) · [差距与迭代计划](hievents-gap-and-roadmap.md)|[场景回归](../apps/pc/tests/parity.mjs)|
|五类演出场馆回归|[旧图与跨端推荐基线](venue-baseline.md)|[样本](../tests/venue-baseline.mjs)|
|运行独立演示和大场馆测试|[Playground 与交互基准](playground.md)|`示例`|
|独立 SDK 打包与验证|[场景契约与 Viewer](sdk.md)|`npm 入口`|
|升级接入最新 SDK（0.9.0）|[迁移清单与分模块集成指南](sdk-0.9-integration-guide.md)|[package.json](../package.json) · [H5 地图](../apps/h5/src/map/pixi.ts)|
|前端编码与组件组织规范|[目录命名、拆分规则与注释约定](coding-conventions.md)|[AGENTS.md](../AGENTS.md)|
|前端架构与模块说明|[分层结构、Composables 清单与 SDK 接入现状](frontend-architecture.md)|[PC 入口](../apps/pc/src/App.vue) · [H5 选座](../apps/h5/src/pages/Seats/Seats.vue)|
|接入其他管理系统|[Vue 2.7 示例](../examples/vue27/README.md)|`SDK`|

## 新同事第一次运行

在仓库根目录使用 Node 22、npm 10。首次安装后通过 localhost 打开，浏览器需要 WebGL，跨窗口库存依赖 Web Locks。

```sh
npm ci
npm run dev:pc
```

1. 打开 [PC](http://localhost:5180/)，在演示图中选一块座位，在右栏改排数后撤销。确认画布、统计与右栏一起恢复。
2. 进入「关联票务」，在贵宾席勾选学生票，分区价填 0，保存图与票务。在「观众试选」查看全部价格，推荐两座，将其中一张改为学生票并核对合计。
3. 另开一个同源标签页进入同场售控。核单前没有临时锁，核单后该区域出现锁座，返回选座释放。用独立浏览器配置或复制的图演练，模拟售出会持久保存。
4. 从 [数据流](flows.md) 跟到 [接口](api/README.md)，对照 `checkout → createLock`。本地调试不用搭建后端。

## 修改后验证

|命令|覆盖范围|
|---|---|
|`npm run typecheck`|共享包和 PC 的 TS、Vue 模板|
|`npm run test:sdk`|SDK 离线安装、入口隔离、声明与挂载|
|`npm run test:scenarios`|先构建 SDK，再验证会务转换、历史图和两端推荐一致性|
|`npm run test:core`|几何、手势、历史、分区、孤座、库存和售出保护|
|`npm run test:data`|本地适配器、并发版本、回滚、库存命令、访问边界|
|`npm run test:contract`|生成接口类型、编译转换示例、校验结构与真实示例图往返，不向外发请求|
|`npm run test:http`|使用临时本地 HTTP 服务验证接口与异常处理|
|`npm run test:pc`|生产构建与 Chrome 浏览器用例，依赖本机 Chrome，截图在 apps/pc/test-results|
|`npm run test:vue27`|构建 SDK、运行 Vue 2.7 示例并验证挂载和销毁|
|`npm test`|以上核心、数据层、契约、PC、Vue 2.7 测试，类型检查另跑|

修改模型时同步检查序列化、旧数据回读、场次副本、OpenAPI 与转换测试。修改交互时记录触发方式、成功反馈、取消和失败恢复。历史需求和设计稿用于了解背景，判断当前行为以实现和回归为准。
