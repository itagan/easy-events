# 自研场馆 SDK 或替换核心实现指南

[开发手册](README.md) · [技术架构](architecture.md) · [独立 SDK 契约](sdk.md) · [OpenAPI 3.1](api/openapi.yaml) · [三层解耦与版本发布](api/decoupled-publishing.md)

EasyEvents 以 **PixiJS 8（`pixi.js`）** 作为核心 WebGL 渲染引擎，`@itagan/venue-engine` 与 `@itagan/venue-seating` 作为辅助核心 SDK。两者之间通过**纯 JSON 数据契约**与**薄适配层**解耦，因此你可以：
- 只参考思路，从零自研一套轻量场馆 SDK；
- 用自有几何/渲染实现替换 `@itagan/venue-engine` 的全部或局部能力；
- 保留 PC 编辑器、H5 选座端与后端服务中的任意层独立复用。

---

## 1. 先守住三条最小兼容边界

无论自研或替换哪一层，只要保持以下 3 条契约不变，上下游模块就能无缝对接：

1. **纯数据契约（`Plan` / `VenueDocument`）**：
   - 编辑态真源为 `Plan`（`areas → blocks → overrides`）；只读渲染与投影模型为 `VenueDocument`（`floors / entities / seats / presentation`）。
   - 字段规范见 [docs/model.md](model.md) 与 [docs/api/openapi.yaml](api/openapi.yaml)（可通过 `npm run test:contract` 自动校验）。
2. **不透明稳定身份（`place_id` / `seatId`）**：
   - 座位 ID 优先取 `block.seatIds[key]`，其次 `${seatNamespace || block.id}/${key}`。
   - **禁止业务方通过解析字符串反推楼层、排号或列号**；旋转、平移、改号、拆分与合并必须保留既有座位身份。
3. **语义状态透传（`disabled` / `tags` / `accessible` / `companion`）**：
   - `disabled: true` 表示物理不可用（保留槽位与身份，区别于 `removed: true` 物理移除）；`tags: string[]` 为宿主自定义标签。
   - 未知可选字段在序列化、后端存储与回显时必须原样透传。

---

## 2. 按能力分层抽取或自研（推荐顺序）

不必一次性重写整个 SDK，建议按下面 5 层自底向上按需实现：

| 层级 | 核心输入 → 输出 | 最小自研职责 | 替代思路 |
| --- | --- | --- | --- |
| **L1 · 几何与坐标** | `Block + (row, col)` → `{ x, y, angle }` | `world()` / `local()` 平面旋转平移、镜像、弧形/扇形/椭圆/多点曲线采样、多边形包围框与点包含测试（`insidePolygon`）。 | 纯 TypeScript 数学函数，零框架依赖，最容易独立抽取。 |
| **L2 · 排座展开与编号** | `Block` → `Seat[]` | 根据 `rowCount`、过道切点 `aisles`、`removed` / `excluded`、`numbering` 规则展开座位列表与展示编号；输出稳定的 `seatId`。 | 前后端共用同一份纯函数展开逻辑，确保 PC / H5 / 服务端一致。 |
| **L3 · 校验与差异比对** | `(prevDoc, nextDoc)` → `Report` | 基础结构校验（`validate`）、同区域同分区重号检测（`numberConflict`）、版本发布冲突差异（删除、改号、属性变更、站区缩容）。 | 可对接 `POST /shows/:showId/apply-version` 的精细化门禁。 |
| **L4 · PixiJS 8 渲染与拾取** | `VenueDocument + stylesMap` → Canvas | 基于 `pixi.js` 绘制分层图元、远景 LOD 缓存、视口缩放平移、空间索引拾取命中、以及增量状态着色（仅更新变更的 `placeId`）。 | 也可用 Canvas 2D、SVG（小场馆）或 Three.js（3D）直接消费 `VenueDocument`。 |
| **L5 · 编辑交互与撤销历史** | 指针/键盘事件 → 命令事务 | 管理工具状态机（选择/单座/刷区/绘排/平移/测距）、拖动快照与 `undo/redo` 栈、对齐吸附、拆分合并与 `fillBoundary` 联动填充。 | 通过 `StateFactory` 注入 Vue `ref/computed`（或 React/纯状态）。 |

---

## 3. EasyEvents 中对应的薄适配接入点

要替换 `@itagan/venue-engine` 或接入你自己的 SDK，主要只需修改以下 **5 个适配器文件**（无需改动业务页面 UI）：

| 端 / 模块 | 适配文件 | 职责说明 |
| --- | --- | --- |
| **PC 编辑内核** | [apps/pc/src/editor.ts](../apps/pc/src/editor.ts) | 注入响应式状态，包装 `createEditor`、打开/切换图纸、保存草稿与定版版本。 |
| **PC 画布渲染** | [apps/pc/src/scene.ts](../apps/pc/src/scene.ts) | 挂载 PixiJS 8 场景、相机视口、图层叠加与重绘订阅。 |
| **PC 购票预览 Viewer** | [apps/pc/src/tickets/Buyer/useBuyerViewer.ts](../apps/pc/src/tickets/Buyer/useBuyerViewer.ts) | 将 `Plan` 转为只读 `VenueDocument`，同步库存色板与选区。 |
| **H5 移动端 Viewer** | [apps/h5/src/map/pixi.ts](../apps/h5/src/map/pixi.ts) | 封装移动端手势缩放、紧凑模式渲染、排号条投影与增量着色。 |
| **服务端校验与投影** | [apps/server/src/repo.ts](../apps/server/src/repo.ts) | 在草稿保存、版本定版与场次发布时调用 `toVenueDocument` / `validateVenueDocument` / `diffVenueDocuments`。 |

> **渐进式替换建议**：如果你只想先换掉某一部分（例如自己写渲染器或自己的连座推荐），保持 `Plan` 和 `VenueDocument` 类型兼容，仅替换上表中对应单个适配器即可，其余模块继续复用现有代码。

---

## 4. 怎么验证你的自研实现与 EasyEvents 兼容

仓库已内置一套不依赖特定 SDK 内部实现的契约与回归测试，替换后直接跑即可核对兼容性：

```sh
# 1. 校验 OpenAPI 3.1 结构、Plan / Block / Override / Disabled / Tags 序列化往返
npm run test:contract

# 2. 校验几何展开、编号、拆分合并、孤座与售出保护逻辑
npm run test:core

# 3. 校验演出/影院/会务多场景跨端推荐一致性
npm run test:scenarios

# 4. 校验 PC 数据层边界、HTTP 适配器与全量端到端流程
npm run test:data && npm run test:http
npm run test:pc && npm run test:h5

# 5. 校验后端 15 表、高并发锁座与三层解耦版本发布门禁（需隔离 *_test 库）
npm run test:mysql -w @ep/server
```
