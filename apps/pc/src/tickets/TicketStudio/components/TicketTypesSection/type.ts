import type { Ticket } from "../../../sales";

/**
 * 场次票种编辑列表组件属性定义。
 */
export interface TicketTypesSectionProps {
  /** 当前场次的票种列表 */
  tickets: Ticket[];
  /** 将 Element Plus 数字输入值转为可空整数的转换函数 */
  nullableNumber: (value: number | null | undefined) => number | null;
}

/**
 * 场次票种编辑列表组件事件定义。
 */
export interface TicketTypesSectionEmits {
  /** 新增一个默认票种 */
  (event: "add"): void;
  /** 删除指定票种 */
  (event: "drop", ticketId: string): void;
}
