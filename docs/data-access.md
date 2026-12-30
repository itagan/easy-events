# PC 数据访问层

[开发手册](README.md) · [数据流](flows.md) · [接口评审稿](api/README.md)

PC 启动时只装配一个 DataApi。页面通过 Vue 注入取得它。默认 Mock 只读写同源浏览器，HTTP 实现通过 OpenAPI 类型访问服务端。现有存储键和数据格式继续可用。

## 从哪里读代码

|职责|代码入口|约定|
|---|---|---|
|选择实现|[main.ts](../apps/pc/src/main.ts) · [data/index.ts](../apps/pc/src/data/index.ts)|应用级 provide，组件只调用 useData()。测试可注入独立实现。|
|业务接口|[data/types.ts](../apps/pc/src/data/types.ts)|DataApi 管图和配置，StockApi 绑定单个场次。读写均返回 Promise，订阅返回取消函数。|
|本机工作区|[mock/index.ts](../apps/pc/src/data/mock/index.ts)|示例图、默认场次、基线、校验、保存与回滚。不要在组件内补写默认数据。|
|本机交易|[mock/stock.ts](../apps/pc/src/data/mock/stock.ts)|聚合库存读取、临时锁、预留、订单、换座。复用 [业务规则](../apps/pc/src/tickets/stock.ts)。|
|浏览器依赖|[mock/storage.ts](../apps/pc/src/data/mock/storage.ts)|存储键、解析、写入、Web Locks 与跨窗口通知。单元测试注入内存实现。|
|视图协调|[Root.vue](../apps/pc/src/Root.vue) · [editor.ts](../apps/pc/src/editor.ts) · [useStock.ts](../apps/pc/src/tickets/useStock.ts)|加载、失败重试、待保存标记、过期刷新与组件销毁。|

## 调用示例

以下代码在 Vue setup 中取得服务，plan 来自已加载的编辑器。进入场次时获取一次工作区，修改后使用原 revision 保存。仅在用户确认保存时提交。

```ts
import { useData } from "./data"
import type { Plan } from "@itagan/venue-engine"

const api = useData()
async function saveDraftAndOpenShows(plan: Plan) {
  // 1. 纯设计草稿保存（零场次锁、零库存依赖）
  await api.savePlan(plan)
  // 2. 打开场次与发布工作台
  const ws = await api.getShowWorkspace(plan)
  return {
    ws,
    async save() {
      const updated = await api.saveShows(plan, ws.shows)
      Object.assign(ws, updated)
      return updated
    },
  }
}
```

实际页面由 `App.vue` 调 `api.getShowWorkspace(plan.value)` 打开票务工作台，把草稿保存与不可变版本定版交给 `editor.save` / `editor.publishVersion`。每个场次记录（`ShowRecord`）显式记录 `planId`、`planVersion`、`showRevision` 与 `persisted`；切换场次绑定图纸版本统一调用 `api.applyVersionToShow(planId, showId, { planVersion, expectedShowRevision, dryRun })`。

## 场次操作

用 api.forShow(binding, scope) 创建当前场次的访问对象。切场时随组件销毁旧订阅。scope 表示页面用途，不是授权凭据。

|scope|界面|允许的业务操作|
|---|---|---|
|PREVIEW|未保存草稿|读取库存、页面本地核价，不占库存|
|BUYER|观众试选|本人锁座、释放、提交，自助换座受时间和开关限制|
|COUNTER|现场售票|按现场开放时间和票种范围锁座、收款模拟、工作人员换座|
|CONTROL|指定座售控|预留、释放运营预留、工作人员换座和打印|

- getStock 返回当前 PC 视图需要的快照。订阅只通知失效，刷新由 useStock 发起。晚到的旧读取不能覆盖新写入。写入期间的通知合并为一次补读。
- changeHolds 传 action、placeIds 和可选原因。createLock 只接收位置 ID、票种 ID 和数量，由适配器从场次还原位置并重新校验。不要传入画布节点、价格总计或修改库存的函数。
- createLock 成功返回 lockId 和库存。取消时 releaseLock，提交时 createOrder。只允许当前访问对象使用自己创建的有效锁。换座用 moveSeat，传订单 ID 和两个位置 ID，工作人员模式由 scope 决定。
- 读取库存失败时锁住选择区并提供重试。写入失败后保留草稿或购物车，刷新库存。组件卸载时清理订阅与定时器，核单完成晚于离开时仍请求释放。
- DataError.code 用于区分 PLAN_CONFLICT、REVISION_CONFLICT、INVALID_DATA、READ_FAILED、SAVE_FAILED、PARTIAL_SAVE、LOCK_UNAVAILABLE 等。已有的纯业务规则仍可能抛普通 Error。遇到 PARTIAL_SAVE 先核对两份存储，不能假定提交成功。

## 切换 HTTP 模式

复制 [apps/pc/.env.example](../apps/pc/.env.example) 到同目录的 .env.local。使用下列配置后重启 `npm run dev:pc`。生产环境需重新构建。变量缺省或来源留空时使用 mock，拼写错误直接报错。HTTP 失败不会回退 Mock，两种来源不会相互迁移数据。

