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

/**
 * 创建一份默认的体育场看台参数对象。
 *
 * @returns 默认看台配置选项
 */
export function createDefaultRingOptions(): StadiumOptions {
  return {
    shape: "circle",
    count: 12,
    sweep: 360,
    spacing: 3,
    rotation: 0,
    rows: 8,
    cols: 12,
    length: 54,
    width: 32,
    straight: 3,
    aisle: 1.2,
    tiers: 1,
    height: 6,
    setback: 3,
    rise: 0.3,
  };
}
