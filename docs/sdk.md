# 会场 SDK（`@itagan/venue-engine@0.30.0-rc.1`）与独立 Viewer

> **当前基线**：本仓库已接入 `@itagan/venue-engine@0.30.0-rc.1`（11 个子路径 + 根入口）与独立排座包 `@itagan/venue-seating@0.30.0-rc.1`。历史变更详见 [SDK 0.17 → 0.20 迁移指南](sdk-0.20-migration.md)。

当前分支使用本地候选包。先在同级 venue-engine 运行 `npm run pack:all -- --out ../.sdk-local/0.30.0-rc.1`，再回到本项目执行 `npm ci`。PC 通过 editor.execute 批量更新覆盖，服务端保存前校验受保护位置，H5 按场次合并库存刷新。

[开发手册](README.md) · `接入示例` · [数据模型](model.md)

工作区内通过 npm 依赖引入 `@itagan/venue-engine@0.30.0-rc.1`（PC 额外引入 `@itagan/venue-seating@0.30.0-rc.1`；本地联调时设置 `VITE_LOCAL_VENUE_ENGINE=1`，由 [local-sdk-alias.mjs](../config/local-sdk-alias.mjs) 统一映射 `@itagan/venue-engine` 的 11 个子路径、根入口及 `@itagan/venue-seating` 到 `../venue-engine/packages/*/dist/`）。应用按需引入子路径；Vue、Element Plus、Vant、路由、网络、人员、库存和订单都由宿主提供。

| 入口 | 输入 | 输出与边界 |
|---|---|---|
| `@itagan/venue-engine` | Plan 或 VenueDocument | `toVenueDocument`、`readPlan`、`validateVenueDocument`、`createViewer`、`diffSeatStates`、`createSeatStateStore`、`findStandingOverlaps`、`summarizeVenueEntities`。纯 TS，无 DOM。 |
| `@itagan/venue-engine/core` | Plan | `createEditor`、`validate`、`clone`、`numberConflict`、`aisleCuts`、`seats`。 |
| `@itagan/venue-engine/editor` | Editor、HTMLElement | `createScene`（有状态离线编辑画布，供 PC 设计器与售控台封装使用）。 |
| `@itagan/venue-engine/viewer` | VenueDocument、HTMLElement | `createPixiViewer` 只读底层展示、聚焦（含 `focusSeats` / `focusSelection`）、缩放、平移、命中、自定义 `drawEntity` 和样式映射。 |
| `@itagan/venue-engine/profiles` | VenueDocument、HTMLElement | `createSceneViewer`（规模档位 `auto` / `compact` / `balanced` / `high-density` 与 `createSceneProfiles().define`，统一 PC 试选与 H5 选座渲染基线）。 |
| `@itagan/venue-engine/geometry` | 点、轮廓、位姿、视口 | `world`、`local`、`rulerTicks`、`polygonPoints`、`entityBounds`、`documentBounds`、`createMinimapProjection`、`viewportCull`、`gridStep`。 |
| `@itagan/venue-engine/objects` | VenueDocument、HTMLElement | `mountObjectEditor` 无状态受控平面位姿编辑适配器。 |
| `@itagan/venue-engine/layout` | Block 和布局参数 | `block`、`seats`、`geometry`、`fanMetrics`、看台/拆分/合并/填充。 |
| `@itagan/venue-engine/interaction` | 指针事件、回调 | `editorCommand`、`nudgeDelta`、`objectGesture`、框选与吸附参考线。 |
| `@itagan/venue-engine/scene` | VenueDocument | `VenueError`、`isVenueError`、`diffSeatStates`、`diffMarkers`、`migrateVenueDocument`、`checkClearance`、`toSpatialVolumes`、`isCustomEntityKind`。 |
| `@itagan/venue-seating` | 席位列表 / 规则 | 独立包（0.20 自主包 `./seating` 物理迁出）：`createLookup`（NFKC 分级搜座）、`contiguousRun`、`adjacentRun`、`solveAllocation` / `solveWithDiagnostics`。 |
| `@itagan/venue-engine/space` | 空间体 / 视线 | 空间几何、净距与遮挡分析工具。 |
| `@itagan/venue-engine/routing` | 障碍与节点 | `findRoute`（支持 `options.layouts`）、`extractRoutingLayout`、`FloorConnector` 单层/跨层室内避障寻路（配合 `setRouteOverlays` 绘制）。 |

Viewer 的 onPick 订阅返回取消订阅函数。仅在单击命中座位或站区时触发。panBy 接受 CSS 像素偏移，zoom 为相对适屏倍率的百分数。

## 数据流

