# PC 会场设计稿

打开 preview.html 或在仓库根目录运行 npm run dev:design。按 1、2、3 切换 [全场](overview.png)、[座位排](rows.png)、[批量分区](seats.png)。

选座工具支持单击、拖框、Shift 追加选择。点击右栏价位区修改所选座位，撤销和重做仅对价位区分配生效。切换正厅和楼座保留修改，刷新后重置。绘排、物体、属性输入及保存为界面示意。

- npm run export:design 构建并生成离线 HTML。
- npm run render:design 重新导出并通过本机 Chrome 生成三张图。
- node design/check.mjs 在离线稿上验证框选、价位区分配、撤销重做和跨区域统计。

设计稿独立维护，导出过程不依赖 PC 服务。
