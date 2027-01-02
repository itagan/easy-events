# 后端接口草案 v0.1

[开发手册](../README.md) · [OpenAPI 3.1](openapi.yaml) · [三层解耦与版本发布指南](decoupled-publishing.md) · [设计器字段说明](seat-designer-field-guide.md) · [转换代码](mapping.ts) · [示例报文](flow.json) · [现有本地流程](../flows.md)

**评审稿，尚未部署。** 路由、角色、版本策略与错误码均为建议。PC 默认使用 Mock，已提供[可切换的 HTTP 实现](../data-access.md)。将 openapi.yaml 导入支持 OpenAPI 3.1 的工具可查看请求体、响应体和必填字段。接口仅覆盖当前场馆和指定座业务。在线支付、退款与验票需要独立设计。

## 快速使用

```sh
npm ci
npm run api:types
npm run test:contract
```

生成的 docs/api/generated.d.ts 不入库。不要手改生成文件。修改 OpenAPI 后执行契约测试，检查类型推导和 [mapping.ts](mapping.ts) 是否继续匹配域模型。契约测试校验结构和实例，不执行真实网络请求。

```ts
// 文件相对路径以 docs/api 为基准
import type { components, operations } from "./generated"
type LockInput = operations["createLock"]["requestBody"]["content"]["application/json"]
type LockResult = operations["createLock"]["responses"][201]["content"]["application/json"]
type ApiError = components["schemas"]["Error"]
```

## 端点和替换位置

基址为 `/api/v1`。下表 P 代表 `/plans/{planId}`，S 代表 `/shows/{showId}`。所有操作都需要 Bearer 会话，身份由服务端确定。用户、运营、现场工作人员按组织与资源授权。客户端传入的渠道不赋予权限。

|方法与相对路径|operationId|输入 → 成功响应|前端接入点|
|---|---|---|---|
|GET /plans|listPlans|cursor、limit → 图库摘要页（含草稿版本与最新定版号）|座位设计器图库列表，秒开不耦合场次|
|GET P|getPlanDraft|planId → PlanDraft（草稿 + 版本摘要列表）|打开设计器草稿与版本面板|
|PUT P|savePlanDraft|SavePlanDraft → PlanDraft|设计器纯草稿保存，零场次锁、零库存依赖|
|POST P/versions|publishPlanVersion|PublishPlanVersion → 201 PlanVersionSummary|将设计草稿固化为不可变座位图版本|
|GET P/versions/{versionNo}|getPlanVersion|planId、versionNo → PlanVersionDetail|读取指定不可变座位图版本|
|GET /series/{seriesId}/shows|listSeriesShows|seriesId、city → 巡演信息与场次摘要|巡演落地页，支持跨城市不同底图切换|
|GET P/shows|listShows|cursor、limit → 可见场次摘要页（含绑定 planVersion）|排期列表与观众场次选择|
|POST /shows|createShow|CreateShow → 201 ShowDetail|新建场次并显式绑定 (planId, planVersion)|
|GET S|getShow|showId → ShowDetail|运营读取场次配置与生效图纸版本|
|PUT S|updateShow|UpdateShow → ShowDetail|更新场次规则、票种及分区价格配置|
|POST S/apply-version|applyShowVersion|ApplyVersion → ApplyVersionResult|预检（dryRun）或切换场次座位图版本并原子更新交易快照|
|PUT S/place-bands|updateShowPlaceBands|PlaceBandUpdate → PlaceBandUpdateResult|细粒度调整单场次席位的价位区归属|
|PUT S/pricing|updateShowPricing|PricingUpdate → PricingUpdateResult|细粒度调整单场次票种与定价映射|
|GET S/catalog|getCatalog|showId → Catalog|观众切场，返回生效快照、价位和票种规则|
|GET S/inventory|getInventory|showId → Inventory|观众库存、余量、锁座前后刷新|
|GET S/control|getControl|showId → Control|售控、打印，附预留原因和锁到期时间|
|POST S/holds|changeHolds|HoldChange → Control|Control.update，按 HOLD 或 RELEASE 整批执行（禁止保留禁用座）|
|POST S/locks|createLock|CreateLock → 201 Lock|Buyer.checkout，只读场次有效快照核价并锁座|
|GET S/locks/{lockId}|getLock|本人锁 ID → Lock|刷新恢复倒计时|
|DELETE S/locks/{lockId}|releaseLock|本人锁 ID → 204 无正文|返回、退出和切场释放|
|POST S/orders|createOrder|CreateOrder → 201 Order|Buyer.submit，锁转订单并固化自包含成交票面快照|
|GET S/orders|listOrders|scope、cursor、limit → 订单页|Orders 及授权打印附录，默认 MINE，ALL 需授权|
|GET S/orders/{orderId}|getOrder|orderId → Order|换座/退票前核实当前订单及版本|
|POST S/orders/{orderId}/moves|moveSeat|Move → 更新后的 Order|Orders.move，成功后同步库存与成交席位快照|
|POST S/orders/{orderId}/refunds|refundOrder|RefundOrder → 更新后的 Order|退票并释放已售席位库存|

