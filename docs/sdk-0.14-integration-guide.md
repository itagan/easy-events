# SDK 0.14 接入说明（历史归档）

> **注意**：本仓库已升级至 `@itagan/venue-engine@0.20.0-alpha.0` 与 `@itagan/venue-seating@0.20.0-alpha.0`，最新迁移与边界说明请参阅 [SDK 0.17 → 0.20 迁移指南](sdk-0.20-migration.md)。
>
> 以下内容为 `0.14.0-alpha.0` 接入阶段的历史记录：  
> 对应上游 SDK：`venue-engine` `main` @ `dc93ac9`（`@itagan/venue-engine@0.14.0-alpha.0`）  
> 定位：面向 `easy-events`（`@ep/pc` / `@ep/h5` / `@ep/scenarios` / `@ep/server`）的轻量升级与按需收益验证，保持零破坏性回归，并在特性分支上回收实测反馈。

---

## 一、依赖升级与 `vendor/` 替换

1. 将 `../venue-engine`（`dc93ac9`）打包产物 `itagan-venue-engine-0.14.0-alpha.0.tgz` 放入 `vendor/` 目录（建议命名为 `vendor/itagan-venue-engine-0.14.0-alpha.0-dc93ac9.tgz`），并移除旧包 `vendor/itagan-venue-engine-0.12.0-alpha.0-f67d33e.tgz`。
   - 若本机临时目录中的包已清理，可在 `../venue-engine` 执行 `npm run pack:all` 重新生成后拷贝。
2. 更新根目录 `package.json` 中的 `"@itagan/venue-engine"` 指向新 tarball，重新执行 `npm install` 刷新 `package-lock.json` 与工作区符号链接。
3. 如 `docs/sdk.md` 记录了当前锁定的 SDK 版本/提交号，同步更新其中版本说明。

---

## 二、本轮按需评估与接入项（均为非破坏性增强）

`0.14.0-alpha.0` 对 `0.13` 公开 API 保持 100% 兼容，升级本身不应产生破坏性改动；可在回归通过后按需评估以下 4 项收益点（不强行大改）：

1. **Viewer 聚焦封装：`focusSeats` / `focusSelection`（`@ep/h5`、`@ep/pc`）**
   - `createPixiViewer` 与 `createSceneViewer` 新增 `focusSeats(seatIds, options?)` 和 `focusSelection(options?)`。
   - 检查 H5 选座定位（推荐座位、已选座位、区域聚焦）和 PC 查看态中是否存在手写座位包围盒计算逻辑，合适处直接替换以减少样板代码。
2. **寻路布局缓存：`findRoute(..., { layouts })`（如使用寻路）**
   - 若 `@ep/h5` 或 `@ep/pc` 存在同场馆多次寻路查询（如多入口到座位、连续切座寻路），可用 `extractRoutingLayout(doc, floorId)` 预提取楼层布局并通过 `options.layouts`（`Map` 或 `Record`）传入 `findRoute`，跳过重复实体遍历；`0.14` 已改为按实体 ID 精确排除起终点实体，不会误删同轮廓 `doc.features` 障碍。
3. **编辑器幽灵预览与标记投影：`setPreviewShapes` / `projectMarkers`（`@ep/pc`）**
   - `mountObjectEditor` 新增只读幽灵轮廓层 `setPreviewShapes(items)`（米制 `rect` / `circle` / `polygon`，带渲染键缓存，不修改 `snapshot` 与撤销栈）以及稀疏标记接口 `setMarkers` / `patchMarkers` / `projectMarkers` + `options.markers`。
   - 检查 PC 编辑器是否存在可简化或增强的放置预览、告警标注场景；若当前无直接需求，仅记录评估结论即可。
4. **参数化实体 Schema：`VenueEntity.parametric`（Phase A 评估）**
   - 仅确认现有 `VenueDocument` 校验、序列化与演出场馆样例场景无回归，并评估该字段形态后续是否有助于表达演出看台/区段模板。

---

## 三、验证清单

1. **全量校验与构建**
   ```bash
   npm run verify
   npm run build:pc && npm run build:h5
   ```
   - `npm run verify` 已覆盖全工作区 `typecheck`、`test:docs` 及 `core` / `scenarios` / `data` / `http` / `contract` / `pc` / `h5` 全部测试。
2. **重点手工/端到端回归**
   - `@ep/h5`：选座加载、缩放/平移、选区聚焦、已选座位高亮与提交链路正常；
   - `@ep/pc`：画布编辑、选区/框选、主题与空间层绘制、保存与导出流程正常；
   - 确认新旧文档链接均通过 `npm run test:docs`（注意 Markdown 相对链接必须指向存在的文件与标题锚点）。

---

## 四、分支与反馈交付要求

- 基于当前 `main` 新建分支（建议 `feat/sdk-0.14-upgrade`），**不要直接合并到 `main`**。
- 升级反馈已于完成本轮接入并合并后归档（可在 git 历史中查阅原 `docs/sdk-0.14-feedback.md`），记录维度如下：
  1. **升级与接入范围**（依赖替换、是否采用 `focusSeats` / `layouts` / `setPreviewShapes` / `projectMarkers` 等）；
  2. **验证结果**（`npm run verify`、`build:pc`、`build:h5` 实跑结果）；
  3. **API / 类型 / 行为问题**（按 P0/P1/P2 分级，区分 SDK 通用问题与业务适配问题）；
  4. **对 `0.14` 稳定版的建议**（如有）。
