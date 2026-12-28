import { toVenueDocument, type Plan } from "@itagan/venue-engine";
import { toSpatialVolumes } from "@itagan/venue-engine/scene";
import {
  checkSightlines,
  type Sightline,
  type SpatialVolume,
} from "@itagan/venue-engine/space";
import { isCinemaScreenObject, isStageFocalObject } from "./performance";

/** 遮挡物语义类型的默认物理高度（米），当制图物体未显式设置正数 `height` 时采用 */
const DEFAULT_BLOCKER_HEIGHTS: Record<string, number> = {
  柱子: 4.5,
  墙: 3.2,
  控台: 1.85,
};

/** 观众落座时的平均视线离座面高度（米） */
const SEATED_EYE_HEIGHT_METERS = 1.15;

/** 单个受遮挡座位的诊断结果 */
export interface SeatOcclusionFinding {
  /** 受遮挡座位唯一 ID */
  seatId: string;
  /** 座位所属排块/分区展示标签 */
  seatLabel: string;
  /** 首要遮挡物实体 ID */
  blockerId: string;
  /** 首要遮挡物展示名称（如 `"FOH 调音控台"`） */
  blockerName: string;
  /** 遮挡程度：3 个焦点采样锚点中 >=2 个受阻为 `severe`，仅 1 个受阻为 `partial` */
  severity: "severe" | "partial";
  /** 被遮挡的采样射线比例（0–1） */
  blockedRatio: number;
}

/** 单楼层 2.5D 视线遮挡分析报告 */
export interface FloorSightlineReport {
  /** 楼层索引 */
  floorIndex: number;
  /** 楼层 ID */
  floorId: string;
  /** 楼层名称 */
  floorName: string;
  /** 参与检测的焦点物体名称列表（舞台 / 延伸台 / 银幕） */
  focalNames: string[];
  /** 参与检测的遮挡体名称列表（控台 / 柱子 / 墙） */
  blockerNames: string[];
  /** 受视线遮挡的座位明细列表 */
  occludedSeats: SeatOcclusionFinding[];
}

/**
 * 判断场地实体是否属于会阻挡观众视线的遮挡设施（控台、柱子、墙）。
 *
 * @param objectType 物体语义子类型
 * @param name 物体名称
 * @returns 默认物理高度（米）；非遮挡物返回 `0`
 */
function resolveBlockerHeight(objectType?: string, name = ""): number {
  if (objectType && objectType in DEFAULT_BLOCKER_HEIGHTS) {
    return DEFAULT_BLOCKER_HEIGHTS[objectType];
  }
  if (!objectType) {
    if (name.includes("控台")) return DEFAULT_BLOCKER_HEIGHTS["控台"];
    if (name.includes("柱")) return DEFAULT_BLOCKER_HEIGHTS["柱子"];
    if (name.includes("墙")) return DEFAULT_BLOCKER_HEIGHTS["墙"];
  }
  return 0;
}

/**
 * 基于 `@itagan/venue-engine/space` 的 `checkSightlines` 对指定楼层执行 2.5D 视线遮挡分析。
 * 综合计算区域标高、排块相对标高与逐排阶梯抬升（`rise`），判断控台/立柱/墙体是否遮挡观众看向舞台或银幕的视线。
 *
 * @param plan 场馆座位图方案
 * @param floorIndex 目标楼层在 `plan.areas` 中的索引
 * @returns 该楼层的视线遮挡分析报告
 */