未特别标出的成功响应为 200。返回体直接使用模型，不额外包 data。分页返回 items 与 nextCursor，null 表示结束。limit 默认 20，最大 100。游标由服务端生成，不得混用于不同场次、范围或身份。观众列表按时间升序，未定时间排最后。未实现发布管理前仅对授权测试会话开放。

## 契约约定

- **链路追踪与响应头**：全站支持透传或自动生成 `X-Request-Id` 响应头，并在错误体 `Error.requestId` 中返回同一值。
- **错误与保护码**：除 400/401/403/404/409/410/422 外，支持 `413 PAYLOAD_TOO_LARGE`（超出 `MAX_BODY_BYTES`）、`429 RATE_LIMITED`（附 `Retry-After` 与 `X-RateLimit-*` 响应头）和 `503 SERVICE_BUSY`（如 SSE 连接达到上限）。
- **SSE 实时推送鉴权**：`GET /api/v1/shows/{showId}/events` 优先读取 `Authorization: Bearer <token>`，并为浏览器原生 `EventSource` 兼容 `?token=<token>`。结构化访问日志仅记录 `path`，不打印令牌与查询参数。
- **健康探针与数据库迁移**：`GET /health` 返回进程存活、`uptimeSec` 与 `sseSubscribers`；`GET /healthz` 执行数据库就绪探测（`?requireDb=1` 时未配置 `DATABASE_URL` 返回 503）。存量库升级执行 `npm run migrate -w @ep/server` 幂等补齐新增列与 `CHECK` 约束。

|边界|约定|
|---|---|
|配置版本|Plan.version 是图格式，Workspace.revision 是后台并发版本。客户端生成 planId，创建传 revision=0。更新提交读取时的版本，整图与所有场次一次提交，成功版本加一。路径与正文 ID 一致，禁止遗漏已有场次。独立图库保存也需带原 bindings，不得自动覆盖副本。|
|库存与订单|Inventory.revision 对应工作区版本。stockVersion 按场次随有效占用变化递增，过期释放也需推进。Order.version 是换座并发版本，Order.revision 记录购票时配置。不要用图格式版本做并发控制。|
|请求重放|每次逻辑写入生成 UUID，放在 Idempotency-Key。服务端按组织、身份、方法、路径和键去重，绑定正文摘要，建议保留至少 24 小时。同键同内容返回第一次结果，同键不同内容返回 409。授权后先查重，再判定锁或版本，防止成功后重试被误判为过期。|
|计价|币种暂定 CNY，接口金额一律整数分。price → priceCents，links → linksCents，空值继承原价，0 免费，缺键未关联。现场 override 从元转 overrideCents，缺省沿用应付总额。服务端重算单价、附加项和折扣，禁止直接接收客户端总价。|
|时间|接口使用含时区偏移的 RFC 3339，场次携带 IANA timeZone。无时间省略字段。PC 的 datetime-local 按浏览器当地时间显示和编辑，保存时编码为 UTC 并保留已有场次的 timeZone。倒计时用 expiresAt 减 serverTime 校正后递减，最终是否过期由服务端判定。|
|权限|组织从会话解析，逐个验证图、场次、锁和订单归属。观众不读工作区、预留原因、员工说明或他人订单。现场折扣、改价、赠票和代换座需授权及审计。导出附录使用独立受控查询。|