```dotenv
VITE_DATA_SOURCE=http
VITE_API_BASE_URL=/api/v1
```

地址可填同源路径或受信任的 HTTPS 服务根地址，包含版本前缀。跨域需放行 Authorization、Content-Type、Idempotency-Key 和相应 HTTP 方法。Vite 配置会编进客户端，禁止写入凭据。由登录宿主在 PC 启动前提供返回原始令牌的函数，允许返回 Promise。未登录时可在登录后点击重新加载。切换用户或组织须重新载入页面，清除内存中的上一份工作区。

```ts
// session 是宿主已有的会话服务
window.easyEventsAccessToken = () => session.getAccessToken()
```

- [配置入口](../apps/pc/src/data/config.ts) 选择实现。[HTTP 客户端](../apps/pc/src/data/http/client.ts) 使用 openapi-fetch，对照 [OpenAPI](api/openapi.yaml) 生成的 `paths` 约束全部 25 个操作。开发、类型检查、构建前自动生成声明。每次请求读取 Bearer 凭据。单次请求超时 15 秒，网络异常、超时、502、503、504 自动重试一次，同一写请求复用 UUID 和正文。`HttpError` 保留状态码和 `detail`，包括 `requestId`、`fields`、`placeIds` 与 `context`。
- [适配器](../apps/pc/src/data/http/index.ts) 按三层拆分为 `DesignerApi`（`listPlans`、`getPlanState`、`savePlan`、`publishPlanVersion`）、`ShowPublishApi`（`getShowWorkspace`、`saveShows`、`applyVersionToShow`）和 `StockApi`（`forShow`）。`savePlan` 只提交 `{ plan, draftRevision }`，**不携带任何场次 `bindings`**；`listPlans` 只拉取设计草稿，不再连带拉取全部场次配置。金额与时间转换见 [mapping.ts](../apps/pc/src/data/http/mapping.ts)。
- [场次库存](../apps/pc/src/data/http/stock.ts) 在已授权的 PC 工作区中运行。`PREVIEW` 离线核价。`BUYER` 和 `COUNTER` 读取聚合库存及 `MINE` 订单，`CONTROL` 读取售控和 `ALL` 订单。已保存场次的核单、下单、预留、换座和退票会写入配置的服务器。
- 每 15 秒、窗口恢复焦点及写入后刷新库存，拒绝旧 `stockVersion` 和不一致的场次配置版本。`usage` 使用聚合占用量，已知订单只补充归属，避免重复计数。锁座倒计时由 `expiresAt` 与 `serverTime` 校正。换座/退票先核对订单版本再提交 `orderVersion`。鉴权、核价、幂等和事务由服务端最终裁决。

## 验证

- `npm run test:http` 使用[本地 HTTP 服务](../tests/http.mjs)测试分页、请求重放、版本冲突、库存和订单读写。PC 测试另有[浏览器模式切换](../apps/pc/tests/http.mjs)，拦截请求验证凭据、保存及存储隔离。
- `npm run test:data` 运行[数据层测试](../tests/data.mjs)，覆盖旧格式、失败回滚、版本冲突、渠道限制、重复提交、换座、库存隔离和页面存储访问边界。
- `npm run test:pc` 包含[图库与读取重试](../apps/pc/tests/library.mjs)、[跨窗口抢座](../apps/pc/tests/stock.mjs)与[订单流程](../apps/pc/tests/parity.mjs)。均使用隔离浏览器上下文。

## HTTP 场次版本发布保护

保存设计草稿（`PUT /plans/:planId`）和定版不可变图纸版本（`POST /plans/:planId/versions`）**完全不检查场次锁座或订单**。仅在显式调用 `POST /shows/:showId/apply-version` 将新版图纸应用到场次时，服务端才会锁定该场次、清理过期锁，并**针对发生删除、新增物理禁用、排座号/属性/价位区变化或站区缩容低于占用数的席位**核对 `sold / held / locked`。未受影响的活跃锁座不阻塞发布；若存在冲突则返回 `409 PUBLISH_CONFLICT`（草稿与图纸版本均完好保留）。详见 [三层解耦与版本发布指南](api/decoupled-publishing.md)。

### PC 本机图库跨窗口保存

同源不同窗口即使先后获得 Web Lock，也可能暂时看到不同的 localStorage 缓存。浏览器适配器在图库锁内用 IndexedDB 的 ep.mock.sync 保存最近一次成功写入的摘要和时间，不保存第二份图。后一个窗口先比较摘要，再运行已有的单图基线与场次版本检查。摘要不一致时最多等待 1.5 秒，仍不同则保留草稿、阻止覆盖。摘要仅保护最近 60 秒的写入，以便手动清理旧存储后恢复。没有 Web Locks 的环境继续沿用原有单窗口路径，不提供此并发保障。

图库内容仍使用 ep.plans.v1。浏览器禁止 IndexedDB 时会提示检查权限。若图库写入成功后摘要写入失败，会提示核对本机结果。该机制只适用于本机模拟，HTTP 模式继续使用服务端修订号。
