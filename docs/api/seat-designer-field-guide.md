# 座位设计器核心接口与字段详细说明

[接口总览](README.md) · [OpenAPI 3.1](openapi.yaml) · [保存/回显字段对齐](seat-map-contract.md) · [转换实现](../../apps/pc/src/data/http/seatMapContract.ts)

本文档面向前后端联调，逐层说明 EasyEvents 座位设计器及关联核心接口的**字段含义、用途、类型、是否必须与缺失影响**。业务归属与流程字段（如主办方、项目、启用状态、模板标记、备注）不属于设计器核心契约，由外层业务宿主自行维护。

---

## 1. 核心接口分工

| 接口（`/api/v1` 基准） | 方向 | 职责 |
|---|---|---|
| `GET /plans` | 读 | 列出母图摘要（图库页） |
| `GET /plans/{planId}` | 读 | 读取完整工作区（母图 `plan` + 并发版本 `revision` + 场次绑定 `bindings`） |
| `PUT /plans/{planId}` | 写 | 原子保存母图、并发版本校验、展开物理座位索引、保护已售/已锁座位 |
| `GET /shows/{showId}/catalog` | 读 | 观众端场次快照、价位与票种规则 |
| `GET /shows/{showId}/inventory` | 读 | 实时库存与 `stockVersion` / `revision` |
| `POST /shows/{showId}/locks` | 写 | 按稳定 `placeId` 锁座（校验版本、余量与规则） |
| `POST /shows/{showId}/orders` | 写 | 锁转订单（记录购票时的 `placeId` 与 `revision`） |
| `POST /shows/{showId}/orders/{orderId}/moves` | 写 | 换座（校验 `Order.version` 与同价位/空闲条件） |

> 若后端采用关系型拆表（图/区域/元素/座位/价格带）实现保存与回显，可直接使用 [seatMapContract.ts](../../apps/pc/src/data/http/seatMapContract.ts) 完成双向映射与兼容性检查。

---

## 2. 图主体（`Plan` + `Workspace`）

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `id` | `id` | `string` | **必** | 座位图唯一标识（客户端创建或服务端返回） | 无法定位、覆盖更新或建立外键关联 |
| `name` | `mapName` | `string` | **必** | 座位图名称，用于图库、标题与回显 | 无法展示与区分不同母图 |
| `version` | —（固定 `1`） | `number` | **必** | **SDK 图格式 schema 版本**（当前固定 `1`，**勿与并发版本混用**） | SDK `toVenueDocument` 校验直接报 `INVALID_ARGUMENT` |
| `revision` | `mapVersion` | `integer` | **必** | **并发乐观锁版本**（创建传 `0`，每次成功保存递增 `1`） | 多人/多标签同时编辑会静默互相覆盖 |
| `metersPerUnit` | `metersPerUnit` | `number` | **必** | 比例换算系数（1 画布单位 = 多少米，默认 `0.03`） | 缺失后坐标、尺寸、缩放阈值、座号显示临界值（`seatLabelPitch`）与 2.5D 视线语义失真，只能按默认 `0.03` 兜底 |
| `areas` | `areas[]` | `Area[]` | **必** | 区域（楼层/页签）有序数组 | 无内容，无法渲染 |
| `bands` | `bands[]` | `Band[]` | **必** | 价格带/样式组有序数组 | 元素与座位引用失效，SDK 校验失败 |

---

## 3. 区域 / 楼层（`Area`）

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `id` | `id` | `string` | **必** | 区域唯一标识，供 `VenueSeat.floorId` 和实体归属引用 | 跨层筛选、投影和实体索引错乱 |
| `name` | `areaName` | `string` | **必** | 区域/楼层页签名称（如 `1F`、`一层`） | 页签无文字 |
| 数组下标 | `displayOrder` | `integer` | **必** | 页签展示顺序（从 `0` 递增） | 回显页签顺序乱序 |
| `elevation` | —（按需） | `number` | 按需 | 楼层海拔高度（米），用于多层 2.5D 视图与视线计算 | 默认 `0`，单层场景无影响；多层场景会压扁在同一平面 |
| `blocks` | `blocks[]` | `Block[]` | **必** | 该区域包含的全部元素集合 | 该楼层为空 |
| — | `focalX` / `focalY` | `number` | 暂缓 | 切页签默认聚焦坐标（EasyEvents 未启用） | 无影响，默认自动 `fit` 全场 |

---

## 4. 元素 / 区块（`Block`）