export function analyzeFloorSightlines(
  plan: Plan,
  floorIndex: number,
): FloorSightlineReport {
  const area = plan.areas[floorIndex];
  if (!area) {
    return {
      floorIndex,
      floorId: "",
      floorName: "",
      focalNames: [],
      blockerNames: [],
      occludedSeats: [],
    };
  }
  const doc = toVenueDocument(plan);
  const floorEntities = doc.entities.filter((e) => e.floorId === area.id);
  const floorSeats = doc.seats.filter((s) => s.floorId === area.id);

  const focals = floorEntities.filter((e) => {
    const obj = {
      kind: e.kind,
      name: e.name,
      objectType: e.appearance?.objectType,
    };
    return isCinemaScreenObject(obj) || isStageFocalObject(obj, true);
  });

  const blockerEntities = floorEntities.filter((e) => {
    if (e.kind !== "stage") return false;
    return resolveBlockerHeight(e.appearance?.objectType, e.name) > 0;
  });

  if (!focals.length || !blockerEntities.length || !floorSeats.length) {
    return {
      floorIndex,
      floorId: area.id,
      floorName: area.name,
      focalNames: focals.map((f) => f.name || "舞台"),
      blockerNames: blockerEntities.map((b) => b.name || "遮挡物"),
      occludedSeats: [],
    };
  }

  const rawVolumes = toSpatialVolumes(blockerEntities);
  const blockerById = new Map(blockerEntities.map((b) => [b.id, b]));
  const volumes: SpatialVolume[] = rawVolumes.map((vol) => {
    const entity = blockerById.get(vol.id);
    const fallbackH = resolveBlockerHeight(
      entity?.appearance?.objectType,
      entity?.name,
    );
    const effectiveHeight =
      entity && entity.height > 0.05 ? entity.height : fallbackH;
    const baseY = entity?.position.y ?? vol.baseY ?? area.elevation;
    return {
      ...vol,
      baseY,
      topY: baseY + effectiveHeight,
      shape: {
        ...vol.shape,
        height: effectiveHeight,
      },
      policy: {
        ...vol.policy,
        occupiesSpace: true,
        blocksSight: true,
      },
    };
  });

  /** 为主焦点采样左 1/4、中心、右 1/4 三个目标观察锚点，以区分重度遮挡与边缘部分遮挡 */
  const primaryFocal = focals[0];
  const isScreen = isCinemaScreenObject({
    kind: primaryFocal.kind,
    name: primaryFocal.name,
    objectType: primaryFocal.appearance?.objectType,
  });
  const focalLookHeight =
    primaryFocal.position.y +
    (isScreen
      ? Math.max(2.2, (primaryFocal.height || 6) * 0.45)
      : Math.max(1.35, (primaryFocal.height || 1.2) + 0.35));
  const rad = ((primaryFocal.rotation || 0) * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const spanOffset = Math.max(0.6, (primaryFocal.width || 4) * 0.25);
  const anchorOffsets = [-spanOffset, 0, spanOffset];
  const targetPoints = anchorOffsets.map((off) => ({
    x: primaryFocal.position.x + off * cos,
    y: focalLookHeight,
    z: primaryFocal.position.z + off * sin,
  }));

  const sightlines: Sightline[] = [];
  for (const seat of floorSeats) {
    const eyeY = seat.position.y + SEATED_EYE_HEIGHT_METERS;
    targetPoints.forEach((pt, idx) => {
      sightlines.push({
        id: `${seat.id}#${idx}`,
        sourceId: seat.id,
        targetId: primaryFocal.id,
        floorId: area.id,
        from: { x: seat.position.x, y: eyeY, z: seat.position.z },
        to: pt,
      });
    });
  }

  const hits = checkSightlines(volumes, sightlines);
  if (!hits.length) {
    return {
      floorIndex,
      floorId: area.id,
      floorName: area.name,
      focalNames: focals.map((f) => f.name || "舞台"),
      blockerNames: blockerEntities.map((b) => b.name || "遮挡物"),
      occludedSeats: [],
    };
  }

  const entityNameById = new Map(
    floorEntities.map((e) => [e.id, e.section || e.name || "座位区"]),
  );
  const hitAnchorsBySeat = new Map<
    string,
    { anchors: Set<string>; firstBlockerId: string }
  >();
  for (const hit of hits) {
    if (!hit.sourceId || !hit.sightlineId) continue;
    let entry = hitAnchorsBySeat.get(hit.sourceId);
    if (!entry) {
      entry = { anchors: new Set(), firstBlockerId: hit.blockerId };
      hitAnchorsBySeat.set(hit.sourceId, entry);
    }
    entry.anchors.add(hit.sightlineId);
  }

  const occludedSeats: SeatOcclusionFinding[] = [];
  for (const seat of floorSeats) {
    const entry = hitAnchorsBySeat.get(seat.id);
    if (!entry) continue;
    const blockedCount = entry.anchors.size;
    const blocker = blockerById.get(entry.firstBlockerId);
    const sectionLabel = entityNameById.get(seat.entityId) ?? "";
    const rowText = seat.rowLabel ? `${seat.rowLabel}排` : "";
    const seatLabel = `${sectionLabel} ${rowText}${seat.seatLabel}座`.trim();
    occludedSeats.push({
      seatId: seat.id,
      seatLabel,
      blockerId: entry.firstBlockerId,
      blockerName:
        blocker?.name?.trim() ||
        blocker?.appearance?.objectType ||
        "遮挡设施",
      severity: blockedCount >= 2 ? "severe" : "partial",
      blockedRatio: Number((blockedCount / targetPoints.length).toFixed(2)),
    });
  }

  return {
    floorIndex,
    floorId: area.id,
    floorName: area.name,
    focalNames: focals.map((f) => f.name || "舞台"),
    blockerNames: blockerEntities.map((b) => b.name || "遮挡物"),
    occludedSeats,
  };
}
