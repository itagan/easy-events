# `@itagan/venue-engine` 0.12 接入全面排查与迭代计划（完整版）

> **适用仓库**：`easy-events`（基线 `main` @ `a0bbbd1`，0.13 接入分支 `feat/sdk-0.13-integration`）
> **目标 SDK 基线**：`@itagan/venue-engine@0.12.0-alpha.0`（`venue-engine` @ `f67d33e`，含 `0.13` 迭代及最新修复，13 个 ESM 子路径）
> **文档用途**：面向执行 AI 与研发团队的全面排查基线与可执行迭代计划，覆盖 `apps/pc`、`apps/h5`、`apps/server`、`apps/scenarios` 及 `docs/` 全仓范围，并沉淀需回传给 `venue-engine@0.13` 的真实业务诉求。

---

## 1. 全仓 SDK 接入全景盘点

### 1.1 依赖版本与子路径使用分布

- **包版本**：根 `package.json` 及 `apps/pc`、`apps/h5`、`apps/server`、`apps/scenarios` 均已声明 `"@itagan/venue-engine": "0.12.0-alpha.0"`。
- **全仓引用统计（65 个文件）**：

| SDK 子路径 | 全仓引用次数 | 主要使用位置 | 现状评价 |
|---|---:|---|---|
| `@itagan/venue-engine`（根入口） | 59 | PC / H5 / Server / Scenarios | 高频：`Plan`、`VenueDocument`、`toVenueDocument`、`readPlan`、`findStandingOverlaps`、`summarizeVenueEntities` |
| `/layout` | 24 | PC 编辑/票务/打印、Scenarios | 高频：`seats`、`block`、`uid`、`geometry`、`fanMetrics`、`rowCount` |
| `/core` | 20 | PC 编辑器与售控台 | 高频：`createEditor`、`validate`、`clone`、`numberConflict`、`aisleCuts` |
| `/geometry` | 10 | PC 标尺/路径/打印/模板 | 中频：`world`、`local`、`rulerTicks`、`polygonPoints`、`samplePath`（未用 `createMinimapProjection`） |
| `/profiles` | 7 | H5 `map/pixi.ts`、`SeatMap.vue`、`bench.mjs` | 仅 H5 接入 `createSceneViewer`，PC 试选端尚未迁移 |
| `/viewer` | 4 | PC `useBuyerViewer.ts`、Vite alias | PC 试选端仍直连底层 `createPixiViewer` |
| `/scene` | 4 | H5 `map/pixi.ts`、Vite alias | 仅用 `diffMarkers`、`migrateVenueDocument`；未用 `VenueError`、`isVenueError`、`checkClearance` |
| `/editor` | 4 | PC `scene.ts`、`Control.vue` | `createScene` 用于主编辑画布与售控台 |
| `/interaction` | 3 | PC `useEditorShortcuts.ts` | `editorCommand`、`nudgeDelta` |
| `/objects`、`/seating`、`/space` | 各 2（仅 Vite alias） | 无业务源码调用 | 0 业务接入 |
| `/routing`（0.12 新增） | **0** | **连 Vite alias 都未配置** | 尚未接入，且本地联调缺失映射 |

### 1.2 分应用渲染与数据流现状

| 子应用 / 模块 | 数据模型 | 渲染方式 | 主要问题定位 |
|---|---|---|---|
| **PC 座位设计器**（`apps/pc/src/App.vue`、`editor.ts`、`scene.ts`） | `Plan`（`createEditor`） | `@itagan/venue-engine/editor` (`createScene`) + 辅以 SVG 标尺/小地图/排号引导 | `scene.ts` 存在全块属性数组深 watcher；`VenueMinimap.vue` 手写小地图投影未复用 `createMinimapProjection` |
| **PC 售控台**（`apps/pc/src/tickets/Control/Control.vue`、`useStock.ts`） | `Plan`（私有 `createEditor` 副本） | `createScene` + `paintStock` 覆写 `block.overrides` 后全量 `redraw()` | **核心性能债**：每次库存/筛选变化都全量改写所有排块 `overrides` 并整图重绘，未走增量 `patchSeatStates` |
| **PC 购票试选**（`apps/pc/src/tickets/Buyer/useBuyerViewer.ts`） | `Plan` → `toVenueDocument` | 直连 `createPixiViewer`（`/viewer`） | 未与 H5 统一走 `createSceneViewer`（`/profiles`）；手写席位状态 diff 未用 `diffSeatStates` |
| **PC 打印图**（`apps/pc/src/tickets/PrintMap/PrintMap.vue`） | `Plan` | 纯 SVG 矢量分页打印 | 复用 `geometry`/`world`/`polygonPoints`，属合理应用层打印方案，但与 `VenueDocument` 保持双轨 |
| **H5 选座图**（`apps/h5/src/map/pixi.ts`、`SeatMap.vue`） | `Plan` → `toVenueDocument` → `migrateVenueDocument` | `createSceneViewer`（`preset: "performance"`）+ DOM Marker | 手写 `diffStyles` 未用 `diffSeatStates`；硬编码 `4MB/12MB/2MB` 显存预算与压降回调 |
| **H5 看台总览**（`apps/h5/src/components/ZoneOverview/ZoneOverview.vue`） | `VenueDocument` | 手写 SVG 概览图 | 仅过滤 `stage / standing / rows`，会静默丢弃 0.12 `x-*` 自定义实体与 `table`；视角文案靠名称正则硬猜 |
| **Server**（`apps/server/src/routes/plans.ts`、`repo.ts`、`seed.ts`） | `Plan` 入库 + `toVenueDocument` 同步 `venue_places` / `show_places` | 无渲染 | `PUT /plans/:planId` 对同一 `body.plan` 连续调用两次 `toVenueDocument`；未透出 `VenueError` 结构化错误码 |
| **Scenarios**（`apps/scenarios/meeting.ts` 等） | `Plan` / `MeetingScene` | 无渲染 | `meeting.ts` 仍构造 `schemaVersion: 1`、用 `boundary` 伪造房间/要素，且用 `createViewer(doc).destroy()` 做校验 |
| **工程文档**（`docs/sdk.md` 等） | — | — | 仍残留旧包名 `@ep/venue-sdk`、旧命令 `build:venue-sdk` 与 0.9 历史架构描述 |

