# EasyEvents 接入 `@itagan/venue-engine` 0.9.0 SDK 迁移与集成指南

本文档面向 `easy-events`（含 `@ep/pc`、`@ep/h5`、`@ep/scenarios`、`@ep/server`），说明如何从当前锁定的 `@itagan/venue-engine@^0.1.0-alpha.2` 升级并接入最新 SDK（`0.9.0-local.0` 及其配套包 `@itagan/venue-seating`、`@itagan/venue-three`）。

## 1. 当前状态与版本跨度

目前 `easy-events` 根包及 4 个 workspace 包（[package.json](../package.json)、[apps/pc/package.json](../apps/pc/package.json)、[apps/h5/package.json](../apps/h5/package.json)、[apps/scenarios/package.json](../apps/scenarios/package.json)、[apps/server/package.json](../apps/server/package.json)）均依赖 `@itagan/venue-engine@^0.1.0-alpha.2`，仅使用了 6 个基础子入口（`.`、`./core`、`./editor`、`./geometry`、`./layout`、`./viewer`）。

最新 SDK（`0.9.0-local.0`）拆分为 3 个公开 ESM 包，并在核心包新增了 `./scene`、`./seating`、`./space` 三个子入口：

| 包名 | 定位 | 运行时依赖 | `easy-events` 适用范围 |
|---|---|---|---|
| `@itagan/venue-engine` | 通用空间文档、几何、排布、2D 渲染与交互、会话、求解器 | `pixi.js`（可选 peer） | 必选（PC / H5 / Scenarios / Server） |
| `@itagan/venue-seating` | 轻量排座预设工厂与求解器重导出（无渲染依赖） | 仅 peer `@itagan/venue-engine` | 可选（Scenarios / Server / 会务与演出排座） |
| `@itagan/venue-three` | 3D 预览、拖拽编辑与变换手柄 | `three` + `@itagan/venue-engine` | 可选（PC 3D 场馆预览与编辑） |

## 2. 本地打包与依赖安装

`0.9.0-local.0` 为本地验证版本，尚未发布至 npm。推荐在 `venue-engine` 仓库打包 `.tgz` 到同级 `.sdk-local/` 目录后安装，以还原真实 npm 包的 `exports` 边界校验：

```sh
# 1. 在 venue-engine 仓库构建并打包
cd ../venue-engine
npm run build
npm pack ./packages/venue-engine --pack-destination ../.sdk-local
npm pack ./packages/venue-seating --pack-destination ../.sdk-local
# 如需 3D 预览，一并打包 venue-three：
# npm pack ./packages/venue-three --pack-destination ../.sdk-local

# 2. 回到 easy-events 升级依赖
cd ../easy-events
npm install ../.sdk-local/itagan-venue-engine-0.9.0-local.0.tgz
```

同时将根 `package.json` 及 `apps/{pc,h5,scenarios,server}/package.json` 中的 `@itagan/venue-engine` 版本同步更新为本地包引用（或发布后的 `^0.9.0`）。若使用 `@itagan/venue-seating`，安装 `itagan-venue-seating-0.9.0-local.0.tgz` 并添加到对应子包依赖即可。

## 3. 破坏性变更与必改清单

### 3.1 枚举全面英文化

`0.9.0-local.0` 移除了底层模型与渲染器中的所有中文枚举，升级后必须按以下映射替换（UI 显示文案仍由业务层保留中文，仅数据结构与 SDK 传参改为英文）：

| 字段 / 类型 | 旧值（`0.1.0-alpha.2`） | 新值（`0.9.0-local.0`） |
|---|---|---|
| `Block.layout` / `Layout` | `"直排"` / `"弧形"` / `"扇形"` / `"椭圆"` | `"linear"` / `"arc"` / `"fan"` / `"ellipse"` |
| `Block.tableShape` | `"圆形"` / `"矩形"` | `"circle"` / `"rect"` |
| `StadiumOptions.shape` | `"圆形"` / `"椭圆形"` / `"跑道式"` | `"circle"` / `"ellipse"` / `"racetrack"` |
| 渲染器 `objectType` | `"平台"` / `"区域"` / `"面板"` | `"platform"` / `"zone"` / `"panel"` |

### 3.2 `easy-events` 受影响文件清单

经全仓扫描，以下文件直接包含旧中文枚举字面量，需一并更新：

