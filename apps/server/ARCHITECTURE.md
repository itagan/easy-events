# EasyEvents 后端架构与表字段设计文档 (`@ep/server`)

本文档对应 [schema.sql](schema.sql) 与 [src/](src/) 当前真实实现，描述 `@ep/server`（Hono + MySQL 8 InnoDB）的分层架构、核心数据流、并发控制策略及全部 **12 张表** 的完整字段字典。

---

## 1. 整体分层架构

```mermaid
flowchart LR
  PC["PC 编辑器 / 售控 (admin)"] -->|"Bearer + HTTP"| Hono["Hono 路由层 (src/routes/*)"]
  H5["H5 观众选座端 (buyer)"] -->|"Bearer + HTTP + Idempotency-Key"| Hono
  Hono --> Auth["鉴权与错误统一层 (auth.ts / errors.ts)"]
  Hono --> Repo["仓库层 (repo.ts / quota.ts)"]
  Hono --> Events["实时事件推送 (events.ts / SSE)"]
  Repo --> SDK["@itagan/venue-engine (几何校验与投影)"]
  Repo --> DB["MySQL 8 InnoDB (db.ts / withTx)"]
```

### 目录职责

| 文件 / 目录 | 职责 |
| --- | --- |
| [src/index.ts](src/index.ts) | 创建 Hono 应用、挂载路由、统一错误处理与 `/health` |
| [src/auth.ts](src/auth.ts) | 解析 Bearer token，区分 `admin` / `buyer` 角色 |
| [src/db.ts](src/db.ts) | MySQL 连接池、`withTx` 事务封装、`schemaStatements`、`sweepExpiredLocks` |
| [src/repo.ts](src/repo.ts) | 统一读写规范化表：`syncVenuePlaces`、`syncShowSnapshot`、`loadWireShow`、`loadShowPlaces`、`loadShowPricing` |
| [src/quota.ts](src/quota.ts) | 基于 `orders` + 未消费 `locks` 的 `JSON_TABLE` 聚合与 `show_tickets.quota` 计算余量 |
| [src/events.ts](src/events.ts) | 内存态库存变更增量记录，驱动 SSE 与 `sinceVersion` 增量拉取 |
| [src/routes/plans.ts](src/routes/plans.ts) | `GET /plans`、`GET /plans/:planId`、`PUT /plans/:planId`（母图与场次原子保存） |
| [src/routes/shows.ts](src/routes/shows.ts) | `GET /plans/:planId/shows`、`GET /shows/:showId/catalog`、`GET /shows/:showId/inventory`、`PUT /shows/:showId/place-bands`、`PUT /shows/:showId/pricing` |
| [src/routes/trade.ts](src/routes/trade.ts) | `POST /shows/:showId/locks`、`POST /shows/:showId/orders`、`DELETE /shows/:showId/locks/:lockId` 等交易接口 |
| [src/routes/control.ts](src/routes/control.ts) | `GET /shows/:showId/control`、`POST /shows/:showId/holds`（运营预留与释放） |
| [src/routes/events.ts](src/routes/events.ts) | SSE 库存变更推送 |

---

## 2. 核心设计原则

1. **物理座位与票务定价彻底分离**：
   - `venue_places` / `show_places` 只存物理属性（楼层、排块、排座号、过道、轮椅/陪同、容量），**不含任何价格、票种或库存字段**。
   - 价位区归属独立落在 **`show_place_bands`**（`(show_id, place_id) -> band_id`）。
   - 票种与定价规则独立落在 `show_price_bands`、`show_tickets` 与 `show_band_ticket_links`。
2. **保留每场独立编辑座位图能力**：
   - 每场演出拥有独立的 `show_places` 物理快照与 `shows.layout_json` 几何布局，可在保存场次时独立调整而互不污染。
3. **`layout_json` 仅作几何渲染快照**：
   - PixiJS / Viewer 渲染与编辑器回显需要曲线、扇形角度、椭圆参数等几何元数据，保留在 `workspaces.layout_json` / `shows.layout_json`；所有业务真源均在关系表中（已彻底移除 `show_json`）。
