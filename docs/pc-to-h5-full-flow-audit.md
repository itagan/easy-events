# PC → H5 全流程功能与交互全面排查报告

> **排查基线**：`easy-events` @ `main`（`1fe4ef7`，已接入 `@itagan/venue-engine` `0.13` / `f67d33e`）
> **工作分支**：`audit/pc-to-h5-full-flow`
> **排查范围**：PC 座位设计 → 票务关联与导出前检 → 售控台与订单 → H5 快照导入、地图渲染、选座与购票全链路（含前后端数据契约与 Mock/HTTP 一致性）。

---

## 一、全流程现状总览

| 阶段 | 核心模块 | 当前状态 | 关键风险 / 缺失 |
|---|---|---|---|
| **1. PC 座位设计** | `App.vue`、`editor.ts`、`scene.ts`、`VenueMinimap.vue` | 主干完整 | 无万人体育场预设模板；缺少 `Plan` 与 `VenueDocument` v2 扩展实体（T 台/FOH/检票口）建模入口 |
| **2. PC 票务关联与导出** | `TicketStudio.vue`、`sales.ts`、`preflight.ts`、`useH5Export.ts`、`h5-bundle.ts` | 主干完整 | **`checkClearance` 净距检查未在导出 UI 实际启用**；`TicketStudio` 开票体检与 `inspectShow` 口径分裂；`h5-bundle` 类型定义双端重复 |
| **3. PC 售控设置与订单** | `Control.vue`、`useStock.ts`、`Orders.vue`、`PrintMap.vue`、`useBuyerViewer.ts` | 刚迁至 `createSceneViewer` | **售控台不支持站区库存控盘（预留/释放）**；搜索筛选变化后残留隐藏选中项；无框选反选/按排快选；无批量导出售控报表 |
| **4. H5 渲染、选座与购票** | `bundle.ts`、`normalize.ts`、`demos.ts`、`ZoneOverview.vue`、`Seats.vue`、`TicketSheet.vue`、`Confirm.vue` | 主干完整、E2E 全通 | `demo-b` 多楼层 fixture 几何叠压导致「全部楼层」SVG 仅画首层；`pcShow` 导出字段未覆盖 `city`/`venueName`/`allowMove`/`office`；`Confirm.vue` 实名观演人仅为硬编码演示 |

---

## 二、问题与待优化清单（按优先级分级）

### P0 — 功能闭环缺口与易踩坑缺陷

