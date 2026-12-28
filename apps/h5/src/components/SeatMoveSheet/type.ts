import type { OrderReceipt } from "../../data/buyer-api";

/**
 * 票夹/订单结果页开演前同价位区自助换座弹层输入属性。
 */
export interface SeatMoveSheetProps {
  /** 弹层是否可见 */
  show: boolean;
  /** 目标订单对象 */
  order: OrderReceipt | null;
  /** 待更换的原座位 ID（可选；缺省默认取订单首个指定座） */
  initialFromPlaceId?: string;
}

/**
 * 自助换座弹层输出事件。
 */
export interface SeatMoveSheetEmits {
  /** 更新弹层显隐状态 */
  "update:show": [visible: boolean];
  /** 换座成功并已写回最新订单回执 */
  moved: [updated: OrderReceipt];
}
