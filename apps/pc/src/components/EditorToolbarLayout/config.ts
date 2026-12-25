import type { ToolDescriptor } from "@itagan/venue-engine/core";
import {
  TOOL_ICONS_BY_ID,
  TOOL_LABELS_BY_ID,
  TOOL_TIPS_BY_ID,
} from "./constant";
import type { ToolbarItem } from "./type";

/**
 * 根据 SDK `resolveToolDescriptors()` 返回的工具元数据组装左侧工具栏配置清单。
 *
 * @param descriptors SDK 工具描述符列表
 * @returns 工具栏按钮配置数组（仅包含宿主已配置图标的基础工具）
 */
export function buildToolbarItems(
  descriptors: readonly ToolDescriptor[],
): ToolbarItem[] {
  const items: ToolbarItem[] = [];
  for (const descriptor of descriptors) {
    const icon = TOOL_ICONS_BY_ID[descriptor.id];
    if (!icon) continue;
    items.push({
      tool: descriptor.id,
      tip: TOOL_TIPS_BY_ID[descriptor.id] ?? descriptor.defaultLabel,
      label: TOOL_LABELS_BY_ID[descriptor.id] ?? descriptor.defaultLabel,
      icon,
    });
  }
  return items;
}