1. 图库与场次仍持久化 Plan v1。旧图不需批量重写。编辑端调用 exportPlan 保留排块参数、边界、票价区和座位覆盖。
2. `空间投影`将 Plan 转为 VenueDocument v1，导出楼层、对象、可见座位和世界坐标。XZ 为平面，Y 向上，长度单位米，旋转为平面顺时针角度。水平坐标先应用排块变换再乘 metersPerUnit。高度直接相加区域标高、块标高及逐排抬升。缺失比例、非法比例或重复身份会报错。上游负责确认标定。投影不带票价、人员、库存和内部备注，不可用来回写编辑图。
3. `无界面 Viewer`使用独立索引。select 整批校验，未知座位拒绝且保持原选择。focusSeat 切换楼层并返回米制坐标。选中状态由调用方管理，不代表交易成功。
4. `Pixi Viewer`只接收 VenueDocument。旧调用方改用 `createPixiViewer(toVenueDocument(plan))`。PC Buyer 在宿主边界转换一次，独立客户端可直接传 JSON 快照。查看端根据对象位姿将世界坐标逆变换为局部坐标，不重新生成座位。它复用无界面 Viewer，与编辑器共享命中索引、绘制缓存、视口裁剪和适屏。PC Buyer 在指针点击后通过 pick 取 ID，应用层校验票种、限购和可售状态，再用 select 和 setStyles 刷新展示。站区使用对象 ID、按数量计，不作为座位高亮。运营 Control 保留原框选和批量操作路径。
5. 接入其他平台时先写数据适配器。可用 VenueDocument 驱动查询或自定义渲染器。会务转换由应用层实现。3D 场馆预览由独立扩展包 `@itagan/venue-three` 提供（本仓暂未接入）。

## 展示与布局边界

- `Geometry` 无运行时依赖。`Layout` 只依赖 Geometry。内部原有 venue-model 和 venue-core 继续转出既有 API。新代码优先使用专用入口。
- `Viewer 投影` 按楼层和实体建立索引，依照快照数组顺序绘制。坐标和轮廓均取世界空间值。选择、聚焦和配色使用原始 ID，样式覆盖不改写原文档。
- v1 可选 presentation 包含 metersPerUnit 和 palette。无该字段时使用每绘制单位 0.03 米和默认颜色。appearance 保留对象外观、镜像及看台标签，capacity 表示站区容量。styleId 是展示分组，autoRow、customRowLabel 和 columnIndex 控制排号，hasNote 仅保留提示点。旧快照可打开，恢复完整样式需由源图重新导出。快照不含票价金额、订单或备注正文。
- 当前变化仅影响只读快照和 SDK 接口。PC 保存、HTTP 和 Mock 继续使用原有 Plan v1 契约。

## 身份约定

位置键 r-c 是排块内部零基索引。业务只能存储不透明座位 ID，按文档或场次隔离。禁止从 ID 反推所在排块。新排块分配独立 seatNamespace，默认位置 ID 为命名空间加斜线及初始位置键。无命名空间的旧图使用原块 ID 作为前缀，旧订单无需改号。seatIds 显式映射优先级最高。

拆分与合并逐行迁移显式映射，包含删座缺口。新段另分配命名空间供以后扩列，避免取回已迁移的 ID。复制排块、镜像副本、复制楼层会重置身份。整图另存为按文档隔离。保存校验覆盖隐藏座位。删座恢复保留原身份。缩排后重新扩回同一网格位置会复用该位置身份，大幅重绘或改变拓扑仍应对已占用座位做差异检查。HTTP 服务必须原样回传两个新增可选字段，旧客户端写回前须确认能保留字段。

## 构建与验证

- 独立 SDK 仓库（`../venue-engine`）负责构建与发布 `@itagan/venue-engine`。本地联调时设置 `VITE_LOCAL_VENUE_ENGINE=1`，PC / H5 Vite 配置及 `apps/h5/tests/bench.mjs` 共享 [local-sdk-alias.mjs](../config/local-sdk-alias.mjs)。
- **双编辑入口选型**：
  - `@itagan/venue-engine/objects`（`mountObjectEditor`）：无状态受控适配器，只发出 `ObjectIntent` / `DraftEvent`，历史与裁决由宿主或服务端掌握，**推荐所有新业务与多端协作场景使用**。
  - `@itagan/venue-engine/editor`（`createScene`）：有状态离线编辑器（内置工具与撤销栈），供 PC 及 Vue 2.7 等本地编辑宿主封装使用。
