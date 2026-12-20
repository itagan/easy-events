# 高并发抢票、实时刷新与即时冲突提示技术方案

[开发手册](README.md) · [后端接口定义](api/README.md) · [共享 SDK 路线图](sdk-roadmap-h5-meeting.md)

本文档说明 EasyEvents 当前已落地的**后端锁座 + SSE 实时库存推送 + 前端即时冲突提示**架构，以及面向万人演唱会瞬时开票场景的分布式演进方案。

---

## 1. 核心原则

1. **后端是锁座与库存的唯一权威**：前端选座仅代表用户意图，不代表占座成功；限购、无障碍配对、站区余量、修订号全部在服务端事务内二次核验。
2. **渲染与业务状态彻底解耦**：几何快照（`VenueDocument`）只加载一次，动态库存状态经由 `@ep/venue-sdk` 的 `SeatStateStore` + `patchSeatStates` 局部刷新（6 万席实测 `patchMs: 13.8ms`，< 1 帧 @ 60fps）。
3. **实时推流为主、轮询兜底**：健康状态下通过 SSE 推送紧凑库存变更事件；断连或弱网自动降级回退 15s 轮询，恢复联网或切回前台立即同步。

---

## 2. 当前已落地架构（单机 / 中小规模演出）

```mermaid
sequenceDiagram
  autonumber
  participant A as 观众 A (H5)
  participant B as 观众 B (H5)
  participant API as @ep/server (Hono)
  participant Hub as SSE 事件总线 (events.ts)
  participant DB as MySQL 8.x (InnoDB)

  A->>API: GET /api/v1/shows/:id/events (SSE)
  B->>API: GET /api/v1/shows/:id/events (SSE)
  API-->>A: event: connected
  API-->>B: event: connected

  A->>API: POST /api/v1/shows/:id/locks (Idempotency-Key, revision)
  API->>DB: BEGIN -> idempotency FOR UPDATE -> show FOR UPDATE
  DB-->>API: 原子扣减/锁定（按 placeId 排序防死锁）-> COMMIT
  API->>Hub: publishInventoryEvent(showId, "LOCKED", stockVersion, placeIds)
  API-->>A: 201 LockReceipt (expiresAt, serverTime)
  Hub-->>B: event: inventory { stockVersion, action: "LOCKED", placeIds }
  B->>B: 命中已选购物车 -> 立即刷新库存并弹出冲突 Toast
```

### 2.1 后端实现清单

| 模块 | 职责 |
| --- | --- |
| [trade.ts](../apps/server/src/routes/trade.ts) | 事务内 `idempotency_keys` 防重、`revision` 校验、`sweepExpiredLocks` 过期回收、按 `placeId` 排序防死锁、服务端规则二次核验；事务提交后触发事件广播。 |
| [events.ts](../apps/server/src/events.ts) | 按 `showId` 隔离的进程内 Pub/Sub 通道，隔离单连接异常，避免慢客户端拖垮广播。 |
| [routes/events.ts](../apps/server/src/routes/events.ts) | `GET /api/v1/shows/:showId/events` SSE 端点，25s 心跳保活，`X-Accel-Buffering: no` 兼容 Nginx 反代，客户端断开自动清理监听器。 |

### 2.2 前端实现清单

| 模块 | 职责 |
| --- | --- |
| [buyer-api.ts](../apps/h5/src/data/buyer-api.ts) | 定义 `InventoryPushEvent` 与可选 `subscribeInventory` 契约，兼容 Mock 与 HTTP 双适配器。 |
| [http.ts](../apps/h5/src/data/http.ts) | 原生 `EventSource` 订阅 SSE；对 `GET`/`DELETE` 或携带 `Idempotency-Key` 的写请求启用有界指数退避重试；解析 `429` / `503` 的 `Retry-After` 响应头，向用户展示限流退避提示。 |
| [Seats.vue](../apps/h5/src/pages/Seats/Seats.vue) | 监听 `inventory` 事件：若 `LOCKED`/`SOLD` 命中当前购物车席位，立即刷新并弹窗提示「您选中的部分座位刚被他人抢走，请移除或重选」；检测到 `stockVersion` 跳号立即对齐；SSE 在线时跳过冗余 15s 轮询。 |