#### P0-1. PC 导出前检未实际启用 `checkClearance` 净距检查
- **位置**：[preflight.ts](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/tickets/preflight.ts#L15-L115)、[useH5Export.ts](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/composables/useH5Export.ts#L95)
- **现状**：`inspectShow(plan, show, options)` 已支持 `options.minClearanceMeters` 并基于 `venue-engine@f67d33e` 原生 2D 零高度 `checkClearance` 返回非阻塞净距提示，但 **`useH5Export.ts:95` 调用时未传 `options`**，导致实际 UI 导出前检查从未触发过该能力。
- **建议**：在 `H5ExportDialog` 中增加可选开关或默认非阻塞阈值（如 `minClearanceMeters: 0.6`），并允许定位到间距不足的实体对。

#### P0-2. PC 售控台（`Control.vue`）完全过滤了站区（`standing`），无法做站区预留/扣减
- **位置**：[Control.vue](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/tickets/Control/Control.vue#L77)
- **现状**：`const places = inventory(props.plan).filter((p) => !p.standing);`。像「音乐俱乐部（360 站区 + 48 座）」或「Livehouse（1,200 站区 + 160 卡座）」在售控台切到站区楼层时，显示「指定座 0」、「当前范围没有符合条件的指定座」，运营无法查看站区剩余量或预留站区配额。
- **建议**：在售控台侧栏增加独立的「站立区配额/预留」分组面板（支持查看容量、已售、锁定、预留与按数量调整预留），避免与指定座 `ids` 批量框选混用。

#### P0-3. PC 售控台 `query` 搜索变化不会同步清理隐藏的选中项
- **位置**：[Control.vue](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/tickets/Control/Control.vue#L190-L220)
- **现状**：`watch([stock, band, filter], () => applySeatStates(false))` 只监听了 `stock`/`band`/`filter`，`selected` 计算属性虽然按 `visible` 过滤，但 **`ids.value` 与画布 `viewer.select(...)` 在 `query` 变化时未同步**，会出现画布上仍高亮旧座位但右侧显示已选数量变少的不一致。
- **建议**：补监听 `query`（或 `visible`），保持 `viewer.select(selected.value.map(p => p.id))` 与右侧已选列表严格一致，或在搜索时保留已选集合但明确提示「另有 N 座不在当前筛选中」。

#### P0-4. `PcH5Bundle` / `findStandingOverlaps` 在 PC 与 H5 双端重复定义
- **位置**：[apps/pc/src/tickets/h5-bundle.ts](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/tickets/h5-bundle.ts#L5-L57)、[apps/h5/src/data/bundle.ts](file:///Users/agan/Desktop/events/easy-events/apps/h5/src/data/bundle.ts#L28-L36)
- **现状**：PC 端 `show?: Show` 与 H5 端 `show?: PcShowInput` 各自维护一套结构相似但字段不完全一致的接口；`findStandingOverlaps` 封装重复。后续加字段（如 `allowMove`、`venueName`、`extension`）极易出现单端漏同步。
- **建议**：将 `PcH5Bundle` 契约及 `encodeH5Bundle` / `decodeH5BundleParam` 抽离到共享包（如 `@ep/scenarios` 或根目录共享模块）。

---

### P1 — 关键交互体验与数据一致性待优化

#### P1-1. `TicketStudio` 与 `H5ExportDialog` 的「开票前体检」口径分裂
- **位置**：[TicketStudio.vue](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/tickets/TicketStudio/TicketStudio.vue#L145-L163)、[preflight.ts](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/tickets/preflight.ts#L27-L128)
- **现状**：`TicketStudio` 内联手写了简化版 `preflight`（仅算总容量、可售、未关联、最高票房），不会提示**座号重复、站区重叠、套票组异常**；直到点击「导出给 H5」才调用 `inspectShow` 暴露阻塞项。
- **建议**：在 `TicketStudio` 的「开票前体检」卡片直接复用 `inspectShow` 摘要，并在「保存图与票务」前直观展示阻塞/非阻塞项数量与一键定位。

#### P1-2. `demo-b`（体育场）多楼层 fixture 世界坐标重叠导致「全部楼层」SVG 只能画首层
- **位置**：[ZoneOverview.vue](file:///Users/agan/Desktop/events/easy-events/apps/h5/src/components/ZoneOverview/ZoneOverview.vue#L39-L42) 及 `apps/h5/src/fixtures/demos.ts`
- **实测证据**（上一轮浏览器验证）：`demo-b` 中 `一层看台`（`105` `y:[2.28,10.32]`）与 `内场`（`A/B` `y:[-2.90,6.80]`）存在几何重叠，`二层看台`（`205` `y:[6.20,14.21]`）亦与 `A/B` 交叠 `0.60`。因此 `ZoneOverview` 在「全部楼层」下只画首层（仅显示 `主舞台/站区/A/B`），与 `demo-arena`（万人馆单层含内场+一层看台）体验不一致。
- **建议**：调整 `demo-b` fixture 的外围看台坐标（使其环绕内场无重叠，与 `demo-arena` 一致），或为 `ZoneOverview` 增加独立的 `overviewLayout` 归一化偏移。

#### P1-3. PC 售控台（`Control.vue`）缺少高效批量操作交互
- **现状与缺失**：
  1. **缺少「反选」与「按排/按分区一键选中」**：当前仅支持单击、拖框、`Shift` 追加与「全选筛选结果」。
  2. **缺少「已售 / 锁座」详情只读查看**：选中已售座位时仅能看到状态颜色，不能直接从座位反查对应订单（需手动打开「订单」弹窗翻找）。
  3. **缺少 Shift/Ctrl 跨框选操作提示**：右侧说明文案简短，用户切换「平移/框选」时缺乏明显画布光标样式反馈（`cursor: grab` vs `cursor: crosshair`）。
  4. **缺少 `Control.vue` 的 `focusSelection` 复用**：可向 SDK 提议内置 `viewer.focusSelection()`，删除宿主手工遍历 `getSeat` 算包围盒的代码。

#### P1-4. PC → H5 快照导出字段损失与 URL 体积提示
- **位置**：[demos.ts](file:///Users/agan/Desktop/events/easy-events/apps/h5/src/fixtures/demos.ts#L263-L294)、[useH5Export.ts](file:///Users/agan/Desktop/events/easy-events/apps/pc/src/composables/useH5Export.ts#L105-L119)
- **现状**：
  1. `buildCustomCatalogFromPlan` 会丢失 `pcShow.allowMove`、`pcShow.city`、`pcShow.venueName`、`pcShow.office`（若仅预览 H5 无需 `office`，但 `venueName`/`city` 应保留，避免被硬编码为 `PC 设计器同步预览` 或回退字符串）。
  2. `h5Url.value.length > 32 * 1024` 仅输出警告文字，但仍允许复制/打开超长链接；部分浏览器/微信 WebView 对 >16KB–32KB hash URL 会截断导致白屏。
- **建议**：补齐 `venueName`/`city` 映射；超长 URL 时默认引导下载 JSON 或提供一键本地 `localStorage`/后端草稿预览通道。

#### P1-5. H5 `Confirm.vue` 实名观演人与票务校验完善
- **位置**：[Confirm.vue](file:///Users/agan/Desktop/events/easy-events/apps/h5/src/pages/Confirm/Confirm.vue#L25-L77)
- **现状**：模拟观演人列表硬编码在组件内（未持久化到 store/localStorage），且 `toggleAttendee` 未强校验勾选人数是否等于 `requiredAttendeeCount`（买 3 张票默认只勾选了 1 个观演人也能提交订单）。
- **建议**：至少在 `requiredAttendeeCount > 1` 时给出人数提示或自动补齐演示提醒；将常用观演人持久化到 `localStorage`。

---

### P2 — 演进优化与缺失能力规划

#### P2-1. 统一收敛全仓 `toVenueDocument(plan)`（当前 27 处调用，含测试）
- **现状**：`apps/pc/src`（5 处）、`apps/h5/src`（4 处）、`apps/server/src`（3 处）以及测试脚本共 27 处直接调用 `toVenueDocument(plan)`。
- **建议**：在 `apps/pc` / `apps/h5` 内部按 `plan` 引用或 `revision` 缓存 `VenueDocument`（如 `normalize.ts` 已有 `docCache` 模式），减少切页/预检/导出时的重复全量转换。

#### P2-2. PC 座位图库缺失「万人体育场」内置预设模板
- **现状**：内置 6 个模板最大仅 `音乐俱乐部（408 人）` / `镜框剧场（330 人）`，虽然工具栏有「体育场」看台绘制工具，但演示与压测大场馆全流程（PC 设计 → 导出 → 售控 → H5）需要手工搭场。
- **建议**：增加 1 个「大型体育馆（~2,000–5,000 席 + 多看台 + 站区）」模板，方便开箱验证 PC → H5 大场景性能。

#### P2-3. PC 售控台、编辑器与 H5 未接入 0.13 特色能力
- **自定义实体绘制（`drawEntity`）**：PC 编辑器与 H5 查看器已具备同构 `renderHooks.drawEntity`，后续可在 `Plan` 模型引入 `x-t-stage`、`x-foh`、`x-vip-box` 等特色演出设施。
- **入场避障导览（`extractRoutingLayout` + `setRouteOverlays`）**：待录入检票口/楼层连接器（`FloorConnector`）后，可在 H5 票夹/选座页提供「检票口 → 座位」路线指引。
- **无障碍/视线受限席自动化标记**：可结合 `checkEntitySightlines` 在 `preflight.ts` 中自动识别被柱体/调音台遮挡的「视野受限席」。

#### P2-4. H5 `ZoneOverview` 交互与无障碍增强
- 当前 SVG 看台块点击仅绑定 `@click`，建议补充键盘可访问性（`role="button"`、`tabindex="0"`、`@keydown.enter`、`aria-label` 含余票与起价），并在 `isDimmed` 置灰时降低误点概率。

---

## 三、建议迭代排期（可直接拆分执行）

1. **Iteration A（P0 闭环，预计最小改动）**
   - `useH5Export.ts` 接入 `minClearanceMeters` 并展示非阻塞净距提示；
   - `Control.vue` 修复 `query` 变化时 `ids`/画布选区同步，并补充画布 `cursor` 模式反馈；
   - 抽取共享 `PcH5Bundle` / `encodeH5Bundle` / `decodeH5BundleParam`。
2. **Iteration B（P1 体验升级）**
   - `Control.vue` 增加站立区余量与预留操作面板，以及反选/按排快选；
   - `TicketStudio.vue` 复用 `inspectShow` 统一开票前体检；
   - 修正 `demo-b` fixture 外围看台坐标以支持「全部楼层」完整分布图；
   - `buildCustomCatalogFromPlan` 补齐 `venueName`/`city` 等字段，`Confirm.vue` 校验观演人数量提示。
3. **Iteration C（P2 长期演进）**
   - 补充「大型体育馆」内置模板；
   - 引入 `x-*` 自定义设施建模并试点同构 `drawEntity` + `extractRoutingLayout` 入场导览。
