import type { StadiumOptions } from "@itagan/venue-engine/core";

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