## 一次完整联调

以下报文用虚构 ID 表示同一场次。完整成功与失败 JSON 见 [flow.json](flow.json)。该文件按 schema 名保存示例，发送时只取对应值。

1. 获取图库和工作区。保存后以后端返回的 revision=7 为准。观众从 listShows 选 s1，并发读取 catalog 与 inventory。两个 revision 不一致时重新读取，不能把旧图座号配到新库存上。
2. 点击 b1/0-0 只改变购物车。核单发送下面的请求。ticketId 必须存在于该座位的价位区。站区允许 qty 大于 1。服务端逐行校验后按位置、票种分别累计再判余量。

```http
POST /api/v1/shows/s1/locks HTTP/1.1
Authorization: Bearer <session>
Content-Type: application/json
Idempotency-Key: 7a55adfa-3073-4f98-9bd5-fc820ecaa740

{"revision":7,"channel":"BUYER","items":[{"placeId":"b1/0-0","ticketId":"adult","qty":1}]}
```

3. 收到 201，锁 lk1，票价 8800 分，过期时间为 18:15，stockVersion=31。核单展示锁内价格。不再将自己的锁当作他人冲突。返回时 DELETE 本人锁，204 不解析 JSON。切场先记下旧 showId 和 lockId，防止错误释放新场。
4. 提交订单时另用一个幂等键。超时重试沿用订单请求原键。交易行从锁读取，不能在此更换座位或票种。附加项按锁定版本计算。现场渠道须附 counter，观众不得传入。未接支付时只能在隔离模拟环境执行确认。

```http
POST /api/v1/shows/s1/orders HTTP/1.1
Authorization: Bearer <session>
Content-Type: application/json
Idempotency-Key: 053b7453-befb-43a9-b81b-df09a8604bb8

{"lockId":"lk1","extraQty":0}
```

5. 收到 ord1，version=1，stockVersion=32。换座向 `/shows/s1/orders/ord1/moves` 发送 [Move](flow.json) 并换新键。只有事务成功后才更新原位置和目标位置的颜色。旧版本写入应返回 409。

## 后端事务与错误恢复

|命令|同一事务内完成|竞争或失败时|
|---|---|---|
|保存工作区|比较版本，检查图与价位引用、ID、重号与已占用位置，更新快照、位置索引、版本|发现有效锁的场次配置变更、预留或已售冲突时整批回滚。独立图库改动不能改变已售场次。|
|保留或释放|去重并验证全部指定座状态，保留只接收可用座，释放只接收保留座。记录操作者与原因。|有一座不满足即零写入，返回冲突 ID。|
|核单锁座|清除过期占用，校验渠道、票价、限购、连座相关规则、无障碍配对和容量，写锁及价目。|按稳定顺序锁定受影响的排、库存和票种计数，避免并发写出孤座、超卖或超额。|
|锁转订单|校验本人有效锁、渠道和附加项，复核库存时排除本人锁，写入价格快照及订单，消耗锁。|lockId 到订单唯一。双击提交、网络重放不能生成第二单，超时不得直接重新购票。|
|换座|核对订单版本、身份、时间、同价位、同类型、目标空闲、孤座条件，替换交易行，写审计并递增版本。|原位置先保留至事务完成。目标被抢时原订单和库存保持原样。|