---

## 2. 全面排查发现清单（按优先级）

### P0 — 构建配置、运行期性能与双端分裂（必须优先修复）

#### P0-1. 本地联调 Vite alias 与压测脚本缺少 0.12 子路径
- **位置**：
  - `apps/pc/vite.config.ts:15-27`：仅列 11 条 alias，**缺失 `@itagan/venue-engine/profiles` 与 `@itagan/venue-engine/routing`**。
  - `apps/h5/vite.config.ts:16-28`：列 12 条 alias，**缺失 `@itagan/venue-engine/routing`**。
  - `apps/h5/tests/bench.mjs:46-54`：仅手写 4 条 alias（`/scene`、`/layout`、`/profiles`、根入口），若压测扩展到 `/routing` 或 `/viewer` 会直接漏配。
- **影响**：开启 `VITE_LOCAL_VENUE_ENGINE=1` 联调时，PC 迁往 `/profiles` 或双端接入 `/routing` 会静默命中 `node_modules` 旧产物或构建报错。

#### P0-2. 服务端 `PUT /plans/:planId` 热路径对同一 `Plan` 重复执行两次 `toVenueDocument`
- **位置**：`apps/server/src/routes/plans.ts:86` 与 `apps/server/src/routes/plans.ts:118`
- **现状**：第 86 行在事务外执行 `checkedDocument(body.plan)` 并丢弃返回值；第 118 行进入事务后又执行了一次 `const planDoc = checkedDocument(body.plan)`。
- **影响**：在 1 万～6 万席的大型体育场保存场景下，`toVenueDocument` 会重复构建整场空间快照，白白增加事务内 CPU 耗时与锁持有时间。

#### P0-3. PC 购票试选端仍直连 `createPixiViewer`，未与 H5 统一走 `createSceneViewer`（`/profiles`）
- **位置**：`apps/pc/src/tickets/Buyer/useBuyerViewer.ts:1,37-45`
- **现状**：H5 端（`apps/h5/src/map/pixi.ts:151-161`）已升级为 `createSceneViewer(normalized, { preset: "performance", ... })`，但 PC 试选端仍直接调用 `createPixiViewer(toVenueDocument(options.plan), ...)`，缺少统一性能预设、显存限额、标记投影与压降策略。

---

### P1 — 重复造轮子、渲染瓶颈与可扩展性隐患（建议本轮集中清理）

#### P1-1. PC 售控台（`Control.vue` + `paintStock`）每次库存/筛选变化都全量改写 `Plan.overrides` 并整图重绘
- **位置**：`apps/pc/src/tickets/Control/Control.vue:35-36,120-137`、`apps/pc/src/tickets/useStock.ts:95-118`
- **现状**：`Control.vue` 为复用 `createEditor(props.plan, { toggleSeats: true })` 的拖拽框选（marquee）交互，在 `watch([stock, band, filter], draw)` 时调用 `paintStock`，遍历当前楼层全部排块与全部座位，克隆并覆写 `b.overrides`，再调用 `scene.redraw()`。
- **影响**：万席场馆下，切换状态筛选芯片（如「可选」「预留」）或每秒库存刷新都会触发整图重绘与大量对象分配。
- **短期/长期方案**：
  - 短期（本项目）：在 `Control.vue` 对 `draw()` 增加状态签名去重与帧合并，避免无实际状态变化的库存轮询触发全量 `redraw()`；同时将 `paintStock` 仅作用于状态确实变化的排块。
  - 长期（回传 `venue-engine@0.13`）：推动 `@itagan/venue-engine/profiles` / `viewer` 增加可选的框选（marquee select）交互能力，使售控台彻底迁移到 `createSceneViewer` + `diffSeatStates` + `patchSeatStates`，摆脱对 `createEditor` 与 `Plan.overrides` 变异的依赖。

