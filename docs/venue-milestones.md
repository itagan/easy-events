# M0–M6 实现核对

按[已批准路线图](https://chatgpt.com/space/page_dfe128077e8881919b9cc109241503e5)核对。复查基线为 d17a5a0。按后续架构决定，演出规则归应用层。表中记录可复跑的证据及仍需完成的内容，测试通过只覆盖列出的路径。

|阶段|当前证据|剩余工作|
|---|---|---|
|M0 样本|[五类样本](../tests/venue-baseline.mjs)覆盖旧 ID、免费票、锁定和已售、1–8 人推荐。[基线记录](venue-baseline.md)区分 Mock 和 HTTP|现有扇形看台未覆盖完整环形多层场馆。补独立包厢、多舞台和带固定预期票价、位置的样本|
|M1 兼容与 SDK|[投影校验](../packages/venue-model/src/document.ts)、[安装包](../tests/sdk-pack.mjs)、Vue 2.7 挂载回归。本轮增加损坏主图和场次快照的保存回滚测试|补同一份历史图跨 Vue 2.7、PC、H5 的全流程比对，继续覆盖嵌套编辑参数|
|M2 选座|[共享规则](../apps/scenarios/performance.ts)处理物理相邻、最近舞台、孤座和整组约束。两端已对照前区配额不足时的后区连座与免费票报价|场次指定舞台和中心偏好，统一限购、配对和错误原因|
|M3 配置与库存|[并发](../apps/server/tests/concurrency.mjs)及[跨端 HTTP](../apps/server/tests/group-http.mjs)覆盖成员锁、跨位置票种配额、超时、幂等、站区和已售保护|整组目前按成员价求和。补独立整组报价、版本协商及保存前的影响预览|
|M4 PC|[检查清单](../apps/pc/src/tickets/preflight.ts)覆盖重号、缺价、站区重叠与组合异常|已补无效组合按层定位与阻止导出。继续拆分编辑器面板，补五类场馆实际交互回归|
|M5 H5|[会话](../apps/h5/src/session/useBuyer.ts)有版本补齐和冲突处理。[移动回归](../apps/h5/tests/e2e.mjs)覆盖三个宽度|偏好回退已补混合票价页面测试。仍需补配置失效反馈、重连乱序和读屏验收|
|M6 发布|[性能与回退记录](venue-baseline.md)有历史五档对照，验证含 SDK、PC、H5 和 Vue 2.7|当前版本重测，按场次切换及阻止旧端写入演练，移动真机触摸 P95 仍需实测|

## 复跑顺序

1. 根目录执行 `npm run verify`，其中 `test:scenarios` 在 SDK 构建后执行。
2. 仅在隔离的虚构数据库执行 `npm run test:server`、`node --import tsx apps/server/tests/concurrency.mjs` 和 `node --import tsx apps/server/tests/group-http.mjs`。数据库名称使用 _fixture 或 _test 后缀。
3. 串行运行 `npm run bench:playground` 和 `npm run bench:h5`。自动化计时与真机记录分开，避免用单次采样判断性能变化。
