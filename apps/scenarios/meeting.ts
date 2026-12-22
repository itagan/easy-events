import type {
  VenueDocument,
  VenueEntity,
  VenueSpatialFeature,
} from "@itagan/venue-engine";
import { validateVenueDocument } from "@itagan/venue-engine";

export type FurnitureKind =
  | "ROUND_TABLE"
  | "LONG_TABLE"
  | "U_SHAPE"
  | "CLASSROOM"
  | "THEATER"
  | "VIP_SOFA";
type Equipment =
  "STAGE" | "SCREEN" | "PODIUM" | "AV_BOOTH" | "CAMERA_SPOT" | "RECEPTION_DESK";
type Rect = { x: number; z: number; width: number; depth: number };
export type MeetingSlot = { slot: string; code: string; x: number; z: number };
export type MeetingObject = Rect & {
  kind: FurnitureKind | Equipment;
  entityId: string;
  name: string;
  height: number;
  rotationY: number;
  anchors: readonly (MeetingSlot & {
    seatId: string;
    anchorId: string;
    locked: boolean;
  })[];
};
export interface MeetingScene {
  schemaVersion: 2;
  sceneId: string;
  coordinateSystem: "Y_UP_METERS";
  origin: "NORTHWEST_FLOOR";
  room: {
    roomId: string;
    name: string;
    width: number;
    depth: number;
    height: number;
  };
  entities: readonly MeetingObject[];
  features: readonly (Rect & {
    featureId: string;
    kind: string;
    name: string;
  })[];
}
export type MeetingStatus = "available" | "assigned" | "locked" | "disabled";
export const meetingColors = {
  available: "#138576",
  assigned: "#2563eb",
  locked: "#df8a0b",
  disabled: "#94a3b8",
} as const;
const furniture: FurnitureKind[] = [
  "ROUND_TABLE",
  "LONG_TABLE",
  "U_SHAPE",
  "CLASSROOM",
  "THEATER",
  "VIP_SOFA",
];
const equipment = [
  "STAGE",
  "SCREEN",
  "PODIUM",
  "AV_BOOTH",
  "CAMERA_SPOT",
  "RECEPTION_DESK",
];
const range = (n: number, min: number, max: number) =>
  Number.isFinite(n) && n >= min && n <= max;
const count = (n: number, min: number, max: number) =>
  Number.isInteger(n) && range(n, min, max);
const round = (n: number) => Math.round(n * 1e6) / 1e6;

