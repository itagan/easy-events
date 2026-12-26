import type { CounterSale } from "../../../sales";

/**
 * 现场售票处结算参数（收款方式、改价、优惠比例）表单组件属性定义。
 */
export interface CounterSaleFieldsProps {
  /** 现场售票结算状态对象（双向修改） */
  counter: CounterSale;
  /** 是否处于 HTTP 远端服务器模式 */
  remote: boolean;
  /** 是否允许现场手动改价 */
  allowOverride: boolean;
  /** 是否允许现场填写优惠比例 */
  allowDiscount: boolean;
}