- **通用空间扩展与旋转换算**：`VenueDocument` 支持可选的 `room?: VenueRoomBounds`（场地边界与原点声明）与 `features?: VenueSpatialFeature[]`（`boundary`/`zone`/`obstacle`/`corridor`/`entrance`/`exit` 通用空间语义）。右手系 Y 轴向上偏航角（弧度）与平面顺时针角度（度）之间的换算统一使用 `@itagan/venue-engine/geometry` 导出的 `clockwiseDegToYawRad` / `yawRadToClockwiseDeg`。
- **静态样式与动态状态分离**：`styleId` 仅用于表达静态分类（如价位区、桌型/席位样式）；运行期动态状态（已售、锁定、已分配、停用等）应通过 `viewer.patchSeatStates` / `diffSeatStates` / `createSeatStateStore` 增量着色，避免改写文档或滥用 `styleId`。
- **结构化错误**：0.12 已将文档校验的 `TypeError` 统一为 `VenueError("INVALID_DOCUMENT", ...)`；前后端捕获时优先使用 `@itagan/venue-engine/scene` 的 `isVenueError(error)` 保留 `code` 与 `context`。
- **通用文档校验与座位覆盖层**：非 `Plan` 宿主直接构造 `VenueDocument` 时可调用根入口 `validateVenueDocument(doc)` 校验版本号、坐标系、楼层/对象/座位/要素 ID 唯一性、场地边界及引用完整性（返回首个错误文案或 `undefined`）。Viewer 提供 `setSeatOverlays` / `patchSeatOverlays`（`SeatOverlay`: `label`、`labelColor`、`ringColor`、`badgeColor`），在不改写 `VenueDocument` 或占用 `styleId` 的前提下叠加短标签、外圈高亮与角标圆点（放大后显示标签，带 quantized 视口剔除，清空时零绘制开销）。
- **视口剔除与自适应网格**：`@itagan/venue-engine/geometry` 导出 `viewportCull(objects, view, marginFraction?)` 与 `gridStep(worldPerPixel, minPixels?)`，供不同渲染宿主共享纯数学裁剪与网格步进逻辑。
- **外部宿主从 `/meeting` 迁移**：将 `meetingColors`、`meetingDocument`、`meetingLayout` 迁入宿主自身适配器目录，仅依赖 `@itagan/venue-engine` 类型、`@itagan/venue-engine/geometry`、`@itagan/venue-engine/viewer` 与 `@itagan/venue-engine/objects`；动态四态改为通过 `viewer.patchSeatStates` 驱动。
- **验证命令**：全仓运行 `npm run verify`（含 `typecheck`、`test:docs`、`test:core`、`test:scenarios`、`test:data`、`test:http`、`test:contract`、`test:pc`、`test:h5`），服务端运行 `npm run test:server`，大场馆压测运行 `npm run bench:h5`。

## 会务接入验证

从 `@ep/scenarios/meeting` 导入纯函数。会务宿主先用现有状态投影生成以 seatId 为键的四态 Map，只传 v2 场景的几何、展示字段和状态。调用 `meetingDocument(scene, status)` 后交给与演出端相同的 `createPixiViewer`。监听 onPick，按原 seatId 关联宿主数据，退出时 destroy。查看锁定或停用席位不会触发分座。名单、权限、冲突处理、保存与版本校验留在宿主。

`meetingLayout("LONG_TABLE", { seatsA: 4, seatsB: 0, prefix: "嘉" })` 返回局部米制 slots。圆桌、长桌、课桌和沙发采用会务参数化调整公式，U 形与剧院式采用固定模板。仅用于预览，初始预设与调整公式可能不同。已保存场景总是使用原始 anchors，禁止按预览顺序重建 ID。构建 SDK 后运行 `npm run test:scenarios` 校验会务几何与状态。当前仅做本地打包验证。

## 二维对象编辑

`@itagan/venue-engine/interaction` 的 objectGesture 接收同一平面内的对象投影与屏幕缩放，复用 box、bounds 和 align。返回的函数只计算预览，调用方丢弃即可取消。选框按中心纳入，Shift、Ctrl 或 Command 增减选择，整组选中含锁定对象时禁止变换。拖动阈值 3 像素，边缘与中心吸附容差 6 像素，旋转增量吸附 15°，按住 Alt 临时关闭。

从 `@itagan/venue-engine/objects` 调用 `await mountObjectEditor(host, snapshot, options)`。snapshot 包含 document、draftId、revision、selection、locked 和可选 floorId。提供 enabled、snap、select、commit 回调。适用于桌椅、座排、舞台的平面位姿编辑，复用 Viewer 的投影、图层与缓存。多选旋转以各对象自身中心为轴。commit 仅发出一次包含原草稿、修订、ids、米制 dx/dz、顺时针 degrees 的意图。Y 轴向上的右手系宿主应对角度取负。宿主按权限、版本及边界检查后提交一条业务命令，确认或撤销后用 update 传入新快照。selection 单独变更可用 select，切换工具前 cancel，卸载时 destroy。SDK 无写接口和第二份撤销栈，Viewer 入口仍只读。

