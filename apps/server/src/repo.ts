/**
 * 仓储层统一出口（Barrel re-export），按领域拆分在 `./repo/` 子目录中：
 * - `types.ts`: 公共传输与行类型定义
 * - `document.ts`: 场馆文档校验、统计、批量分片与价位覆盖回写纯函数
 * - `plans.ts`: 设计草稿与不可变图纸版本持久化
 * - `shows.ts`: 场次快照物化、票种定价与查询
 */
export * from "./repo/types";
export * from "./repo/document";
export * from "./repo/plans";
export * from "./repo/shows";
