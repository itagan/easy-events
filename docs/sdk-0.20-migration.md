# SDK 0.17 → 0.20 迁移指南（easy-events）

> 对应上游版本：`@itagan/venue-engine@0.20.0-alpha.0`、`@itagan/venue-seating@0.20.0-alpha.0`

返回：[开发手册](README.md) · [场景契约与 Viewer](sdk.md)

## 一、依赖与入口变化

1. **升级主包依赖**：根 `package.json` 及 `apps/pc`、`apps/h5`、`apps/scenarios`、`apps/server` 中的 `@itagan/venue-engine` 全部升至 `0.20.0-alpha.0`。
2. **拆分排座求解器包**：0.20 已正式移除 `@itagan/venue-engine/seating` 子入口，物理迁出至独立包 `@itagan/venue-seating@0.20.0-alpha.0`。需要查座/排座能力的 workspace（当前为 `apps/pc`）安装 `@itagan/venue-seating@0.20.0-alpha.0`。
3. **本地联调别名**：[local-sdk-alias.mjs](../config/local-sdk-alias.mjs) 移除 `"seating"` 子路径，更新为 `@itagan/venue-engine` 11 个子路径 + 根入口，并新增 `createVenueSeatingAliases(distDir)`；[apps/pc/vite.config.ts](../apps/pc/vite.config.ts) 在 `VITE_LOCAL_VENUE_ENGINE=1` 时同时挂载两个别名。

## 二、破坏性变更对照与改法

| 变更项 | 0.17 及更早写法 | 0.20 写法 | `easy-events` 改动位置 |
|---|---|---|---|
| 排座/查座入口拆分 | `import { createLookup } from "@itagan/venue-engine/seating"` | `import { createLookup } from "@itagan/venue-seating"` | [Control.vue](../apps/pc/src/tickets/Control/Control.vue) |
| 场景预设去业务化 | `createSceneViewer(doc, { preset: "performance" })` | PC：`profile: "high-density"` + `renderProfile: "auto"`；H5：`profile: "compact"` | [Control.vue](../apps/pc/src/tickets/Control/Control.vue)、[useBuyerViewer.ts](../apps/pc/src/tickets/Buyer/useBuyerViewer.ts)、[pixi.ts](../apps/h5/src/map/pixi.ts)、[bench.mjs](../apps/h5/tests/bench.mjs) |
| 工具元数据替换 | `export { tools, names } from "@itagan/venue-engine/core"` | `export { TOOL_DESCRIPTORS, resolveToolDescriptors } from "@itagan/venue-engine/core"` | [editor.ts](../apps/pc/src/editor.ts)、[config.ts](../apps/pc/src/components/EditorToolbarLayout/config.ts)、[constant.ts](../apps/pc/src/components/EditorToolbarLayout/constant.ts)、[App.vue](../apps/pc/src/App.vue) |
| `VenueError` 基类变更 | `err instanceof RangeError`（断言 SDK 错误） | `err instanceof VenueError` 或 `isVenueError(err, code)` | [core.mjs](../tests/core.mjs)（宿主自有校验仍保留 `RangeError`） |

> **说明**：`compact` 档位内置 `4 MiB / 12 MiB / 2 MiB` 缓存预算与 `24 MiB` 纹理告警阈值，与 H5 基准测试预算完全一致；`high-density` 档位内置 `4 MiB / 16 MiB / 2 MiB` 预算并开启 `releaseInactive: true`，适合 PC 售控与购票试选。

## 三、去自封装与宿主边界

### 已切换 / 收口为 SDK 底层或共享配置

- **工具元数据驱动工具栏**：PC 工具栏由 [EditorToolbarLayout/config.ts](../apps/pc/src/components/EditorToolbarLayout/config.ts) 消费 `resolveToolDescriptors()`，以 `descriptor.id` 映射图标与中文文案，并以 `descriptor.group === "draw"` 替代原有 `tools.indexOf(tool) >= 4` 下标判断。
- **共享 Viewer 标签工厂**：在 [viewer-budget.ts](../config/viewer-budget.ts) 收口 `createViewerLabels(canvasAriaLabel)`，消除 PC 编辑器、售控台、购票试选与 H5 四处重复拼装的 `companion` / `emptyBlock` / `standingCapacity` 回调。
- **规模档位原生预算**：PC 与 H5 均直接采用 SDK 内置 `high-density` / `compact` 规模档位管理缓存预算与纹理告警自动裁剪。

### 因业务/效果原因保留宿主自封装

- **库存变更保护校验（`checkUpdate`）**：[stock.ts](../apps/pc/src/tickets/stock.ts) 未直接用 `diffVenueDocuments` 替换。原因：`diffVenueDocuments` 将纯位置偏移（`moved`）与任何站区容量变化（`capacityChanged`）均视作冲突，而售票业务允许微调座位坐标和**扩容**站区容量，仅禁止删除/改价/改排座号及将容量调低至已售数量以下，同时需要校验 `section` / `area` 名称变更。
- **中文工具名与本地化标签**：SDK 0.20 将 `TOOL_DESCRIPTORS[].defaultLabel` 与 `DEFAULT_VENUE_ERROR_MESSAGES` 中性化为英文，宿主保留 `TOOL_LABELS_BY_ID` / `BLOCK_KIND_NAMES` 与 `createViewerLabels`。
- **业务复合座位过滤**：`Control.vue`、`sales.ts` 与 `places.ts` 筛选条件依赖票种、价区、库存预留、已售、距舞台距离等业务字段，而非仅 `VenueSeat` 静态属性，因此保留应用层索引，未迁移至 `querySeats`。
- **无事务/实体注册表改造需求**：PC/H5 当前未自建批量事务/撤销合并栈，也未使用自定义 `renderHooks.drawEntity` 或绕过封装直接操作内部 Pixi 实例，因此无需引入 `beginTransaction` 或 `createEntityRegistry`。

## 四、验证

```bash
npm run verify
```

涵盖 `typecheck`、`test:docs`、`test:core`、`test:scenarios`、`test:data`、`test:http`、`test:contract`、`test:pc`、`test:h5`。
