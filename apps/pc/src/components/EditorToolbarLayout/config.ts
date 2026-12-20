import {
  Armchair,
  CircleDotDashed,
  Grip,
  Hand,
  MousePointer2,
  Paintbrush,
  Pentagon,
  Square,
  Type,
} from "@lucide/vue";
import type { Component } from "vue";
import type { ToolbarItem } from "./type";

/**
 * 编辑器左侧工具栏图标组件顺序列表。
 */
export const TOOLBAR_ICONS: Component[] = [
  MousePointer2,
  Armchair,
  Paintbrush,
  Hand,
  Grip,
  CircleDotDashed,
  Pentagon,
  Square,
  Type,
];

/**
 * 编辑器左侧工具栏按钮悬停提示与无障碍标签。
 */
export const TOOLBAR_TIPS: string[] = [
  "选择并移动",
  "编辑单个座位",
  "连续刷区",
  "平移",
  "绘制座位排",
  "放置桌子",
  "绘制站立区",
  "舞台或其他物体",
  "文本标签",
];

/**
 * 编辑器左侧工具栏按钮短文案。
 */
export const TOOLBAR_LABELS: string[] = [
  "选择",
  "选座",
  "刷区",
  "平移",
  "绘排",
  "桌位",
  "站区",
  "物体",
  "文本",
];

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
