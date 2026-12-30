# EasyEvents 三层解耦与版本发布指南

[接口说明](README.md) · [OpenAPI 3.1](openapi.yaml) · [后端架构](../../apps/server/ARCHITECTURE.md) · [数据字典](../model.md)

EasyEvents 将**座位设计**、**场次与发布**、**库存与订单**拆分为三个单向依赖的限界上下文，使座位设计器可以独立演进和交付，订单交易模块可以按需替换或对接外部系统。

---

## 1. 三层边界与职责

```mermaid
flowchart TB
  Designer["1. 座位设计 (venue_plans / venue_plan_versions / venue_plan_places)"]
  Publish["2. 场次与发布 (shows / show_places / 配价四表)"]
  Trade["3. 库存与订单 (inventory_places / locks / orders / order_items)"]
  Designer -->|"按 (plan_id, plan_version) 绑定与升级"| Publish
  Publish -->|"只读有效快照 (含 disabled=0)"| Trade
```

| 边界 | 核心接口 | 关键不变量 |
| --- | --- | --- |
| **座位设计** | `GET /plans`、`GET /plans/:planId`、`PUT /plans/:planId`、`POST /plans/:planId/versions`、`GET /plans/:planId/versions/:versionNo` | `PUT` 只保存草稿并校验 `draftRevision`，**不加场次锁、不检查库存/锁座**；`POST /versions` 生成不可变 `versionNo`。 |
| **场次与发布** | `POST /shows`、`GET /shows/:showId`、`PUT /shows/:showId`、`POST /shows/:showId/apply-version`、`PUT /shows/:showId/place-bands`、`PUT /shows/:showId/pricing` | 每场强制绑定明确 `(planId, planVersion)`，维护独立的 `showRevision`；切换版本支持 `dryRun: true` 预检。 |
| **库存与订单** | `GET /shows/:showId/catalog`、`GET /shows/:showId/inventory`、`GET /shows/:showId/events`、`POST /shows/:showId/holds`、`POST /shows/:showId/locks`、`GET/DELETE /shows/:showId/locks/:lockId`、`POST /shows/:showId/orders`、`POST .../moves`、`POST .../refunds` | 只读场次生效快照，**不读取设计草稿**；历史成交票面与单价冗余固化在 `order_items` 中。 |

---

## 2. 物理禁用（`disabled`）、标签（`tags`）与发布冲突门禁

1. **草稿自由编辑**：在设计器中标记 `disabled: true` 或增删 `tags` 并保存草稿，只会更新 `venue_plans` 与 `venue_plan_places`，**不会改变任何已发布场次的可售状态**。
2. **发布时固化与标签预留**：创建场次（`POST /shows`）或升级版本（`POST /shows/:showId/apply-version`）时：
   - 服务端锁定 `shows FOR UPDATE` → 执行 `sweepExpiredLocks`；
   - 将目标不可变版本的 `disabled` 与 `tags_json` 固化写入 `show_places`（并同步冗余列 `inventory_places.disabled`）；
   - 可选传 `holdTags: ["media", ...]` 将带对应标签且未禁用、未占用的指定座自动初始化为本场运营预留（`held = 1`）。
3. **精细化冲突校验（消除未改动锁座误杀）**：
   - 仅当某个席位在新旧版本间发生**删除、新增 `disabled: true`、排座号/楼层/无障碍/标签/价位区变更**，或站立区新容量低于 `sold + held + locked` 时，才核对该席位的占用状态；
   - 未受影响的活跃临时锁座**不阻塞发布**，且只要所锁席位在新快照中仍有效且 `disabled = 0`，仍可正常完成下单；
   - 存在冲突时返回 `409 PUBLISH_CONFLICT`（携带 `placeIds` 与逐项原因 `SOLD / HELD / LOCKED` 及 `expiresInSec`），**仅阻止切换该场次快照，设计草稿与图纸版本完好保留**。

---

## 3. H5 / 客户端如何组合「图纸模板 + 实时锁座状态」

H5 观众端不从单一接口拉取大图加状态，而是并行消费三条独立接口并在前端按 `placeId` 组合：

1. **静态生效图纸模板（低频强缓存）**：`GET /shows/{showId}/catalog` → 返回该场次绑定的 `planVersion`、`revision`、`map`（含 `disabled`/`tags`）与票种规则。
2. **全场席位实时占用（高频增量/SSE）**：`GET /shows/{showId}/inventory?sinceVersion=N` + SSE `GET /shows/{showId}/events` → 返回轻量的 `{ placeId, held, locked, sold, remaining }`、`stockVersion` 与 `ticketRemaining`。
3. **本人锁座单恢复（私有鉴权）**：`GET /shows/{showId}/locks/{lockId}` → 核单页刷新恢复倒计时并区分「他人锁定」与「本人锁定」。

前端 [useBuyer.ts](../../apps/h5/src/session/useBuyer.ts) 校验 `catalog.revision === inventory.revision` 后，将底图 `VenueDocument` 与 `mapStyles`（`__disabled / __sold / __locked / __reserved`）交给 PixiJS `Viewer` 增量着色；最终并发判重与禁售仲裁始终在 `POST /shows/{showId}/locks` 事务内完成。

---

## 4. 自包含订单快照与退票闭环

- 下单时，`order_items` 永久固化成交时刻的 `floor_name`、`section_name`、`row_label`、`seat_label`、`label`、`band_id`、`band_name`、`ticket_id`、`ticket_name`、`qty`、`unit_cents`、`line_cents`；即使后续场次票种改名或调价，历史订单查询仍返回成交时真实票面与价格。
- 退票调用 `POST /shows/{showId}/orders/{orderId}/refunds`（需携带 `Idempotency-Key` 与 `orderVersion`），事务内将 `orders.status` 置为 `REFUNDED`、扣减 `inventory_places.sold`、恢复限量票种配额并推送 `RELEASED` 库存事件。