#### P1-2. 两处手写席位状态 diff，未复用 SDK 导出的 `diffSeatStates`
- **位置**：
  - `apps/h5/src/map/pixi.ts:44-74`（手写 `diffStyles` 逐字段比对 `colorKey / label / icon / opacity / disabled`）
  - `apps/pc/src/tickets/Buyer/useBuyerViewer.ts:88-107`（手写 `prevSeatStates` vs `nextStates` 双循环生成 `changes`）
- **影响**：一旦 SDK 扩展 `SeatVisualState` 字段，宿主手写比对极易漏检；直接复用 SDK `diffSeatStates` 可删除约 50 行样板代码。

#### P1-3. PC 鸟瞰小地图手写世界坐标投影数学，未复用 `@itagan/venue-engine/geometry` 的 `createMinimapProjection`
- **位置**：`apps/pc/src/components/VenueMinimap/VenueMinimap.vue:32-117`
- **现状**：组件内手算每个 block 的旋转 AABB、联合包围盒 `worldBox`、缩放尺寸 `mapSize` 和指针反算 `pointToWorld`，而 SDK 在 `/geometry` 中已导出通用 `createMinimapProjection`（同系列 `smart-seating-platform` 已复用）。

#### P1-4. PC 编辑器 `scene.ts` 存在全排块二维数组属性 watcher
- **位置**：`apps/pc/src/scene.ts:44-62`
- **现状**：`watch(() => area.value.blocks.map(b => [b.x, b.y, b.rotation, ...]), redraw)` 在每次响应式依赖变动时都会构造完整的二维数组做深度比对，大场馆排块数上百后会产生不必要的数组分配与重复 `redraw()`。

#### P1-5. H5 显存预算与压降回调硬编码，且与 `smart-seating-platform` 逐字重复
- **位置**：`apps/h5/src/map/pixi.ts`（`seatMapCacheBudget = { overviewBytes: 4MB, rowBytes: 12MB, stampBytes: 2MB }` + `onTexturePressure -> trimCaches()`）；同时 `apps/pc/src/scene.ts:15` 单独写死了 `{ overviewBytes: 16MB, rowBytes: 12MB, releaseInactive: true }`。
- **影响**：显存阈值散落在业务仓，且跨项目重复维护；本项目应先收敛为共享常量，并向 `venue-engine@0.13` 提需求将其下沉为 `preset` 默认策略。

#### P1-6. H5 看台总览图（`ZoneOverview.vue`）硬编码实体类型白名单与中文名称视角猜测
- **位置**：`apps/h5/src/components/ZoneOverview/ZoneOverview.vue:105-115,148-153`
- **现状**：
  - `dynamicMap` 仅过滤 `e.kind === "stage" || e.kind === "standing" || e.kind === "rows"`，若场馆使用 0.12 新增的 `x-*` 自定义类型（如 `x-t-stage`、`x-vip-box`、`x-foh`）或圆桌 `table`，总览图会直接静默丢失。
  - `zoneViewHint` 通过匹配名称中是否包含 `"内场"`、`"南看台"`、`"东"`、`"西"` 猜测视角，跨城市/自定义命名场馆容易误判，未结合 `buildPlaceIndex` 已计算的 `stageDistance` 或实体相对舞台的几何方位。

---

### P2 — 0.12 兼容性收口、过期代码与文档债务

#### P2-1. 0.12 `VenueError` 统一后的错误处理未结构化接入
- **背景**：`venue-engine@0.12.0-alpha.0` 已将 `document.ts` 中 3 处 `TypeError` 统一为 `VenueError("INVALID_DOCUMENT", ...)`。
- **涉及位置**：
  - `apps/server/src/routes/plans.ts:27-32`（`checkedDocument` 直接吞掉错误类型仅取 `error.message`）
  - `apps/pc/src/composables/useH5Export.ts:148`（`readPlan` 捕获）
  - `apps/h5/src/data/mock.ts:542`、`apps/h5/src/data/normalize.ts:34`
- **改进方向**：引入 `isVenueError`（`@itagan/venue-engine/scene`），在服务端和前后端导入链路中区分 `INVALID_DOCUMENT` 等结构化错误码，并将 `code` / `context` 记录到日志或友好的校验提示中；同时确认全仓测试无 `instanceof TypeError` 硬编码断言。

#### P2-2. `apps/scenarios/meeting.ts` 残留旧版 `schemaVersion: 1` 构造与 `createViewer(doc).destroy()` 校验写法
- **位置**：`apps/scenarios/meeting.ts:236,261,342`
- **现状**：
  - 第 236 行手拼 `schemaVersion: 1`，第 261 行用 `kind: "boundary"` 模拟房间与要素，设备全映射为 `kind: "stage"`；
  - 第 342 行通过 `createViewer(doc).destroy()` 触发文档校验，应改为调用轻量的 `validateVenueDocument(doc)` / `migrateVenueDocument(doc)`，避免构造无意义的 Viewer 实例。

