/**
 * 编辑器顶部导航栏组件属性定义。
 */
export interface EditorTopbarProps {
  /** 当前座位图名称 */
  planName: string;
  /** 是否处于场次快照编辑模式 */
  isSnapshot: boolean;
  /** 是否处于只读预览模式 */
  preview: boolean;
  /** 是否存在未保存变更 */
  dirty: boolean;
  /** 是否存在保存冲突（需另存为新图） */
  conflict: boolean;
  /** 是否可执行撤销 */
  canUndo: boolean;
  /** 是否可执行重做 */
  canRedo: boolean;
}

/**
 * 编辑器顶部导航栏组件事件定义。
 */
export interface EditorTopbarEmits {
  /** 返回座位图库或场次列表 */
  (event: "back"): void;
  /** 修改座位图名称 */
  (event: "rename", eventArg: Event): void;
  /** 撤销或重做历史记录 */
  (event: "history", redo?: boolean): void;
  /** 打开关联票务弹窗 */
  (event: "openTickets"): void;
  /** 打开导出给 H5 弹窗 */
  (event: "openH5Export"): void;
  /** 切换预览模式 */
  (event: "togglePreview"): void;
  /** 另存为新图 */
  (event: "saveCopy"): void;
  /** 保存当前座位图或应用到本场 */
  (event: "save"): void;
}
