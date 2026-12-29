/** 物理禁用座位的默认显示颜色（中性灰） */
export const DEFAULT_DISABLED_SEAT_COLOR = "#cbd5e1";

/**
 * 校验并解析方案级禁用座位颜色，不合法或未配置时回退至默认色。
 *
 * @param color 原始颜色值
 * @returns 合法的六位十六进制颜色字符串
 */
export function resolveDisabledSeatColor(color?: string): string {
  if (typeof color !== "string") return DEFAULT_DISABLED_SEAT_COLOR;
  const trimmed = color.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed)
    ? trimmed
    : DEFAULT_DISABLED_SEAT_COLOR;
}
