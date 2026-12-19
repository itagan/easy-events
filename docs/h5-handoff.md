# EasyEvents H5 观众选座端 · 架构与开发交接

适用仓库 `itagan/easy-events`，本机目录 `/Users/agan/Desktop/EntertainmentPerformance`，代码基线 `c129026`。本文可独立转交开发 AI。文中“已有”按该基线核对，“建议”和“待建”是本轮设计决策。开始前以最新 main 和 [AGENTS.md](../AGENTS.md) 为准。

## 1. 可以直接发给开发 AI 的任务

> 请在 EasyEvents 的 `feat/h5-seat-picker` 分支接手 H5 选座。先读 `docs/h5-handoff.md` 和相关 AGENTS.md，按首轮任务完成交互设计稿，优先用当前 AI 工具的内置浏览器验收，交付预览地址。

### 首轮任务 M0 · 先交付可交互设计稿

1. 阅读根目录 [AGENTS.md](../AGENTS.md)、[H5 专项约定](../apps/h5/AGENTS.md)、[开发规范](development.md) 和 [SDK 手册](sdk.md)。结合第 2 节的 PC 试选与 Playground，核对分区、票价、库存和触摸能力。
2. 重点调研大麦、猫眼的移动选座流程，可补充票星球、Ticketmaster 和 Hi.Events。记录实际可查的体验、功能清单、页面流程和 SDK 缺口，区分实测和设计假设。使用 EasyEvents 自有视觉风格。
3. 在 `design/h5/` 提交可运行的 HTML 或 Vue 原型及启动说明。用虚构数据串联演出详情、场次、全场分区、局部看台、选座、票种弹层和已选明细。展示核单、倒计时和冲突恢复状态即可，首轮不实现交易服务。保留原有 PC 设计稿。
4. 分别演示小剧院直接点座、体育场先选看台再选座。实际走通加选、取消和总价联动，核对底部安全区和弹层手势。按 H5 专项约定预览、修复、复测，交付可打开的本地地址、验收记录、未覆盖项和下一轮计划。

首轮以 M0 为交付边界。后续在 `apps/h5` 实现正式应用，默认 Mock，复用 SDK Viewer。不要改动 PC 交互、复制座位引擎、发布 npm 包或操作真实交易。SDK 缺口附最小复现和接口建议，交给共享内核维护者。

本次 H5 指演出观众购票选座。智能排座的查席、签到、会务人员分配可复用同一 Viewer 接口，使用独立业务适配器。暂不做 H5 会场编辑器、后台售控、支付退款或验票。PC 共享选区与排列工具属于另一条任务线。

**M1 正式应用演示目标**　从场次链接进入，双指放大、单指拖动、点选座位、选择票种、切楼层、添加站区数量，底部可核对明细与总金额。刷新库存时保留仍有效的选择。M2 再增加模拟锁座、倒计时、提交和订单结果。

### 开始开发

在自己的干净检出目录执行。若和 PC 开发者共用同一台电脑，使用独立克隆或工作树，避免在共享目录切分支。先读 [H5 专项约定](../apps/h5/AGENTS.md)。

```sh
git status --short --branch
git fetch origin
git branch -avv
git switch feat/h5-seat-picker
git log --oneline --left-right HEAD...origin/main
```

仅远端有该分支时可显式执行 `git switch --track origin/feat/h5-seat-picker`。不要重建或强制重置已有分支。先同步最新 main，已有开发提交时保留提交并正常合并。打开本地 Playground 的 Viewer 验证手势基线，先完成 M0，进入 M1 后再按第 3 节建立独立应用。根脚本就绪后运行 `npm run dev:h5`，建议为内置浏览器提供可直接打开的 `http://localhost:5181/#/shows/demo-a/seats` 和第二个模拟场次 demo-b。

### 产品目标与开发顺序

面向手机用户，从演出进入到确认订单始终能回答三个问题：我在哪个场次、选的是哪里、还需付多少钱。以下是产品验收目标，无需照搬竞品页面或访问真实交易流程。

| 迭代 | 用户旅程（优先使用内置浏览器） | 通过条件 |
|---|---|---|
| 1 场次与选区 | 从场次入口或深链进入，查看时间、场馆、舞台方向、价位和可售状态，切换场次 | 小场馆直接展示单座。体育场先看全场分区，点看台或价位后查看对应楼层和区域座位，可回全图。旧场次的迟到响应不会覆盖新场次。 |
| 2 点座与改选 | 拖动、缩放，选中两席，查看排座、票种和价格，从底栏定位及移除一席，再添加站区票 | 图上高亮、已选数量和总额同步。售罄不可选，限购有明确提示，跨楼层选择不丢失。 |
| 3 核单与恢复 | 确认选座，模拟锁座倒计时、返回改选、提交及结果页。再模拟末座被抢、锁过期或提交超时 | 冲突位置可定位，仍有效的选择可保留，重试不重复下单。结果页明确标注模拟交易。 |

