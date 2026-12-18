import type { VenueDocument, VenueSeat } from "./document";

// Keep only an isolated query index. External selections may span multiple floors.
export function createViewer(document: VenueDocument) {
  if (
    document.schemaVersion !== 1 ||
    document.coordinates?.unit !== "m" ||
    document.coordinates.plane !== "XZ" ||
    document.coordinates.up !== "Y" ||
    document.coordinates.rotation !== "clockwise-degrees"
  )
    throw new RangeError("场景版本或坐标系不支持");
  const floors = document.floors.map((f) => f.id);
  if (
    !floors.length ||
    document.floors.some(
      (f) => !f.id?.trim() || !Number.isFinite(f.elevation),
    ) ||
    new Set(floors).size !== floors.length
  )
    throw new RangeError("楼层无效");
  const validPoint = (p: { x: number; y: number; z: number }) =>
    p && [p.x, p.y, p.z].every(Number.isFinite);
  const entities = new Map(document.entities.map((e) => [e.id, e.floorId]));
  if (
    entities.size !== document.entities.length ||
    document.entities.some(
      (e) =>
        !e.id?.trim() ||
        !floors.includes(e.floorId) ||
        !validPoint(e.position) ||
        ![e.width, e.depth, e.height, e.rotation].every(Number.isFinite) ||
        e.width < 0 ||
        e.depth < 0 ||
        e.appearance?.parts?.some(
          (r) =>
            ![r.x, r.z, r.width, r.depth].every(Number.isFinite) ||
            r.width <= 0 ||
            r.depth <= 0,
        ) ||
        e.outline?.some((p) => !validPoint(p)),
    )
  )
    throw new RangeError("空间对象引用无效");
  const index = new Map<string, VenueSeat>();
  for (const s of document.seats) {
    if (
      !s.id?.trim() ||
      entities.has(s.id) ||
      index.has(s.id) ||
      !entities.has(s.entityId) ||
      entities.get(s.entityId) !== s.floorId ||
      !validPoint(s.position) ||
      !Number.isFinite(s.rotation)
    )
      throw new RangeError("座位身份、坐标或所属对象无效");
    index.set(
      s.id,
      Object.freeze({ ...s, position: Object.freeze({ ...s.position }) }),
    );
  }
  let floorId = floors[0];
  let selection = new Set<string>();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((fn) => fn());
  function switchFloor(id: string) {
    if (!floors.includes(id)) throw new RangeError("楼层不存在");
    floorId = id;
    emit();
  }
  return {
    get floorId() {
      return floorId;
    },
    get selection() {
      return [...selection];
    },
    getSeat(id: string): Readonly<VenueSeat> | undefined {
      return index.get(id);
    },
    select(ids: readonly string[]) {
      if (ids.some((id) => !index.has(id))) throw new RangeError("座位不存在");
      selection = new Set(ids);
      emit();
    },
    switchFloor,
    focusSeat(id: string) {
      const seat = index.get(id);
      if (!seat) throw new RangeError("座位不存在");
      switchFloor(seat.floorId);
      return { ...seat.position };
    },
    onChange(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    destroy() {
      listeners.clear();
      index.clear();
      selection.clear();
    },
  };
}