4. **锁座热路径零 JSON 反序列化**：
   - `POST /shows/:showId/locks` 直接从 `show_places`、`show_place_bands`、`show_tickets`、`show_band_ticket_links` 和 `inventory_places` 读取校验，无需解析 `layout_json` 或调用 `toVenueDocument`。
5. **并发安全与幂等**：
   - 所有写入操作先 `SELECT ... FROM shows WHERE show_id = ? FOR UPDATE` 串行化场次级操作并调用 `sweepExpiredLocks` 回收过期锁；
   - 多座位行锁按 `place_id ASC` 排序避免死锁；
   - 写接口结合 `idempotency_keys`（`scope_key` + `payload_hash`）保证请求幂等与冲突检测。

---

## 3. 数据库 ER 图（12 张表）

```mermaid
erDiagram
  WORKSPACES ||--o{ VENUE_PLACES : "physical places"
  WORKSPACES ||--o{ SHOWS : "template for"
  SHOWS ||--o{ SHOW_PLACES : "independent snapshot"
  SHOWS ||--o{ SHOW_PRICE_BANDS : "defines"
  SHOW_PLACES ||--o| SHOW_PLACE_BANDS : "assigned"
  SHOW_PRICE_BANDS ||--o{ SHOW_PLACE_BANDS : "contains"
  SHOWS ||--o{ SHOW_TICKETS : "offers"
  SHOW_PRICE_BANDS ||--o{ SHOW_BAND_TICKET_LINKS : "prices"
  SHOW_TICKETS ||--o{ SHOW_BAND_TICKET_LINKS : "linked via"
  SHOWS ||--o{ INVENTORY_PLACES : "tracks"
  SHOWS ||--o{ LOCKS : "locks"
  SHOWS ||--o{ ORDERS : "sells"
```

---

## 4. 表与字段设计字典

> 所有表统一使用 `InnoDB`、`utf8mb4` / `utf8mb4_unicode_ci`、UTC `DATETIME(3)`；金额统一为人民币**分（`INT`）**。

### 4.1 场馆母图域

#### `workspaces`（场馆母图）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `plan_id` | `VARCHAR(128)` | `PK` | 母图 ID |
| `name` | `VARCHAR(255)` | `NOT NULL` | 场馆/图名称 |
| `layout_json` | `JSON` | `NOT NULL` | 画布几何布局与编辑器回显快照 |
| `revision` | `INT` | `NOT NULL DEFAULT 1` | 乐观锁版本号 |
| `updated_at` | `DATETIME(3)` | `NOT NULL` | 最后更新时间（自动维护） |

#### `venue_places`（母图物理座位/站区表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `plan_id` | `VARCHAR(128)` | `PK, FK → workspaces` | 所属母图 |
| `place_id` | `VARCHAR(191)` | `PK` | 座位或站区 ID（不透明字符串） |
| `kind` | `ENUM('seat','standing')` | `NOT NULL` | 位置类型：指定座 / 站区 |
| `floor_id` | `VARCHAR(128)` | `NOT NULL` | 楼层/物理区域 ID |
| `entity_id` | `VARCHAR(128)` | `NOT NULL` | 排块/看台/站区实体 ID |
| `name` | `VARCHAR(255)` | `NULL` | 站区名称（`seat` 为 `NULL`） |
| `row_label` | `VARCHAR(64)` | `NULL` | 展示排号 |
| `seat_label` | `VARCHAR(64)` | `NULL` | 展示座号 |
| `row_index` | `INT` | `NULL` | 排索引（0-based） |
| `column_index` | `INT` | `NULL` | 列索引（0-based） |
| `aisle_before` | `TINYINT(1)` | `NOT NULL DEFAULT 0` | 该座前是否有过道 |
| `accessible` | `TINYINT(1)` | `NOT NULL DEFAULT 0` | 是否轮椅席位 |
| `companion` | `TINYINT(1)` | `NOT NULL DEFAULT 0` | 是否陪同席位 |
| `capacity` | `INT` | `NOT NULL DEFAULT 1` | 容量（`seat` 固定 1） |

