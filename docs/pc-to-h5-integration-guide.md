# PC 座位设计器产出到 H5 选座：端到端架构与第三方接入指南

[开发手册](README.md) · [SDK 契约](sdk.md) · [高并发抢票方案](high-concurrency-ticketing.md) · [接口定义](api/README.md) · [MySQL 表结构](../apps/server/schema.sql)

本文档面向两类读者：
1. **项目贡献者 / 开发者**：从全局视角理解 EasyEvents 从 PC 座位设计器产出到 H5 观众选座、锁座、下单、票夹的完整技术链路；
2. **第三方/其他业务线接入方**：基于 `@ep/venue-sdk` 自建类似的「PC 排座 → H5 选座/查座」系统时，如何设计**数据库表结构、业务扩展字段、API 接口**，以及如何**兼容座位设计器未来持续迭代**。

---

## 1. 端到端技术架构总览

```mermaid
flowchart LR
  subgraph PC["PC 运营/设计端"]
    ED["座位图编辑器<br/>(@ep/venue-sdk/editor)"]
    EXP["导出/保存<br/>Plan v1 JSON + 场次规则"]
  end

  subgraph BE["业务后端（宿主自建 / @ep/server）"]
    API["REST API (/api/v1)<br/>plans / shows / locks / orders"]
    SSE["实时广播通道<br/>SSE (/shows/:id/events)"]
    DB[("MySQL 8.x<br/>(6张核心表)")]
    CACHE["可选：CDN(快照)<br/>Redis/Lua(高并发锁)"]
  end

  subgraph H5["H5 观众选座端"]
    PICK["@ep/venue-sdk/viewer<br/>SeatStateStore + 空间索引 + 远景LOD"]
    CART["购物车 / 票种 / 连座 / 防孤座"]
    ORD["锁座倒计时 / 确认订单 / 核验码"]
  end

  ED --> EXP --> API
  API --> DB
  API --> SSE
  DB -. "热点扩展" .-> CACHE
  API -->|"catalog (按revision缓存)"| PICK
  API -->|"inventory?sinceVersion="| PICK
  SSE -->|"LOCKED / RELEASED / SOLD"| PICK
  PICK --> CART --> ORD -->|"Idempotency-Key"| API
```

### 核心职责边界（四条铁律）

1. **几何与业务彻底分离**：`@ep/venue-sdk` 的 `Plan` / `VenueDocument` 只表达空间几何、楼层、对象外观、不透明 `place_id` 和展示分组 `styleId`；**票价金额、库存、锁座、订单、实名信息、权限、优惠券**全部由宿主数据库与业务层管理。
2. **禁止解析 `place_id`**：业务方必须将 `place_id`（固定座 ID / 站立区对象 ID）视为**不透明字符串**，禁止通过字符串截取或正则反推排块、楼层或行列号。
3. **源图与场次快照分离**：编辑端始终读写 `Plan`（含排块参数、弧度、拆分/合并拓扑）；每个开售场次必须**固化一份独立快照 `map_json`**，防止后续改场馆模板破坏已有订单和座位映射。
4. **金额统一整型分、时间统一 UTC ISO 8601**：服务端是价格、库存、限购、无障碍配对和锁座倒计时的唯一权威。

---

## 2. 第三方推荐数据库表设计（对齐三层解耦 15 表模型）

对照仓库 [schema.sql](../apps/server/schema.sql)，第三方自建平台建议至少区分**设计草稿 / 不可变图纸版本 / 场次交易快照 / 自包含订单明细**（MySQL 8.x / InnoDB / `utf8mb4`）：

| 表名 | 主键 / 关键索引 | 必备字段 | 说明 |
| --- | --- | --- | --- |
| `venue_plans` | `PK(plan_id)` | `name`, `draft_layout_json JSON`, `draft_revision INT`, `latest_version_no INT`, `updated_at` | 设计草稿表。`draft_revision` 仅作编辑器草稿乐观锁，保存不阻塞在售场次。 |
| `venue_plan_versions` | `PK(plan_id, version_no)` | `label`, `layout_json JSON`, `seat_count`, `disabled_count`, `checksum CHAR(64)` | 不可变座位图版本表，只增不改，供场次显式绑定与差异比对。 |
| `shows` | `PK(show_id)`, `IDX(plan_id, starts_at)` | `plan_id`, `plan_version INT`, `status`, `show_revision INT`, `published_layout_json JSON`, `stock_version INT` | 具体场次。外键绑定明确 `(plan_id, plan_version)`，维护独立 `show_revision`。 |
| `show_places` | `PK(show_id, place_id)` | `kind`, `floor_name`, `section_name`, `row_label`, `seat_label`, `disabled`, `tags_json`, `capacity` | 场次交易生效席位快照（发布时固化物理禁用 `disabled` 与业务标签 `tags`）。 |
| `inventory_places` | `PK(show_id, place_id)` | `kind`, `capacity`, `disabled`, `held`, `locked`, `sold`, `hold_reason` | 最小库存单元。`disabled=1` 时有效余量强制为 `0`。 |
| `locks` | `PK(lock_id)`, `IDX(show_id, consumed, expires_at)` | `show_id`, `owner_id`, `channel`, `show_revision`, `items_json JSON`, `subtotal_cents`, `expires_at`, `consumed` | 临时锁座单。过期由事务清理释放并广播 `RELEASED`。 |
| `orders` / `order_items` | `PK(order_id)` / `PK(order_id, line_no)` | `status`, `plan_version`, `show_revision`, `version`, `total_cents`；明细含 `floor_name`, `section_name`, `row_label`, `seat_label`, `band_name`, `ticket_name`, `unit_cents` | 成交订单与自包含票面明细快照，支持 `UNIQUE(lock_id)` 防重下单及退票释座。 |
| `idempotency_keys` | `PK(scope_key)` | `payload_hash CHAR(64)`, `status INT`, `response_json JSON` | 写操作幂等表。 |