// Preview geometry only. The service owns identity allocation, references and revisions.
export function meetingLayout(
  kind: FurnitureKind,
  options: {
    width?: number;
    depth?: number;
    seatsA?: number;
    seatsB?: number;
    prefix?: string;
    start?: number;
  } = {},
) {
  const defaults: Record<FurnitureKind, number[]> = {
    ROUND_TABLE: [1.8, 1.8, 10, 0],
    LONG_TABLE: [4, 1.2, 4, 4],
    CLASSROOM: [4, 1.2, 3, 3],
    U_SHAPE: [4, 1.2, 8, 0],
    THEATER: [4, 1.2, 12, 0],
    VIP_SOFA: [2.4, 0.95, 3, 0],
  };
  if (!furniture.includes(kind)) throw new RangeError("不支持的桌椅类型");
  const [w, d, a, b] = defaults[kind];
  const {
    width = w,
    depth = kind === "ROUND_TABLE" ? width : d,
    seatsA = a,
    seatsB = b,
    prefix = "",
    start = 1,
  } = options;
  if (
    !count(start, 1, 9999) ||
    [...prefix].length > 12 ||
    /\p{Cc}/u.test(prefix)
  )
    throw new RangeError("席号参数无效");
  const slots: MeetingSlot[] = [];
  function add(slot: string, x: number, z: number) {
    slots.push({
      slot,
      code: prefix + String(start + slots.length).padStart(2, "0"),
      x: round(x),
      z: round(z),
    });
  }
  if (kind === "ROUND_TABLE") {
    if (
      !range(width, 0.8, 4) ||
      depth !== width ||
      !count(seatsA, 2, 24) ||
      seatsB !== 0
    )
      throw new RangeError("圆桌参数无效");
    for (let i = 0; i < seatsA; i++) {
      const t = (2 * Math.PI * i) / seatsA,
        r = width / 2 + 0.3;
      add("ring-" + (i + 1), r * Math.cos(t), r * Math.sin(t));
    }
  } else if (kind === "VIP_SOFA") {
    if (
      !range(width, 0.8, 6) ||
      !range(depth, 0.6, 1.8) ||
      !count(seatsA, 1, 8) ||
      seatsB !== 0
    )
      throw new RangeError("沙发参数无效");
    for (let i = 0; i < seatsA; i++)
      add(
        "A-" + (i + 1),
        (i - (seatsA - 1) / 2) * Math.min(0.85, (width - 0.5) / seatsA),
        0,
      );
  } else if (kind === "U_SHAPE" || kind === "THEATER") {
    if (width !== w || depth !== d || seatsA !== a || seatsB !== 0)
      throw new RangeError("固定模板不支持调整尺寸或席数");
    if (kind === "U_SHAPE") {
      [
        [-1.5, -0.8],
        [-1.5, 0],
        [-1.5, 0.8],
        [-0.5, 0.8],
        [0.5, 0.8],
        [1.5, 0.8],
        [1.5, 0],
        [1.5, -0.8],
      ].forEach(([x, z], i) => add("anchor-" + (i + 1), x, z));
    } else
      for (let i = 0; i < 12; i++) {
        const c = i % 6;
        add(
          "anchor-" + (i + 1),
          (c - 2.5) * 0.65 + (c >= 3 ? 0.75 : 0),
          Math.floor(i / 6) * 1.25 - 0.6,
        );
      }
  } else {
    if (
      !range(width, 1, 8) ||
      !range(depth, 0.6, 2.4) ||
      !count(seatsA, 1, 12) ||
      !count(seatsB, 0, 12)
    )
      throw new RangeError("桌席参数无效");
    for (const sign of [1, -1]) {
      const n = sign === 1 ? seatsA : seatsB;
      for (let i = 0; i < n; i++)
        add(
          (sign === 1 ? "A-" : "B-") + (i + 1),
          sign * (-width / 2 + (width * (i + 0.5)) / n),
          -sign * (depth / 2 + 0.3),
        );
    }
  }
  return {
    kind,
    width,
    depth,
    height: kind === "THEATER" ? 0.9 : kind === "VIP_SOFA" ? 0.8 : 0.75,
    slots,
  };
}

// Table bodies use the same local metre coordinate system as seat anchors.
function pieces(e: MeetingObject): Rect[] | undefined {
  if (e.kind === "VIP_SOFA")
    return [{ x: 0, z: 0, width: e.width, depth: e.depth }];
  if (e.kind === "U_SHAPE")
    return [
      { x: -1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 0, z: 0.475, width: 2.65, depth: 0.25 },
    ];
  if (e.kind === "CLASSROOM")
    return e.depth < 1
      ? [{ x: 0, z: 0, width: e.width, depth: Math.min(0.55, e.depth * 0.7) }]
      : [-0.45, 0.45].map((z) => ({ x: 0, z, width: e.width, depth: 0.3 }));
}
const position = (x: number, z: number) => ({ x, y: 0, z });
/** Project an immutable, metric scene. Existing anchors always win over templates. */
function toFeatureRole(kind: string): VenueSpatialFeature["role"] {
  switch (kind.toUpperCase()) {
    case "ZONE":
      return "zone";
    case "OBSTACLE":
      return "obstacle";
    case "CORRIDOR":
      return "corridor";
    case "ENTRANCE":
      return "entrance";
    case "EXIT":
      return "exit";
    default:
      return "boundary";
  }
}

