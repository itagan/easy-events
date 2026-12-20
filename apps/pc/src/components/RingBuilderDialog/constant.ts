import type { StadiumOptions } from "@itagan/venue-engine/core";

/**
 * 体育场看台支持的形状枚举值列表。
 */
export const RING_SHAPES = ["circle", "ellipse", "racetrack"] as const;

/**
 * 看台形状枚举值到中文显示文案的映射表。
 */
export const RING_SHAPE_LABELS: Record<StadiumOptions["shape"], string> = {
  circle: "圆形",
  ellipse: "椭圆形",
  racetrack: "跑道式",
};

/**
 * 圆形看台常用角度与扇区数量预设。
 */
export const RING_PRESETS = [
  ["整环", 360, 12],
  ["马蹄形", 270, 9],
  ["半环", 180, 6],
] as const;
