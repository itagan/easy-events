/**
 * PC 试选端连座推荐栏组件属性定义。
 */
export interface BuyerSuggestBarProps {
  /** 当前选择的连座人数 */
  count: number;
  /** 场次每单限购上限（`null` 表示不限） */
  limit: number | null;
}

/**
 * PC 试选端连座推荐栏组件事件定义。
 */
export interface BuyerSuggestBarEmits {
  /** 更新连座人数 */
  (event: "update:count", value: number): void;
  /** 触发查找最佳连座 */
  (event: "suggest"): void;
}
