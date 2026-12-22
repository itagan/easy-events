# SDK 0.14 接入反馈（easy-events）

> 对应上游 SDK：`venue-engine` `main` @ `dc93ac9`（`@itagan/venue-engine@0.14.0-alpha.0`）  
> 工作分支：`feat/sdk-0.14-upgrade`（基于 `main`，未合并）  
> 接入指南：[sdk-0.14-integration-guide.md](sdk-0.14-integration-guide.md)

---

## 一、升级与接入范围

### 1. 依赖与版本记录
- 在 `/Users/agan/Desktop/events/venue-engine`（`dc93ac9`，`dirty: false`）执行 `npm run pack:all` 生成 `itagan-venue-engine-0.14.0-alpha.0.tgz`（`156137` bytes，sha512 `cDjPLwwVXHhmf5O+YQvyOmzpToFt4r4ZFx3r6p/uIZc3qmK1QtEa5+IlMZKWTIRgwVAodTosFdYbPHDxYU5b+A==`）。
- 拷贝至 `vendor/itagan-venue-engine-0.14.0-alpha.0-dc93ac9.tgz`，删除旧包 `vendor/itagan-venue-engine-0.12.0-alpha.0-f67d33e.tgz`。
- 同步更新根目录 [package.json](../package.json) 及全部 4 个工作区子包（[apps/h5/package.json](../apps/h5/package.json)、[apps/pc/package.json](../apps/pc/package.json)、[apps/scenarios/package.json](../apps/scenarios/package.json)、[apps/server/package.json](../apps/server/package.json)）的 `@itagan/venue-engine` 依赖指向新 tarball，并执行 `npm install` 刷新 `package-lock.json`（实装版本校验为 `0.14.0-alpha.0`）。
- 同步更新 [sdk.md](sdk.md) 版本基线及 [local-sdk-alias.mjs](../config/local-sdk-alias.mjs) 注释。

### 2. 四项增强能力评估与接入结论

| 能力项 | 本轮是否接入 | 评估与改动说明 |
| --- | --- | --- |
| `focusSeats` / `focusSelection` | **部分接入** | [Control.vue](../apps/pc/src/tickets/Control/Control.vue) 中 `focusSelection()` 原先有 20 行手写多选座位包围盒计算（`minX/maxX/minZ/maxZ` + `focusBounds`），已替换为 `viewer.focusSeats(ids.value)`（单选仍保留 `viewer.focusSeat` 以保留跨楼层自动切换语义）。`@ep/h5` 的 [pixi.ts](../apps/h5/src/map/pixi.ts) 仅做单席/单区定位，`ZoneOverview.vue` 的包围盒计算服务于 SVG `viewBox` 而非 Pixi Viewer，无需改动。 |
| `findRoute(..., { layouts })` | **暂不接入** | 当前 `@ep/h5` / `@ep/pc` / `@ep/scenarios` / `@ep/server` 均未调用 `@itagan/venue-engine/routing`（`findRoute` / `setRouteOverlays`）。后续若上线「检票口到座位」场内导览，可直接使用 `extractRoutingLayout` 缓存楼层布局。 |
| `setPreviewShapes` / `projectMarkers` | **评估保留** | `@ep/h5` 已在 `createSceneViewer` 上使用 `current.projectMarkers()`。`@ep/pc` 主画布仍使用有状态编辑器 `createScene`（`@itagan/venue-engine/editor`），未接入无状态受控适配器 `mountObjectEditor`（`@itagan/venue-engine/objects`），因此本轮不做跨编辑器架构迁移。 |
| `VenueEntity.parametric` | **无回归通过** | 业务代码暂未写入/读取该字段；经 `test:core`、`test:scenarios`（5 个演出场馆模板）、`test:data`、`test:contract`、`test:pc`、`test:h5` 全量验证，现有 `VenueDocument` 校验与序列化无任何回归。后续可用于表达看台/区段参数化模板元数据。 |

---

## 二、验证结果

- **`npm run typecheck`**：全部通过（`@ep/scenarios`、`@ep/pc`、`@ep/h5`、`@ep/server` 均 0 报错）。
- **`npm run test:docs`**：全部通过（含本文件及 [sdk.md](sdk.md) 互链校验）。
- **`npm test`**：全部通过（Exit 0）：
  - `test:core`：13 组核心编辑/编号/库存/看台/曲排/对齐校验全部通过；
  - `test:scenarios`：会务与演出基线（镜框剧场 329、扇形看台 151、音乐俱乐部 50、宴会厅 116、临时场地 214 的 1–8 人推荐一致性）全部通过；
  - `test:data`、`test:http`、`test:contract`（16 operations、30 schemas）：全部通过；
  - `test:pc`：PC 端全部 13 个测试脚本（含 `tickets`、`stock`、`parity`、`library`、`http`、`performance` 等）通过；
  - `test:h5`：H5 领域规则、并发不变量及 Playwright 移动端 E2E（360px / 390px / 430px）通过。
- **`npm run build:pc && npm run build:h5`**：均构建成功（PC `4.36s`，H5 `2.17s`；`build:pc` 存在既有的 `index.js` > 500 kB chunk 体积提示，与 SDK 升级无关）。

---

## 三、API / 类型 / 行为问题（分级）

- **P0（阻塞 / 破坏性回归）**：无。
- **P1（需关注的功能/契约问题）**：无。
- **P2（轻微体验 / 文档 / 接入提示）**：
  1. **业务适配提示（文档侧）**：工作区 `apps/h5`、`apps/pc`、`apps/scenarios`、`apps/server` 的 `package.json` 各自声明了 `file:../../vendor/...tgz`，仅改根 `package.json` 时 `npm install` 会因旧 tarball 已删除而报 `ENOENT`。建议接入指南补充「同步替换 4 个工作区子包的 tarball 路径」。
  2. **SDK 行为细节（`focusSeats` 跨楼层语义）**：`focusSeats(seatIds)` 仅聚焦**当前楼层**内的座位（`seat.floorId !== floor` 会被过滤），若跨层返回 `false`；而 `focusSeat(id)` 会先切换楼层。在 [Control.vue](../apps/pc/src/tickets/Control/Control.vue) 中保留了单选走 `focusSeat` 的分支。建议在 `viewer.d.ts` 的 `focusSeats` JSDoc 中明确「仅统计当前楼层座位，不自动切层」。

---

## 四、对 `0.14` 稳定版的建议

1. 为 `focusSeats` / `focusSelection` 的 `FocusEntityOptions` 补充简短 JSDoc 说明（如「仅聚焦当前楼层座位、不自动切换楼层」及空集返回值含义），减少宿主误判。
2. 保持 `0.14` 对 `0.13` / `0.12` 的零破坏性兼容特性；如后续 `@ep/pc` 新增放置幽灵预览或跨入口寻路导览，将进一步实测 `setPreviewShapes` 与 `findRoute(..., { layouts })` 的大场馆性能表现。