体育场的区域导航可先用分区列表或简化导览图，按 floorId、entityId 和分区信息关联座位。选择分区后切楼层并用代表座位定位，不能因此加入购物车。站区直接进入数量面板。当前 Viewer 不提供任意看台多边形点击与整区适配 API，勿虚构接口。每轮先给出可点击页面，优先在内置浏览器走查、修复、复测，最后补自动化并记录结果。机器无法模拟的触摸动作单独列出验证方式。

## 2. 已有基础和接入边界

| 已有资源 | 如何使用 |
|---|---|
| [H5 目录](../apps/h5/README.md) | 目前只有说明文件，根 npm workspaces 已包含 apps/*。H5 尚无应用、依赖和启动脚本。 |
| [SDK 包](../packages/venue-sdk/package.json) | 当前为 private 的本地 ESM 包。H5 声明 `"@ep/venue-sdk": "*"`，使用工作区链接及 dist 产物，不能假设公网 npm 已发布。 |
| [Viewer](../packages/venue-renderer/src/viewer.ts) 与 [Playground](../apps/playground/src/main.ts) | 前者是实际 API，后者演示移动端触摸与性能采样。包根的 createViewer 是无界面模型，画布用 /viewer 的 createPixiViewer。 |
| [PC 试选](../apps/pc/src/tickets/Buyer.vue)、[票价](../apps/pc/src/tickets/sales.ts)、[库存](../apps/pc/src/tickets/stock.ts) | 参考行为及构造对照测试。H5 不跨目录 import PC、Element Plus、浏览器本机数据库或后台鉴权。 |
| [OpenAPI](api/openapi.yaml)、[接口说明](api/README.md)、[样例](api/flow.json) | v0.1 评审稿，未部署。样例是测试报文，不是完整 H5 数据源。 |
| [SDK 手册](sdk.md)、[交互基准](playground.md) | 了解图格式、生命周期、测试口径。验证台不是 H5 业务应用。 |

**依赖方向**　Vant 页面 → 场次会话与选座用例 → 纯票务规则、BuyerApi 与 SeatMapPort。HTTP/Mock 实现 BuyerApi，SDK 适配器实现 SeatMapPort。业务状态由会话持有，组件只发意图。Viewer 仅负责显示、命中和相机，不请求库存、不持有订单、不决定谁可以买票。

```text
Catalog.map (Plan) ──边界转换──▶ VenueDocument ──▶ SDK Viewer
Catalog.show ──▶ 价位与票种索引 ──┐                  │ onPick(placeId)
Inventory ────▶ 库存索引 ───────┼──▶ 校验 ──▶ 购物车 ──▶ Vant 明细
                               │            │
                               └── setStyles / select ──▶ Viewer
购物车 ──用户核单──▶ createLock ──用户提交──▶ createOrder ──▶ 订单结果
```

### 两个平台如何复用

| 宿主 | 转换入口 | 点击后的业务动作 |
|---|---|---|
| EasyEvents 演出 H5，本轮实现 | `@ep/venue-sdk` 的 `toVenueDocument(plan)` | 按 placeId 查库存和票种，进入购物车或站区数量面板 |
| 智能排座 H5，后续独立接入 | [@ep/scenarios/meeting](../apps/scenarios/meeting.ts) 的 `meetingDocument(scene, status)`，输入 MeetingScene v2 与 seatId 到 MeetingStatus 的映射 | 按 seatId 定位本人座位或显示授权信息。人员姓名和联系方式留在业务层，不写进几何快照 |

两端共享第 5 节的输入输出形状。跨仓库试接时可先在 EasyEvents 根执行 `npm run build:venue-sdk`、`npm pack -w @ep/venue-sdk --pack-destination /tmp`，消费仓库在隔离验证目录安装命令输出的本地 tarball。不要提交临时绝对路径或打包产物。正式分发前另行确定包名、版本与权限。

## 3. 工程建议与分工

建议 workspace 名 `@ep/h5`，Vite 独立端口 5181，Vue Router 4 使用 hash 路由适配静态托管，Pinia 按场次管理轻量交易状态。Vant 4 按需导入组件与样式。H5 自有 package.json、tsconfig、vite.config.ts、index.html 和样式入口，复用根 package-lock.json。和 PC 分开构建、部署、配置 API 基址。无需直接安装 PixiJS 或 pixi-viewport。

```text
apps/h5/src/
  main.ts, router.ts                 # 应用启动、路由、会话注入
  pages/Seats.vue                    # /shows/:showId/seats
  pages/Confirm.vue                  # /shows/:showId/confirm/:lockId
  pages/Result.vue                   # /shows/:showId/orders/:orderId
  components/SeatMap.vue             # 只管理宿主元素、生命周期、失败切换
  components/Legend.vue, CartBar.vue, TicketSheet.vue
  domain/places.ts, pricing.ts, cart.ts   # 纯函数，无 Vue、DOM 和请求
  session/useBuyer.ts                # 加载、切场、库存协调、锁与订单
  map/port.ts, pixi.ts, list.ts       # 同一选择事件和状态投影
  data/buyer-api.ts, mock.ts, http.ts, normalize.ts
  fixtures/                          # 虚构场次、库存、异常脚本
apps/h5/tests/                       # 规则、契约、移动浏览器
```

**并行开发边界**　先由集成人确定 port、BuyerApi、路由和夹具，再分工。画布开发者负责 map、SeatMap 与触摸测试。交易开发者负责 domain、data、session 和失败测试。页面开发者负责路由、Vant、可访问性和视觉验收。若多人同时工作，根脚本、依赖和锁文件由集成人统一维护。单个 AI 也可顺序完成。

**建议命令**　根目录 Node 22、npm 10。现有命令可直接运行。新建 workspace 后用根目录 npm install 更新锁文件，再验证干净安装。

```sh
npm ci
npm run build:venue-sdk
npm run api:types
npm run dev:playground
```

待建根脚本如下。开发 SDK 源码后要重建 dist，避免调试旧包。HTTP 类型由根脚本生成，生成文件不提交。

| 待建命令 | 建议内容 |
|---|---|
| npm run dev:h5 | `npm run build:venue-sdk && npm run api:types && npm run dev -w @ep/h5` |
| npm run build:h5 | `npm run build:venue-sdk && npm run api:types && npm run build -w @ep/h5`，子包先 vue-tsc 再 vite build |
| npm run test:h5 | 先保证 SDK 与类型产物存在，运行规则、契约和 Playwright。浏览器测试自行启动独立测试服务。 |

根 `npm run verify` 当前未包含 H5。实现后将 H5 检查接入验证流程，避免子脚本递归调用根 verify。保留原 PC 的 dev/build 默认行为。

## 4. 数据契约与唯一状态源

| 数据 | 来源与更新方式 |
|---|---|
| 场次快照 | 当前 `getCatalog` 返回 `{ revision, map: Plan, show }`。在 normalize 层用 `toVenueDocument(plan)` 单向转换一次，按 showId 与 revision 缓存。网络 JSON 要先校验格式和身份，禁止直接靠类型断言通过。未来若提供观众专用 VenueDocument，只替换这里。 |
| 位置索引 | 指定座用 `VenueSeat.id`，站区用 `VenueEntity.kind === "standing"` 的实体 id，统称 placeId。库存按 `Inventory.places[].placeId` 关联。显示排号、座号、数组下标、屏幕坐标均不作主键。切场后相同 ID 也要隔离。 |
| 价格与可售性 | 用座位或站区 styleId 查 `show.linksCents[bandId][ticketId]`。没有键为未关联，null 继承票种 priceCents，0 免费。原始 styleId 与展示用缺货颜色分开。无匹配库存、价位或授权时暂停购买。 |
| 实时库存 | revision 对应布局及销售配置，stockVersion 对应该场占用。首屏并发读取后校验 revision 一致。只应用当前会话、同 revision、非过时的库存。切场递增会话序号并取消旧读请求，A→B→A 也要拦截迟到响应。 |
| 购物车 | 一行 `{ placeId, ticketId, qty }`。指定座跨票种合计最多 1，站区可按票种多行，合计不得超余量。金额使用整数分，仅显示时格式化人民币。切楼层保留跨层购物车，切场清空或显式确认。 |
| 运行时对象 | Viewer、WebGL、AbortController、计时器放在组件闭包或 shallowRef。大型快照不做深响应式处理，不对整图 deep watch，不序列化进持久化 store。 |

库存更新后先重新验证购物车。冲突行标出原因并阻止核单，允许用户移除或改选。禁止静默替换位置、改价或自动提交。本人已锁的商品以 getLock 回执为准，不能用公共库存的 locked 数量推断锁归属。

## 5. SDK 接入示例

以下是可放入 `map/pixi.ts` 的 TypeScript 最小适配器。宿主在容器已挂载且有尺寸后调用。传入已规范化快照，业务层维护库存色表和有效已选 ID。每个实例只用于一份快照。

```ts
import type { VenueDocument } from "@ep/venue-sdk"

type PaintState = {
  palette: readonly { id: string; color: string }[]
  styles: ReadonlyMap<string, string>
  selected: readonly string[]
}

export function attachMap(
  host: HTMLElement,
  doc: VenueDocument,
  initial: PaintState,
  onPlace: (id: string) => void,
  onFailure: (error: unknown) => void,
) {
  type Viewer = ReturnType<typeof import("@ep/venue-sdk/viewer").createPixiViewer>
  let viewer: Viewer | undefined
  let off: (() => void) | undefined
  let disposed = false
  let state = initial
  const standing = new Set(doc.entities.filter(e => e.kind === "standing").map(e => e.id))

  function render(stylesChanged: boolean) {
    const v = viewer
    if (!v || disposed) return
    if (stylesChanged) {
      const { palette, styles } = state
      v.setStyles(palette, (id, base) => styles.get(id) ?? base)
    }
    v.select(state.selected.filter(id => !!v.getSeat(id)))
  }

  function destroy() {
    disposed = true
    off?.()
    off = undefined
    viewer?.destroy()
    viewer = undefined
  }

  async function start() {
    const { createPixiViewer } = await import("@ep/venue-sdk/viewer")
    if (disposed) return
    const current = createPixiViewer(doc)
    viewer = current
    await current.mount(host)
    if (disposed) return
    render(true)
    off = current.onPick(id => {
      if (!disposed && (current.getSeat(id) || standing.has(id))) onPlace(id)
    })
  }

  void start().catch(error => {
    if (disposed) return
    destroy()
    onFailure(error)
  })
  return {
    update(next: PaintState) {
      const changed = next.styles !== state.styles || next.palette !== state.palette
      state = next
      render(changed)
    },
    fit() { viewer?.fit() },
    switchFloor(id: string) { viewer?.switchFloor(id) },
    focus(id: string) { if (off && viewer?.getSeat(id)) viewer.focusSeat(id) },
    destroy,
  }
}
```

**示例验证范围**　此代码块已用当前 SDK 的 dist 声明做 TypeScript 严格检查，并在 Chrome 的 390 × 844 触摸模拟环境验证加载前销毁、指定座跨层定位与点选、替换为站区快照后点选、卸载清理。测试使用样例图及合成站区。未实现 Vue 页面和交易服务，未做真机验收。

**接线要点**

1. 用 `toVenueDocument(sample())` 做第一张烟测图，从 @ep/venue-sdk 导入 toVenueDocument，从 @ep/scenarios/fixtures 导入 sample。sample 只提供图，Mock 还要为图中真实存在的价位和位置生成票种、库存。初始 palette 取 `doc.presentation?.palette ?? []` 并追加不冲突的库存样式 ID。styles 映射 placeId 到颜色表 ID，传入色值字符串会映射失败。
2. Vue 中在 onMounted/nextTick 后创建适配器，按 `showId + revision` 替换实例，不能仅依赖路由卸载。onBeforeUnmount、路由复用切场和错误回退均调用 destroy。异步导入或 mount 尚未完成就离开，也必须立即销毁。使用 KeepAlive 时单独处理停用。监听 WebGL 上下文丢失并清理监听。
3. onPlace 只触发业务意图。先检查会话、库存、票种、限购和无障碍配对，再更新购物车并调用 update。只改选择时复用 palette 和 styles 引用。库存样式改变时换新 Map 与必要的色表，合并到一帧更新。setStyles 会重投影当前楼层，禁止每次 pointermove 或倒计时都调用。
4. `select` 和 `focusSeat` 只接受真实座位 ID。站区点击打开数量面板，用库存样式或明细表示已选。购物车定位指定座调用 focus，同步楼层标签。初始化前禁用相机按钮。楼层 ID 只取 doc.floors。当前 Viewer 提供 fit、scale、panBy、zoom，无通用区块聚焦、热换文档或外部相机订阅接口。
5. Viewer 内置 Pointer Events、单指拖动与双指缩放。画布外保留页面滚动，不再叠加手势库、全局禁止缩放或同时监听 click 和 onPick。触摸移动阈值目前为 8 CSS px，多指结束不能顺带选座。画布宿主尺寸变化会重新适配，底部抽屉优先覆盖显示，避免每次展开都重置视口。
6. 加载失败、无 WebGL、上下文丢失时显示按楼层、区域、排筛选的可操作列表。列表与画布复用同一套校验和购物车，切换不丢选择。数据无效时禁止交易并提示重试。不要使用静态截图伪造可点击座位。

## 6. 页面与触摸交互

建议第一屏以座位图为主体，地图可以完整回看舞台方向，价格图例与库存状态分开。只在必要时展示确认面板。

```text
┌ 返回   演出名称 · 场次时间    切场 ┐
│ 楼层切换    票价横向筛选    列表 │
│         舞台 / 座位图            │
│   单指移动   双指缩放     ＋ －  │
│                        恢复全图 │
│ 可选  已选  不可售  无障碍       │
├ 已选 2 张  查看明细    合计 ¥…   ┤
└ 安全区上方             确认选座  ┘
```

- 场次从 showId 直达。需要场次列表时由入口提供 planId，再调用 listShows。草案没有全局活动搜索接口。时间按 show.timeZone 展示，未定时间单独标注。
- 点可选座，单票种直接加入，多票种用 Vant Popup 选择。再点已选座可移除。点不可售位置提示原因。站区用 Stepper 限量。价位筛选仅改变强调状态，不能删购物车。已选明细展示楼层、分区、排座、票种、单价、数量和移除入口。
- 页面用 100dvh 与安全区内边距，给画布明确高度。建议触控按钮至少 44 CSS px。状态要有文字或图形提示，不能只靠颜色。抽屉打开时隔离底层点击，返回优先关闭面板。提供加载、空场、售罄、断网、库存变化、锁过期与结果未知状态。
- 首版不依赖 hover、右键、键盘或 PC 侧栏。超密区域可先提示放大或转列表精准选择。建议后续按相同 domain 接入连座推荐、活动详情和我的订单。

## 7. 接口、并发与恢复

建议沿用 `VITE_DATA_SOURCE=mock|http`，缺省 mock，`VITE_API_BASE_URL=/api/v1`。H5 独立注入登录会话和请求客户端，禁止写入构建变量、日志或仓库的真实令牌。HTTP 失败不得回退到模拟售出。接口类型从 `docs/api/generated.d.ts` 的 operations 和 components 派生。生成声明只作类型输入，不替代运行时校验。

以下 S 代表 `/shows/{showId}`。所有写操作使用各自的 Idempotency-Key。观众身份由服务端确定。

| 时机 | BuyerApi 对应草案 | 成功处理 |
|---|---|---|
| 切场列表 | GET /plans/{planId}/shows | 按 items、nextCursor 翻页 |
| 进入选座 | GET S/catalog 与 GET S/inventory | 校验版本后一并展示。版本不齐有界重读，仍不一致显示重试。 |
| 核单 | POST S/locks，201 | 发送 revision、channel=BUYER、items。使用 Lock.items 和 subtotalCents 显示核价。 |
| 刷新确认页 | GET S/locks/{lockId} | 核实归属、场次、有效期，恢复倒计时。 |
| 返回重选 | DELETE S/locks/{lockId}，204 | 成功后刷新库存。不要解析空正文。页面被系统关闭不能保证请求送达，依赖服务端过期回收。 |
| 提交 | POST S/orders，201 | 发送 lockId 与 extraQty，成功后用返回的订单 ID 跳转，禁止重复消费锁。 |
| 订单恢复 | GET S/orders/{orderId} 或 GET S/orders?scope=MINE | 只读取本人订单。无支付契约时只展示模拟订单结果。 |

```json
{
  "revision": 7,
  "channel": "BUYER",
  "items": [{ "placeId": "b1/0-0", "ticketId": "adult", "qty": 1 }]
}
```

示例 ID 来自 flow.json，不能用于任意图。下单示例为 `{"lockId":"lk1","extraQty":0}`。观众不传 counter、单价、合计、运营预留原因或全量库存。

**状态转换**　加载 → 选座 → 锁定中 → 核单倒计时 → 提交中 → 订单结果。读请求可取消，写操作发出后即使断网也可能已成功。锁定中、提交中和结果未知时阻止重复点击与盲目切场。

- 可见页面按可配置周期轮询，前一次未结束不重叠。后台暂停，回前台立即刷新库存或本人锁。倒计时基于 expiresAt 减 serverTime，再扣除本地单调时钟经过时间。归零暂禁提交，复查服务端结果。
- 校验 show.limit、ticket.perOrder、ticketRemaining、站区余量与陪同座数量不超过轮椅位。preventSingles 启用时对照 PC 规则，仅判断新增孤座，按过道、缺列、排块和价位分段。若缺物理排信息，不以显示座号猜邻接，由服务端裁决。首版 Mock 明确标示未模拟的规则。
- 409 座位或配额冲突刷新库存，定位冲突行。REVISION_CONFLICT 重新获取布局并让用户核对。410 锁过期回选座，保留仍有效的选择。422 显示具体规则。401/403 停止写入，恢复身份后重新验证。错误记录 requestId，避免个人信息。
- 超时或断网进入“正在确认结果”。保存当前身份和场次范围内的最小待确认写入信息，重试复用原 UUID、路径和完全相同的正文。刷新也不得生成第二个订单键。已知订单 ID 可查询详情，未知则按原键重放，不能假设存在按幂等键查询的接口。退出登录清理隔离数据。锁已消费时先核实订单，不能重新购票。

## 8. 实施顺序与验收清单

| 阶段 | 可单独验收的成果 | 必测场景 |
|---|---|---|
| M0 | 可交互设计稿和流程说明 | 两类场馆选座、票种弹层、改选、合计和冲突提示 |
| M1a | H5 工程、Mock 快照、Viewer 与列表 | 直达场次、缩放平移、切楼层、连续切场、取消手势、加载中退出、WebGL 故障回退 |
| M1b | 选座与购物车 | 单座、多票种、站区跨票种合计、免费与继承价、剩余 0、无障碍配对、限购、筛选不丢选择、明细定位 |
| M2 | Mock 核单与订单闭环，HTTP 适配及契约测试 | 双击、过期、断网重试、响应丢失、切后台、刷新恢复、版本错配、库存乱序、两会话抢同一座 |
| M3 | 有获授权的测试服务后联调 | 真实身份隔离、跨端抢座、服务端核价与幂等、库存回收。单独报告未验证项。 |

**建议夹具**　同一场馆两个场次共享几何但库存不同。至少两个楼层，含普通座、弧形排、过道、删座缺口、同名排、站区、轮椅位和陪同座。按 500、2,000、10,000 席准备合成图，后续压力测试扩展到 30,000、60,000 席。测试通过注入时钟、延迟和故障响应复现异常，避免依赖固定日期及真实订单。

**验收动作**

1. 按 [H5 专项约定](../apps/h5/AGENTS.md) 优先在当前 AI 工具自带的浏览器中逐步验收。在 360、375、390、430 CSS px 宽度检查竖屏与横屏切换、底部安全区、键盘和弹层。浏览器模拟触摸覆盖单击、拖动、双指接续、pointercancel。微信内置浏览器、实际 iOS Safari 与 Android WebView 单独记录，未做真机测试须说明。
2. 选 A 场座位后切 B，延迟返回 A 的库存，B 的图、总价、库存均不变化。改座号保持 ID 时仍正确关联。站区不触发“座位不存在”。快速切场或退出后无多余 canvas、计时器或重复回调。
3. 模拟订单已成功但响应丢失，重试及刷新后只产生一单。两会话竞争末座只有一人成功。离线和版本冲突时禁止显示虚假成功。Mock 通过不能替代真实并发验收。
4. 性能阶段检查不同缩放层级的标签避让与密集点选误触。万人图分别测全图和放大显示座号，记录实际可见标注、设备、DPR、浏览器、首屏耗时、平移与双指缩放帧间隔 P50/P95、点选到高亮、库存刷新耗时。连续切场 20 次检查 WebGL 资源释放。建议每种场景至少三轮。保留原始数据，区分帧回调与 GPU 实际呈现。不得用 PC 桌椅编辑器基准替代 H5 测试。
5. 每轮提交前执行根 `npm run verify`。M0 运行 `npm run build:design` 并单独验证原型，M1 起执行新增 H5 构建和专项测试，确认 PC 与 Vue 2.7 示例正常。按仓库规范在独立分支提交、验证后合并推送，报告提交 ID、分支、远端状态、复现步骤及未验证项。

**正式上线前需产品与后端确认**　入口是否提供 planId、登录与回跳策略、观众公开快照的脱敏范围、锁时长、幂等保留期、支付流程和最低设备范围。上述问题不阻塞本地 Mock 交付。