对象编辑器用滚轮围绕指针缩放、中键拖动视口。单层至少有 300 个图形且缩放小于 0.42 时，静止桌椅与座排按席位颜色合成最长边不超过 3072 像素的远景纹理，隐藏微小文字。移动对象、选框和引导线单独绘制。放大后恢复矢量图层。命中始终使用几何投影。可选 onRender 回调记录 CPU 绘制提交耗时与是否存在变换预览，不代表显卡完成呈现的时间。

### 可选制图工具

传入 `options.tools(): DraftTools` 和 `options.draft(event: DraftEvent)` 开启。省略时沿用原对象编辑器的绘制和按键行为。工具变化时调用 `cancel()` 取消旧手势并重绘。替换场景用 `update()`。宿主负责保证 features 与文档中可见边界的 ID、房间坐标和尺寸一致。

- room、features 和 preset 使用房间左上角为原点的 XZ 米制坐标，矩形位置为中心。edgeOnly 仅在边框附近命中，wall 将入口中心约束在最近墙面内侧。locked 使底图或单个要素穿透，仍可吸附。拖框可反向绘制，裁到房间内，宽深至少 0.1 米。
- draft 事件包含 draftId、revision 与 select、move、place 或 draw。move 和 select 携带要素 ID，除 select 外都携带 rect。宿主校验当前修订、工具、权限及锁，再决定回填表单还是提交。测距、标尺、网格和标签仅在屏幕上绘制。
- 画布聚焦时方向键每次 0.1 米，Shift 为 1 米，长按固定首键步长，匹配的松键只提交一次。失焦、切换选择或 Esc 丢弃预览。拖动时可见边界和对象共同提供中心线、边线与相邻净距。Alt 仅暂停辅助吸附，保留房间和贴墙约束。
- `@itagan/venue-engine/interaction` 导出 featureAt、constrainFeature、drawFeature、nudgeDelta 和 placeCaptions。标签使用屏幕像素，优先保留强制显示项，自动模式按优先级尝试备用位置，避开已放文字和其他座位。自动标签上限默认 512，强制显示可能重叠。远景合成时省略未选桌椅的小字。米制 rulerTicks 和 pointDistance 继续由 geometry 提供。

## 读取历史设计图

从 SDK 根入口导入 `readPlan`，传入 Plan v1 JSON 字符串或对象。成功时返回独立的 plan 与只读用途的 document。前者用于编辑和保存，后者传给 Viewer。位置标识沿用原规则，未设置 seatNamespace 的旧图仍按块 ID 派生。宿主应在读取成功后替换状态，捕获非法比例、重复位置、失效价区等异常并保留原图。PC 导出、H5 导入和 Vue 2.7 重挂示例使用该入口。

## 业务接入迁移

保留 Plan v1、bands 和座位 ID。bands 在核心中只表示样式组。旧的 SDK 子路径 /performance 和 /meeting 已移除，仓库内分别使用私有工作区 @ep/scenarios/performance 和 @ep/scenarios/meeting。外部接入方自行提供场景适配器。示例数据 sample 与场馆模板分别从 @ep/scenarios/fixtures 和 @ep/scenarios/templates 导入。Vue 2.7 宿主也需自行传入初始图。

原 findContiguousSeats 已移除。演出端先按业务规则筛选与排序，再将物理排、过道和评分交给 bestRun。其他场景可直接基于空间快照实现独立策略。

## 演出规则

从 `@ep/scenarios/performance` 按需引入 bestRun 和 orphanChecker。输入须按物理行列排序并过滤已占用、不可售及特殊配对席。连座不跨块、物理排、价区、缺列和过道。空间快照仅提供物理排 rowIndex、局部横坐标 localX 和排距 rowSpacing。应用层按楼层计算 stageDistance，即同层最近舞台中心的水平距离（米），stageMetric 可选传入 targetIds 指定舞台对象 ID（未匹配时回退至同层全部舞台），无舞台时按排块局部中心与排深计算。同分按首座 ID 排序。孤座校验仅拦截本次新产生且同层同价区存在替代排法的孤座。

### 导入和保存的校验边界

`readPlan` 复制 JSON 后调用 `toVenueDocument`。直接投影、PC 保存、H5 载入和工作区 PUT 复用相同校验。楼层标高、物体坐标、旋转角、尺寸和轮廓点须为有限数值，排块的座距和排距必须大于零，每排推导座数须为正整数。JSON 中的 null 不能当作数值零。重复对象 ID 的提示包含楼层、对象名称和 ID。主图或任一场次快照无效时，服务端返回 422 VALIDATION_FAILED，事务回滚，原修订号和库存保留。旧图的未知扩展字段保持原样。

执行 `npm run test:data` 验证本机保存，`npm run test:h5` 验证导入失败后仍可查看前一场次。隔离数据库的 group-http.mjs 分别提交损坏的主图和场次快照，随后读取旧配置并按原价格完成锁定与释放。