> 完整 15 张表与发布门禁规则见 [后端架构](../apps/server/ARCHITECTURE.md) 与 [三层解耦与版本发布指南](api/decoupled-publishing.md)。

---

## 3. 第三方自身业务如何扩展（不污染 SDK）

不同行业（演出票务、体育赛事、会议会务、影院、餐饮包厢）应在**宿主自有表或扩展 JSON**中扩展业务字段，严禁向 `VenueDocument` 塞入私有业务字段：

| 业务扩展场景 | 推荐扩展方式 | 关联键 |
| --- | --- | --- |
| **多租户 / 多主办方隔离** | 在 `venue_plans`、`shows`、`orders` 增加 `tenant_id` / `org_id` 列并纳入所有唯一索引与鉴权条件 | `tenant_id` |
| **实名制观演人 / 参会人绑定** | 新增 `attendees`（用户实名簿，脱敏/加密存储）与 `order_tickets`（每张票一行：`ticket_id`, `order_id`, `place_id`, `attendee_id`, `qr_code`, `checked_in_at`） | `order_id` + `place_id` |
| **营销优惠 / 阶梯价 / 会员折扣** | 在 `orders` 增加 `original_cents`, `discount_cents`, `coupon_id`, `promo_snapshot JSON`；定价规则留在宿主 `show_tickets` 或独立营销服务 | `show_id` + `styleId` |
| **会务排座 / 嘉宾标签 / 签到** | 新增 `meeting_assignments`（`show_id`, `place_id`, `guest_id`, `role`, `dietary_note`, `checked_in_at`），通过 SDK 的 `meetingDocument(scene, status)` 渲染四态 | `show_id` + `place_id` |
| **运营风控 / 渠道配额 / 赠票** | 在 `inventory_places` 或独立 `inventory_scopes` 表增加 `channel` (`BUYER`/`BOX_OFFICE`/`VIP_HOLD`), `quota_group`, `operator_id` | `(show_id, place_id)` |
| **复杂退款 / 换座 / 改签** | 订单主表保留 `status` 状态机（`PAID`/`PARTIAL_REFUND`/`REFUNDED`/`RESCHEDULED`），流水记录到 `order_events`；换座走「原子锁新座 + 释放旧座 + 审计日志」 | `order_id` + `place_id` |

> **建议**：对于 `order_tickets` 这类需要按人核销、转赠、局部退票的业务，**下单时把 `items_json` 展开为逐票明细行**，后续核销和退票复杂度会大幅下降。

---

## 4. 最小 HTTP + SSE 接口契约

前缀建议统一为 `/api/v1`：

| 分组 | 方法与路径 | 关键请求/响应约定 |
| --- | --- | --- |
| **PC 设计端** | `GET /plans` · `GET /plans/:planId` · `PUT /plans/:planId` · `POST /plans/:planId/versions` | `PUT` 只保存草稿（必带 `draftRevision`，冲突返 `409`）；`POST /versions` 定版不可变版本；**后端必须原样保留 `draft_layout_json` 中的未知可选字段**。 |
| **场次发布端** | `POST /shows` · `PUT /shows/:showId` · `POST /shows/:showId/apply-version` | 创建/切换场次必须绑定明确的 `(planId, planVersion)`；`apply-version` 支持 `dryRun: true` 预检冲突。 |
| **场次目录** | `GET /plans/:planId/shows` | 返回 `showId`, `name`, `startsAt`, `timeZone`, `revision`。 |
| **H5 只读快照** | `GET /shows/:showId/catalog` | 返回 `revision`、`map`（或投影后的 `VenueDocument`）、`show`（票种/限购/防孤座规则）。可按 `revision` 做 CDN 强缓存。 |
| **库存与增量** | `GET /shows/:showId/inventory?sinceVersion=` | 版本一致返回空增量（零全表扫描）；窗口覆盖返回 `{ incremental: true, places: [...changedOnly] }`；窗口溢出自动回退全量 `{ incremental: false, ... }`。 |
| **实时推送** | `GET /shows/:showId/events` (SSE) | `event: inventory` 推送 `{ showId, stockVersion, action: "LOCKED"|"RELEASED"|"SOLD"|"RESET", placeIds, at }`；25s 心跳保活。 |
| **锁座** | `POST /shows/:showId/locks` | 强制 `Idempotency-Key` + `revision`；返回 `201 LockReceipt`（含 `expiresAt`, `serverTime`, `stockVersion`）；被抢返回 `409` + 冲突 `placeIds`。 |
| **查锁 / 释锁** | `GET / DELETE /shows/:showId/locks/:lockId` | `GET` 用于页面刷新恢复倒计时；`DELETE` 用于取消选座主动释放并触发 `RELEASED` 广播。 |
| **下单与票夹** | `POST /shows/:showId/orders` · `GET /orders` · `GET /orders/:orderId` | `POST` 强制 `Idempotency-Key`，校验锁未过期未消费后原子转 `SOLD` 并广播。 |
| **限流约定** | 任意写/读接口 | 瞬时过载返回 `429` 或 `503` + `Retry-After` 响应头，前端自动识别并退避提示。 |