#### P2-3. `preflight.ts` 与 `h5-bundle.ts` 的前检能力与重复薄封装
- **位置**：
  - `apps/pc/src/tickets/preflight.ts:1-40`：目前仅调用 `findStandingOverlaps` 和 `numberConflict`，尚未接入 0.12 已用空间索引加速（并修复圆形障碍检测）的 `checkClearance`（`@itagan/venue-engine/scene`），无法在发布前提示实体重叠或过道净距不足。
  - `apps/pc/src/tickets/h5-bundle.ts:53-57` 与 `apps/h5/src/data/bundle.ts:34-36`：两处重复封装了 `findStandingOverlaps(plan)`，均每次重新执行 `toVenueDocument(plan)`。

#### P2-4. 仓库 SDK 文档严重滞后于 0.12 现状
- **位置**：
  - `docs/sdk.md`：仍大量使用旧包名 `@ep/venue-sdk`、旧命令 `npm run build:venue-sdk`、旧 7 入口列表，且声称「尚未提供三维渲染器」「当前不发布」。
  - `docs/sdk-0.9-integration-guide.md`、`docs/sdk-roadmap-h5-meeting.md`：停留在 0.9 阶段。
- **影响**：后续 AI 读取 `docs/sdk.md` 极易产生包名、入口与能力幻觉。

#### P2-5. 演出场景可落地的 0.12 新能力评估
1. **`drawEntity` 自定义绘制钩子（`./viewer` / `./profiles`）**：支持演唱会 T 台、延伸台、调音台（FOH）、VIP 卡座、特装区使用 `x-*` 自定义 `kind` + `drawEntity` 渲染，不再全部塞进 `"stage"` 或 `"standing"`。
2. **`@itagan/venue-engine/routing`（室内寻路）**：H5 票夹/订单详情页或选座页可评估接入「检票口 → 目标看台/座位」避障路线计算，并通过 `setRouteOverlays` 绘制入场动线。
3. **`VenueEntity.extension.fields` 嵌套结构支持**：0.12 已支持有界嵌套对象/数组，可将演出看台的视角等级、入口编号、遮挡说明等结构化写入 `extension.fields`，减少 `ZoneOverview.vue` 对名称关键词的脆弱正则猜测。

---

## 3. 本项目分阶段迭代执行清单（AI 可直接执行）

> **执行纪律**：保持 `Plan` 持久化协议与既有 HTTP API 向后兼容；每个 Task 完成后必须跑通对应子应用的类型检查与单元测试，不得跳过。

### Task 1：统一本地 SDK Vite alias 至全部 13 个 0.12 子路径（P0）
- **涉及文件**：
  - 新建 `config/local-sdk-alias.ts`（或 `.mjs`）
  - `apps/pc/vite.config.ts`
  - `apps/h5/vite.config.ts`
  - `apps/h5/tests/bench.mjs`
- **具体改动**：
  1. 核对 `venue-engine/packages/venue-engine/package.json` 的全部 13 个导出（`.`、`./core`、`./editor`、`./viewer`、`./profiles`、`./geometry`、`./objects`、`./layout`、`./interaction`、`./scene`、`./seating`、`./space`、`./routing`）。
  2. 抽取共享 helper 生成 alias 数组，在 `apps/pc/vite.config.ts`、`apps/h5/vite.config.ts` 及 `apps/h5/tests/bench.mjs` 中统一复用。
- **验收标准**：`VITE_LOCAL_VENUE_ENGINE=1` 下 PC、H5 均可正常启动和 `build`，且导入 `@itagan/venue-engine/profiles` 与 `@itagan/venue-engine/routing` 均解析到本地 `dist/`。

### Task 2：修复服务端 `PUT /plans/:planId` 重复 `toVenueDocument` 并透出 `VenueError`（P0 / P2）
- **涉及文件**：
  - `apps/server/src/routes/plans.ts`
  - `apps/server/tests/`（补充或确认现有测试）
- **具体改动**：
  1. 将 `apps/server/src/routes/plans.ts:86` 处 `checkedDocument(body.plan)` 的返回值缓存为 `const planDoc = checkedDocument(body.plan)`，删除第 118 行的重复调用，直接在事务内复用 `planDoc`。
  2. 在 `checkedDocument` 中使用 `isVenueError(error)`（`@itagan/venue-engine/scene`），将 `error.code` 与 `error.context` 透传到 `ApiError` 详情或结构化错误日志中。
- **验收标准**：`apps/server` 单元测试与 `concurrency.mjs` / `group-http.mjs` 全部通过；损坏文档仍返回 `422 VALIDATION_FAILED` 且事务回滚。

