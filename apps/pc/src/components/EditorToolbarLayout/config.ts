import {
  TOOLBAR_ICONS,
  TOOLBAR_LABELS,
  TOOLBAR_TIPS,
} from "./constant";
import type { ToolbarItem } from "./type";

/**
 * 根据工具标识数组组装左侧工具栏配置清单。
 *
 * @param tools 与图标/文案一一对应的工具标识列表
 * @returns 工具栏按钮配置数组
 */
export function buildToolbarItems(tools: readonly string[]): ToolbarItem[] {
  return TOOLBAR_ICONS.map((icon, i) => ({
    tool: tools[i],
    tip: TOOLBAR_TIPS[i],
    label: TOOLBAR_LABELS[i],
    icon,
  }));
}
