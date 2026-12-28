import type { Plan } from "@itagan/venue-engine";
import type { SeatOcclusionFinding } from "@ep/scenarios/sightlines";

/**
 * 2.5D 视线遮挡检测面板组件输入属性。
 */
export interface SightlinePanelProps {
  /** 当前完整场馆座位图方案 */
  plan: Plan;
  /** 当前激活区域（楼层）索引 */
  floorIndex: number;
}

/**
 * 2.5D 视线遮挡检测面板对外派发事件。
 */
export interface SightlinePanelEmits {
  /** 在画布中选中并聚焦指定的受遮挡座位 ID 列表 */
  selectOccluded: [seatIds: string[]];
  /** 为受遮挡座位批量写入「视线受限」观众说明（支持一步撤销） */
  markRestrictedNotes: [findings: SeatOcclusionFinding[]];
  /** 将受遮挡座位批量划入指定特惠/遮挡价位区 */
  assignBand: [seatIds: string[], bandId: string];
}
