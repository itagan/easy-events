import type { Block } from "@itagan/venue-engine";

/** 单座扩展选区范围项 */
export interface SeatExpansionItem {
  /** 扩展作用域标识 */
  value: "row" | "block" | "section" | "style";
  /** 按钮展示标签 */
  label: string;
}

/** 选中的单个座位条目最小结构 */
export interface SeatPickEntry {
  /** 所属区块对象 */
  b: Block;
  /** 座位运行时渲染元数据 */
  s: {
    key: string;
    row?: string | number;
    autoRow?: string;
    rowLabel?: string;
    num: string | number;
    note?: string;
    accessible?: boolean;
    companion?: boolean;
    disabled?: boolean;
    tags?: readonly string[];
  };
}

/** 单座/多座属性检查器组件属性 */
export interface SeatInspectorPanelProps {
  /** 面板渲染部位：顶部选座工具控制区或底部座位属性编辑区 */
  part: "controls" | "attributes";
  /** 当前楼层名称 */
  areaName: string;
  /** 是否处于拖动微调座位模式 */
  seatMove: boolean;
  /** 当前选中的座位条目列表 */
  picks: readonly SeatPickEntry[];
  /** 当前选区的展示名称 */
  selectedName: string;
  /** 选区扩展范围按钮定义 */
  expansions: readonly SeatExpansionItem[];
  /** 统一自定义行标签 */
  commonRow: string;
  /** 统一轮椅/陪同类型 */
  commonAccess: string;
  /** 统一物理禁用状态（混合时为 null） */
  commonDisabled: boolean | null;
  /** 统一标签文本（混合时为 null） */
  commonTags: string | null;
  /** 统一观众说明（混合时为 null） */
  commonNote: string | null;
  /** 快捷状态标签预设 */
  quickSeatTags: readonly string[];
  /** 解析去重标签文本的纯函数 */
  parseSeatTags: (raw: string) => string[];
}