### 4.1 通用几何与归属

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `id` | `id` / `clientBlockId` | `string` | **必** | 元素唯一标识，供座位 `entityId`、锁座保护与增量投影定位 | 无法关联下属座位，增量更新退化为全量 |
| `kind` | `blockType` | enum | **必** | 元素类型：`rows` / `table` / `standing` / `stage` / `text` / `boundary` | 无法区分元素渲染与展开规则 |
| `name` | `blockName` | `string` | **必** | 元素名称（如 `A区`、`VIP圆桌`） | 列表与画布标签不可读 |
| `band` | `bandId` | `string` | **必** | 默认价格带 ID（指向 `bands[].id`） | 颜色、票档映射与统计失效（`standing`/`rows`/`table` 校验报错） |
| `x` / `y` | `blockX` / `blockY` | `number` | **必** | 基准坐标（画布单位） | 元素全部重叠在原点 |
| `w` / `h` | `blockW` / `blockH` | `number` | **必** | 宽高尺寸（画布单位） | 舞台/站区/文本/边界尺寸异常 |
| `rotation` | `blockRotation` | `number` | **必** | 顺时针旋转角度（度） | 角度归零，扇形/斜向场馆变形 |
| `section` | `sectionName` | `string` | 推荐 | 分区显示名称（用于画布分组标注） | 仅丢失分区文案，不影响坐标与售票 |

### 4.2 排/座规格（`kind = "rows"`）

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `rows` | `rowCount` | `integer` | **必** | 排数（≥ 1） | 无法生成排座，校验报错 |
| `cols` | `seatsPerRow` | `integer` | **必** | 基准每排座位数（≥ 1） | 无法生成排座，校验报错 |
| `step` | `rowSpacing` | `number` | **必** | 排间距（画布单位，> 0） | 排重叠或 SDK 报错 |
| `gap` | `seatSpacing` | `number` | **必** | 座间距（画布单位，> 0） | 座重叠或 SDK 报错 |
| `curve` | `blockCurve` | `number` | **必** | 排弯曲/弧度参数（`0` 为直排） | 弧形排被拉直，布局失真 |
| `extra` | `extraSeatsPerRow` | `number` | **必** | 每排递增座位数（扇形/梯形） | 梯形/扇形区座位数与形状错误 |

### 4.3 编号与过道（`rows` / `table`）

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `letters` | `rowLabelStyle` | `boolean` | **必** | 排号使用字母（`true` → `"letter"`）或数字（`false` → `"number"`） | `A/B/C` 与 `1/2/3` 混淆 |
| `numbering` | `seatNumberingStyle` | `string` | **必** | 座号规则（如连续、奇偶等） | 座位显示标签与现场不符 |
| `reverse` | `numberingDirection` | `boolean` | **必** | 编号方向（`true` → `"rtl"`，`false` → `"ltr"`） | 左右座号完全反转 |
| `start` | `firstSeatNumber` | `integer` | **必** | 起始座号 | 座号整体偏移 |
| `first` | `firstRow` | `integer` | **必** | 起始排号 | 排号整体偏移 |
| `aisles` | `aislesAfterSeats` | `string` | **必** | 过道位置表达式（逗号分隔） | 过道间距丢失，相邻座位挤在一起 |

### 4.4 特殊元素专属字段

| 字段 | 关系型映射 | 适用 `kind` | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `polygon` | `blockPolygon` | `standing` / `boundary` | **必** | 多边形顶点（`{ x, y }[]`） | 退化为默认矩形，无法还原异形边界 |
| `objectType` | `objectType` | `stage` / 物体 | **必** | 物体子类型（如舞台、控制台等） | 样式与语义退化 |
| `tableShape` | `blockShape` | `table` | **必** | 桌子形状（如 `round` 圆桌） | 桌形回显错误 |
| `cols` | `chairCount` | `table` | **必** | 每桌座位数（椅数） | 圆桌座位数丢失或错误 |
| `capacity` | `blockCapacity` | `standing` | **必** | 站区核定容量（人数） | 站区无法控制超卖 |

### 4.5 稳定身份与无损回显扩展字段（**后端需重点评估**）

| 字段 | 关系型映射 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|
| `seatNamespace` | `seatNamespace` | **高优先级（涉售票必）** | 稳定座位 ID 命名空间 | 拆分/合并区块后重新生成的座位 ID 可能与历史订单脱钩 |
| `seatIds` | `seatIds` | **高优先级（涉售票必）** | 槽位 key → 稳定座位 ID 的映射表 | 同上，历史引用无法保持身份稳定 |
| `overrides[key].removed` | `removedSeatKeys` | **高优先级（涉售票必）** | 已移除但保留编号空缺的座位 key（格式 `rowIdx-colIdx`） | 回显时要么重排座号（4 号变 3 号），要么重新长出已删除座位 |
| `kind = "boundary"` | `blockType` | 按需 | 分区边界引导元素 | 后端无此类型时边界无法回显 |
| `rowBands` | `rowBands` | 按需 | 逐排价格带映射（`{ [rowIndex]: bandId }`） | 退化为整块统一价格带，逐排改价丢失 |
| `path` | `path` | 按需 | 自由曲线排控制点数组 | 自由曲线排无法还原 |
| `mirrored` | `mirrored` | 按需 | 镜像翻转排标记 | 回显方向翻转丢失 |
| `rowOffsets` | `rowOffsets` | 按需 | 逐排水平偏移数组 | 错排/交错布局被拉齐 |

