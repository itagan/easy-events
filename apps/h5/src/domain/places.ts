import type { VenueDocument, VenueEntity, VenueSeat } from "@ep/venue-sdk";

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

export interface ZoneSummary {
  entityId: string;
  floorId: string;
  floorName: string;
  name: string;
  kind: "stand" | "standing";
  styleId: string;
  totalCount: number;
  representativePlaceId: string;
}

export function buildPlaceIndex(doc: VenueDocument): PlaceIndex {
  const byId = new Map<string, PlaceRecord>();
  const entitiesById = new Map<string, VenueEntity>();
  const seatsByEntity = new Map<string, VenueSeat[]>();
  const standingEntities: VenueEntity[] = [];
  const floorNames = new Map(doc.floors.map((f) => [f.id, f.name]));

  for (const entity of doc.entities) {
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

export function listZoneSummaries(doc: VenueDocument, index: PlaceIndex): ZoneSummary[] {
  const floorNames = new Map(doc.floors.map((f) => [f.id, f.name]));
  const zones: ZoneSummary[] = [];

  for (const entity of doc.entities) {
    if (entity.kind === "standing") {
      zones.push({
        entityId: entity.id,
        floorId: entity.floorId,
        floorName: floorNames.get(entity.floorId) ?? entity.floorId,
        name: entity.section || entity.name || "站区",
        kind: "standing",
        styleId: entity.styleId ?? "",
        totalCount: entity.capacity ?? 100,
        representativePlaceId: entity.id,
      });
      continue;
    }

    const seats = index.seatsByEntity.get(entity.id);
    if (!seats?.length) continue;
    const mid = seats[Math.floor(seats.length / 2)];
    zones.push({
      entityId: entity.id,
      floorId: entity.floorId,
      floorName: floorNames.get(entity.floorId) ?? entity.floorId,
      name: entity.section || entity.name || "看台",
      kind: "stand",
      styleId: mid.styleId ?? entity.styleId ?? "",
      totalCount: seats.length,
      representativePlaceId: mid.id,
    });
  }

  return zones;
}
