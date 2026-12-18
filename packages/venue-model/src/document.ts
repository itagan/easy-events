import {
  polygonPoints,
  seatId,
  rowCount,
  world,
  geometry,
  type Plan,
  type Kind,
} from "./index";

// All IDs are opaque and scoped to a document. Hidden slots still reserve an ID.
export function identityError(plan: Plan) {
  const floors = new Set<string>();
  const used = new Set<string>();
  const reserve = (id: string) => {
    if (typeof id !== "string" || !id.trim() || used.has(id)) return false;
    used.add(id);
    return true;
  };
  for (const a of plan.areas) {
    if (!a.id?.trim() || floors.has(a.id)) return "区域 ID 无效或重复";
    floors.add(a.id);
    for (const b of a.blocks) {
      if (!reserve(b.id)) return "对象 ID 无效或重复";
      if (b.kind !== "rows" && b.kind !== "table") continue;
      if (
        b.seatNamespace !== undefined &&
        (typeof b.seatNamespace !== "string" || !b.seatNamespace.trim())
      )
        return "座位命名空间无效";
      for (let r = 0; r < (b.kind === "table" ? 1 : b.rows); r++) {
        const count = rowCount(b, r);
        for (let c = 0; c < count; c++) {
          if (!reserve(seatId(b, r + "-" + c))) return "座位 ID 无效或重复";
        }
      }
    }
  }
}

export interface Position3 {
  x: number;
  y: number;
  z: number;
}
export interface VenueSeat {
  id: string;
  entityId: string;
  floorId: string;
  position: Position3;
  rotation: number;
  rowLabel: string;
  seatLabel: string;
  accessible: boolean;
  companion: boolean;
  aisleBefore: boolean;
}
export interface VenueEntity {
  id: string;
  floorId: string;
  kind: Kind;
  name: string;
  section?: string;
  regionId?: string;
  position: Position3;
  rotation: number;
  width: number;
  depth: number;
  height: number;
  outline?: Position3[];
}
export interface VenueDocument {
  schemaVersion: 1;
  id: string;
  name: string;
  coordinates: {
    unit: "m";
    up: "Y";
    plane: "XZ";
    rotation: "clockwise-degrees";
  };
  floors: { id: string; name: string; elevation: number }[];
  entities: VenueEntity[];
  seats: VenueSeat[];
}

// One-way projection. Plan retains the parametric authoring data and business palette.
export function toVenueDocument(plan: Plan): VenueDocument {
  if (
    plan.version !== 1 ||
    !Number.isFinite(plan.metersPerUnit) ||
    plan.metersPerUnit <= 0
  )
    throw new RangeError("座位图版本或比例无效");
  const error = identityError(plan);
  if (error) throw new RangeError(error);
  const scale = plan.metersPerUnit;
  const doc: VenueDocument = {
    schemaVersion: 1,
    id: plan.id,
    name: plan.name,
    coordinates: {
      unit: "m",
      up: "Y",
      plane: "XZ",
      rotation: "clockwise-degrees",
    },
    floors: [],
    entities: [],
    seats: [],
  };
  for (const a of plan.areas) {
    doc.floors.push({ id: a.id, name: a.name, elevation: a.elevation });
    const position = (p: { x: number; y: number }, height: number) => {
      const point = { x: p.x * scale, y: a.elevation + height, z: p.y * scale };
      if (!Object.values(point).every(Number.isFinite))
        throw new RangeError("空间坐标无效");
      return point;
    };
    for (const b of a.blocks) {
      const shape = geometry(b);
      doc.entities.push({
        id: b.id,
        floorId: a.id,
        kind: b.kind,
        name: b.name,
        section: b.section,
        regionId: b.boundaryId,
        position: position(b, b.z),
        rotation: b.rotation,
        width: (b.kind === "rows" ? shape.w : b.w) * scale,
        depth: (b.kind === "rows" ? shape.h : b.h) * scale,
        height: b.height,
        outline: polygonPoints(b)?.map((p) => position(world(b, p), b.z)),
      });
      for (const s of shape.list) {
        doc.seats.push({
          id: s.id,
          entityId: b.id,
          floorId: a.id,
          position: position(world(b, s), s.z),
          rotation: b.rotation + s.angle,
          rowLabel: s.row,
          seatLabel: String(s.num),
          accessible: !!s.accessible,
          companion: !!s.companion,
          aisleBefore: s.aisleBefore,
        });
      }
    }
  }
  return doc;
}