---

## 5. 展开物理座位（`VenueSeat` / `SeatMapSeatDto`）

座位列表由 SDK `toVenueDocument(plan)` 根据 `Block` 参数**确定性展开**，用于后端库存表、锁座、订单引用与统计。

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `id` | `sourceSeatId` / `place_id` | `string` | **必** | 稳定座位身份 ID，全系统锁座/订单/实时状态唯一键 | 前后端状态同步与订单关联完全失效 |
| `entityId` | `blockId` | `string` | **必** | 所属元素 ID | 无法反查区块归属与增量重绘 |
| `rowLabel` | `rowLabel` | `string` | **必** | 排标签（如 `A`、`1`） | 无法展示与检票定位 |
| `seatLabel` | `seatLabel` | `string` | **必** | 座位显示标签（如 `12`） | 无法展示与检票定位 |
| — | `seatNumber` | `integer \| null` | 推荐 | 从 `seatLabel` 解析的纯数字座号，便于排序 | 仅影响 SQL 数值排序 |
| `position.x / z` | `posX / posY` | `number` | **必** | 世界坐标（`toVenueDocument` 输出米制；`seatMapContract.ts` 按 `metersPerUnit` 换算回画布单位） | 位置错误或与画布不一致 |
| `styleId` | `bandId` | `string` | **必** | 该座位的最终价格带 ID（已合并 `Block.band`、`rowBands` 与单座覆盖） | 票价、颜色与余量统计错误 |
| `accessible` / `companion` | `seatFlag`（`0/2/3`） | `boolean` | **必** | 无障碍轮椅席与陪同席属性（关系型 `seatFlag` 编码：0 普通 / 2 轮椅 / 3 陪同；**若同时为真建议保留两个布尔列**） | 无障碍选座规则与配对校验失效 |
| `overrides[key].note` | `seatNote` | `string` | 推荐 | 单座备注（如“视线受阻”“无障碍通道旁”） | 购票前提示与现场备注丢失 |

---

## 6. 价格带（`Band`）

| 字段 | 关系型映射 | 类型 | 必须 | 含义与用途 | 缺失影响 |
|---|---|---|---|---|---|
| `id` | `id` | `string` | **必** | 价格带唯一标识 | 区块与座位引用失效 |
| `name` | `name` | `string` | **必** | 价格带名称（如 `VIP`、`标准`） | 图例与票档绑定界面无文字 |
| `color` | `color` | `string` | **必** | 十六进制颜色值 | 座位图无法按票价着色 |
| 数组下标 | `displayOrder` | `integer` | **必** | 展示顺序（从 `0` 递增） | 图例排序不稳定 |
| 统计聚合 | `seatCount` | `integer` | 回显推荐 | 按实际展开座位聚合的数量 | 仅影响概览统计展示，编辑态仍以实际展开 `seats[]` 为准 |

---

## 7. 并发控制与错误返回约定

| 场景 | HTTP | 必须返回字段 | 缺失影响 |
|---|---|---|---|
| 保存乐观锁冲突 | `409` | `code: "REVISION_CONFLICT"`、`currentRevision` | 前端无法区分版本过期与其他冲突，无法引导用户刷新合并 |
| 保存尝试删改已售/已锁座位 | `409` | `code: "REVISION_CONFLICT"`、`placeIds: string[]` | 前端无法高亮提示具体是哪些已售座位阻止了保存 |
| 写入接口幂等重试 | `Idempotency-Key` | 同键同内容返回首次结果；同键不同内容返回 `409` | 网络抖动或双击导致重复创建/锁座/下单 |

---

## 8. 给后端的推荐落地方式

1. **首期最稳妥方案（双层存储）**：
   - 新增原样透传的 `layoutJson` 字段保存完整 `Plan` 快照，作为**设计器无损回显唯一真相源**（一次解决 `metersPerUnit`、`seatNamespace`、`seatIds`、`Override.removed`、`boundary`、`rowBands`、`path`、`mirrored`、`rowOffsets` 全部问题）。
   - 同时保留关系型表（区域/元素/展开座位/价格带），在保存事务内同步生成，专供查询、统计、锁座、订单外键与已售座位保护。
2. **纯关系表方案（不存 `layoutJson`）**：
   - 至少补齐 `seatNamespace`、`seatIds`、`Override.removed`、`metersPerUnit` 与 `409` 冲突 `placeIds`。
   - 对于未补列的按需字段（`boundary`、`rowBands`、`path`、`mirrored`、`rowOffsets`），前端须通过 `inspectSeatMapCompatibility(plan)` 拦截提示或禁用对应编辑工具，避免“保存成功但重开变形”。
