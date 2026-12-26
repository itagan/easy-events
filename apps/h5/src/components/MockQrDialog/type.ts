/**
 * 模拟电子票二维码弹窗属性定义。
 */
export interface MockQrDialogProps {
  /** 是否显示弹窗 */
  show: boolean;
  /** 弹窗主标题（如演出名称或核验码标题） */
  title: string;
  /** 弹窗副标题（如场次、座位或张数信息） */
  subtitle: string;
  /** 展示的电子票核销短码 */
  code: string;
  /** 底部演示提示文案 */
  note?: string;
}

/**
 * 模拟电子票二维码弹窗事件定义。
 */
export interface MockQrDialogEmits {
  /** 同步弹窗显隐状态 */
  (event: "update:show", value: boolean): void;
}
