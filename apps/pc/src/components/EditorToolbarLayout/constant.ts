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
