import type { Plan } from "@itagan/venue-engine";
import type { Show } from "../../../sales";

/**
 * 价位区与票种关联统计数据。
 */
export interface BandMappingStats {
  /** 各价位区指定座数量映射（bandId -> 座位数） */
  counts: Record<string, number>;
  /** 各价位区站立区总容量映射（bandId -> 容量） */
  standing: Record<string, number>;
}

/**
 * 价位区关联票种与分区价配置列表组件属性定义。
 */
export interface BandMappingListProps {
  /** 场馆座位图价位区列表 */
  bands: Plan["bands"];
  /** 当前编辑的场次配置对象 */
  show: Show;
  /** 各价位区座位与站区容量统计 */
  stats: BandMappingStats;
  /** 格式化金额文本函数 */
  formatMoney: (value: number) => string;
  /** 将数字输入框值转为可空数值的转换函数 */
  nullableNumber: (value: number | null | undefined) => number | null;
}

/**
 * 价位区关联票种与分区价配置列表组件事件定义。
 */
export interface BandMappingListEmits {
  /** 切换指定价位区与票种的关联状态 */
  (event: "toggleLink", bandId: string, ticketId: string): void;
}
