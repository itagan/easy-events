import { stageMetric } from "@ep/scenarios/performance";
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

  const targets = new Map<
    string,
    Parameters<typeof stageMetric>[0][number][]
  >();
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
  for (const seat of doc.seats) {
    const entity = entitiesById.get(seat.entityId);
    const sectionName = entity?.section || entity?.name || "看台";
    const list = seatsByEntity.get(seat.entityId) ?? [];
    list.push(seat);
    seatsByEntity.set(seat.entityId, list);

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
      stageDistance: metrics.get(seat.floorId)?.(
        seat.position.x,
        seat.position.z,
        seat.localX ?? seat.position.x,
        seat.localX === undefined
          ? seat.position.z
          : (seat.rowIndex ?? 0) * (entity?.rowSpacing ?? 0),
      ),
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
