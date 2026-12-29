# EasyEvents 后端三层解耦架构与表设计文档 (`@ep/server`)

本文档对应 [schema.sql](schema.sql) 与 [src/](src/) 当前真实实现，描述 `@ep/server`（Hono + MySQL 8 InnoDB）围绕**「座位设计独立、场次发布衔接、库存订单可插拔」**构建的三层限界上下文、并发控制策略及全部 **15 张表** 的架构约束。

---

## 1. 三层限界上下文（Bounded Contexts）

```mermaid
flowchart TB
  subgraph Designer["1. 座位设计上下文 (Venue Designer — 独立空间底座)"]
    Plans["routes/plans.ts"] --> PlanTables["venue_plans / venue_plan_versions / venue_plan_places"]
  end

  subgraph ShowPublish["2. 场次与发布上下文 (Show & Publishing — 衔接桥梁)"]
    Shows["routes/shows.ts"] --> ShowTables["series / shows / show_places / 配价四表"]
    PlanTables -.->|"按 (plan_id, version_no) 绑定与升级"| Shows
  end

  subgraph Trade["3. 库存售控与订单上下文 (Inventory & Orders — 额外交易模块)"]
    Control["routes/control.ts"] --> StockTables["inventory_places"]
    Orders["routes/trade.ts"] --> TradeTables["inventory_places / locks / orders / order_items / idempotency_keys"]
    ShowTables -.->|"只读有效快照 (含 disabled=0)"| Orders
  end
```

### 核心边界不变量

1. **草稿保存与在售场次彻底解耦**：
   - `PUT /plans/:planId` 只写 `venue_plans` 与 `venue_plan_places`，**不加任何 `shows` 或 `inventory_places` 锁**，即使关联场次正处于抢票高峰也毫秒级保存成功。
   - `POST /plans/:planId/versions` 将草稿冻结为不可变 `venue_plan_versions(plan_id, version_no)`。
2. **场次强制绑定明确版本 + 精细化发布门禁**：
   - `shows` 外键绑定 `(plan_id, plan_version)`，维护场次独立的 `show_revision`（不再与草稿 `draft_revision` 混用）。
   - `POST /shows/:showId/apply-version`（支持 `dryRun: true`）仅对**发生删除、新增物理禁用、排座号/属性/价位区改变或站区缩容**的席位检查 `sold / held / locked` 占用；未变更席位上的活跃临时锁座绝不阻塞版本发布。发布冲突仅返回 `409 PUBLISH_CONFLICT`，不污染草稿与图纸版本。
3. **物理禁用（`disabled`）沿发布边界固化**：
   - 设计图定义物理状态；场次创建或切换版本时将其固化到 `show_places.disabled` 与 `inventory_places.disabled`。
   - 预留（`holds`）、锁座（`locks`）、防孤座、下单（`orders`）和换座（`moves`）**只读场次生效快照**，严禁反向读取设计器草稿。
4. **历史订单成交快照自包含**：
   - `order_items` 完整冗余成交时刻的 `floor_name`、`section_name`、`row_label`、`seat_label`、`label`、`band_id`、`band_name`、`ticket_id`、`ticket_name`、`unit_cents`、`line_cents`；退票（`POST /shows/:showId/orders/:orderId/refunds`）将订单状态流转为 `REFUNDED` 并原子释放库存与票种配额。

---

## 2. 15 张表清单

| 所属域 | 表名 | 主键 | 说明 |
| --- | --- | --- | --- |
| 座位设计域 | `venue_plans` | `plan_id` | 设计草稿、草稿乐观锁 `draft_revision`、最新定版号与席位摘要 |
| 座位设计域 | `venue_plan_versions` | `(plan_id, version_no)` | 不可变座位图版本快照与 SHA-256 校验和 |
| 座位设计域 | `venue_plan_places` | `(plan_id, place_id)` | 草稿物理席位/站区结构化索引（含 `disabled`、`tags_json`） |
| 场次与发布域 | `series` | `series_id` | 巡演/系列项目聚合 |
| 场次与发布域 | `shows` | `show_id` | 场次元信息、绑定的 `(plan_id, plan_version)`、独立 `show_revision` 与生效图纸快照 |
| 场次与发布域 | `show_places` | `(show_id, place_id)` | 场次生效交易席位快照（含 `floor_name`、`section_name`、`disabled`、`tags_json`） |
| 场次与发布域 | `show_price_bands` | `(show_id, band_id)` | 场次价位区字典 |
| 场次与发布域 | `show_place_bands` | `(show_id, place_id)` | 场次席位 → 价位区归属 |
| 场次与发布域 | `show_tickets` | `(show_id, ticket_id)` | 场次票种、配额、单笔限购与售卖时间窗 |
| 场次与发布域 | `show_band_ticket_links` | `(show_id, band_id, ticket_id)` | 价位区 × 票种覆盖价（`NULL` 继承票种原价，`0` 免费） |
| 库存与订单域 | `inventory_places` | `(show_id, place_id)` | 席位实时库存（`capacity`、`disabled`、`held`、`locked`、`sold`） |
| 库存与订单域 | `locks` | `lock_id` | 带 TTL 的临时锁座单与计价明细快照 |
| 库存与订单域 | `orders` | `order_id` | 订单主表（含 `status`、`plan_version`、`show_revision`、`version`） |
| 库存与订单域 | `order_items` | `(order_id, line_no)` | 自包含成交席位与价格快照（建有 `(show_id, place_id)` 索引） |
| 库存与订单域 | `idempotency_keys` | `scope_key` | 写操作幂等键与响应缓存 |
