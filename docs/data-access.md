# PC 数据访问层

[开发手册](README.md) · [数据流](flows.md) · [接口评审稿](api/README.md)

PC 启动时只装配一个 DataApi。页面通过 Vue 注入取得它。默认实现只读写同源浏览器，尚未访问 HTTP 服务。现有存储键和数据格式继续可用。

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
import type { Plan } from "@ep/venue-model"

const api = useData()
async function openPricing(plan: Plan) {
  const draft = await api.getWorkspace(plan)
  return {
    draft,
    async save() {
      const result = await api.saveWorkspace(plan, draft)
      Object.assign(draft, result.workspace)
      return result.plans
    },
  }
}
```

实际页面由 App 打开票务并把保存交给 editor.saveWorkspace，以便同步图库列表、冲突标记和已保存基线。revision 为 null 表示尚无已保存场次。Mock 将场次快照字符串作为版本令牌，外层只透传，不能解析、记录或拼入 URL。HTTP 实现可在适配器内将数值版本转换成字符串。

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

## 正式接入时如何替换

1. 在 data/http 下实现同一份 DataApi 和 StockApi，通过 [OpenAPI](api/openapi.yaml) 生成传输类型，参考 [mapping.ts](api/mapping.ts) 处理金额、时区和键名。编码时不要将 docs 下的样例直接当运行时依赖。
2. 更换 main.ts 的 provider。不要在业务组件增加 Mock 开关，也不要在远程写失败时回退本地。接入时同步调整界面上的本机模拟提示。
3. 当前 listPlans 返回完整 Plan 数组。正式列表返回分页摘要，需由适配器加载详情，或将图库改为按需打开。保存单图走 saveWorkspace 时原样保留其他场次，不能拿旧的 bindings 覆盖新配置。
4. 当前 Stock 含本机全部锁和订单，用于 PC 演练。线上库存为聚合读模型，需按权限组合 getInventory、getControl 和 listOrders。不能给观众下发其他人的订单、预留原因或锁 ID。若改用聚合数量，优先在 useStock 与 usage 之间调整视图模型。
5. HTTP 命令带服务端版本与幂等键，超时重试沿用原键。返回订单或 204 等响应后，适配器按需重新拉取库存。写入已成功但补读失败时应提示刷新，不能再次创建交易。身份、价格、占用、版本与事务均由后端最终判定。

## 验证

- `npm run test:data` 运行[数据层测试](../tests/data.mjs)，覆盖旧格式、失败回滚、版本冲突、渠道限制、重复提交、换座、库存隔离和页面存储访问边界。
- `npm run test:pc` 包含[图库与读取重试](../apps/pc/tests/library.mjs)、[跨窗口抢座](../apps/pc/tests/stock.mjs)与[订单流程](../apps/pc/tests/parity.mjs)。均使用隔离浏览器上下文。
