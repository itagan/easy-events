# 共享 SDK 统一抽取与四场景复用路线图

本文件基于 H5 选座、PC 座位设计器与后端对齐过程中实际遇到的重复实现和能力缺口整理，面向四个核心场景统一复用 `@ep/venue-sdk`：

1. **PC 演出会场座位设计器**（`Plan` 建模、排座、防重叠）
2. **H5 演出购票选座端**（看台下钻、连座推荐、无障碍配对、WebGL 降级）
3. **PC/管理端会务会场搭建排座**（`MeetingScene` → `meetingDocument`）
4. **H5 参会人员座位查看**（按桌组/区域导览、一键聚焦本人座位、代表团连座）

---

## 1. 本轮已下沉至 `@ep/venue-sdk`（纯 TS，无 DOM / 框架依赖）

均位于 [spatial.ts](../packages/venue-model/src/spatial.ts)，从 `@ep/venue-sdk` 主入口导出，同时服务于 `toVenueDocument(plan)` 与 `meetingDocument(scene, status)`：

| 导出函数 | 输入 | 复用的场景 | 消除的重复 |
| --- | --- | --- | --- |
| `findStandingOverlaps(doc, seatRadius?)` | `VenueDocument` | PC 导出校验、H5 导入告警、后端保存校验 | 合并了 `apps/pc/src/tickets/h5-bundle.ts` 与 `apps/h5/src/data/bundle.ts` 的重复实现 |
| `summarizeVenueEntities(doc)` | `VenueDocument` | 演出 H5 看台导览、会务 H5 桌组/区域导览 | 合并了 `apps/h5/src/domain/places.ts` 中的重复聚合 |
| `findContiguousSeats(doc, count, isAvailable, options?)` | `VenueDocument` | 演出 H5 连座推荐、PC 运营推荐、会务代表团连座分配 | 统一了避开过道（`aisleBefore`）与缺列（`columnIndex`）的连座算法 |

---

## 2. 已落地的 `@ep/venue-sdk/viewer` 与包架构升级

已在 `packages/venue-sdk`、`packages/venue-geometry`、`packages/venue-model`、`packages/venue-renderer` 中落地：

1. **依赖外置**：`pixi.js` 与 `pixi-viewport` 改为 `optional peerDependencies` 并标记 `sideEffects: false`，纯数据入口可在无渲染依赖的 Node.js 中直接导入。
2. **增量状态存储 (`SeatStateStore`)**：[seat-state.ts](../packages/venue-model/src/seat-state.ts) 与几何 `VenueDocument` 解耦，Viewer 通过 `setPalette` / `setSeatStates` / `patchSeatStates` 仅重建受影响实体。
3. **空间索引 (`createSpatialIndex`)**：[spatial-index.ts](../packages/venue-geometry/src/spatial-index.ts) 提供零依赖二维均匀网格索引，`viewer.pick()` / `pickEntity()` 预筛复杂度显著降低。
4. **缓存键轻量化**：`layer.ts` 移除每帧 `JSON.stringify` 缓存键。
5. **Viewer 契约补齐**：原生提供 `focusEntity`、`onViewportChange`、`onPickEntity`、`onContextLost`、`onRenderError`，H5 已移除外层 `querySelector("canvas")` 绕行监听。

### 基准测试结果（Chrome 390×844 headless，`node apps/h5/tests/bench.mjs`）

接入 `overview.ts` 远景 LOD 纹理合成（`>= 2,000` 席且 `scale < 0.42` 自动切换为单张有界 2D Canvas 纹理，选中区块保留矢量层，放大无缝切回矢量）后：

| 席位规模 | `projectMs` | `mountMs` | `fullStateMs` | `patchMs` | `selectMs` | 20× 销毁残留 Canvas |
| --- | --- | --- | --- | --- | --- | --- |
| 500 | 1.0 | 47.8 | 1.9 | 15.3 | 0 | 0 |
| 2,000 | 1.1 | 24.7 | 14.5 | 16.4 | 0 | 0 |
| 10,000 | 4.2 | 29.3 | 15.2 | 15.9 | 0 | 0 |
| 30,000 | 9.5 | 38.6 | 15.1 | 14.7 | 0 | 0 |
| 60,000 | 22.1 | 59.7 | 13.4 | 13.8 | 0 | 0 |

---

## 3. 架构边界原则

- `@ep/venue-sdk` 保持纯几何、空间投影、只读/编辑渲染与无框架状态；
- **业务规则**（票价、库存、锁座、订单、参会人姓名、联系方式、权限）继续留在各宿主或独立业务包，不写入 `VenueDocument`。