---

## 5. 座位设计器未来迭代时，第三方接口与字段的演进支持方案

座位设计器后续必然会持续增加新能力（例如：3D 视角/遮挡等级、多边形复杂舞台、连廊通道、新排座布局参数、视野评价标签、多语言区域名、动态分区样式等）。为保证第三方系统**无需每次跟着停机改表或破坏已开售订单**，建议遵循以下 6 条契约策略：

1. **JSON 列承载演进结构，关系列只放索引字段**
   - `venue_plans.draft_layout_json`、`venue_plan_versions.layout_json` 与 `shows.published_layout_json` 使用 MySQL `JSON` 列存储完整 `Plan`，**设计器新增几何参数、外观字段或图层属性时，后端无需执行 `ALTER TABLE`**。
   - 只有需要做 SQL 过滤、排序、唯一约束和聚合统计的字段（`tenant_id`, `show_id`, `place_id`, `revision`, `stock_version`, `expires_at`）才抽成独立关系列。
2. **后端必须实现「未知字段原样透传（Round-Trip Passthrough）」**
   - 后端校验 `layout_json` 时，**严禁使用会剥离未知字段的 DTO 白名单重建对象后覆盖写回数据库**。
   - 例如 SDK 未来新增 `seatNamespace`、`viewRating`、`restrictedSight`、`elevationProfile` 等可选字段，后端即使暂不理解其业务含义，也必须原样存储并原样回传，否则旧后端写回会导致新设计器数据静默丢失。
3. **显式版本字段 + 仅做向后兼容的增量演进（Additive-Only）**
   - `Plan` 与 `VenueDocument` 均携带 `schemaVersion`（快照结构版本）和 `revision`（业务修订号）。
   - 小迭代优先新增**可选字段**；如确需破坏性升级（如 v1 → v2），在服务层提供纯函数迁移器 `migratePlan(old)`，仅在打开编辑时按需升级，**已开售历史场次仍按固化快照读取**。
4. **场次 `revision` 与 `map_json` 不可变快照策略**
   - 已开售场次如需局部调整座位，必须递增 `shows.revision` 并在更新前做**已占用座位差异检查**（禁止静默删除已有 `sold`/`locked` 订单对应的 `place_id`）；客户端锁座提交旧 `revision` 时统一返回 `409 REVISION_CONFLICT`，引导观众刷新重选。
5. **接口响应扩展容错**
   - H5/PC 客户端解析接口响应时忽略未知字段，并对可选字段提供安全默认值（例如 `doc.presentation?.palette` 缺失时使用默认色板）。
   - 推荐在 API 契约层用 OpenAPI（如仓库 [docs/api/openapi.yaml](api/openapi.yaml)）生成 TS 类型，通过 CI 的 `npm run test:contract` 校验前后端字段漂移。
6. **大场馆扩展预留**
   - 当单场座位数超过 **5,000 ~ 60,000 席**时，`catalog` 接口应支持按 `revision` 返回对象存储 URL（OSS/CDN），避免业务 API 进程直接透传大 JSON；同时客户端继续通过 `?sinceVersion=` 与 SSE 获取增量库存，配合 SDK 的远景 LOD 纹理合成保持首屏 `< 60ms`、局部刷新 `< 14ms`。

---

## 6. H5 接入 `@ep/venue-sdk/viewer` 最小示例

```ts
import { toVenueDocument } from "@ep/venue-sdk";
import { createPixiViewer } from "@ep/venue-sdk/viewer";

// 1. 若后端直接返回 VenueDocument 可跳过转换；若返回 Plan 则投影一次
const doc = toVenueDocument(catalog.plan);
const viewer = createPixiViewer(doc);

// 2. 生命周期与异常降级（WebGL 丢失时宿主自行切到分页列表）
const offLost = viewer.onContextLost(() => switchToFallbackList());
const offPick = viewer.onPick((placeId) => handleUserPickIntent(placeId));

await viewer.mount(containerEl);
viewer.setPalette(palette);
viewer.setSeatStates(initialStates);

// 3. 收到 SSE 或 ?sinceVersion= 增量变更时局部刷新（不重建整场）
viewer.patchSeatStates(changedEntries);

// 4. 销毁释放纹理、事件与 ResizeObserver
offPick();
offLost();
viewer.destroy();
```
