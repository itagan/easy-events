import type { Block } from "@itagan/venue-engine";

/** 刷区作用域按钮项 */
export interface BrushRangeOption {
  /** 刷区范围值 */
  value: "seat" | "row" | "block";
  /** 按钮文案 */
  label: string;
}

/** 测距结果最小结构 */
export interface MeasureSnapshot {
  /** 起点（绘图单位） */
  from: { x: number; y: number };
  /** 终点（绘图单位） */
  to: { x: number; y: number };
  /** 两点距离（米） */
  meters: number;
  /** 是否已完成本次测量 */
  done: boolean;
}

/** 多点曲线草稿状态 */
export interface PathDraftSnapshot {
  /** 控制点集合 */
  points: readonly { x: number; y: number }[];
  /** 目标座距 */
  gap: number;
  /** 正在编辑的已有排块 */
  block?: Block;
}

/** 绘图与辅助工具检查器面板属性 */
export interface DrawToolPanelProps {
  /** 面板渲染部位 */
  part: "path" | "measure" | "boundary" | "brush";
  /** 多点曲线草稿（仅 `part === 'path'`） */
  pathDraft?: PathDraftSnapshot;
  /** 多点曲线实时预览座位数（仅 `part === 'path'`） */
  pathDotCount?: number;
  /** 多点曲线校验错误文案（仅 `part === 'path'`） */
  pathError?: string;
  /** 两点测距结果（仅 `part === 'measure'`） */
  measurement?: MeasureSnapshot | null;
  /** 方案单位到米的换算系数 */
  metersPerUnit: number;
  /** 是否为轻量引导参考区绘制模式（仅 `part === 'boundary'`） */
  guideZoneMode?: boolean;
  /** 当前楼层是否包含影院银幕（仅 `part === 'boundary'`） */
  hasCinemaScreen?: boolean;
  /** 刷区范围选项列表（仅 `part === 'brush'`） */
  ranges?: readonly BrushRangeOption[];
  /** 当前刷区范围（仅 `part === 'brush'`） */
  brush?: BrushRangeOption["value"];
}
