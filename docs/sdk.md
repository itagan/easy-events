# 会场 SDK 第一阶段

[开发手册](README.md) · [接入示例](../packages/venue-sdk/README.md) · [数据模型](model.md)

工作区内用 npm workspaces。对外候选包为 `@ep/venue-sdk`，保留 private，构建时打入共享内部模块。应用可以只引入需要的入口。生成目录不提交。Vue、Element Plus、Vant、路由、网络、人员、库存和订单都由宿主提供。

|入口|输入|输出与边界|
|---|---|---|
|`@ep/venue-sdk`|Plan 或 VenueDocument|toVenueDocument 生成空间快照。createViewer 接受空间快照，提供按 ID 查询、跨层聚焦、选择及 onChange 订阅。纯 TS，无 DOM。|
|`@ep/venue-sdk/editor`|Plan、HTMLElement|VenueEditor 提供绘制、修改、历史、区域、事件与导出。旧 Vue 2.7 单文件构建继续保留。|
|`@ep/venue-sdk/viewer`|Plan、HTMLElement|createPixiViewer 只读展示、聚焦、缩放、平移、命中和样式映射。没有编辑器、撤销栈或画布写命令。|

## 数据流

1. 图库与场次仍持久化 Plan v1。旧图不需批量重写。编辑端调用 exportPlan 保留排块参数、边界、票价区和座位覆盖。
2. [空间投影](../packages/venue-model/src/document.ts)将 Plan 转为 VenueDocument v1，导出楼层、对象、可见座位和世界坐标。XZ 为平面，Y 向上，长度单位米，旋转为平面顺时针角度。水平坐标先应用排块变换再乘 metersPerUnit。高度直接相加区域标高、块标高及逐排抬升。缺失比例、非法比例或重复身份会报错。上游负责确认标定。投影不带票价、人员、库存和内部备注，不可用来回写编辑图。
3. [无界面 Viewer](../packages/venue-model/src/viewer.ts)使用独立索引。select 整批校验，未知座位拒绝且保持原选择。focusSeat 切换楼层并返回米制坐标。选中状态由调用方管理，不代表交易成功。
4. [Pixi Viewer](../packages/venue-renderer/src/viewer.ts)使用 Plan 私有副本保留二维外观，内部投影复用无界面 Viewer，与编辑器共享命中索引、绘制缓存、视口裁剪和适屏。PC Buyer 在指针点击后通过 pick 取 ID，应用层校验票种、限购和可售状态，再用 select 和 setStyles 刷新展示。站区使用对象 ID、按数量计，不作为座位高亮。运营 Control 保留原框选和批量操作路径。
5. 接入其他平台时先写数据适配器。可用 VenueDocument 驱动查询或自定义渲染器。当前 Pixi 外观仍依赖 Plan，尚未提供会务平台转换器或三维渲染器。

## 身份约定

位置键 r-c 是排块内部零基索引。业务只能存储不透明座位 ID，按文档或场次隔离。禁止从 ID 反推所在排块。新排块分配独立 seatNamespace，默认位置 ID 为命名空间加斜线及初始位置键。无命名空间的旧图使用原块 ID 作为前缀，旧订单无需改号。seatIds 显式映射优先级最高。

拆分与合并逐行迁移显式映射，包含删座缺口。新段另分配命名空间供以后扩列，避免取回已迁移的 ID。复制排块、镜像副本、复制楼层会重置身份。整图另存为按文档隔离。保存校验覆盖隐藏座位。删座恢复保留原身份。缩排后重新扩回同一网格位置会复用该位置身份，大幅重绘或改变拓扑仍应对已占用座位做差异检查。HTTP 服务必须原样回传两个新增可选字段，旧客户端写回前须确认能保留字段。

## 构建与验证

- `npm run build:venue-sdk` 生成包含三个入口和声明的 ESM 产物。构建会检查纯入口不引入渲染器，Viewer 不引入编辑命令和交互工具。
- `npm run test:sdk` 跑身份与快照回归，再通过 npm pack、临时离线安装、Node 导入、独立 TS 编译和 Chrome 挂载验证实际包。依赖本机 Chrome。临时目录自动清理。
- `npm run verify` 包含上述检查、PC、接口和 Vue 2.7 回归。原 `npm run build:sdk` 仍用于 Vue 2.7 编辑器单文件示例。
- 发布前单独确认包名、访问范围、版本、第三方许可与 Registry。当前不发布，未提供 CJS。
