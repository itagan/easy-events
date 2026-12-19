# 技术架构与代码导航

[开发手册](README.md) · [交互](interactions.md) · [数据流](flows.md)

[独立 SDK、数据契约和验证](sdk.md)

## 依赖方向

PC、H5 和服务端按需引用应用层的 [演出规则](../apps/scenarios/performance.ts)。[会务适配](../apps/scenarios/meeting.ts)、[模板](../apps/scenarios/templates.ts)与[示例图](../apps/scenarios/fixtures.ts)各有独立入口。共享包只能向下依赖通用能力。SDK 构建会拒绝引入应用源码，离线安装测试检查实际导出和声明。

## 运行边界

npm workspaces 管理依赖。PC 使用 Vue 3.5 单文件组件、script setup、TypeScript、Vite 和 Element Plus。页面切换由组件状态驱动。独立设计稿在 [design](../design/README.md)，[H5](../apps/h5/README.md) 负责观众选座。PC 保留运营试选。仓库名 easy-events，现有包导入名仍为 `@ep/*`。

[PC 根组件](../apps/pc/src/Root.vue) 通过 ElConfigProvider 设置简体中文。图库、价位区和快捷键使用 ElDialog，曲线座距与智能填充使用 ElInputNumber 和 ElSwitch。[选色器](../apps/pc/src/EditorColor.vue) 统一预设颜色，确认后写入一次编辑历史。组件及样式按需导入，主题变量集中在 [style.css](../apps/pc/src/style.css)。保留画布控制点和具有实时预览、撤销语义的专用输入。共享包、Vue 2.7 SDK 和 H5 不依赖 Element Plus。

```mermaid
flowchart TB
  PC["App.vue 编辑器"] --> Adapter["editor.ts / scene.ts"]
  PC --> Studio["TicketStudio.vue"]
  Studio --> PC2["App.vue snapshot 本场副本"]
  Studio --> Sales["Control"]
  Studio --> Buyer["Buyer"]
  Buyer --> Viewer["独立 Pixi Viewer"]
  Buyer --> Rules
  Viewer --> Layer["共享绘制层"]
  Renderer --> Layer
  Adapter --> Core["@ep/venue-core"]
  Adapter --> Renderer["@ep/venue-renderer"]
  Sales --> Renderer
  Sales --> Core
  Sales --> Rules["sales.ts / stock.ts / useStock.ts"]
  Adapter --> API["DataApi"]
  Studio --> API
  Rules --> StockApi["StockApi"]
  API --> Mock["data/mock"]
  StockApi --> Mock
  API --> HTTP["data/http"]
  StockApi --> HTTP
  HTTP --> Server["OpenAPI v0.1"]
  Mock --> Storage[(localStorage)]
  SDK["Vue 2.7 → VenueEditor"] --> Renderer
  SDK --> Core
  Renderer --> Core
  Renderer --> Model["@ep/venue-model"]
  Core --> Model
  Core --> Layout["@ep/venue-layout"]
  Model --> Layout
  Layout --> Geometry["@ep/venue-geometry"]
  Buyer --> Document["VenueDocument"]
  Document --> Viewer
  Viewer --> Geometry
  Viewer --> Gestures["@ep/venue-interaction 手势"]
  Renderer --> Gestures
  Core --> Tools["@ep/venue-interaction/editor"]
  Tools --> Layout
  Gestures --> Geometry
  Rules --> Model
```

箭头表示调用或使用。业务层依赖共享包，内核不引用 Vue、票价、DOM 存储或 HTTP 客户端。当前票务逻辑留在 PC，尚无独立 ticket-core 或服务端。

## 从用户操作追到代码

