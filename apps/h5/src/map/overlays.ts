import type { SeatOverlay } from "@itagan/venue-engine/profiles";

/**
 * 席位角标覆盖层静态索引（在 `attachMap` 生命周期内文档固定不变）。
 */
export interface SeatOverlayIndex {
  /** 非禁用但带备注说明的座位 ID 集合（橙色角标） */
  noteIds: Set<string>;
  /** 物理禁用座位 ID 集合（不渲染备注或情侣角标） */
  disabledIds: Set<string>;
}

/**
 * 情侣席覆盖层增量差分计算结果。
 */
export interface SeatOverlayDiffResult {
  /** 本帧有效渲染的情侣席位 ID 集合（已排除禁用席与备注席） */
  nextCoupleOverlayIds: Set<string>;
  /** 仅包含新增与移除项的补丁映射（`null` 表示清除覆盖层） */
  delta: Map<string, SeatOverlay | null>;
}

/** 视线受限/备注席位统一角标样式 */
const NOTE_OVERLAY: SeatOverlay = {
  badgeColor: "#f59e0b",
  ringColor: "#f59e0b",
};

/** 情侣/双人专售席位统一角标样式 */
const COUPLE_OVERLAY: SeatOverlay = {
  ringColor: "#ec4899",
  badgeColor: "#ec4899",
};

/**
 * 基于文档座位列表构建禁用席与备注席静态索引。
 * 优先级约定：`disabled > note > couple`。
 *
 * @param seats 场馆文档座位集合
 * @returns 静态角标索引对象
 */
export function buildSeatOverlayIndex(
  seats: readonly { id: string; disabled?: boolean; hasNote?: boolean }[],
): SeatOverlayIndex {
  const noteIds = new Set<string>();
  const disabledIds = new Set<string>();
  for (const s of seats) {
    if (s.disabled) disabledIds.add(s.id);
    else if (s.hasNote) noteIds.add(s.id);
  }
  return { noteIds, disabledIds };
}

/**
 * 过滤出可实际渲染情侣角标的座位 ID 集合（排除禁用席、备注席与查看器中不存在的席位）。
 *
 * @param index 静态角标索引
 * @param coupleSeatIds 业务传入的情侣座位 ID 集合
 * @param hasSeat 判定查看器中是否存在该席位的回调
 * @returns 实际需要绘制情侣角标的席位 ID 集合
 */
export function filterCoupleOverlayIds(
  index: SeatOverlayIndex,
  coupleSeatIds: ReadonlySet<string> | undefined,
  hasSeat: (id: string) => boolean,
): Set<string> {
  const next = new Set<string>();
  if (!coupleSeatIds) return next;
  for (const id of coupleSeatIds) {
    if (!index.disabledIds.has(id) && !index.noteIds.has(id) && hasSeat(id)) {
      next.add(id);
    }
  }
  return next;
}

/**
 * 构造首次全量同步所需的席位覆盖层映射（备注席优先于情侣席）。
 *
 * @param index 静态角标索引
 * @param coupleSeatIds 业务传入的情侣座位 ID 集合
 * @param hasSeat 判定查看器中是否存在该席位的回调
 * @returns 全量覆盖层映射与已应用的情侣席位集合
 */
export function buildInitialSeatOverlays(
  index: SeatOverlayIndex,
  coupleSeatIds: ReadonlySet<string> | undefined,
  hasSeat: (id: string) => boolean,
): { overlays: Map<string, SeatOverlay>; nextCoupleOverlayIds: Set<string> } {
  const nextCoupleOverlayIds = filterCoupleOverlayIds(
    index,
    coupleSeatIds,
    hasSeat,
  );
  const overlays = new Map<string, SeatOverlay>();
  for (const id of index.noteIds) {
    overlays.set(id, NOTE_OVERLAY);
  }
  for (const id of nextCoupleOverlayIds) {
    overlays.set(id, COUPLE_OVERLAY);
  }
  return { overlays, nextCoupleOverlayIds };
}

/**
 * 计算情侣席位覆盖层变更的增量补丁映射。
 *
 * @param index 静态角标索引
 * @param appliedCoupleOverlayIds 上一次已应用的情侣席位 ID 集合
 * @param nextCoupleSeatIds 最新的情侣席位 ID 集合
 * @param hasSeat 判定查看器中是否存在该席位的回调
 * @returns 增量补丁与最新已应用集合
 */
export function computeSeatOverlayDiff(
  index: SeatOverlayIndex,
  appliedCoupleOverlayIds: ReadonlySet<string>,
  nextCoupleSeatIds: ReadonlySet<string> | undefined,
  hasSeat: (id: string) => boolean,
): SeatOverlayDiffResult {
  const nextCoupleOverlayIds = filterCoupleOverlayIds(
    index,
    nextCoupleSeatIds,
    hasSeat,
  );
  const delta = new Map<string, SeatOverlay | null>();
  for (const id of appliedCoupleOverlayIds) {
    if (!nextCoupleOverlayIds.has(id)) delta.set(id, null);
  }
  for (const id of nextCoupleOverlayIds) {
    if (!appliedCoupleOverlayIds.has(id)) {
      delta.set(id, COUPLE_OVERLAY);
    }
  }
  return { nextCoupleOverlayIds, delta };
}