---

## 3. 超大规模 / 万人开票分布式演进方案

当单场瞬时 QPS 达到数万级时，单机 MySQL 行锁与进程内 SSE 会成为瓶颈，建议按以下三层水平扩展：

### 3.1 锁座层：Redis 原子预占 + MySQL 异步落库

- **固定席位**：使用 Redis Hash（或 Bitmap）存储 `show:{showId}:seat:{placeId}`，通过 Lua 脚本原子检查并写入 `userId + lockId + ttl`。
- **站立区配额**：使用 Lua 脚本执行 `IF remaining >= qty THEN DECRBY ELSE return CONFLICT`，彻底消除热点行锁争抢。
- **异步持久化与超时回收**：预占成功后发送消息队列写入 MySQL 锁表与订单表；超时释放交由延迟队列 / Redis 过期任务处理，并在释放后广播 `RELEASED` 事件。

### 3.2 广播层：Redis Pub/Sub / Kafka 跨节点扇出

- 将 `apps/server/src/events.ts` 的内存 `Map` 替换为 Redis Pub/Sub（多节点无状态网关均订阅 `inventory:{showId}`），支撑横向扩容多个 SSE 网关实例。
- 高峰期可增加 **100ms–300ms 聚合窗口**，将同一场次的数百次锁座变更合并为一条批量帧推送，大幅降低下行连接带宽和客户端重绘频次。

### 3.3 削峰与防雪崩

- **网关限流**：按 `showId` / 用户维度实施令牌桶限流，超额返回 `429` + `Retry-After`（前端 `http.ts` 已原生识别）。
- **静态资源与场馆快照 CDN 化**：`VenueDocument`（几何布局）按 `revision` 强缓存至 CDN，开票峰值零回源。
- **库存增量拉取（已落地）**：`GET /api/v1/shows/:showId/inventory?sinceVersion=` 基于 [events.ts](../apps/server/src/events.ts) 的 500 条环形变更窗口只查询并下发变动 `placeId`（版本一致时零全表扫描；窗口溢出自动回退全量快照）。

---

## 4. 压测基准（可复跑）

运行 `npx tsx apps/h5/tests/rush-bench.mjs`（本机 Mock 逻辑与不变量压测）：

| 压测场景 | 并发数 | 成功 | 冲突拒绝 | 异常 | 总耗时 | 吞吐 (req/s) | p95 / p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 单座热点抢购（1座/200人） | 200 | 1 | 199 | 0 | 15.54 ms | 12,870 | 15.2 / 15.3 ms |
| 幂等重放风暴（50并发同Key） | 50 | 50（同一 `lockId`） | 0 | 0 | 0.29 ms | 172,414 | 0.24 / 0.28 ms |
| 重叠连座抢购（10座/200人） | 200 | 5（互斥） | 195 | 0 | 9.77 ms | 20,471 | 9.59 / 9.62 ms |
| 站区并发抢购（85余票/185人） | 185 | 85（余票归 `0`） | 100 | 0 | 6.94 ms | 26,657 | 6.77 / 6.84 ms |

### MySQL 同场争抢回归

锁座、解锁和下单按场次行优先的顺序加锁，避免并发请求先锁住尚不存在的幂等键间隙，再相互等待写入。相同场次的写操作会串行等待，不能将正确性验证当作吞吐量承诺。

在已经初始化且名称以 _test 或 _fixture 结尾的隔离 MySQL 库配置 DATABASE_URL。构建 SDK 后从根目录运行 `node --import tsx apps/server/tests/concurrency.mjs`。测试创建独立随机场次，断言 50 个请求争一座得到一次成功和 49 次冲突、重复锁座返回同一锁、10 次相同订单请求只售出一座，最后清理该场次。
