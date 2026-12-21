# 分支开发与交付规范

[仓库 Agent 入口](../AGENTS.md) · [开发手册](README.md)

适用于功能、修复、文档和维护工作。每次只合并经过验证的任务。下文命令以修复示例为例，分支名按实际任务替换。

## 1. 建立任务分支

```sh
git status --short --branch
git branch -vv
git remote -v
git fetch origin main
git switch main
git merge --ff-only origin/main
git switch -c fix/seat-selection
```

- 新需求可用 `feat/seat-search`，修复可用 `fix/seat-selection`。同一任务后续修改沿用原分支，下一任务另建新分支。
- 命令逐步执行。工作区含无关改动时先隔离，禁止清空、覆盖或直接混入提交。当前已在 main 且只有本任务遗留的未提交修改时，先切新分支承接。
- 远端暂时不可达时从本地 main 开始，记录基线，恢复后再核对差异。若存在未推送提交，先检查范围，避免把无关提交一同推送。

## 2. 开发与验证

先写出可复现操作、预期结果和验收边界。Bug 修复尽量用同一个用例验证修复前失败、修复后通过。按本次实际文件路径使用 git add，执行 git diff --cached 与 git diff --cached --check 后提交。

```sh
npm run verify
git diff --check main...HEAD
git status --short --branch
```

涉及页面时，启动本地服务，优先在当前 AI 工具自带的浏览器中打开可见页面，实际操作主流程和异常恢复路径，修复后复测。遇到环境不可用、多指手势或特定浏览器兼容性等限制时，可改用合适的浏览器、触摸模拟或真机。记录替代原因、实际验证方式和结果。只要验收范围已覆盖，无需因更换浏览器阻塞合并。

verify 在仓库根目录依次运行类型检查、文档链接检查、内核、数据访问层、接口契约、PC 浏览器和 Vue 2.7 SDK 回归。首次安装用 npm ci，现有自动化浏览器测试需本机 Chrome。若验证后再改代码或解决冲突，重新验证最终版本。

|变更|还需检查|
|---|---|
|画布与交互|实际操作缩放、拖拽、撤销、Esc 取消与小屏布局，检查生成的回归截图|
|数据模型与接口|旧数据回读、字段转换、OpenAPI、失败响应与并发版本|
|库存与订单|两个窗口并发、过期、取消、异常重试和已售保护|
|设计稿|运行 npm run build:design，检查受影响页面和导出结果|

测试失败不要合并，修复后重新运行。环境受阻时在任务分支保留提交，列明未完成的检查。

## 3. 合并和推送

先获取最新远端引用。确认 origin/main 和本地 main 均为已测试分支的祖先。若有新提交，先在任务分支整合，解决冲突并重跑 verify。确认工作区干净后再执行下列步骤，任一步失败即检查原因。

```sh
git fetch origin main
git merge-base --is-ancestor origin/main HEAD
git merge-base --is-ancestor main HEAD
git switch main
git merge --ff-only fix/seat-selection
git log --oneline origin/main..main
git push origin main
git rev-parse main
git ls-remote origin refs/heads/main
git status --short --branch
```

快进合并让 main 指向已验证的提交。核对最后两条提交哈希一致后记录已同步。禁止强推或改写共享历史。无需自动删除任务分支。

## 4. 失败与恢复

|情况|处理|
|---|---|
|无法快进或远端先进|保留双方提交。在任务分支合入最新 main 和 origin/main，核对差异、重测、再次快进合并。|
|权限、网络或保护规则拒绝推送|保留合并后的本地 main 与任务分支。说明失败原因、提交 ID 和领先数量，不绕过保护规则。|
|推送后无法核验|标记远端状态待确认，恢复连接后先用 git ls-remote 核对。|
|恢复后重试|先 fetch 并检查 git log --left-right --oneline main...origin/main。仅本地领先且范围正确时正常推送，分叉时按前述流程处理。|

交付时说明任务分支、合并到 main 的提交、实际执行的验证、远端状态和剩余风险。推送失败时明确写出“已在本地保留，尚未同步远端”。

## 本地 SDK 联调分支

`feat/venue-audit-local` 使用同级 `.sdk-local` 中的私有 tarball。工作区根目录与 PC、H5、场景、服务端均指向同一构建。保持 `VITE_LOCAL_VENUE_ENGINE` 未设置，避免开发服务器直接使用源码目录产物。以锁文件校验版本，在仓库根运行 `npm run verify`、`npm run bench:h5` 和 Vue 2.7 示例验证。临时文件路径仅适用于联调工作区，合入正式分支前需换为可分发依赖。

### 选座顺序与演出预设

H5 在 `apps/h5/src/map/pixi.ts` 动态加载 `@itagan/venue-engine/profiles`，选用 `performance` 预设。入参顺序来自已选座位列表，不含站区数量。引擎按楼层和视口过滤，返回 CSS 像素位置，SeatMap 将其投影为不拦截点击的序号。序号只表示选座顺序，不改变席号、价格、状态或订单。清空购物车同步移除标记。自动化用 `demo-a` 验证双人推荐、标记和清空，`npm run bench:h5` 记录两条标记中更新一条至下一帧的 P95。

