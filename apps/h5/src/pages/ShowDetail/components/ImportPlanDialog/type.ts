/**
 * 自定义 PC 场馆 Plan JSON 导入弹窗属性定义。
 */
export interface ImportPlanDialogProps {
  /** 是否显示弹窗 */
  show: boolean;
}

/**
 * 自定义 PC 场馆 Plan JSON 导入弹窗事件定义。
 */
export interface ImportPlanDialogEmits {
  /** 同步弹窗显隐状态 */
  (event: "update:show", value: boolean): void;
  /** 提交待导入的 JSON 文本 */
  (event: "import", jsonText: string): void;
}
