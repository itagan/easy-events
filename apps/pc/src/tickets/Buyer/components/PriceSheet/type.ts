import type { Plan } from "@itagan/venue-engine";
import type { Show } from "../../../sales";

/**
 * 购票端价目表弹层组件属性定义。
 */
export interface PriceSheetProps {
  /** 当前场馆座位图 */
  plan: Plan;
  /** 当前场次售票配置 */
  show: Show;
  /** 各价位区剩余可售数量映射 */
  bandLeft: ReadonlyMap<string, number>;
  /** 金额格式化函数 */
  formatMoney: (amount: number) => string;
}

/**
 * 购票端价目表弹层组件事件定义。
 */
export interface PriceSheetEmits {
  /** 关闭价目表弹层 */
  (event: "close"): void;
}
