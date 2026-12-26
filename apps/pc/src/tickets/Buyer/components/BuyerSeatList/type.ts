import type { Place } from "../../../sales";

/**
 * 列表选座视图中的单个分组（按分区/价位聚合）。
 */
export interface SeatListGroup {
  /** 分组唯一标识 */
  key: string;
  /** 分组内包含的可售位置列表 */
  rows: Place[];
}

/**
 * PC 试选端列表选座面板组件属性定义。
 */
export interface BuyerSeatListProps {
  /** 分组后的位置列表 */
  groups: SeatListGroup[];
  /** 当前可见位置总数（用于空态提示） */
  totalVisible: number;
  /** 已选位置 ID 集合 */
  chosen: Set<string>;
  /** 各价位区最低起步价映射（bandId -> 元） */
  lowest: Map<string, number>;
  /** 已售订单位置 ID 集合 */
  soldIds: Map<string, string>;
  /** 场馆预留位置 ID 映射 */
  holds: Record<string, unknown>;
  /** 判断价位区是否已开售 */
  isBandAvailable: (bandId: string) => boolean;
  /** 判断位置是否被占用/不可选 */
  isBlocked: (place: Place) => boolean;
  /** 获取价位区显示名称 */
  getBandName: (bandId: string) => string | undefined;
  /** 计算分组剩余可售席位数 */
  getGroupLeft: (rows: Place[]) => number;
  /** 格式化金额文案 */
  formatMoney: (value: number) => string;
}

/**
 * PC 试选端列表选座面板组件事件定义。
 */
export interface BuyerSeatListEmits {
  /** 点击选中或加购某个位置 */
  (event: "pick", place: Place): void;
}