- 索引：`idx_venue_places_floor_entity (plan_id, floor_id, entity_id)`

---

### 4.2 场次独立快照域

#### `shows`（场次元信息与规则）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `show_id` | `VARCHAR(128)` | `PK` | 场次 ID |
| `plan_id` | `VARCHAR(128)` | `NOT NULL` | 来源母图 ID |
| `name` | `VARCHAR(255)` | `NOT NULL` | 场次名称 |
| `currency` | `CHAR(3)` | `NOT NULL DEFAULT 'CNY'` | 币种 |
| `time_zone` | `VARCHAR(64)` | `NOT NULL DEFAULT 'Asia/Shanghai'` | 场次时区 |
| `starts_at` | `DATETIME(3)` | `NULL` | 开演时间（UTC） |
| `order_limit` | `INT` | `NULL` | 整单张数上限（`NULL` 表示不限） |
| `prevent_singles` | `TINYINT(1)` | `NOT NULL DEFAULT 0` | 是否启用防孤座 |
| `extra_name` | `VARCHAR(255)` | `NULL` | 可选附加项名称（如节目册） |
| `extra_price_cents` | `INT` | `NULL` | 可选附加项单价（分） |
| `sale_groups_json` | `JSON` | `NULL` | 打包售卖组规则（如整桌售卖） |
| `revision` | `INT` | `NOT NULL` | 配置修订号（用于交易防过期） |
| `layout_json` | `JSON` | `NOT NULL` | 本场可独立编辑的画布几何快照 |
| `stock_version` | `INT` | `NOT NULL DEFAULT 1` | 库存变更递增版本号（用于增量同步/SSE） |
| `updated_at` | `DATETIME(3)` | `NOT NULL` | 最后更新时间 |

- 索引：`idx_shows_plan_starts (plan_id, starts_at)`

#### `show_places`（场次物理座位/站区独立快照）

字段、主键结构与 `venue_places` 对称，仅归属键替换为 `show_id`（外键 `fk_sp_show → shows.show_id ON DELETE CASCADE`）。

- 索引：`idx_show_places_floor_entity (show_id, floor_id, entity_id)`

---

### 4.3 场次票务与定价关联域

#### `show_price_bands`（场次价位区字典）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `show_id` | `VARCHAR(128)` | `PK, FK → shows` | 场次 ID |
| `band_id` | `VARCHAR(128)` | `PK` | 价位区 ID |
| `name` | `VARCHAR(255)` | `NOT NULL` | 价位区名称 |
| `color` | `VARCHAR(32)` | `NOT NULL` | 展示色值（如 `#10b981`） |
| `sort_order` | `INT` | `NOT NULL DEFAULT 0` | 显示顺序 |

#### `show_place_bands`（场次位置 → 价位区关联表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `show_id` | `VARCHAR(128)` | `PK` | 场次 ID |
| `place_id` | `VARCHAR(191)` | `PK` | 位置 ID（`FK → show_places`） |
| `band_id` | `VARCHAR(128)` | `NOT NULL` | 价位区 ID（`FK → show_price_bands`） |

- 索引：`idx_spband_band (show_id, band_id)`（支持按价位区高效检索与统计）

#### `show_tickets`（场次票种表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `show_id` | `VARCHAR(128)` | `PK, FK → shows` | 场次 ID |
| `ticket_id` | `VARCHAR(128)` | `PK` | 票种 ID |
| `name` | `VARCHAR(255)` | `NOT NULL` | 票种名称（如全价票、学生票） |
| `description` | `TEXT` | `NULL` | 票种说明 |
| `price_cents` | `INT` | `NOT NULL` | 票种基础单价（分） |
| `per_order` | `INT` | `NULL` | 单笔限购（`NULL` 不限） |
| `quota` | `INT` | `NULL` | 跨价位区总量配额（`NULL` 不限） |
| `sort_order` | `INT` | `NOT NULL DEFAULT 0` | 排序 |

