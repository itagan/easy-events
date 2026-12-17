import {
  block,
  inside,
  local,
  polygonPoints,
  seats,
  world,
  type Block,
  type Point,
  type Shape,
} from "@ep/venue-model";

function edgeDistance(p: Point, a: Point, b: Point) {
  const x = b.x - a.x,
    y = b.y - a.y;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1)),
  );
  return Math.hypot(p.x - a.x - x * t, p.y - a.y - y * t);
}
function footprint(b: Block) {
  const pts = polygonPoints(b);
  return (point: Point, padding: number) => {
    const p = local(b, point);
    if (pts)
      return (
        inside(pts, p) &&
        pts.every(
          (a, i) => edgeDistance(p, a, pts[(i + 1) % pts.length]) >= padding,
        )
      );
    return (
      Math.abs(p.x) <= b.w / 2 - padding && Math.abs(p.y) <= b.h / 2 - padding
    );
  };
}
// Index physical seats once per gesture. Text and pricing boundaries do not block placement.
export function obstacles(shapes: Shape[], ignore = new Set<string>()) {
  const cells = new Map<string, Point[]>(),
    fixtures: ReturnType<typeof footprint>[] = [];
  for (const { b, list } of shapes) {
    if (ignore.has(b.id)) continue;
    if (["stage", "standing", "table"].includes(b.kind)) {
      const polygon = polygonPoints(b);
      const contains = footprint(b);
      fixtures.push((p, pad) => {
        if (!polygon) return contains(p, -pad);
        const q = local(b, p);
        return (
          inside(polygon, q) ||
          polygon.some(
            (a, i) =>
              edgeDistance(q, a, polygon[(i + 1) % polygon.length]) < pad,
          )
        );
      });
    }
    for (const s of list) {
      if (ignore.has(s.id)) continue;
      const p = world(b, s),
        k = Math.floor(p.x / 16) + ":" + Math.floor(p.y / 16);
      if (!cells.has(k)) cells.set(k, []);
      cells.get(k)!.push(p);
    }
  }
  return (p: Point) => {
    const x = Math.floor(p.x / 16),
      y = Math.floor(p.y / 16);
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++) {
        const points = cells.get(i + ":" + j);
        if (points?.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 255.99))
          return true;
      }
    return fixtures.some((hit) => hit(p, 9));
  };
}

export function fillBoundary(
  b: Block,
  shapes: Shape[],
  gap: number,
  step: number,
) {
  if (
    b.kind !== "boundary" ||
    ![gap, step].every((n) => Number.isInteger(n) && n >= 16 && n <= 200)
  )
    throw Error("座距和排距须为 16–200 的整数");
  const cols = Math.floor((b.w - 20) / gap) + 1,
    rows = Math.floor((b.h - 20) / step) + 1;
  if (cols < 1 || rows < 1) throw Error("边界太小，无法放置座位");
  if (cols > 150 || rows > 100)
    throw Error("超过 100 排或 150 列，请增大间距或分区填充");
  const blocked = obstacles(shapes),
    contains = footprint(b);
  let name = b.name + " · 座席",
    suffix = 1;
  while (shapes.some((o) => (o.b.section || o.b.name) === name))
    name = b.name + " · 座席 " + ++suffix;
  const grid = block("rows", name, b.x, b.y, b.band, {
    rows,
    cols,
    gap,
    step,
    rotation: b.rotation,
    z: b.z,
  });
  let count = 0;
  for (const s of seats(grid)) {
    const p = world(grid, s);
    if (contains(p, 10) && !blocked(p)) count++;
    else grid.overrides[s.key] = { excluded: true };
  }
  return { grid, count };
}

// Search nearby translations as a group, never deform a stand or change row order.
export function clearPosition(points: Point[], blocked: (p: Point) => boolean) {
  let last = 0;
  function clear(dx: number, dy: number) {
    // Probe the last collision first when testing a nearby candidate.
    for (let i = 0; i < points.length; i++) {
      const index = (i + last) % points.length,
        p = points[index];
      if (blocked({ x: p.x + dx, y: p.y + dy })) {
        last = index;
        return false;
      }
    }
    return true;
  }
  if (clear(0, 0)) return { x: 0, y: 0 };
  for (let d = 4; d <= 160; d += 4)
    for (const [x, y] of [
      [0, -d],
      [0, d],
      [-d, 0],
      [d, 0],
      [-d, -d],
      [d, -d],
      [-d, d],
      [d, d],
    ]) {
      if (clear(x, y)) return { x, y };
    }
  return null;
}
