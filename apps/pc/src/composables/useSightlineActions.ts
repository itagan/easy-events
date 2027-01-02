import type { SeatOcclusionFinding } from "@ep/scenarios/sightlines";
import type { Editor } from "../editor";

/**
 * 封装 2.5D 视线遮挡分析面板的画布联动动作（定位选中、批量备注、批量划入特惠价位区）。
 *
 * @param ed PC 编辑器实例
 * @param focusSelection 聚焦当前选区回调
 * @returns 视线遮挡联动处理函数集合
 */
export function useSightlineActions(ed: Editor, focusSelection: () => void) {
  const { plan, choose, edit, notify } = ed;

  /**
   * 在画布中切换到选座工具并高亮聚焦检测出的受遮挡座位。
   *
   * @param seatIds 受遮挡座位 ID 列表
   */
  function selectOccludedSeats(seatIds: string[]): void {
    if (!seatIds.length) return;
    choose("seat");
    ed.select(seatIds);
    focusSelection();
  }

  /**
   * 为检测出的受遮挡座位批量写入「视线受限（遮挡物名）」观众说明备注（单步可撤销）。
   *
   * @param findings 座位遮挡检测结果列表
   */
  function markOccludedNotes(findings: SeatOcclusionFinding[]): void {
    if (!findings.length) return;
    const byBlocker = new Map<string, string[]>();
    for (const item of findings) {
      const note = `视线受限（${item.blockerName}遮挡）`;
      const list = byBlocker.get(note) ?? [];
      list.push(item.seatId);
      byBlocker.set(note, list);
    }
    choose("seat");
    edit(() => {
      for (const [note, targetIds] of byBlocker) {
        ed.select(targetIds);
        ed.patchSeats({ note });
      }
    });
    ed.select(findings.map((f) => f.seatId));
    notify(`已为 ${findings.length} 个座位标记「视线受限」说明`);
  }

  /**
   * 将检测出的受遮挡座位批量划入指定特惠价位区（单步可撤销）。
   *
   * @param seatIds 受遮挡座位 ID 列表
   * @param bandId 目标价位区 ID
   */
  function assignOccludedBand(seatIds: string[], bandId: string): void {
    if (!seatIds.length || !bandId) return;
    choose("seat");
    ed.select(seatIds);
    ed.applyBand(bandId);
    const bandLabel =
      plan.value.bands.find((b) => b.id === bandId)?.name ?? "";
    notify(`已将 ${seatIds.length} 个视线受限座位划入「${bandLabel}」`);
  }

  return {
    selectOccludedSeats,
    markOccludedNotes,
    assignOccludedBand,
  };
}
