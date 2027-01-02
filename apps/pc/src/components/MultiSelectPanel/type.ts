import type { Block } from "@itagan/venue-engine";
import type { Editor } from "../../editor";

/** 六向对齐按钮配置元组 `[轴向, 边缘, 文案]` */
export type AlignmentPreset = readonly [
  "x" | "y",
  "min" | "center" | "max",
  string,
];

/** 体育场楼座层级条目 */
export interface TierLevelOption {
  /** 区域对象 */
  a: { id: string; name: string; elevation: number };
  /** 区域索引 */
  i: number;
}

/** 多选物体检查器组件属性 */
export interface MultiSelectPanelProps {
  /** PC 编辑器实例（传递给 BatchNumbering） */
  ed: Editor;
  /** 当前选中的区块列表 */
  selected: readonly Block[];
  /** 当前激活的区域索引 */
  areaIndex: number;
  /** 当前区域标高（米） */
  areaElevation: number;
  /** 若全部选区属于同一体育场楼座则为 stadiumId */
  tierSelection: string | null;
  /** 当前体育场包含的楼座层级选项 */
  tierLevels: readonly TierLevelOption[];
  /** 整层统一排数（混合时为空串） */
  tierRows: number | string;
  /** 整层统一逐排升高（混合时为空串） */
  tierRise: number | string;
  /** 当前是否处于同圈环形看台多选 */
  ringSelection: boolean;
  /** 六向对齐按钮配置列表 */
  alignment: readonly AlignmentPreset[];
  /** 判断区块是否允许网格拆合 */
  canSplitGrid: (block: Block) => boolean;
}