|修改目标|首个入口|继续阅读|
|---|---|---|
|页面工具、快捷键、面板字段|[App.vue](../apps/pc/src/App.vue) 的 key、模板与编辑会话|[editor.ts](../apps/pc/src/editor.ts) 的 editor、open、save 负责 Vue 状态与图库|
|命中、拖框、控制点、取消|[editor.ts](../packages/venue-interaction/src/editor.ts) 的 hit、down、move、end、cancel|[renderer/index.ts](../packages/venue-renderer/src/index.ts) 注入 InteractionPort，负责视口坐标、输入和相机|
|刷区和撤销|[core/editor.ts](../packages/venue-core/src/editor.ts) 的 paint、assignBlock、edit、commit、history|[state.ts](../packages/venue-core/src/state.ts) 与 Vue 适配提供不同状态实现|
|排数、座号、世界坐标|[Layout](../packages/venue-layout/src/base.ts) 的 rowCount、seats、geometry 和 [Geometry](../packages/venue-geometry/src/index.ts) 的 world|[ellipse.ts](../packages/venue-geometry/src/ellipse.ts) 算弧长与法线，[numbering.ts](../packages/venue-layout/src/numbering.ts) 处理批量排号|
|看台生成与拼接|[RingBuilder.vue](../apps/pc/src/RingBuilder.vue) → [stadium.ts](../packages/venue-layout/src/stadium.ts)|[stands.ts](../packages/venue-layout/src/stands.ts) 环形与扇区，[join.ts](../packages/venue-layout/src/join.ts) 接缝|
|绘制、镜头、重绘时机|[scene.ts](../apps/pc/src/scene.ts) 的 useScene → createScene|[render.ts](../packages/venue-renderer/src/render.ts) 绘制图元，[PrintMap.vue](../apps/pc/src/tickets/PrintMap.vue) 另用模型生成打印 SVG|
|场次副本与配置落盘|[TicketStudio.vue](../apps/pc/src/tickets/TicketStudio.vue) 的 records、applyMap、save|[数据访问层](data-access.md) 的 getWorkspace、saveWorkspace 统一管理图与场次|
|点击选座、推荐、核价|[Buyer.vue](../apps/pc/src/tickets/Buyer.vue) 的 pick、suggest、changeTicket、checkout、submit|[sales.ts](../apps/pc/src/tickets/sales.ts) 的 inventory、priceOptions、recommend、totalCents、payable|
|预留、冲突、订单与换座|[Control.vue](../apps/pc/src/tickets/Control.vue) 的 update、[Orders.vue](../apps/pc/src/tickets/Orders.vue) 的 move|[useStock.ts](../apps/pc/src/tickets/useStock.ts) 做存储协调，[stock.ts](../apps/pc/src/tickets/stock.ts) 提供校验与业务规则，[交易适配器](../apps/pc/src/data/mock/stock.ts) 负责读写|

## 三种宿主

- 主编辑器通过 Vue 的 ref、computed 注入 StateFactory。useScene 在挂载后初始化 PixiJS 与内置轻量 `CameraContainer`，监听图形、选择、坐标和色值触发重绘，卸载时销毁场景。编辑器负责自己的销毁。
- 试选和售控各自创建编辑器和场景。试选采用平移工具，按下至抬起位移超过 4 像素取消点击。售控通过 toggleSeats 改为单击累选。paintStock 在私有模型上临时覆盖色带，严禁把这份展示图作为场次图保存。
- 外部系统通过 [VenueEditor](../packages/venue-renderer/src/sdk.ts) 挂载并等待 ready。订阅 change、selectionChange、areaChange、toolChange，用 exportPlan 取快照，切图用 load，离开前 destroy。SDK 提供编辑能力，票务、登录与持久化由宿主接管。

## 修改时容易遗漏的地方

1. 改变座位局部几何时，检查 shapeFor 的 WeakMap 缓存键。新增仅影响外观的字段还应检查 scene.ts 的监听列表。只更改平移和旋转无需重新推导所有局部座位。
2. 参数拖动希望只撤销一步时，开始前取 snapshot，结束后 commit。取消要恢复起点。不要在每个 pointermove 发起保存或写入历史。
3. 新增持久字段时补齐工厂默认值和旧图缺省逻辑。旧的 JSON 从存储直接解析，TypeScript 声明不会自动迁移它。新增算法要同时跑内核、PC 和 SDK 测试。
4. 联调时按[数据访问层](data-access.md)切换 HTTP 模式，main.ts 统一注入 DataApi。状态由页面持有，异步请求及 DTO 转换放在适配层，不能把请求逻辑加进渲染回调。详见[接入顺序](api/README.md#接入顺序)。
