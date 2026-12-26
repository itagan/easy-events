/**
 * 购票须知与服务协议弹窗属性定义。
 */
export interface NotesDialogProps {
  /** 是否显示弹窗 */
  show: boolean;
  /** 每单限购张数上限 */
  limit: number;
}

/**
 * 购票须知与服务协议弹窗事件定义。
 */
export interface NotesDialogEmits {
  /** 同步弹窗显隐状态 */
  (event: "update:show", value: boolean): void;
}