### Task 3：清理手写席位状态 diff，统一 PC 试选与 H5 查看器到 `createSceneViewer` + `diffSeatStates`（P0 / P1）
- **涉及文件**：
  - `apps/h5/src/map/pixi.ts`
  - `apps/pc/src/tickets/Buyer/useBuyerViewer.ts`
  - 新增/更新对应单元测试
- **具体改动**：
  1. 在 `apps/h5/src/map/pixi.ts` 中删除手写 `diffStyles`（44–74 行），改用 SDK 导出的 `diffSeatStates` 计算增量补丁传给 `patchSeatStates`。
  2. 在 `apps/pc/src/tickets/Buyer/useBuyerViewer.ts` 中：
     - 将 `createPixiViewer` 升级为 `createSceneViewer`（`@itagan/venue-engine/profiles`，`preset: "performance"`）；
     - 删除手写 `prevSeatStates` 遍历 diff（88–107 行），改用 `diffSeatStates`。
  3. 确认 H5 与 PC 试选的 `cacheBudget` 配置集中声明，不破坏 `apps/h5/tests/bench.mjs` 中的显存预算断言。
- **验收标准**：H5 选座、PC 购票试选（价位筛选、已售/预留/锁座着色、购物车选座高亮）行为完全一致；`apps/h5/tests/bench.mjs` 与 PC/H5 单元测试通过。

### Task 4：优化 PC 售控台重绘与编辑器 watcher / 小地图投影（P1）
- **涉及文件**：
  - `apps/pc/src/tickets/Control/Control.vue`、`apps/pc/src/tickets/useStock.ts`
  - `apps/pc/src/components/VenueMinimap/VenueMinimap.vue`
  - `apps/pc/src/scene.ts`
- **具体改动**：
  1. **`Control.vue` / `useStock.ts`**：对 `draw()` 增加有效状态快照签名比对，库存轮询未导致当前楼层状态变化时跳过 `paintStock` 与 `scene.redraw()`；核实 `paintStock` 仅修改状态有变化的排块 `overrides`。
  2. **`VenueMinimap.vue`**：评估并用 `@itagan/venue-engine/geometry` 的 `createMinimapProjection` 替换手写的 `worldBox` / `mapSize` / `pointToWorld` 坐标换算（保留现有 SVG 交互和样式）。
  3. **`scene.ts`**：评估将第 44–62 行的全量二维数组 `blocks.map(...)` watcher 收敛为基于编辑器变更事件（如 `ed.on(...)`）或版本号驱动的 `redraw`，避免高频分配。
- **验收标准**：PC 设计器拖拽/旋转/改色/小地图导航与售控台框选/筛选/预留/释放功能零回归，大场馆操作流畅度提升或持平。

### Task 5：清理 `apps/scenarios/meeting.ts` 过期校验与 `ZoneOverview.vue` 实体兼容性（P1 / P2）
- **涉及文件**：
  - `apps/scenarios/meeting.ts`
  - `apps/h5/src/components/ZoneOverview/ZoneOverview.vue`
  - `apps/pc/src/tickets/preflight.ts`
- **具体改动**：
  1. `apps/scenarios/meeting.ts:342`：移除 `createViewer(doc).destroy()`，改用 `validateVenueDocument(doc)` 校验。
  2. `apps/h5/src/components/ZoneOverview/ZoneOverview.vue`：放宽 `dynamicMap` 的实体过滤，支持 `table` 及带 `zoneById` 映射或 `x-*` 舞台/设施实体渲染（至少以中性轮廓显示，不再静默消失）；保留现有名称视角提示同时允许优先读取 `entity.extension?.fields` 中的视角元数据。
  3. `apps/pc/src/tickets/preflight.ts`：评估接入 `checkClearance(toSpatialVolumes(doc.entities), minGap)` 作为非阻塞提示（或可配置阈值），补充前检单测。
- **验收标准**：`apps/scenarios`、`apps/h5`、`apps/pc` 相关单测通过。

### Task 6：全仓 `VenueError` 兼容检查与过期文档更新（P2）
- **涉及文件**：
  - `apps/pc/src/composables/useH5Export.ts`、`apps/h5/src/data/mock.ts`、`apps/h5/src/data/normalize.ts`
  - `docs/sdk.md`（更新至 `@itagan/venue-engine@0.12.0-alpha.0` 现状，或在头部标注历史归档并指向本文档）
- **具体改动**：
  1. 确认全仓无硬编码 `instanceof TypeError` 捕获 SDK 文档校验错误，必要处统一改用 `isVenueError`。
  2. 清理 `docs/sdk.md` 中的旧包名 `@ep/venue-sdk` 与过时入口列表，避免误导后续 AI。
- **验收标准**：全仓搜索无遗留 `@ep/venue-sdk` 误导性说明，文档与当前 0.12 依赖基线一致。