SeatMap 可通过 `underlayImages` 传入与文档 URL 对应的已解码图片。宿主替换 Map 时，适配器只刷新背景，省略属性可清空图片。默认场次不会下载外部资源。H5 压测另用合成底图检查实际像素、清空后的选座序号及画布释放。

选座序号使用稳定标记 ID 和独立的购物车顺序，`diffMarkers` 只提交增删与重排变化。`onPickTarget` 将序号锚点和直接点座统一交给 onPlace。站区继续按实体 ID 处理。H5 压测在真实适配器上额外点击底图上方的序号，检查只回传一次对应席位 ID。

### H5 画布输入验证

本地临时包 `0.11.0-audit.gc49819e4cd` 使用统一的 onInteraction。进入模拟演出 `/#/shows/demo-a/seats`，长按座位或序号定位，松开时应保持购物车不变。Tab 聚焦画布后用方向键移动，Enter 或空格选座，Escape 取消焦点提示。切场、选票弹层和提交期间画布暂停输入。仅由 onPickTarget 进入业务选择，保留不可售和票种校验。运行 `npm run verify` 与 `node apps/h5/tests/bench.mjs` 检查交互和渲染。

### PC 编辑输入与画布刷新

本地临时包 `0.11.0-audit.gcc716fe6b0` 通过 `@itagan/venue-engine/interaction` 解析公共快捷键和方向键位移。先检查输入焦点、工具占用和预览状态。普通方向键移动 1 个绘图单位，Shift 加速到 10。拖动开始后按住 Shift 锁定主轴，按 Alt 暂停吸附。拖动中撤销或重做先取消当前预览，放开指针不会再提交。框选和旋转手柄仍使用原有工具。

使用模拟场馆运行 `npm run verify`。PC 的 `tests/editor.mjs` 在绘制 50 座后拖动并撤销，预期座位仍在原位，接下来的旋转手柄操作能旋转至 90 度。H5 的 `node apps/h5/tests/bench.mjs` 复核新帧队列的挂载、更新与销毁。

### H5 底图显隐与大场景验收

本地临时包 `0.11.0-audit.gefbd600bfe` 支持独立切换世界图层。给 SeatMap 传入 hideUnderlay 即可暂时隐藏底图，恢复时复用同一份 underlayImages。彻底移除图片时清空资源集合。两种操作都应保留画布、镜头和座位序号。默认显示底图，未添加新的购票操作入口。

运行 `node apps/h5/tests/bench.mjs`，用合成底图对比隐藏和恢复前后的采样像素，并检查标记点击、长按和 20 次卸载。模拟演出 `/#/shows/demo-a/seats` 可用“找2座”选中 A 排 5、6 座，再放大、切换楼层并返回，已选张数和 1,760 元总额应保持稳定。

6 万座用例还会逐座设置角标。镜头位于末座时，首座提示变化应产生 0 帧绘制。末座提示变化应只绘制 1 帧且底层 onPaint 次数为 0。切回首座应读到最新标签。

### 编辑工具与单画布缓存

本地临时包 `0.11.0-audit.g6107732183` 在 PC 切换预览时通过 `toolkit.sync()` 结束当前手势并恢复内置工具。运行 PC 编辑器回归，用画布的 `data-venue-tool` 核对绘制座位排和测距模式。概览和行纹理分别上限 16、12 MiB，切换细节时回收非活动缓存。

H5 选座页与 `node apps/h5/tests/bench.mjs` 共享 `seatMapCacheBudget`。概览、行纹理、静态图章分别限制为 4、12、2 MiB。基准打印首帧和操作后的 RGBA8 像素估算，检查 500 至 6 万座的分项占用，并保留 20 次销毁检查。主画布、外部底图、字体、驱动和 JavaScript 堆不计入这些限额。

### 按需绘制和缩放后的测距

本地临时包 `0.11.0-audit.gcb099bbc7a` 关闭演出编辑器的连续渲染，保留数据、交互、窗口变化和 WebGL 恢复触发的绘制。宿主在 SDK 事件外更新可见状态时沿用 `scene.redraw()`，同一帧内多次请求会合并。

运行 `npm run test:pc` 检查两点测距。空白会场原始画布中 150 像素为 3 米。横向缩小至 50%、纵向缩小至 75% 后，水平 75 像素仍应为 3 米。该换算覆盖与坐标轴平行的正向缩放，未覆盖 CSS 旋转和倾斜。

### PC 导出到本地 H5

使用 `npm run dev:h5` 启动选座端。PC 导出弹窗和 H5 Vite 服务共用开发端口 5181。H5 使用自定义端口或部署地址时，可以用 `VITE_H5_ORIGIN` 配置 PC 的默认地址，也可以在弹窗中单独填写。清空输入并移开焦点会恢复默认链接。
