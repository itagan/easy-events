import {
  sameRing,
  seatId,
  rowCount,
  geometry,
  type Kind,
} from "@ep/venue-layout";
import { world, polygonPoints } from "@ep/venue-geometry";
import type { Plan } from "./index";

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
          if (!reserve(seatId(b, r + "-" + c)))
            return (
              "座位 ID 无效或重复 · " +
              a.name +
              " / " +
              b.id +
              " / " +
              r +
              "-" +
              c
            );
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
  styleId?: string;
  autoRow?: string;
  customRowLabel?: boolean;
  columnIndex?: number;
  rowIndex?: number;
  stageDistance?: number;
  hasNote?: boolean;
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
  styleId?: string;
  capacity?: number;
  appearance?: {
    color: string;
    tableShape?: string;
    /** 桌面子矩形，中心为物体局部米制坐标。 */
    parts?: { x: number; z: number; width: number; depth: number }[];
    objectType?: string;
    fontSize?: number;
    mirrored?: boolean;
    fan?: boolean;
    stadium?: boolean;
    joined?: boolean;
    caption?: string;
  };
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
  presentation?: {
    metersPerUnit: number;
    palette: { id: string; color: string }[];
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
    presentation: {
      metersPerUnit: scale,
      palette: plan.bands.map(({ id, color }) => ({ id, color })),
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
    const distanceToStage = stageMetric(a, scale);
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
        styleId: b.band,
        capacity: b.kind === "standing" ? b.capacity : undefined,
        appearance: {
          color: b.color,
          tableShape: b.tableShape,
          objectType: b.objectType,
          fontSize: b.fontSize,
          mirrored: b.mirrored,
          fan: b.layout === "扇形",
          stadium: !!b.stadiumId,
          joined:
            b.layout === "扇形" &&
            a.blocks.some((other) => other !== b && sameRing(b, other)),
          caption:
            b.section ||
            (b.rows > 1 && (b.start !== 1 || !b.letters) ? b.name : undefined),
        },
        outline: polygonPoints(b)?.map((p) => position(world(b, p), b.z)),
      });
      for (const s of shape.list) {
        const point = world(b, s);
        doc.seats.push({
          rowIndex: s.rowIndex,
          stageDistance: distanceToStage(point, s.x, s.rowIndex * b.step),
          id: s.id,
          entityId: b.id,
          floorId: a.id,
          position: position(point, s.z),
          rotation: b.rotation + s.angle,
          rowLabel: s.row,
          seatLabel: String(s.num),
          accessible: !!s.accessible,
          companion: !!s.companion,
          aisleBefore: s.aisleBefore,
          styleId: s.band,
          autoRow: s.autoRow,
          customRowLabel: !!s.rowLabel,
          columnIndex: s.columnIndex,
          hasNote: !!s.note,
        });
      }
    }
  }
  return doc;
}

// Validate a detached JSON snapshot before replacing any host state.
// Keep unknown extension fields and legacy block-derived seat IDs intact.
export function readPlan(input: unknown): {
  plan: Plan;
  document: VenueDocument;
} {
  const plan = JSON.parse(
    typeof input === "string" ? input : (JSON.stringify(input) ?? "null"),
  ) as Plan;
  const validId = (id: unknown) =>
    typeof id === "string" && id.trim().length > 0;
  if (
    !plan ||
    !validId(plan.id) ||
    !Array.isArray(plan.areas) ||
    !plan.areas.length ||
    !Array.isArray(plan.bands) ||
    !plan.bands.length
  )
    throw new TypeError("Plan 结构无效，请检查 id、areas 和 bands");
  const bands = new Set<string>();
  for (const band of plan.bands) {
    if (!validId(band?.id) || bands.has(band.id))
      throw new RangeError("价位区 ID 无效或重复");
    bands.add(band.id);
  }
  for (const area of plan.areas) {
    if (!validId(area?.id) || !Array.isArray(area.blocks))
      throw new TypeError("区域或对象列表无效");
    for (const b of area.blocks) {
      if (
        !validId(b?.id) ||
        !["rows", "table", "standing", "stage", "text", "boundary"].includes(
          b.kind,
        )
      )
        throw new TypeError(area.name + " 存在无效对象");
      if (
        (b.kind === "rows" && (!Number.isSafeInteger(b.rows) || b.rows < 1)) ||
        (["rows", "table"].includes(b.kind) &&
          (!Number.isSafeInteger(b.cols) || b.cols < 1)) ||
        (b.kind === "standing" &&
          (!Number.isSafeInteger(b.capacity) || b.capacity < 1))
      )
        throw new RangeError(area.name + " / " + b.id + " 行列或容量无效");
    }
  }
  const document = toVenueDocument(plan);
  for (const item of [
    ...document.seats,
    ...document.entities.filter((e) => e.kind === "standing"),
  ]) {
    if (!item.styleId || !bands.has(item.styleId))
      throw new RangeError(item.id + " 引用了未知价位区");
  }
  return { plan, document };
}
export function stageMetric(area: Plan["areas"][number], scale: number) {
  const stages = area.blocks.filter(
    (b) =>
      b.kind === "stage" &&
      (b.objectType === "舞台" || (!b.objectType && b.name.includes("舞台"))),
  );
  return (point: { x: number; y: number }, localX: number, depth: number) => {
    let squared = stages.length ? Infinity : localX * localX + depth * depth;
    for (const t of stages) {
      const x = point.x - t.x, y = point.y - t.y;
      squared = Math.min(squared, x * x + y * y);
    }
    return scale * Math.sqrt(squared);
  };
}