export function meetingDocument(
  scene: MeetingScene,
  status: ReadonlyMap<string, MeetingStatus> = new Map(),
): VenueDocument {
  if (
    scene.schemaVersion !== 2 ||
    scene.coordinateSystem !== "Y_UP_METERS" ||
    scene.origin !== "NORTHWEST_FLOOR"
  )
    throw new RangeError("仅支持西北地面原点的米制 v2 场景");
  const room = scene.room,
    floorId = room.roomId;
  if (
    !scene.sceneId.trim() ||
    ![room.width, room.depth, room.height].every(
      (n) => Number.isFinite(n) && n > 0,
    )
  )
    throw new RangeError("房间参数无效");
  const doc: VenueDocument = {
    id: scene.sceneId,
    name: room.name,
    schemaVersion: 2,
    coordinates: {
      unit: "m",
      up: "Y",
      plane: "XZ",
      rotation: "clockwise-degrees",
    },
    presentation: {
      metersPerUnit: 0.025,
      palette: Object.entries(meetingColors).map(([id, color]) => ({
        id,
        color,
      })),
    },
    room: {
      width: room.width,
      depth: room.depth,
      height: room.height,
      origin: "northwest-floor",
    },
    features: scene.features.map((f): VenueSpatialFeature => ({
      id: f.featureId,
      floorId,
      role: toFeatureRole(f.kind),
      name: f.name,
      position: position(f.x, f.z),
      rotation: 0,
      width: f.width,
      depth: f.depth,
    })),
    floors: [{ id: floorId, name: room.name, elevation: 0 }],
    entities: [],
    seats: [],
  };
  const anchors = new Set<string>(),
    ids = new Set<string>();
  for (const e of scene.entities) {
    if (e.width <= 0 || e.depth <= 0 || e.height < 0)
      throw new RangeError("物体尺寸无效");
    const device = equipment.includes(e.kind);
    if (
      device ? e.anchors.length : !furniture.includes(e.kind as FurnitureKind)
    )
      throw new RangeError("未知物体或设备携带席位");
    const angle = (-e.rotationY * 180) / Math.PI;
    const entity: VenueEntity = {
      id: e.entityId,
      floorId,
      name: e.name,
      kind: device ? "stage" : e.kind === "THEATER" ? "rows" : "table",
      position: position(e.x, e.z),
      width: e.width,
      depth: e.depth,
      height: e.height,
      rotation: angle,
      appearance: {
        color: "#314d69",
        tableShape: e.kind === "ROUND_TABLE" ? "circle" : "rect",
        parts: pieces(e),
        objectType: e.kind,
      },
    };
    doc.entities.push(entity);
    const cos = Math.cos(e.rotationY),
      sin = Math.sin(e.rotationY);
    for (const a of e.anchors) {
      if (!a.anchorId.trim() || anchors.has(a.anchorId))
        throw new RangeError("锚点 ID 无效或重复");
      anchors.add(a.anchorId);
      ids.add(a.seatId);
      const state = status.get(a.seatId) ?? (a.locked ? "locked" : "available");
      if (!Object.hasOwn(meetingColors, state))
        throw new RangeError("席位状态无效");
      doc.seats.push({
        id: a.seatId,
        entityId: e.entityId,
        floorId,
        position: position(
          e.x + cos * a.x + sin * a.z,
          e.z - sin * a.x + cos * a.z,
        ),
        rotation: angle,
        rowLabel: "",
        seatLabel: a.code,
        styleId: state,
        accessible: false,
        companion: false,
        aisleBefore: false,
      });
    }
  }
  for (const id of status.keys())
    if (!ids.has(id)) throw new RangeError("席位状态引用不存在");
  const validationError = validateVenueDocument(doc);
  if (validationError) throw new RangeError(validationError);
  return doc;
}