#### `show_band_ticket_links`（价位区 × 票种定价关联表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `show_id` | `VARCHAR(128)` | `PK` | 场次 ID |
| `band_id` | `VARCHAR(128)` | `PK, FK → show_price_bands` | 价位区 ID |
| `ticket_id` | `VARCHAR(128)` | `PK, FK → show_tickets` | 票种 ID |
| `price_cents` | `INT` | `NULL` | 分区覆盖价（分）：`NULL` 继承票种原价，`0` 表示免费 |

---

### 4.4 库存、交易与幂等域

#### `inventory_places`（场次位置库存）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `show_id` | `VARCHAR(128)` | `PK, FK → shows` | 场次 ID |
| `place_id` | `VARCHAR(191)` | `PK` | 位置 ID |
| `kind` | `ENUM('seat','standing')` | `NOT NULL` | 位置类型 |
| `capacity` | `INT` | `NOT NULL DEFAULT 1` | 总容量 |
| `held` | `INT` | `NOT NULL DEFAULT 0` | 运营预留数量 |
| `locked` | `INT` | `NOT NULL DEFAULT 0` | 观众临时锁座数量 |
| `sold` | `INT` | `NOT NULL DEFAULT 0` | 已售数量 |
| `hold_reason` | `VARCHAR(255)` | `NULL` | 运营预留原因 |

#### `locks`（临时锁座表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `lock_id` | `VARCHAR(128)` | `PK` | 锁座单 ID |
| `show_id` | `VARCHAR(128)` | `NOT NULL, FK → shows` | 场次 ID |
| `owner_id` | `VARCHAR(128)` | `NOT NULL` | 锁定人 ID |
| `revision` | `INT` | `NOT NULL` | 锁座时的场次修订号 |
| `items_json` | `JSON` | `NOT NULL` | 锁定明细（`placeId`, `ticketId`, `qty`, `unitCents`, `lineCents`） |
| `subtotal_cents` | `INT` | `NOT NULL` | 小计金额（分） |
| `expires_at` | `DATETIME(3)` | `NOT NULL` | 过期时间（UTC） |
| `consumed` | `TINYINT(1)` | `NOT NULL DEFAULT 0` | 是否已转订单（1 已消费） |
| `created_at` | `DATETIME(3)` | `NOT NULL` | 创建时间 |

- 索引：`idx_locks_show_exp (show_id, consumed, expires_at)`

#### `orders`（订单表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `order_id` | `VARCHAR(128)` | `PK` | 订单号 |
| `show_id` | `VARCHAR(128)` | `NOT NULL, FK → shows` | 场次 ID |
| `lock_id` | `VARCHAR(128)` | `NOT NULL, UK` | 对应锁座单 ID（唯一约束防重复下单） |
| `owner_id` | `VARCHAR(128)` | `NOT NULL` | 下单人 ID |
| `revision` | `INT` | `NOT NULL` | 下单时的场次修订号 |
| `version` | `INT` | `NOT NULL DEFAULT 1` | 订单版本 |
| `items_json` | `JSON` | `NOT NULL` | 下单快照（含成交单价与座号） |
| `extra_qty` | `INT` | `NOT NULL DEFAULT 0` | 附加项数量 |
| `extra_cents` | `INT` | `NOT NULL DEFAULT 0` | 附加项总价（分） |
| `total_cents` | `INT` | `NOT NULL` | 订单总价（分） |
| `created_at` | `DATETIME(3)` | `NOT NULL` | 创建时间 |

- 索引：`uk_orders_lock (lock_id)`、`idx_orders_owner (owner_id, created_at)`

#### `idempotency_keys`（请求幂等表）

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `scope_key` | `VARCHAR(255)` | `PK` | 作用域键（如 `POST:/shows/:id/locks:<user>:<key>`） |
| `payload_hash` | `CHAR(64)` | `NOT NULL` | 请求体 SHA-256（防止同键不同参） |
| `status` | `INT` | `NOT NULL` | HTTP 响应状态码 |
| `response_json` | `JSON` | `NOT NULL` | 缓存的响应 JSON |
| `created_at` | `DATETIME(3)` | `NOT NULL` | 创建时间 |