错误统一返回 code、message、requestId，可附 fields、placeIds、currentRevision、retryable。前端按 code 分支，message 用于提示，日志保留 requestId。建议约定下列最小错误集合。

|HTTP|code|前端处理|
|---|---|---|
|400 / 422|INVALID_REQUEST、VALIDATION_FAILED、LIMIT_EXCEEDED、ORPHAN_SEAT、COMPANION_REQUIRED|保留编辑内容，按字段或位置定位，修正后使用新键|
|401 / 403 / 404|UNAUTHENTICATED、FORBIDDEN、NOT_FOUND|恢复会话或返回资源列表，不展示越权内容|
|409|REVISION_CONFLICT、ORDER_VERSION_CONFLICT|保留草稿，拉取最新快照供比较，不自动覆盖|
|409|SEAT_UNAVAILABLE、QUOTA_EXHAUSTED、OCCUPIED_LAYOUT|刷新库存和场次，标出冲突位置，必要时重新推荐|
|409|IDEMPOTENCY_CONFLICT、LOCK_CONSUMED|检查原请求或查询已创建订单，不重复下单|
|410|LOCK_EXPIRED|退出核单，刷新库存，保留可用选择，重新锁座|
|429 / 5xx / 网络超时|RATE_LIMITED、INTERNAL_ERROR 或无响应|有界退避。写请求保持原键和正文，先确认结果再发起新操作|

## 接入顺序

1. **图库和场次**　按 [PC 数据访问层](../data-access.md) 配置 HTTP 模式和登录凭据。列表加载和详情分开，避免上传整个图库。
2. **观众只读**　对接 listShows、getCatalog、getInventory。用 showId 隔离缓存，切场取消旧请求。先用轮询和窗口回前台刷新，丢弃旧 stockVersion。配置版本变化重新加载图。服务端需与 seats 展开算法使用相同版本和回归样例。
3. **交易写入**　在 StockApi 的显式命令中调用远程接口。现有 reserve、sell、relocate 仅供本地模拟和回归对照。远端成功后按返回结果更新 UI，不能把整个 Stock 发给后端，也不能在请求失败时静默回退到本机售出。
4. **运营和订单**　接入 getControl、changeHolds、订单列表和换座。分页拉取打印附录，校验权限。现场渠道走同一个库存事务，避免独立扣减。
5. **联调验收**　不同账号并发抢最后一座、同站区最后两张并发购买、同票种跨区触限、超时重发、锁过期、换座竞争、配置版本冲突、跨组织访问和打印隐私均需服务端集成测试。现有浏览器回归不能替代这些测试。

待评审项包括组织与活动的归属模型、排期发布权限、正式鉴权方式、锁时长、幂等保留期、大图分片、支付确认与退款状态机。首版按图库图组织场次，若同一活动跨多个场馆，需另设活动维度。

### 按场次共享的票种配额

同一场次、同一票种在所有价区和位置共用 quota。perOrder 单独限制一笔订单。库存与售控返回的 ticketRemaining 是全场次余量，按配额减去已下单数量和有效锁定数量计算。锁转订单时只计一次，过期和主动释放只退还未消费的锁。仅提供位置的预留没有指定票种。无限额票种允许省略余量。

服务端在场次行锁内清理过期锁、核对配额和位置，再进行写入。超过单笔上限返回 422，其他订单占用剩余配额时返回 409 TICKET_QUOTA_EXHAUSTED 和受影响位置。客户端刷新库存并提示改票。增量响应中的票种余量同样适用于未列出的位置。H5 保留仍有配额的选择，推荐时跳过所有可用票种合计不足的价区。

本机 MySQL 8 使用 JSON_TABLE 汇总订单与有效锁明细。无配额的场次在锁座和读取库存时跳过汇总。限定配额的场次在大订单量下仍需单独压测。隔离回归见 [不同位置争抢最后一个票种名额](../../apps/server/tests/concurrency.mjs) 与 [整组锁定和释放](../../apps/server/tests/group-http.mjs)。
