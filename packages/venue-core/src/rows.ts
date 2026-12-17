import {
  uid,
  seats,
  fanCenter,
  placeFan,
  rowCount,
  transform,
  world,
  local,
  rowMode,
  type Block,
  type Override,
} from "@ep/venue-model";

export function aisleCuts(b: Block) {
  return [
    ...new Set(
      b.aisles
        .split(/[,，]/)
        .map(Number)
        .filter((i) => Number.isInteger(i) && i > 0 && i < b.cols),
    ),
  ].sort((a, b) => a - b);
}
export function canSplitGrid(b: Block) {
  return (
    b.kind === "rows" &&
    !b.curve &&
    !b.rowWidths &&
    !b.extra &&
    !b.ellipse &&
    b.layout !== "扇形" &&
    !b.stadiumId &&
    b.numbering === "连续" &&
    !b.rowOffsets?.length
  );
}
function span(b: Block) {
  return (b.cols - 1 + aisleCuts(b).length) * b.gap;
}
function mapOverrides(b: Block, from: number, to: number, shift: number) {
  const mapped: Record<string, Override> = {};
  for (const [key, meta] of Object.entries(b.overrides)) {
    const [r, c] = key.split("-").map(Number);
    if (c >= from && c < to) mapped[r + "-" + (c + shift)] = { ...meta };
  }
  return mapped;
}
export function splitGrid(b: Block, after: number): Block[] {
  if (
    !canSplitGrid(b) ||
    !Number.isInteger(after) ||
    after < 1 ||
    after >= b.cols
  )
    throw Error("请选择连续编号的等宽直排和有效列间隙");
  const cuts = aisleCuts(b);
  return [0, after].map((from, i) => {
    const to = i ? b.cols : after;
    const part: Block = {
      ...b,
      id: i ? uid() : b.id,
      section: b.section || b.name,
      name: b.name + (i ? " · 后段" : " · 前段"),
      cols: to - from,
      first: b.first + (b.reverse ? b.cols - to : from),
      aisles: cuts
        .filter((x) => x > from && x < to)
        .map((x) => x - from)
        .join(","),
      rowBands: b.rowBands ? { ...b.rowBands } : undefined,
      overrides: mapOverrides(b, from, to, -from),
    };
    const offset = ((i ? 1 : -1) * (span(b) - span(part))) / 2;
    return { ...part, ...world(b, { x: b.mirrored ? -offset : offset, y: 0 }) };
  });
}
export function mergeGrids(a: Block, b: Block): Block {
  if (
    !canSplitGrid(a) ||
    !canSplitGrid(b) ||
    a.rows !== b.rows ||
    a.cols + b.cols > 150 ||
    a.rotation !== b.rotation ||
    !!a.mirrored !== !!b.mirrored ||
    a.gap !== b.gap ||
    a.step !== b.step ||
    a.pitch !== b.pitch ||
    a.roll !== b.roll ||
    a.height !== b.height ||
    a.modelUrl !== b.modelUrl ||
    a.z !== b.z ||
    a.rise !== b.rise ||
    a.reverse !== b.reverse ||
    a.start !== b.start ||
    rowMode(a) !== rowMode(b) ||
    (a.section || a.name) !== (b.section || b.name)
  )
    throw Error(
      "合并需要同分区、等排数、同排号方向和间距的连续编号直排，合计不超过 150 列",
    );
  const d = local(a, b);
  const [left, right] = (a.mirrored ? -d.x : d.x) > 0 ? [a, b] : [b, a];
  const gap = Math.abs(d.x) - (span(a) + span(b)) / 2 - a.gap;
  const aisle = Math.round(gap / a.gap);
  if (
    Math.abs(d.y) > 0.01 ||
    Math.abs(gap - aisle * a.gap) > 0.01 ||
    ![0, 1].includes(aisle)
  )
    throw Error("请对齐两块直排，接缝保留一个座距或一条过道");
  if (
    left.reverse
      ? right.first + right.cols !== left.first
      : left.first + left.cols !== right.first
  )
    throw Error("请先使用同排座号接续，确保两块座号连续");
  const cols = left.cols + right.cols;
  const overrides = {
    ...mapOverrides(left, 0, left.cols, 0),
    ...mapOverrides(right, 0, right.cols, left.cols),
  };
  for (let r = 0; r < a.rows; r++) {
    const band = right.rowBands?.[r] || right.band;
    if (band === (left.rowBands?.[r] || left.band)) continue;
    for (let c = left.cols; c < cols; c++) {
      const k = r + "-" + c;
      overrides[k] = { band, ...overrides[k] };
    }
  }
  const cuts = [
    ...aisleCuts(left),
    ...(aisle ? [left.cols] : []),
    ...aisleCuts(right).map((n) => n + left.cols),
  ];
  const merged = {
    ...left,
    name: left.name.replace(/ · 前段$/, ""),
    cols,
    first: Math.min(a.first, b.first),
    aisles: cuts.join(","),
    overrides,
  };
  return {
    ...merged,
    ...world(left, {
      x: ((left.mirrored ? -1 : 1) * (span(merged) - span(left))) / 2,
      y: 0,
    }),
  };
}

