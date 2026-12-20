# EasyEvents 前端架构与模块说明

本文档说明重构后的 `@ep/pc` 与 `@ep/h5` 目录分层、核心组合式模块职责、SDK 接入方式及组件组织原则，配套编码约束见 [前端编码与组件组织规范](coding-conventions.md) 与 [AGENTS.md](../AGENTS.md)。

## 1. 总体分层

```mermaid
flowchart TD
  subgraph PC["@ep/pc (apps/pc/src)"]
    PcEntry["Root.vue / App.vue"]
    PcLayout["components/*Layout (EditorTopbarLayout, EditorToolbarLayout)"]
    PcDialog["components/*Dialog (EditorDialog, H5ExportDialog, RingBuilderDialog)"]
    PcBiz["components/* (BatchNumbering, CanvasRulers, EditorColor, Hall, RowGuides, TemplatePicker, VenueMinimap)"]
    PcTickets["tickets/ (TicketStudio, Buyer, Control, GroupSales, Orders, PreflightList, PrintMap)"]
    PcComp["composables/ (useH5Export, useEditorShortcuts, usePath)"]
    PcData["data/ (mock, http, preferences)"]
    PcEntry --> PcLayout
    PcEntry --> PcDialog
    PcEntry --> PcBiz
    PcEntry --> PcTickets
    PcEntry --> PcComp
    PcComp --> PcData
  end

  subgraph H5["@ep/h5 (apps/h5/src)"]
    H5Pages["pages/* (ShowDetail, Seats, Confirm, Result, Orders)"]
    H5Local["Seats/components/* & Seats/useInventorySync.ts"]
    H5Comp["components/* (CartBar, FallbackList, SeatMap, TicketSheet, ZoneOverview)"]
    H5Session["session/useBuyer.ts"]
    H5Domain["domain/ (places, pricing, cart)"]
    H5Map["map/pixi.ts (@itagan/venue-engine/viewer + /scene)"]
    H5Pages --> H5Local
    H5Pages --> H5Comp
    H5Pages --> H5Session
    H5Session --> H5Domain
    H5Comp --> H5Map
  end

  SDK["@itagan/venue-engine@0.9.0-local.0"]
  PC --> SDK
  H5 --> SDK
```

## 2. 核心组合式模块（Composables）清单

| 应用 | 模块路径 | 职责边界 | 复用范围 |
|---|---|---|---|
| PC | `apps/pc/src/composables/useH5Export.ts` | H5 导出预检、bundle 构建、体积计算、JSON 下载与剪贴板复制 | `App.vue` + `H5ExportDialog` |
| PC | `apps/pc/src/composables/useEditorShortcuts.ts` | 全局快捷键分发、Alt/Space 临时态、失焦恢复与离开确认 | `App.vue` |
| PC | `apps/pc/src/composables/usePath.ts` | 自由曲线座位排的路径点编辑、实时采样与提交 | `App.vue` |
| PC | `apps/pc/src/tickets/Buyer/useBuyerViewer.ts` | 试选查看器实例、调色板/席位状态增量补丁与选区高亮同步 | `Buyer.vue` 自用 |
| H5 | `apps/h5/src/pages/Seats/useInventorySync.ts` | SSE 订阅、版本断档补拉、`visibilitychange`、离线/重连与 15s 兜底轮询 | `Seats.vue` 自用 |
| H5 | `apps/h5/src/session/useBuyer.ts` | Pinia 购票会话 Store（目录、库存、购物车、锁座与下单） | H5 全页面共享 |

## 3. 组件组织与配置抽取现状

- **目录规范**：所有业务组件与页面统一使用 `AaBb/AaBb.vue` 文件夹结构；布局组件以 `Layout` 结尾，弹窗组件以 `Dialog` 结尾。
- **嵌套子组件**：大型组件在自身目录下维护 `components/` 并自管 `<style scoped>`：
  - `apps/h5/src/pages/Seats/components/`：`SeatsHeader`、`CameraPad`、`LegendStrip`
  - `apps/pc/src/tickets/Buyer/components/`：`PriceSheet`
- **职责文件拆分（单数命名）**：
  - `type.ts`：`Props` / `Emits` 与局部接口类型
  - `constant.ts`：纯不可变常量与映射表（如 `EditorToolbarLayout/constant.ts`、`RingBuilderDialog/constant.ts`）
  - `config.ts`：静态配置与默认参数工厂（如 `EditorToolbarLayout/config.ts`、`RingBuilderDialog/config.ts`）
- **公共工具**：
  - `apps/pc/src/utils/confirm.ts`（统一 Element Plus 确认框）
  - `apps/h5/src/utils/format.ts`（`formatShortTime`、`formatPlaceStatus`）

## 4. 数据边界与 `@itagan/venue-engine` 0.9.0 接入要点

- **数据隔离**：页面与组件禁止直接访问 `localStorage` / `sessionStorage` / `navigator.locks`，统一经由 `apps/pc/src/data/`（由 `tests/data.mjs` 自动校验），例如 H5 预览源地址偏好收口在 [preferences.ts](../apps/pc/src/data/preferences.ts)。
- **SDK 枚举规范**：底层数据结构与 SDK 传参统一使用英文枚举（`linear` / `arc` / `fan` / `ellipse`、`circle` / `rect`、`circle` / `ellipse` / `racetrack`），UI 展示文案由业务层映射为中文。
- **H5 渲染优化**：[pixi.ts](../apps/h5/src/map/pixi.ts) 启用 `renderProfile: "compact"`、`textureWarningBytes: 24 MiB`、`onTexturePressure(() => current.trimCaches())`、`isSelectableArea` 及 `@itagan/venue-engine/scene` 的 `migrateVenueDocument`（兼容 Schema v1/v2）。
- **测试入口稳定性**：`apps/pc/src/tickets/{sales,stock,preflight}.ts`、`apps/pc/src/data/*`、`apps/h5/src/domain/{places,pricing,cart}.ts` 与 `apps/h5/src/data/*` 路径保持不变，确保全部单元测试与跨端基线测试零破坏。

## 5. 文档与注释质量现状

- **Vue 组件（`.vue`）**：`apps/pc/src` 与 `apps/h5/src` 下全部 **37 个组件、144 个具名函数** 已实现 **100% 多行 `/** ... */` JSDoc 覆盖**。
- **核心 TS 模块**：`editor.ts`、`scene.ts`、`usePath.ts`、`confirm.ts`、`preferences.ts`、`data/{index,config}.ts`、`preflight.ts`、`map/pixi.ts`、`domain/{places,pricing}.ts` 及全部新增 composables 均已完成多行 JSDoc 补充。
