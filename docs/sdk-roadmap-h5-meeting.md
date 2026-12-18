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

## 2. 建议后续下沉至 `@ep/venue-sdk/viewer` 的渲染能力（供共享内核维护者评审）

以下能力当前由 H5 宿主层绕行实现，建议后续在 `packages/venue-renderer/src/viewer.ts` 原生支持：

1. **`focusEntity(entityId: string)`**：
   - **现状**：H5 体育场点击看台后，只能从 `summarizeVenueEntities` 取 `representativePlaceId` 再调用 `focusSeat`。
   - **建议**：直接按实体包围框适屏缩放，同时覆盖演出看台与会务圆桌/长桌聚焦。
2. **`onViewportChange(cb: (state: { zoom: number; center: { x: number; z: number } }) => void)`**：
   - **现状**：`viewer.zoom` 为只读 getter，H5 无法响应式同步缩放比例与分级标签提示。
3. **宏观区域/看台点击回调 (`onPickEntity`)**：
   - **现状**：`onPick` 仅命中 `Seat` 与 `standing` 实体；大型体育场俯瞰态下无法直接点击普通看台多边形下钻。
4. **标准 `onContextLost` 钩子**：
   - **现状**：H5 在 `apps/h5/src/map/pixi.ts` 外层直接查询 `<canvas>` 并绑定 `webglcontextlost`。
   - **建议**：由 `createPixiViewer` 统一监听并转发，确保所有宿主（演出 H5 / 会务 H5）一致降级到列表视图。

---

## 3. 架构边界原则

- `@ep/venue-sdk` 保持纯几何、空间投影、只读/编辑渲染与无框架状态；
- **业务规则**（票价、库存、锁座、订单、参会人姓名、联系方式、权限）继续留在各宿主或独立业务包，不写入 `VenueDocument`。