### Task 7（可选探索）：0.12 新能力试点评估（`drawEntity` + `/routing`）
- 在 `apps/h5` 选一个多入口大型场馆 demo，验证：
  1. 使用 `x-foh` / `x-t-stage` + `drawEntity` 自定义绘制演出特色设施；
  2. 使用 `@itagan/venue-engine/routing`（`findRoute`）计算「检票口 → 目标座位」路线并通过 `setRouteOverlays` 绘制，记录实测耗时与构图痛点，汇总进第 4 节反馈清单。

---

## 4. SDK 能力全景对照：已完全支持 / 已提供底层实现 / 未来规划

> 本节对照 `venue-engine@0.12.0-alpha.0`（含 13 个核心子路径与扩展包 `@itagan/venue-three`）的真实导出，明确 `easy-events` **现在就能直接替换/启用**的能力、**已有底层实现需业务封装**的能力，以及**未来 0.13+ 规划**的能力，避免应用层重复造轮子。

### 4.1 SDK 当前（0.12）已完全支持、可直接替换或启用的能力

| 能力领域 | SDK 导出符号与子路径 | 在 `easy-events` 中的直接应用场景 | 当前状态 |
|---|---|---|---|
| **席位状态增量 Diff** | `diffSeatStates`、`createSeatStateStore`（根入口、`/scene`） | 替换 `apps/h5/src/map/pixi.ts` 手写 `diffStyles` 与 `apps/pc/src/tickets/Buyer/useBuyerViewer.ts` 手写 diff 循环 | **未接入，可立即替换** |
| **场景化 2D 查看器预设** | `createSceneViewer`（`/profiles`，支持 `preset: "performance" \| "compact" \| "quality"`、`patchAppearance`） | 统一 PC 购票试选（`useBuyerViewer.ts`）与 H5 选座（`map/pixi.ts`）的渲染基线 | **仅 H5 接入，PC 未对齐** |
| **2D 覆盖层、标签与视口避让** | `setSeatOverlays` / `patchSeatOverlays`、`projectLabels`、`setRouteOverlays`、`focusSeat(id, { bottomInset })`、`focusBounds`（`/viewer`、`/profiles`） | H5 选座底抽屉安全区避让、推荐席位角标/外圈高亮、看台入口引导线叠加 | **仅部分在 `bench.mjs` 验证，业务未启用** |
| **2D 自定义实体绘制 + 扩展类型** | `drawEntity` 渲染钩子（`/viewer`、`/profiles`）、`x-*` 自定义 `kind`、嵌套 `extension.fields`、`isCustomEntityKind`（`/scene`） | 绘制演唱会 T 台、延伸台、调音台（FOH）、VIP 卡座等特色设施，并挂载结构化视角/入口元数据 | **未接入** |
| **单层 / 跨层室内避障寻路** | `findRoute`、`FloorConnector`（`/routing`，支持 `agentRadius`、`corridorWeight`、`accessibleOnly`，输出 `RouteSegment[]` 直连 `setRouteOverlays`） | H5 票夹/入场页提供「检票口 → 目标看台/座位」避障导览，支持无障碍电梯/坡道优先路线 | **未接入（连 Vite alias 都缺）** |
| **空间净距与视线遮挡检查** | `checkClearance`（0.12 已用空间索引加速并修复圆形障碍）、`checkEntitySightlines`、`toSpatialVolumes`（`/scene`、`/space`） | 接入 `apps/pc/src/tickets/preflight.ts` 做发布前物理碰撞/过道净距检查，以及自动标注被柱体/控台遮挡的「视野受限席」 | **未接入** |
| **文档校验、迁移与跨版本席位比对** | `validateVenueDocument`、`parseVenueDocument`、`migrateVenueDocument`、`compareSeats`、`serializeScene` / `restoreScene`、`VenueError` / `isVenueError`（`/scene`） | 替换 `apps/scenarios/meeting.ts` 的 `createViewer().destroy()` 校验；在 `plans.ts` / 换图发布前用 `compareSeats` 检测已售/预留席位是否被误删（`orphaned`）；统一结构化错误码透出 | **仅用 `migrateVenueDocument`，其余未接入** |
| **小地图投影与视口几何数学** | `createMinimapProjection`、`createSpatialIndex`、`viewportCull`、`gridStep`、`rulerTicks`、`pointDistance`（`/geometry`） | 用 `createMinimapProjection` 替换 `VenueMinimap.vue` 手写 AABB/视口反算逻辑 | **仅用 `rulerTicks`/`world`/`local`，小地图未复用** |
| **3D 场馆预览与房间外壳** | `createThreeVenue`、`createRoomShell`、`createThreeEditor`、`createTransformHandles`（独立包 `@itagan/venue-three`，支持 `InstancedMesh`、`occlusion` 遮挡标签、`patch()` 动态改色、`assets` 自定义模型注入、`setUnderlayImages`） | 未来若在 H5/PC 上线「3D 选座 / 看台立体预览」，底层 3D 渲染与房间外壳已就绪，宿主只需提供相机与灯光主题 | **未接入（按产品节奏启用）** |

### 4.2 SDK 已提供底层实现、需配合业务规则封装的能力

