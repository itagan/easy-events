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
 * 编辑器工具 ID 到图标组件的映射表（与 SDK `TOOL_DESCRIPTORS` 解耦，避免下标耦合）。
 */
export const TOOL_ICONS_BY_ID: Record<string, Component> = {
  select: MousePointer2,
  seat: Armchair,
  brush: Paintbrush,
  pan: Hand,
  rows: Grip,
  table: CircleDotDashed,
  standing: Pentagon,
  stage: Square,
  text: Type,
};

/**
 * 编辑器工具 ID 到中文悬停提示与无障碍标签的映射表。
 */
export const TOOL_TIPS_BY_ID: Record<string, string> = {
  select: "选择并移动",
  seat: "编辑单个座位",
  brush: "连续刷区",
  pan: "平移",
  rows: "绘制座位排",
  table: "放置桌子",
  standing: "绘制站立区",
  stage: "舞台或其他物体",
  text: "文本标签",
};

/**
 * 编辑器工具 ID 到中文短文案的映射表。
 */
export const TOOL_LABELS_BY_ID: Record<string, string> = {
  select: "选择",
  seat: "选座",
  brush: "刷区",
  pan: "平移",
  rows: "绘排",
  table: "桌位",
  standing: "站区",
  stage: "物体",
  text: "文本",
};

/**
 * 块类型（实体 kind）中文显示名称映射表，用于替代 SDK 0.20 移除的 `names` 导出。
 */
export const BLOCK_KIND_NAMES: Record<string, string> = {
  rows: "座位排",
  table: "桌位",
  standing: "站立区",
  stage: "舞台/物体",
  text: "文本",
  boundary: "区域边界",
};