- **PC 编辑器与组件（6 个文件）**
  - [apps/pc/src/App.vue](../apps/pc/src/App.vue)（`layout` 与 `tableShape` 判断及切换逻辑，约 27 处）
  - [apps/pc/src/components/RingBuilderDialog/RingBuilderDialog.vue](../apps/pc/src/components/RingBuilderDialog/RingBuilderDialog.vue)（`StadiumOptions.shape`：`"圆形"` / `"椭圆形"` / `"跑道式"`，约 9 处）
  - [apps/pc/src/components/BatchNumbering/BatchNumbering.vue](../apps/pc/src/components/BatchNumbering/BatchNumbering.vue)（`layout === "扇形"`）
  - [apps/pc/src/components/RowGuides/RowGuides.vue](../apps/pc/src/components/RowGuides/RowGuides.vue)（`layout === "扇形"`）
  - [apps/pc/src/composables/usePath.ts](../apps/pc/src/composables/usePath.ts)（`layout === "直排"`）
  - [apps/pc/src/tickets/PrintMap/PrintMap.vue](../apps/pc/src/tickets/PrintMap/PrintMap.vue)（`tableShape` `"矩形"`）
- **场景与模板（2 个文件）**
  - [apps/scenarios/meeting.ts](../apps/scenarios/meeting.ts)（`tableShape`）
  - [apps/scenarios/templates.ts](../apps/scenarios/templates.ts)（`layout` 与 `tableShape`）
- **API 契约与生成类型（2 个文件）**
  - [docs/api/openapi.yaml](api/openapi.yaml)（更新 `layout` 等枚举定义）
  - `docs/api/generated.d.ts`（修改 OpenAPI 后执行 `npm run api:types` 自动重生）
- **测试文件（6 个文件）**
  - `apps/pc/tests/curves.mjs`、`apps/pc/tests/editor.mjs`、`apps/pc/tests/ring.mjs`
  - `tests/core.mjs`、`tests/sdk.mjs`、`tests/contract.mjs`

> 历史数据兼容建议：若本地 MySQL 或已导出的旧 `Plan` JSON 中仍存有中文枚举，建议在 [apps/pc/src/data/http/mapping.ts](../apps/pc/src/data/http/mapping.ts) 与后端读取入口增加一次轻量归一化函数，将旧中文值映射为英文后再交由 `readPlan` / `toVenueDocument` 处理。

### 3.3 去除 SDK 内置中文默认业务名

`0.9.0-local.0` 不再在底层构造器中硬编码中文默认名称（如默认块名、舞台名）。凡调用块或实体工厂处（主要在 [apps/pc/src/App.vue](../apps/pc/src/App.vue)、[apps/scenarios/templates.ts](../apps/scenarios/templates.ts)），均应由业务层显式传入 `name`。

### 3.4 结构化错误类型 `VenueError`

核心校验、会话锁定、修订不匹配与资源释放异常现统一抛出 `VenueError`（继承自 `RangeError`，保持向后兼容）。推荐在业务捕获处使用 `isVenueError(err, code)` 按错误码做精准提示，而非依赖中文/英文报错文本匹配：

```ts
import { isVenueError } from "@itagan/venue-engine/scene";

try {
  // 调用会话修改或文档解析
} catch (err) {
  if (isVenueError(err, "ENTITY_LOCKED") || isVenueError(err, "PART_LOCKED")) {
    // 提示用户目标对象或所在图层已锁定，err.context?.layerId 可获取锁定图层 ID
  } else if (isVenueError(err, "REVISION_MISMATCH")) {
    // 触发远端重新拉取与合并
  }
}
```

## 4. 分模块推荐接入的新能力

完成上述必改迁移后，可按模块渐进接入 `0.2`–`0.9` 新增的核心能力：

### 4.1 H5 观众选座端（`apps/h5`）

当前 [apps/h5/src/map/pixi.ts](../apps/h5/src/map/pixi.ts) 使用 `createPixiViewer(doc)` 默认配置，建议升级接入：

1. **移动端紧凑渲染配置与显存监控**：传入 `renderProfile: "compact"`（总览纹理长边限制 1280 px，支持脏块上传与快速回切，10 万席首屏与显存显著优化），并接入 `textureWarningBytes`、`onTexturePressure`、`onContextRestored` 与 `trimCaches()`：
   ```ts
   const current = createPixiViewer(doc, {
     renderProfile: "compact",
     textureWarningBytes: 24 * 1024 * 1024,
     onTexturePressure(budget) {
       current.trimCaches();
     },
     isSelectableArea: (entity) => entity.kind === "standing",
   });
   ```
2. **文档 Schema v2 兼容**：在加载场馆文档进入 Viewer 前统一调用 `@itagan/venue-engine/scene` 导出的 `migrateVenueDocument(doc)`，自动兼容 `schemaVersion: 1 | 2`；渲染与投影已自动尊重 `VenueLayer.visible` 与 `zIndex`。
3. **视线遮挡标识（可选）**：使用 `@itagan/venue-engine/scene` 导出的 `checkEntitySightlines` 或 `@itagan/venue-engine/space` 的 `checkSightlines`，在选座前识别被立柱、控台遮挡的席位并在 H5 卡片中提示。

