# 数据流与状态变化

[开发手册](README.md) · [数据字典](model.md) · [后端迁移方案](api/README.md)

本页描述当前本机 Mock 实现（HTTP 服务端三层解耦链路见 [三层解耦与版本发布指南](api/decoupled-publishing.md)）。四个存储键共享同源 localStorage，没有服务端事务。

|键|内容|读写入口|
|---|---|---|
|`ep.plans.v1`|设计草稿 `Plan` 数组，首项作为初始图。无记录时使用 `sample()`。|[Mock](../apps/pc/src/data/mock/index.ts) 的 `listPlans` / `savePlan`|
|`ep.versions.v1.<planId>`|不可变座位图版本数组（`versionNo` 递增）。|[Mock](../apps/pc/src/data/mock/index.ts) 的 `publishPlanVersion`|
|`ep.shows.v1.<planId>`|绑定明确 `planVersion` 的 `ShowRecord` 数组。无记录时创建两场示例。|[Mock](../apps/pc/src/data/mock/index.ts) 的 `getShowWorkspace`、`saveShows`、`applyVersionToShow`|
|`ep.stock.v1.<showId>`|本场 `holds`、`locks` 与 `orders`。老记录缺 `orders` 时初始化为空。|[交易适配器](../apps/pc/src/data/mock/stock.ts) 的 `readStock` 和各写命令|

## 1. 编辑、定版与场次发布

```mermaid
flowchart LR
  A["图库草稿 (ep.plans.v1)"] -->|clone| B["当前编辑图"]
  B --> C["鼠标或快捷键"]
  C --> D["内核编辑与历史"]
  D --> E["局部座位与几何缓存"]
  E --> F["PixiJS 绘制"]
  D -->|"savePlan (纯草稿)"| A
  D -->|"publishPlanVersion (不可变版本)"| V["版本库 (v1, v2...)"]
  V -->|"绑定 / dryRun 预检 / 切换"| G["场次快照 (ShowRecord)"]
  G --> H["保存场次票务 (saveShows)"]
  H --> I["已保存场次快照"]
  I --> J["售控、打印与现场"]
  G --> K["观众试选"]
  I -->|比对版本| K
```

1. 加载时 `clone` 隔离图库草稿。保存草稿（`savePlan`）只申请图库锁 `ep.plans.v1`，**不触碰场次或库存**。
2. 进入「关联票务（场次与发布）」后，首次保存场次若尚未定版，自动将当前草稿定版为 `v1`；此后每场演出显式记录 `planVersion` 与独立 `showRevision`，取消了旧版单场次未版本化的私有几何分叉。
3. 修改设计草稿后，点击「预检版本冲突」会通过 `ensureLatestVersion` 定版（复用已定版快照避免跳号）并调用 `applyVersionToShow({ dryRun: true })` 计算变更摘要与受影响占用冲突；点击「同步当前座位图」在无冲突时原子切换场次快照，冲突时仅阻止切换且保留草稿与版本。
4. 写场次与库存锁的失败回滚逻辑保持隔离：若首次定版 `v1` 后写场次失败，锁内自动补偿恢复 `ep.plans.v1` 与 `ep.versions.v1.<planId>`。

## 2. 从图到可买位置

```mermaid
flowchart TD
  A["场次 map"] --> B["seats 与 world"]
  B --> C["inventory 生成 Place"]
  A -->|站区按容量| C
  D["票种与 links"] --> E["priceOptions"]
  F["有效锁、预留、已售"] --> G["usage 聚合占用"]
  C --> H["筛选与连座候选"]
  G --> H
  E --> H
  H --> I["购物车 Item"]
  I --> J["conflicts 和 orphanRule"]
  J -->|通过| K["核单重读库存"]
  J -->|冲突| H
```

- **推荐**　按原物理顺序扫描窗口，同块、同排、同价位、列连续，不能跨过道。过滤已占用、站区、特殊位和不可售票，按窗口内座位至最近舞台的距离之和取最小。没有舞台时用座位局部横坐标与排深估算。列表排序只改展示副本。
- **孤座**　按可售连续段检查新产生的孤位。设同区域同价位本次普通选座数为 n。若存在长度等于 n 或至少 n+2 的可用段，判定有替代方案，阻止留下孤位。已有孤位不一概拦截。这是本地算法，未穷举所有分组方案。
- **计数**　可用位置数量为容量减已售、有效锁和运营预留。本人核单时 usage 排除自己的锁，避免重复扣减。票种额外限量按已售与有效锁累计。售控的“未开售”来自票种关联，和库存占用是两个判断。
- **计价**　各行单价先转分再乘数量，附加项单独计入。现场整单改价替换基础金额，然后应用优惠比例并四舍五入到分。赠票总额为零。

## 3. 跨窗口锁座与售出

```mermaid
sequenceDiagram
  actor A as 观众窗口
  participant W as StockApi
  participant L as Web Locks 与本机存储
  actor B as 另一窗口
  A->>A: 加入购物车，不占库存
  A->>W: createLock
  W->>L: 按图互斥，核对已保存的图和场次
  L-->>W: 最新库存，过滤过期锁
  alt 已占用或规则冲突
    W-->>A: 保留购物车，刷新并提示改选
  else 全部通过
    W->>L: 写入锁和到期时间
    L-->>B: storage 事件触发刷新
    W-->>A: 本窗口直接更新，显示倒计时
    alt 返回或退出
      A->>W: releaseLock，仅删除本人锁
    else 提交
      A->>W: createOrder 再校验
      W->>L: 新建订单并删除本人锁，一次写入
      L-->>B: 重新计算已售和余量
    end
  end
```

- Web Lock 只在写入期间互斥。15 分钟的业务锁是存储中的数据。每秒检查时间，过期后重读，readStock 在内存中过滤过期项，下一次写入再持久化。异常关闭不能依赖卸载回调释放。
- 预留与释放使用同一写入入口。reserve 在更改任何座位之前检查整批，混选时仅提交对应操作的子集。售控用已保存图，试选只有配置与已保存副本一致时才使用共享锁。
- 提交后按新 ID 记录订单。换座在写锁内重读目标可用性，验证同价位、同类型和孤座规则，再替换原交易行的位置 ID。金额不变。运营释放不能删除订单。
- checkUpdate 遇到有效临时锁时拒绝修改相关场次。预留座不能删除、改价位。已售票种不能删除或将额外限量降至已售以下。已售位置不能消失、容量不足或改变类型、区域名、分区名、排座标签、价位区。当前检查未覆盖所有几何位移。

## 快速排障

|症状|优先检查|
|---|---|
|改了图库，观众仍看旧图|是否同步了目标场次并再次保存。检查当前场次 ID 与 map，不要只看 plan.id。|
|配置能预览却不显示锁座|检查 shared、是否保存、浏览器是否支持 Web Locks、两个地址是否同源。localhost 与 127.0.0.1 的存储不同。|
|选座图显示灰色|检查价位筛选、links、售控状态与该场次库存。不要将临时色带保存回原图。|
|刷新后座位仍占用|先区分保留、锁和已售。保留需手动释放，锁等待过期，已售只能走订单流程。|
|为同一场次反复加载时状态错位|先对照组件 key、show.id、库存键和保存快照。未来请求需取消上一场请求并忽略旧响应。|
