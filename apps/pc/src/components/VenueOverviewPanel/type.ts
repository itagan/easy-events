import type { Plan } from "@itagan/venue-engine";

/** 价位区面板条目最小结构 */
export interface BandEntry {
  /** 价位区 ID */
  id: string;
  /** 价位区显示名称 */
  name: string;
  /** 十六进制颜色 */
  color: string;
}

/** 场馆总览与价位区检查器组件属性 */
export interface VenueOverviewPanelProps {
  /** 面板渲染部位：无选区区域属性区或价位区列表区 */
  part: "area" | "bands";
  /** 当前区域名称 */
  areaName: string;
  /** 当前区域标高（米） */
  areaElevation: number;
  /** 当前区域座位数 */
  areaSeatCount: number;
  /** 当前工具 ID */
  tool: string;
  /** 已选中的 ID 数量 */
  selectedIdsCount: number;
  /** 方案内全部价位区定义 */
  bands: readonly Plan["bands"][number][];
  /** 各价位区座位/容量计数映射 */
  bandCounts: Readonly<Record<string, number>>;
  /** 当前选区统一激活的价位区 ID */
  activeBand: string;
  /** 当前新建/刷区默认价位区 ID */
  defaultBand: string;
  /** 新建座位默认价位区名称 */
  defaultName?: string;
  /** 是否处于快捷编辑价位区模式 */
  quickBands: boolean;
  /** 价位区管理弹窗是否已打开 */
  manageOpen: boolean;
  /** 判断价位区是否允许删除 */
  canDropBand: (id: string) => boolean;
}