### 4.2 PC 场馆编辑与售控端（`apps/pc`）

1. **文档模型 v2（图层与底图）**：`VenueDocument` 新增 `CURRENT_SCHEMA_VERSION = 2`、`layers?: VenueLayer[]`、`underlays?: VenueUnderlay[]` 及 `VenueEntity.layerId`。PC 编辑器可逐步支持多图层显隐/锁定与 CAD/平面图底图叠加。
2. **场景会话与图层锁定（`@itagan/venue-engine/scene`）**：
   - `createSceneSession` 完整支持 `VenueLayer.locked === true` 拦截（自动拒绝针对锁定图层内对象/席位/分区的变更并抛出 `VenueError`）。
   - 新增 `serializeScene` / `restoreScene` 与 `openSceneCheckpoints()`（基于 IndexedDB 的双修订乐观锁断点持久化），可用于替代或增强 PC 端草稿自动保存。
   - 支持自定义对象类型 `kind: "object"` 与 `ObjectTool`（多边形绘制上限 512 顶点）以及 `SpatialPolicy`（`protected` / `stackable` / `pickable`）。
3. **空间碰撞与净距校验（`@itagan/venue-engine/space` & `./scene`）**：
   - 使用 `createAssemblyIndex`（支持凹多边形碰撞、网格吸附、边缘/中心对齐与 `avoid()` 避让）和 `checkClearance(volumes, minGap)` 增强 PC 端编辑期安全校验与 [apps/pc/src/tickets/preflight.ts](../apps/pc/src/tickets/preflight.ts) 发布前预检。
4. **3D 场馆预览与编辑（可选，`@itagan/venue-three`）**：按需动态导入 `createThreeViewer` / `createThreeEditor` / `createTransformHandles`，与现有 2D `VenueDocument` 共享同一份模型数据。

### 4.3 场景与会务排座（`apps/scenarios`）

1. **轻量预设工厂（`@itagan/venue-seating`）**：[apps/scenarios/templates.ts](../apps/scenarios/templates.ts) 与 [apps/scenarios/meeting.ts](../apps/scenarios/meeting.ts) 可按需改用 `createRowBlock`、`createRoundTable`、`createRectTable`、`createStandingZone`、`createStage` 及公制 `VenueEntity` 预设构造器，保持零 Pixi/Three 依赖。
2. **自动排座与诊断（`@itagan/venue-engine/seating`）**：支持 `priority`、`together`/`apart`、`adjacent`/`nonadjacent`、`limits` 桌组配额、`adjacentRun` 连座窗口、以及 `solveWithDiagnostics` / `diagnoseAllocation` / `createWorkerSolver`（浏览器 Worker 异步求解）。

### 4.4 后端与接口契约（`apps/server` & `docs/api`）

1. 更新 [docs/api/openapi.yaml](api/openapi.yaml) 中的枚举定义后执行 `npm run api:types`，同步检查 [docs/api/mapping.ts](api/mapping.ts)。
2. [apps/server/src/routes/plans.ts](../apps/server/src/routes/plans.ts) 与 [apps/server/src/routes/shows.ts](../apps/server/src/routes/shows.ts) 在持久化与下发 `VenueDocument` 时兼容 `schemaVersion: 1 | 2`，并在必要时调用 `migrateVenueDocument` 保证下游 H5/PC 拿到一致结构。

## 5. 推荐分阶段实施计划与验收

| 阶段 | 目标与内容 | 验收命令 |
|---|---|---|
| **阶段一：依赖升级与破坏性迁移** | 升级至 `0.9.0-local.0`；替换全仓旧中文枚举与默认名；同步 `openapi.yaml` 与 `generated.d.ts`；补旧数据读取兼容 | `npm run verify` + `npm run test:server` |
| **阶段二：H5 性能与错误处理升级** | H5 启用 `renderProfile: "compact"` 与纹理/上下文回调；全仓关键路径接入 `migrateVenueDocument` 与 `isVenueError` | `npm run test:h5` + `npm run bench:h5` |
| **阶段三：新特性按需接入** | PC 接入图层/底图（v2）、`checkClearance` 预检、视线遮挡检查；会务接入 `@itagan/venue-seating`；按需接入 `@itagan/venue-three` 3D 预览 | `npm run verify` + `npm run test:pc` |

合并主分支前务必在仓库根目录完整通过：

```sh
npm run typecheck
npm run test:docs
npm run test:contract
npm run verify
npm run test:server
```