// Explicit reflow for separately drawn blocks. Anchor the first block in local column order.
export function joinWithAisle(a: Block, b: Block) {
  const [left, right] =
    local(a, b).x * (a.mirrored ? -1 : 1) > 0 ? [a, b] : [b, a];
  const distance = (span(left) + span(right)) / 2 + 2 * left.gap;
  const section = left.section || left.name;
  const start = left.first;
  const first = left.reverse ? start + right.cols : start;
  const second = left.reverse ? start : start + left.cols;
  if (start + left.cols + right.cols - 1 > 9999) throw Error("请调低起始座号");
  return mergeGrids(
    { ...left, section, first },
    {
      ...right,
      ...world(left, { x: left.mirrored ? -distance : distance, y: 0 }),
      section,
      first: second,
      start: left.start,
      rowMode: rowMode(left),
      reverse: left.reverse,
    },
  );
}

export function canSplitRows(b: Block) {
  return (
    canSplitGrid(b) ||
    (b.kind === "rows" &&
      !b.ellipse &&
      b.numbering === "连续" &&
      (b.layout === "扇形" || !!b.curve || !!b.rowWidths))
  );
}
export function splitRows(b: Block, after: number): Block[] {
  if (canSplitGrid(b)) return splitGrid(b, after);
  if (
    !canSplitRows(b) ||
    !Number.isInteger(after) ||
    after < 1 ||
    after >= b.cols
  )
    throw Error("请选连续编号的直排、弧形或扇形看台");
  const fan = b.layout === "扇形",
    cuts = aisleCuts(b),
    sign = b.mirrored ? -1 : 1;
  const widths = Array.from({ length: b.rows }, (_, r) => rowCount(b, r));
  const split = widths.map((n) =>
    fan ? Math.round((n * after) / b.cols) : after,
  );
  if (split.some((n, r) => n < 1 || n >= widths[r]))
    throw Error("切点需要在每排内保留两段座位");
  const original = seats({
    ...b,
    overrides: Object.fromEntries(
      Object.entries(b.overrides).map(([k, v]) => [k, { fit: v.fit }]),
    ),
  });
  return [false, true].map((back) => {
    const from = back ? after : 0,
      to = back ? b.cols : after;
    const starts = split.map(
      (n, r) =>
        b.first +
        (b.rowOffsets?.[r] ?? 0) +
        (b.reverse ? (back ? 0 : widths[r] - n) : back ? n : 0),
    );
    const part: Block = {
      ...b,
      id: back ? uid() : b.id,
      section: b.section || b.name,
      name: b.name + (back ? " · 后段" : " · 前段"),
      cols: to - from,
      rowWidths: split.map((n, r) => (back ? widths[r] - n : n)),
      first: starts[0],
      rowOffsets: starts.map((n) => n - starts[0]),
      overrides: {},
      rowBands: { ...b.rowBands },
      aisles: cuts
        .filter((n) => n > from && n < to)
        .map((n) => n - from)
        .join(","),
    };
    const ratio = (part.cols + aisleCuts(part).length) / (b.cols + cuts.length);
    if (fan) {
      const angle = b.fanAngle ?? 90;
      part.fanAngle = angle * ratio;
      placeFan(
        part,
        fanCenter(b),
        b.rotation + (sign * (back ? -1 : 1) * (angle - part.fanAngle)) / 2,
      );
    } else {
      const x = ((back ? 1 : -1) * (span(b) - span(part))) / 2;
      Object.assign(
        part,
        world(b, { x: x * sign, y: -b.curve * ((2 * x) / span(b)) ** 2 }),
      );
      part.curve = b.curve * (span(part) / span(b)) ** 2;
    }
    // Reproject the source grid into each child's local axes, independently of manual nudges.
    const generated = seats(part);
    let cursor = 0,
      base = 0;
    for (let r = 0; r < b.rows; r++) {
      const first = back ? split[r] : 0,
        last = back ? widths[r] : split[r];
      for (let c = first; c < last; c++) {
        const old = original[base + c],
          s = generated[cursor++];
        const target = local(part, world(b, old));
        const fit = {
          x: sign * (target.x - s.x),
          y: target.y - s.y,
          angle: sign * (b.rotation + old.angle - part.rotation - s.angle),
          ...(old.aisleBefore === s.aisleBefore
            ? {}
            : { aisleBefore: old.aisleBefore }),
        };
        const meta = b.overrides[old.key] ?? {};
        const next = { ...meta, fit };
        if (meta.offset) {
          const delta = transform(
            { x: sign * meta.offset.x, y: meta.offset.y },
            b.rotation - part.rotation,
          );
          next.offset = { x: sign * delta.x, y: delta.y };
        }
        part.overrides[s.key] = next;
      }
      base += widths[r];
    }
    return part;
  });
}
