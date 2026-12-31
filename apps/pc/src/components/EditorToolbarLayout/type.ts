import type { Component } from "vue";

/**
 * 编辑器左侧工具栏单个工具按钮配置。
 */
export interface ToolbarItem {
  /** 工具唯一标识 */
  tool: string;
  /** 悬停与无障碍提示文案 */
  tip: string;
  /** 按钮显示文本 */
  label: string;
  /** 图标组件 */
  icon: Component;
}

/**
 * 编辑器左侧工具栏组件属性。
 */
export interface EditorToolbarProps {
  /** 基础绘图工具列表 */
  items: ToolbarItem[];
  /** 当前激活的工具标识 */
  activeTool: string;
  /** 是否处于轻量引导区绘制模式（区别于填充用分区边界） */
  guideMode?: boolean;
  /** 是否按住空格临时切换为平移工具 */
  spacePressed: boolean;
}

/**
 * 编辑器左侧工具栏组件事件。
 */
export interface EditorToolbarEmits {
  /** 选择指定工具 */
  (event: "choose", tool: string): void;
  /** 切换到轻量引导区绘制模式（复用多边形边界交互，不混入排座功能） */
  (event: "chooseGuide"): void;
  /** 打开体育场看台生成弹窗 */
  (event: "openRing"): void;
  /** 打开快捷键说明弹窗 */
  (event: "openHelp"): void;
  /** 打开全局设置弹窗 */
  (event: "openSettings"): void;
}