| 能力领域 | SDK 底层导出与子路径 | 在 `easy-events` 中的业务结合方式 |
|---|---|---|
| **通用模糊搜座索引** | `createLookup`（`/seating`，NFKC 归一化 + 精确/前缀/子串分级召回） | 替换 `apps/pc/src/tickets/Control/Control.vue` 中每次输入全表 `.filter(...includes())` 的搜索逻辑，万席控座台搜索更稳定且支持全角/多字段匹配 |
| **通用连座筛选算法** | `contiguousRun`、`adjacentRun`（`/seating`） | 演出端智能推荐连座（`@ep/scenarios/performance`）可复用底层滑窗最优连座算法，业务层只注入「过道/价区/孤座/舞台距离评分」判定函数 |
| **大规模自动排座与冲突诊断** | `solveAllocation`、`solveWithDiagnostics`、`diagnoseAllocation`、`createWorkerSolver`、`createRemoteSolver`、`createSolverRegistry`（`/seating`，支持稀疏 `candidateBlocks` 最高 500 万候选边 + Web Worker 异步求解） | 支撑演出**团体票 / 企业包场 / 盲盒票 / 粉丝应援区**批量自动配座，并在无解时输出结构化冲突归因（容量不足、配额超限、无相邻席等） |
| **无状态受控对象编辑与会话裁决** | `mountObjectEditor`（`/objects`）、`createSceneSession`、`reviewSceneCommand`、`openSceneCheckpoints`（`/scene`） | 面向未来多端/多人协同改图、服务端命令裁决或轻量化现场调整（与当前离线有状态 `createEditor` 互补） |
| **插件化绘制与校验扩展** | `createExtensions`、`polygonDraft`（`/scene`，0.12 默认 `kind: "object"`） | 注册演出专属多边形绘制工具（如安保隔离区、媒体摄影区）、自定义校验器与动态样式/标签拦截器 |

### 4.3 SDK 未来（0.13+）可能提供与建议共建的能力

| 阶段 | 拟规划 / 共建能力 | 解决的 `easy-events` 实际痛点 |
|---|---|---|
| **0.13 近期高优** | **Viewer / Profiles 可选框选（Marquee Select）** | 让 `Control.vue` 彻底摆脱 `createEditor` + `paintStock` 全量覆写 `Plan.overrides`，切换为只读 Viewer + `patchSeatStates` 增量更新 |
| **0.13 近期高优** | **`createSceneViewer` 内置移动端/大场显存预算默认策略** | 消除 `easy-events/apps/h5` 与 `smart-seating-platform/apps/h5-web` 重复硬编码 `4MB/12MB/2MB` 与 `onTexturePressure -> trimCaches()` |
| **0.13 近期高优** | **编辑侧（`./editor`、`./objects`）补齐 `drawEntity` 钩子** | 让 PC 编排端与 H5 预览端共享同一套 T 台、调音台、VIP 卡座自定义绘制逻辑 |
| **0.13 近期高优** | **2D 渲染器原生渲染 `doc.room` 与 `doc.features`** | 统一渲染场馆外框、出入口、通道、分区与障碍物，彻底消除业务层用 `kind: "boundary"` 假实体模拟的胶水代码 |
| **0.13–0.14 中期** | **`Plan` → `VenueDocument` v2 增量同步或演进方案** | 降低 PC 编辑、前检、Server 入库、H5 预览之间反复全量执行 `toVenueDocument(plan)`（全仓 14 处）的转换成本 |
| **0.13–0.14 中期** | **大场馆寻路构图 Helper（`/routing` 增强）** | 针对 1 万～6 万席多看台体育场，提供「检票口 / 楼层连接器 → 看台/座位」轻量化寻路图构建工具，降低业务层拼装障碍物成本 |
| **0.13–0.14 中期** | **3D 座位视角预览与演出低模预设（`@itagan/venue-three`）** | 提供「从指定座位望向主舞台」的第一人称标准化机位计算、看台阶梯/灯光架/遮挡柱等通用低模资产工厂，支撑 H5 购票前「查看该座位真实视角」 |

---

## 5. 需回传给 `venue-engine@0.13` 的共性需求与边界建议

完成上述排查后，以下问题属于底层 SDK 能力缺口，**不应在 `easy-events` 侧继续堆胶水代码**，建议与 `smart-seating-platform` 的反馈汇合后统一驱动 `venue-engine@0.13` 迭代：

1. **Viewer / Profiles 支持可选的框选（Marquee Select）能力（高优）** — ✅ **已在 `0.13`（`f67d33e`）解决并接入**：
   - **背景**：`apps/pc/src/tickets/Control/Control.vue` 此前被迫实例化重型的 `createEditor` + `createScene` 并通过 `paintStock` 暴力改写 `Plan.overrides`。
   - **落地**：`Control.vue` 已迁移为只读 `createSceneViewer` + `marquee: { enabled: true, modifier: "none" }` + `setMarquee(...)` + `onMarqueeSelect` + `diffSeatStates` + `patchSeatStates`，删除了 `paintStock`。
