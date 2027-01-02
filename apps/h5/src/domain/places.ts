import {
  createSceneSeatScorer,
  resolveEffectiveSceneMode,
  resolveSweetSpotGuide,
  stageMetric,
  type SceneFocalObject,
} from "@ep/scenarios/performance";
import {
  summarizeVenueEntities,
  type VenueDocument,
  type VenueEntity,
  type VenueEntitySummary,
  type VenueSeat,
} from "@itagan/venue-engine";

export type ZoneSummary = VenueEntitySummary;

export type PlaceKind = "seat" | "standing";

export interface PlaceRecord {
  placeId: string;
  kind: PlaceKind;
  floorId: string;
  floorName: string;
  entityId: string;
  sectionName: string;
  rowLabel: string;
  seatLabel: string;
  styleId: string;
  accessible: boolean;
  companion: boolean;
  aisleBefore: boolean;
  columnIndex?: number;
  rowIndex?: number;
  stageDistance?: number;
  cinemaScore?: number;
  concertScore?: number;
  autoSceneMode?: "cinema" | "concert" | "theater" | "general";
  hasNote?: boolean;
  /** 物理禁用标记（损坏/维修等不可售席位） */
  disabled?: boolean;
  /** 宿主自定义座位标签 */
  tags?: readonly string[];
  capacity: number;
  position: { x: number; y: number; z: number };
}

export interface PlaceIndex {
  byId: Map<string, PlaceRecord>;
  floors: readonly { id: string; name: string }[];
  entitiesById: Map<string, VenueEntity>;
  seatsByEntity: Map<string, VenueSeat[]>;
  standingEntities: VenueEntity[];
}

/**
 * 从通用 VenueDocument 构建便于 H5 选座、推荐与检索的席位/站区索引。
 *
 * @param doc 场馆文档对象
 * @returns 席位与楼层索引结构
 */
export function buildPlaceIndex(doc: VenueDocument): PlaceIndex {
  const byId = new Map<string, PlaceRecord>();
  const entitiesById = new Map<string, VenueEntity>();
  const seatsByEntity = new Map<string, VenueSeat[]>();
  const standingEntities: VenueEntity[] = [];
  const floorNames = new Map(doc.floors.map((f) => [f.id, f.name]));

  const targets = new Map<string, SceneFocalObject[]>();
  for (const entity of doc.entities) {
    if (entity.kind === "stage") {
      const list = targets.get(entity.floorId) ?? [];
      list.push({
        id: entity.id,
        name: entity.name,
        kind: entity.kind,
        objectType: entity.appearance?.objectType,
        x: entity.position.x,
        z: entity.position.z,
        w: entity.width,
        h: entity.depth,
        rotation: entity.rotation,
      });
      targets.set(entity.floorId, list);
    }
    entitiesById.set(entity.id, entity);
    if (entity.kind === "standing") {
      standingEntities.push(entity);
      const sectionName = entity.section || entity.name || "站区";
      byId.set(entity.id, {
        placeId: entity.id,
        kind: "standing",
        floorId: entity.floorId,
        floorName: floorNames.get(entity.floorId) ?? entity.floorId,
        entityId: entity.id,
        sectionName,
        rowLabel: "站区",
        seatLabel: entity.name || "自由站席",
        styleId: entity.styleId ?? "",
        accessible: false,
        companion: false,
        aisleBefore: false,
        capacity: entity.capacity ?? 100,
        position: entity.position,
      });
    }
  }

  const metrics = new Map(
    doc.floors.map((f) => [f.id, stageMetric(targets.get(f.id) ?? [])]),
  );
  const seatPtsByFloor = new Map<string, { x: number; z: number }[]>();
  for (const s of doc.seats) {
    const list = seatPtsByFloor.get(s.floorId) ?? [];
    list.push({ x: s.position.x, z: s.position.z });
    seatPtsByFloor.set(s.floorId, list);
  }
  const autoModes = new Map(
    doc.floors.map((f) => [
      f.id,
      resolveEffectiveSceneMode("auto", targets.get(f.id) ?? []),
    ]),
  );
  const cinemaScorers = new Map(
    doc.floors.map((f) => {
      const floorObjs = targets.get(f.id) ?? [];
      const floorPts = seatPtsByFloor.get(f.id) ?? [];
      const customGuide = resolveSweetSpotGuide(
        f.id,
        doc.features,
        floorObjs,
        floorPts,
        doc.entities,
      );
      return [
        f.id,
        createSceneSeatScorer(floorObjs, floorPts, "cinema", customGuide),
      ];
    }),
  );
  const concertScorers = new Map(
    doc.floors.map((f) => [
      f.id,
      createSceneSeatScorer(
        targets.get(f.id) ?? [],
        seatPtsByFloor.get(f.id) ?? [],
        "concert",
      ),
    ]),
  );
  for (const seat of doc.seats) {
    const entity = entitiesById.get(seat.entityId);
    const sectionName = entity?.section || entity?.name || "看台";
    const list = seatsByEntity.get(seat.entityId) ?? [];
    list.push(seat);
    seatsByEntity.set(seat.entityId, list);

    const dist = metrics.get(seat.floorId)?.(
      seat.position.x,
      seat.position.z,
      seat.localX ?? seat.position.x,
      seat.localX === undefined
        ? seat.position.z
        : (seat.rowIndex ?? 0) * (entity?.rowSpacing ?? 0),
    );
    const fallbackDist =
      dist ?? Math.hypot(seat.position.x, seat.position.z);

    byId.set(seat.id, {
      placeId: seat.id,
      kind: "seat",
      floorId: seat.floorId,
      floorName: floorNames.get(seat.floorId) ?? seat.floorId,
      entityId: seat.entityId,
      sectionName,
      rowLabel: seat.rowLabel,
      seatLabel: seat.seatLabel,
      styleId: seat.styleId ?? entity?.styleId ?? "",
      accessible: seat.accessible,
      companion: seat.companion,
      aisleBefore: seat.aisleBefore,
      columnIndex: seat.columnIndex,
      rowIndex: seat.rowIndex,
      stageDistance: dist,
      cinemaScore: cinemaScorers.get(seat.floorId)?.(
        seat.position.x,
        seat.position.z,
        fallbackDist,
      ),
      concertScore: concertScorers.get(seat.floorId)?.(
        seat.position.x,
        seat.position.z,
        fallbackDist,
      ),
      autoSceneMode: autoModes.get(seat.floorId) ?? "general",
      hasNote: seat.hasNote,
      disabled: seat.disabled,
      tags: seat.tags,
      capacity: 1,
      position: seat.position,
    });
  }

  return {
    byId,
    floors: doc.floors,
    entitiesById,
    seatsByEntity,
    standingEntities,
  };
}

/**
 * 按看台或站区聚合座位列表、余量与包围盒信息供总览视图展示。
 */
export function listZoneSummaries(
  doc: VenueDocument,
  _index?: PlaceIndex,
): ZoneSummary[] {
  return summarizeVenueEntities(doc);
}
