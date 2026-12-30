import type { PlaceInventory } from "../domain/cart";
import type { PlaceRecord } from "../domain/places";

/**
 * 将 ISO 时间字符串格式化为简短的中文月-日 时:分文本。
 *
 * @param iso ISO 时间字符串
 * @returns 格式化后的时间文案；解析失败时返回原始字符串
 */
export function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

/**
 * 根据选中态与库存快照生成席位或站区的中文状态标签。
 *
 * @param place 席位或站区记录
 * @param inventory 当前库存状态
 * @param isSelected 是否已被当前用户选中
 * @returns 状态文案（如"已选"、"已售"、"可选"）
 */
export function formatPlaceStatus(
  place: PlaceRecord,
  inventory: PlaceInventory | undefined,
  isSelected: boolean,
): string {
  if (isSelected) return "已选";
  if (!inventory || inventory.status === "SOLD") return "已售";
  if (place.disabled) return "已禁用";
  if (inventory.status === "LOCKED") return "锁定中";
  if (inventory.status === "RESERVED" || inventory.status === "UNAVAILABLE") {
    return "不可售";
  }
  if (place.kind === "standing") {
    return `余 ${inventory.remaining ?? place.capacity}`;
  }
  return "可选";
}