2. **`createSceneViewer` 内置移动端/大场显存预算默认策略（高优）** — ✅ **已在 `0.13`（`f67d33e`）解决并接入**：
   - **落地**：`preset: "performance"` 已内置 `4MB / 12MB / 2MB` 显存预算及 `autoTrimOnPressure: true` 默认压降策略，`apps/h5/src/map/pixi.ts` 与 `apps/pc/src/tickets/Buyer/useBuyerViewer.ts` 已移除重复硬编码。
3. **编辑侧（`./editor` 与 `./objects`）补齐 `drawEntity` 自定义绘制钩子（高优）** — ✅ **已在 `0.13`（`f67d33e`）提供**：
   - **评估结论**：`./editor`（`createScene`）与 `./profiles`（`createSceneViewer`）已共享同构的 `renderHooks.drawEntity` 签名。当前 `easy-events` 的 `Plan` 模型尚未引入 `x-*` 自定义舞台/设施类型，待后续产品明确 T 台/FOH/VIP 卡座建模后直接复用同一绘制函数接入。
4. **2D 渲染器原生渲染 `doc.room` 与 `doc.features`（高优，与会务场景共性诉求）** — ✅ **已在 `0.13`（`f67d33e`）解决并接入**：
   - **落地**：`apps/scenarios/meeting.ts` 已升级为直出 `schemaVersion: 2` 文档，使用原生 `doc.room` / `doc.features` 替代 `kind: "boundary"` 伪实体。
5. **`Plan` 与 `VenueDocument` v2 的长期演进边界明确化（中优）** — ⏳ 待后续评估：
   - **背景**：`easy-events` 当前在 PC 编辑、Server 持久化、PrintMap 打印侧仍以 `Plan` 为主，进入 H5/前检/Server 席位表时反复调用 `toVenueDocument(plan)`（全仓共 14 处业务/测试调用点）。
   - **诉求**：明确 `Plan` 是否作为演出编排专用域模型长期稳定存在，还是提供增量投影/双向适配器，减少多处重复全量转换。
6. **`@itagan/venue-engine/routing` 面向大型演出场馆的构图 helper（中优）** — ◐ **`0.13`（`f67d33e`）已提供 `extractRoutingLayout`**：
   - **评估结论**：`extractRoutingLayout(doc, floorId, options)` 已导出 `obstacles`、`corridors`、`connectors`，可用于缓存或自定义寻路管线。当前 `easy-events` H5/PC 尚未上线「检票口 → 目标座位」入场导览交互，且 `Plan` 数据暂未录入 `FloorConnector` / `entrance` 空间要素；待导览功能排期后可直接基于 `extractRoutingLayout` 接入并配合 `setRouteOverlays` 绘制。
7. **`checkClearance` 对 2D 零高度投影体（`baseY === topY`）静默漏检（缺陷，本轮实测发现）** — ✅ **已在 `0.13`（`f67d33e`）修复并清理规避**：
   - **落地**：`apps/pc/src/tickets/preflight.ts` 已移除 `topY <= baseY` 补 1m 虚拟高度的临时补丁，直接传递 `toSpatialVolumes(doc.entities)` 并跑通净距单测。
8. **`validateVenueDocument(doc)` 与 `createViewer(doc)` 的契约差异说明（低优）** — 已在宿主层显式处理：
   - **说明**：`validateVenueDocument(doc)` 返回首个错误文案或 `undefined`（不抛异常），`apps/scenarios/meeting.ts` 已通过 `if (validationError) throw new RangeError(validationError)` 保持既有异常契约。

---

## 6. 执行与回归检查总表

- [x] Task 1：PC / H5 Vite 配置与 `bench.mjs` 统一复用全部 13 个 0.12 子路径 alias
- [x] Task 2：`apps/server/src/routes/plans.ts` 消除重复 `toVenueDocument`，接入 `isVenueError`
- [x] Task 3：H5 `pixi.ts` 与 PC `useBuyerViewer.ts` 统一使用 `createSceneViewer` + `diffSeatStates`
- [x] Task 4：优化 `Control.vue` 重绘、`VenueMinimap.vue` 投影复用、`scene.ts` watcher
- [x] Task 5：清理 `scenarios/meeting.ts` 过期校验、增强 `ZoneOverview.vue` 实体兼容、评估 `preflight.ts` 接入 `checkClearance`
- [x] Task 6：全仓 `VenueError` 兼容性确认与 `docs/sdk.md` 过期内容更新
- [x] Task 7（评估）：已完成 `drawEntity`（编辑/查看同构）与 `extractRoutingLayout` 评估，并同步 `0.13`（`f67d33e`）接入结果
- [x] 跑通全仓类型检查、PC/H5/Server/Scenarios 单元测试及 `apps/h5/tests/bench.mjs` 性能回归（注：`bench.mjs` / `test:server` / `test:pc` / `test:h5` 实际结果见本轮交付汇报）
