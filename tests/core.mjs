import assert from "node:assert/strict";
import { VenueError } from "@itagan/venue-engine";
import { createEditor, createInteraction, validate } from "@itagan/venue-engine/core";
import { sample } from "@ep/scenarios/fixtures";
import { world } from "@itagan/venue-engine/geometry";
assert.equal(typeof document, "undefined");
const source = sample();
source.areas = source.areas.slice(0, 1);
source.areas[0].blocks = [];
const ed = createEditor(source);
let changes = 0;
const off = ed.on("change", () => changes++);
const options = { rows: 5, firstRowSeats: 10, angle: 90 };
assert.throws(
  () => ed.createFanSection({ ...options, angle: 190 }),
  VenueError,
);
const id = ed.createFanSection(options);
assert.equal(source.areas[0].blocks.length, 0);
assert.equal(ed.stats.value.total, 66);
assert.deepEqual(ed.ids.value, [id]);
assert.equal(changes, 1);
const [shape] = ed.shapes.value;
const pt = world(shape.b, shape.list[0]);
const noOp = () => {};
const input = createInteraction(ed, {
  worldAt: (e) => ({ x: e.clientX, y: e.clientY }),
  screenAt: (x, y) => ({ x, y }),
  scale: () => 1,
  origin: () => ({ x: 0, y: 0 }),
  pan: noOp,
  capture: noOp,
  release: noOp,
  hint: noOp,
  redraw: noOp,
});
ed.choose("brush");
ed.brush.value = "row";
ed.band.value = source.bands[0].id;
const at = {
  button: 0,
  pointerId: 1,
  clientX: pt.x,
  clientY: pt.y,
  shiftKey: false,
  altKey: false,
};
input.down(at);
input.cancel();
assert.equal(changes, 1);
input.down(at);
input.end(at);
assert.equal(ed.stats.value.counts[ed.band.value], 10);
assert.equal(changes, 2);
ed.undo();
assert.equal(ed.stats.value.counts[ed.band.value], undefined);
ed.redo();
assert.equal(ed.stats.value.counts[ed.band.value], 10);
off();
ed.choose();
ed.select([id]);
ed.switchLayout("linear");
assert.equal(ed.stats.value.total, 50);
ed.switchLayout("arc");
assert.ok(ed.current.value.curve > 0);
assert.equal(changes, 4);
assert.equal(validate(ed.exportPlan()), undefined);
const copy = ed.exportPlan();
copy.areas[0].blocks.length = 0;
assert.equal(ed.stats.value.total, 50);
ed.destroy();
console.log(
  "Headless editor: geometry, pointer cancellation, zoning, events, undo/redo and snapshot isolation passed",
);

const {
  inventory,
  newShow,
  addItem,
  recommend,
  totalCents,
  priceOptions,
  validateShow,
} = await import("../apps/pc/src/tickets/sales.ts");
const { numberingPreview } = await import("@itagan/venue-engine/core");
const seating = createEditor(source);
const left = seating.make("rows", { x: -100, y: 0 });
Object.assign(left, { rows: 1, cols: 6, aisles: "3", reverse: true });
seating.add(left);
const right = seating.make("rows", { x: 100, y: 0 });
seating.add(right);
const order = numberingPreview([left, right], {
  mode: "letter-no-io",
  order: "right-to-left",
  first: 2,
  start: 8,
  reverse: true,
});
assert.equal(order[0].id, right.id);
assert.equal(order[1].range, "L – L");
const plan = seating.exportPlan();
const show = newShow(plan, 0);
const firstRow = () => inventory(plan).filter((p) => p.block === left.id);
assert.equal(recommend(show, firstRow(), [], 4), undefined);
assert.equal(recommend(show, firstRow(), [], 3).length, 3);
plan.areas[0].blocks[0].overrides = {
  "0-1": { removed: true },
  "0-4": { accessible: true },
};
assert.equal(recommend(show, firstRow(), [], 2), undefined);
const cart = [];
show.tickets[0].quota = 1;
const [a, b] = firstRow();
assert.equal(addItem(show, cart, a), undefined);
assert.equal(addItem(show, cart, b), undefined);
assert.equal(cart[1].ticket, show.tickets[1].id);
show.links[b.band][cart[1].ticket] = 0;
assert.equal(totalCents(show, cart), 58000);
assert.equal(validateShow(show), undefined);
show.links[b.band] = {};
assert.equal(priceOptions(show, b.band).length, 0);
assert.ok(addItem(show, [], a));
console.log(
  "Batch numbering and ticket tests passed: aisles, gaps, accessible seats, quotas and free overrides",
);

const {
  emptyStock,
  usage,
  reserve,
  conflicts,
  checkUpdate,
  orphanRule,
  orphanSeat,
} = await import("../apps/pc/src/tickets/stock.ts");
const show2 = { ...newShow(plan, 0), preventSingles: true };
const scheduled = { show: show2, map: plan };
const stock = emptyStock();
const row = inventory(plan).filter((p) => p.block === right.id && p.row === 0);
const line = (p) => ({ place: p, ticket: show2.tickets[0].id, qty: 1 });
const orphan = orphanRule(show2, row, new Map());
assert.equal(orphan([line(row[1])]), true);
assert.equal(orphanSeat(show2, row, new Map())([line(row[1])])?.id, row[0].id);
assert.equal(orphan([line(row[0])]), false);
assert.equal(orphan(row.slice(1).map(line)), false);
assert.equal(
  orphanRule(show2, row.slice(0, 2), new Map())([line(row[0])]),
  false,
);
reserve(stock, [row[0].id], "嘉宾", false);
assert.throws(() => reserve(stock, [row[1].id, row[0].id], "拍摄", false));
assert.equal(stock.holds[row[1].id], undefined);
const shifted = structuredClone(scheduled);
shifted.map.areas[0].blocks.pop();
assert.ok(checkUpdate(scheduled, shifted, stock));
assert.ok(conflicts(show2, [line(row[0])], usage(stock)));
reserve(stock, [row[0].id], "", true);
assert.equal(checkUpdate(scheduled, shifted, stock), undefined);
const general = { ...row[0], capacity: 5, standing: true };
stock.locks.a = {
  expires: Date.now() + 60000,
  items: [{ id: general.id, qty: 3, ticket: show2.tickets[0].id }],
};
assert.ok(conflicts(show2, [{ ...line(general), qty: 3 }], usage(stock)));
assert.equal(
  conflicts(show2, [{ ...line(general), qty: 2 }], usage(stock)),
  "",
);
show2.tickets[0].quota = 3;
assert.ok(conflicts(show2, [line(row[2])], usage(stock)));
assert.equal(conflicts(show2, [line(row[2])], usage(stock, "a")), "");
console.log(
  "Stock checks passed: orphan exceptions, atomic holds, capacity, quotas and map changes",
);

const { fanCenter, fanControls } = await import("@itagan/venue-engine/layout");
const { sameRing, reshapeFan } = await import("@itagan/venue-engine/core");
{
  const arena = createEditor(source);
  const center = { x: 57, y: -12 };
  const ring = {
    count: 12,
    rows: 8,
    cols: 12,
    spacing: 3,
    sweep: 360,
    rotation: 19,
  };
  arena.createRing(ring, center);
  const blocks = arena.area.value.blocks;
  assert.equal(blocks.length, 12);
  assert.equal(validate(arena.exportPlan()), undefined);
  const b = blocks[0];
  assert.ok(blocks.every((o) => sameRing(o, b)));
  assert.throws(() => arena.appendFan(1), VenueError);
  assert.equal(arena.past.value.length, 1);
  const controls = fanControls(b, 1);
  for (const grip of ["left", "right", "inner", "outer", "turn"]) {
    const from = world(b, controls[grip]);
    const angle = grip === "left" ? -4 : 4;
    const to =
      grip === "outer" || grip === "inner"
        ? world(b, { x: 0, y: controls[grip].y + 45 })
        : world(
            { ...b, ...center, rotation: angle },
            { x: from.x - center.x, y: from.y - center.y },
          );
    const next = reshapeFan(b, grip, from, to, false);
    assert.ok(
      Math.hypot(fanCenter(next).x - center.x, fanCenter(next).y - center.y) <
        1e-7,
    );
    if (grip === "outer") assert.equal(next.rows, 10);
    else if (grip === "inner") assert.equal(next.cols, 13);
    else if (grip === "turn")
      assert.ok(Math.abs(next.rotation - b.rotation - 4) < 1e-6);
    else {
      assert.ok(sameRing(b, next));
      assert.equal(next.fanAngle, 23);
      assert.equal(next.rotation, b.rotation + angle / 2);
    }
  }
  arena.undo();
  assert.equal(arena.stats.value.total, 0);
  arena.createFanSection({ rows: 4, firstRowSeats: 8, angle: 45 });
  for (let i = 0; i < 7; i++) arena.appendFan(-1);
  assert.throws(() => arena.appendFan(-1), VenueError);
  assert.equal(arena.area.value.blocks.length, 8);
  assert.equal(validate(arena.exportPlan()), undefined);
  console.log(
    "Ring center, controls, continuous joins, overlap and undo passed",
  );
}

{
  const { stadiumLayers, standEdge, joinTargets } =
    await import("@itagan/venue-engine/core");
  const { seats } = await import("@itagan/venue-engine/layout");
  const config = {
    shape: "ellipse",
    tiers: 3,
    height: 6,
    setback: 3,
    rise: 0.3,
    rotation: 32.4,
    length: 54,
    width: 32,
    rows: 8,
    cols: 12,
    count: 8,
    straight: 3,
    aisle: 0,
    sweep: 360,
    spacing: 3,
  };
  const center = { x: 152, y: -116 };
  const stadium = createEditor(source);
  stadium.createStadium(config, center);
  assert.equal(validate(stadium.exportPlan()), undefined);
  assert.deepEqual(
    stadium.plan.value.areas.map((a) => a.elevation),
    [0, 6, 12],
  );
  assert.ok(stadium.stats.value.areas[2] > stadium.stats.value.areas[0]);
  for (const shape of ["ellipse", "racetrack"]) {
    const [layer] = stadiumLayers({ ...config, shape }, 0.03, "0", center);
    const seen = new Set();
    for (const b of layer) {
      const end = standEdge(b, 1);
      const next = layer.find((other) => {
        const p = standEdge(other, -1);
        return Math.hypot(p.at.x - end.at.x, p.at.y - end.at.y) < 0.01;
      });
      assert.ok(next, "zero-width seam must close");
      seen.add(next.id);
      const s = seats(b);
      for (let i = 1; i < s.length; i++) {
        if (s[i - 1].rowIndex !== s[i].rowIndex) continue;
        const d = Math.hypot(s[i - 1].x - s[i].x, s[i - 1].y - s[i].y);
        assert.ok(d > 18 && d < 23, "uniform seat pitch " + d);
      }
      const snap = joinTargets(
        { ...next, x: next.x + 40, rotation: next.rotation + 10 },
        layer,
      );
      const result = snap({ x: next.x + 3, y: next.y - 4 }, 6);
      assert.ok(result);
      assert.ok(Math.hypot(result.x - next.x, result.y - next.y) < 0.01);
      assert.ok(
        Math.abs(
          Math.sin(((result.rotation - next.rotation) * Math.PI) / 180),
        ) < 1e-6,
      );
    }
    assert.equal(seen.size, layer.length);
  }
  stadium.undo();
  assert.equal(stadium.plan.value.areas.length, 1);
  assert.equal(stadium.stats.value.total, 0);
  stadium.redo();
  assert.equal(stadium.plan.value.areas.length, 3);
  assert.throws(
    () => stadium.createStadium({ ...config, height: 1 }, center),
    VenueError,
  );
  assert.equal(stadium.plan.value.areas.length, 3);
  console.log(
    "Stadium tiers, ellipse pitch, track seams, snap rotation and atomic history passed",
  );
}

{
  const { sell, relocate } = await import("../apps/pc/src/tickets/stock.ts");
  const { officeShow } = await import("../apps/pc/src/tickets/sales.ts");
  const config = newShow(plan, 0);
  const data = emptyStock();
  const binding = { map: plan, show: config };
  const [primary, secondary] = config.tickets;
  primary.perOrder = 1;
  const basket = [];
  addItem(config, basket, row[0], secondary.name);
  assert.equal(basket[0].ticket, secondary.id);
  assert.ok(
    conflicts(
      config,
      [line(row[0]), line(row[1])].map((i) => ({ ...i, ticket: primary.id })),
      usage(data),
    ),
  );
  data.locks.user = {
    expires: Date.now() - 1,
    items: [{ id: row[0].id, ticket: primary.id, qty: 1 }],
  };
  assert.throws(() => sell(data, "user", binding, 0), /到期/);
  data.locks.user.expires = Date.now() + 60000;
  config.office = {
    discount: false,
    override: false,
    start: "",
    end: "",
    instructions: "",
    only: [secondary.id],
  };
  assert.deepEqual(officeShow(config).tickets, [secondary]);
  assert.throws(
    () =>
      sell(data, "user", binding, 0, {
        method: "现金",
        discount: 0,
        override: null,
      }),
    /不可售/,
  );
  sell(data, "user", binding, 0);
  const id = Object.keys(data.orders)[0];
  assert.ok(checkUpdate(binding, { ...binding, map: shifted.map }, data));
  assert.throws(() => reserve(data, [row[0].id], "", false));
  config.allowMove = true;
  config.startsAt = "2021-01-01T00:00";
  assert.throws(
    () => relocate(data, binding, id, row[0].id, row[1].id),
    /不可自助/,
  );
  reserve(data, [row[1].id], "", false);
  assert.throws(() => relocate(data, binding, id, row[0].id, row[1].id, true));
  relocate(data, binding, id, row[0].id, row[2].id, true);
  assert.equal(usage(data).sold.get(row[2].id), id);
  assert.equal(usage(data).seats.has(row[0].id), false);
  console.log("Sold inventory, office scope, expiry and relocation verified");
}

{
  const { createVenueTemplate, venueTemplates } =
    await import("@ep/scenarios/templates");
  const { seats } = await import("@itagan/venue-engine/layout");
  for (const name of venueTemplates) {
    const p = createVenueTemplate(name);
    assert.equal(validate(p), undefined, name);
    assert.notEqual(p.areas[0].id, createVenueTemplate(name).areas[0].id);
  }
  const room = createEditor(createVenueTemplate("会议厅"));
  const pair = room.area.value.blocks.slice(1);
  const opts = {
    start: 1,
    first: 11,
    mode: "letter",
    acrossAisle: true,
    order: "right-to-left",
    section: "前区",
    reverse: true,
  };
  const changes = numberingPreview(pair, opts);
  assert.equal(changes[0].id, pair[1].id);
  assert.equal(changes[1].patch.first, 19);
  assert.equal(changes[0].patch.start, changes[1].patch.start);
  assert.equal(changes[1].patch.section, "前区");
  assert.equal(numberingPreview(pair, { ...opts, first: 9990 }).length, 0);
  assert.equal(
    numberingPreview([pair[0], { ...pair[1], extra: 1 }], opts).length,
    2,
  );
  room.choose("seat");
  room.select([seats(pair[0])[0].id]);
  room.expandSeats("row");
  assert.equal(room.picks.value.length, 8);
  room.expandSeats("style");
  assert.equal(room.picks.value.length, 32);
  room.expandSeats("section");
  assert.equal(room.picks.value.length, 160);
  room.applyBand(room.plan.value.bands[2].id);
  assert.equal(room.stats.value.counts[room.plan.value.bands[2].id], 160);
  room.undo();
  assert.equal(room.stats.value.counts[room.plan.value.bands[0].id], 32);
  console.log(
    "Venue templates, across-aisle numbering, seat expansion and undo verified",
  );
}
{
  const { mergeGrids, splitGrid } = await import("@itagan/venue-engine/core");
  const { block, seats } = await import("@itagan/venue-engine/layout");
  const physical = (b) =>
    seats(b).map((s) => {
      const p = world(b, s);
      return [
        p.x.toFixed(5),
        p.y.toFixed(5),
        s.num,
        s.row,
        s.band,
        s.note,
        s.accessible,
        s.companion,
      ];
    });
  for (const mirrored of [true, false])
    for (const reverse of [true, false]) {
      const b = block("rows", "前区", 100, 120, "0", {
        rows: 4,
        cols: 12,
        rotation: 36,
        first: 8,
        mirrored,
        reverse,
        aisles: "2,6,9",
        rowBands: { 1: "2" },
        overrides: {
          "1-8": { band: "1", note: "侧视" },
          "3-10": { removed: true },
          "2-7": { accessible: true },
          "2-8": { companion: true },
        },
      });
      for (const after of [1, 4, 6, 9]) {
        const [x, y] = splitGrid(b, after);
        assert.deepEqual(
          [...physical(x), ...physical(y)].sort(),
          physical(b).sort(),
        );
        const merged = mergeGrids(y, x);
        assert.deepEqual(physical(merged), physical(b));
        assert.equal(merged.aisles, b.aisles);
        assert.throws(() => mergeGrids(x, { ...y, y: y.y + 1 }));
      }
      assert.throws(() => splitGrid({ ...b, layout: "fan" }, 4));
    }
  const arena = createEditor(source);
  arena.createRing(
    { count: 12, rows: 8, cols: 12, spacing: 3, sweep: 360, rotation: 19 },
    { x: 10, y: 30 },
  );
  const sectors = arena.area.value.blocks;
  for (const ring of ["cw", "ccw"]) {
    const preview = numberingPreview(sectors, {
      mode: "number",
      order: "left-to-right",
      anchor: sectors[8].id,
      ring,
      first: 3,
      start: 1,
      section: "主看台",
    });
    assert.equal(preview[0].id, sectors[8].id);
    const numbered = preview.flatMap((p) =>
      seats({ ...sectors.find((b) => b.id === p.id), ...p.patch }),
    );
    for (let r = 0; r < 8; r++) {
      const nums = numbered
        .filter((s) => s.rowIndex === r)
        .map((s) => s.num)
        .sort((a, b) => a - b);
      assert.deepEqual(
        nums,
        nums.map((_, i) => i + 3),
      );
    }
  }
  console.log("Grid split/merge geometry, metadata and fan numbering passed");
}
{
  const { joinWithAisle } = await import("@itagan/venue-engine/core");
  const { block, seats } = await import("@itagan/venue-engine/layout");
  const joined = joinWithAisle(
    block("rows", "左", 0, 10, "A"),
    block("rows", "右", 400, 0, "B"),
  );
  assert.equal(joined.aisles, "8");
  assert.equal(seats(joined)[8].band, "B");
  assert.equal(seats(joined)[8].num, 9);
  assert.equal(joined.y, 10);
}
{
  const { splitRows, mergeCurved, fillBoundary, clearPosition, obstacles } =
    await import("@itagan/venue-engine/core");
  const { block, seats, geometry, fanCenter } = await import("@itagan/venue-engine/layout");
  for (const layout of ["arc", "fan"])
    for (const mirrored of [false, true])
      for (const reverse of [false, true]) {
        const b = block("rows", "曲线", 53, -77, "0", {
          rows: 6,
          cols: 11,
          layout,
          rotation: 28,
          curve: layout === "fan" ? 0 : 24,
          extra: 1,
          fanAngle: 123,
          aisles: "3,8",
          reverse,
          mirrored,
          rowBands: { 1: "2" },
          overrides: {
            "0-7": { offset: { x: 5, y: 8 }, accessible: true },
            "1-10": { removed: true },
            "3-2": { note: "视线", band: "1" },
          },
        });
        const snapshot = (b) =>
          seats(b).map((s) => {
            const p = world(b, s);
            return [
              s.row,
              s.num,
              Math.round(p.x * 1e5),
              Math.round(p.y * 1e5),
              Math.round(((s.angle + b.rotation + 720) % 360) * 1e5),
              s.note,
              s.band,
              s.accessible,
              s.aisleBefore,
            ];
          });
        for (const k of [1, 3, 5, 9, 10]) {
          const parts = splitRows(b, k);
          assert.deepEqual(parts.flatMap(snapshot).sort(), snapshot(b).sort());
          const combined = mergeCurved(parts[1], parts[0]);
          assert.deepEqual(snapshot(combined).sort(), snapshot(b).sort());
          assert.equal(combined.id, b.id);
          if (layout === "fan")
            for (const part of parts) {
              const c = fanCenter(part),
                q = fanCenter(b);
              assert.ok(Math.hypot(c.x - q.x, c.y - q.y) < 1e-6);
            }
        }
      }
  const border = block("boundary", "北区", 0, 0, "1", {
    w: 190,
    h: 152,
    rotation: 25,
    polygon: [
      { x: -0.5, y: -0.5 },
      { x: 0.5, y: -0.5 },
      { x: 0, y: 0.5 },
    ],
  });
  const platform = block("stage", "舞台", 0, 0, "1", { w: 44, h: 44 });
  const existing = [geometry(platform)];
  const { grid, count } = fillBoundary(border, existing, 19, 22);
  assert.ok(count > 0 && count < 60);
  assert.equal(seats(grid).length, count);
  assert.equal(
    fillBoundary(border, [...existing, geometry(grid)], 19, 22).count,
    0,
  );
  assert.throws(() => fillBoundary(border, existing, 0, 19));
  const hit = obstacles(existing);
  assert.ok(seats(grid).every((s) => !hit(world(grid, s))));
  const shift = clearPosition([{ x: 0, y: 0 }], hit);
  assert.ok(shift && !hit(shift));
  assert.equal(
    clearPosition([{ x: 0, y: 0 }], () => true),
    null,
  );
  console.log(
    "Arc and fan split positions, angle, offsets, obstacle lookup and clipped fill verified",
  );
}
{
  const { block, seats } = await import("@itagan/venue-engine/layout");
  const engine = createEditor(source);
  const a = block("rows", "A", 0, 0, "0", {
    cols: 3,
    rotation: 90,
    mirrored: true,
  });
  const b = block("rows", "B", 100, 0, "1", { cols: 3 });
  engine.add(a);
  engine.add(b);
  const liveA = engine.area.value.blocks.find((o) => o.id === a.id);
  const liveB = engine.area.value.blocks.find((o) => o.id === b.id);
  assert.ok(liveA && liveB);
  const gesture = createInteraction(engine, {
    worldAt: (e) => ({ x: e.clientX, y: e.clientY }),
    screenAt: (x, y) => ({ x, y }),
    scale: () => 1,
    origin: () => ({ x: 0, y: 0 }),
    pan: noOp,
    capture: noOp,
    release: noOp,
    hint: noOp,
    redraw: noOp,
  });
  engine.choose("seat");
  engine.seatMove.value = true;
  engine.select([seats(liveA)[1].id, seats(liveB)[1].id]);
  const origin = { ...at, clientX: 0, clientY: 0 },
    dest = { ...origin, clientX: 36, clientY: 34 };
  gesture.down(origin);
  gesture.move(dest);
  for (const o of [liveA, liveB]) {
    const q = world(o, seats(o)[1]);
    assert.ok(Math.abs(q.x - o.x - 36) < 1e-6 && Math.abs(q.y - 34) < 1e-6);
  }
  assert.deepEqual(a.overrides, {}, "add() input must stay isolated from editor state");
  assert.deepEqual(b.overrides, {}, "add() input must stay isolated from editor state");
  gesture.cancel();
  assert.deepEqual(a.overrides, {});
  assert.deepEqual(b.overrides, {});
  assert.deepEqual(engine.area.value.blocks[0].overrides, {});
  assert.deepEqual(engine.area.value.blocks[1].overrides, {});
  gesture.down(origin);
  gesture.end(dest);
  engine.undo();
  assert.deepEqual(engine.area.value.blocks[0].overrides, {});
  engine.avoid.value = true;
  engine.snap.value = false;
  gesture.down(origin);
  gesture.end({ ...origin, clientX: 100 });
  const [moved, fixed] = engine.shapes.value;
  assert.ok(
    moved.list.every((s) =>
      fixed.list.every((t) => {
        const p = world(moved.b, s),
          q = world(fixed.b, t);
        return Math.hypot(p.x - q.x, p.y - q.y) >= 16;
      }),
    ),
  );
  engine.undo();
  assert.equal(engine.area.value.blocks[0].x, 0);
  const large = block("rows", "万人场", 5000, 5000, "0", {
    rows: 100,
    cols: 150,
    rotation: 35,
  });
  engine.add(large);
  engine.choose("seat");
  const list = engine.shapes.value.at(-1).list;
  for (const n of [0, 7500, 14999])
    assert.equal(gesture.hit(world(large, list[n])).seat.id, list[n].id);
  console.log(
    "Mirrored multi-seat adjustments, cancellation, stand avoidance and undo verified",
  );
}
{
  const { block, seats } = await import("@itagan/venue-engine/layout");
  const { samplePath } = await import("@itagan/venue-engine/geometry");
  const { fillBoundary, splitRows, mergeCurved } =
    await import("@itagan/venue-engine/core");
  const points = [
    { x: -38, y: 0 },
    { x: 0, y: 0 },
    { x: 38, y: 0 },
  ];
  assert.deepEqual(
    samplePath(points, 19).map((s) => Number(s.x.toFixed(8))),
    [-38, -19, 0, 19, 38],
  );
  assert.throws(() => samplePath([points[0], points[0]], 19));
  assert.throws(() => samplePath(points, 19, 151));
  const tiny = block("rows", "双座", 10, 10, "1", {
    cols: 2,
    rows: 1,
    layout: "arc",
    curve: -19,
  });
  const pair = splitRows(tiny, 1);
  assert.ok(Math.abs(mergeCurved(...pair).curve - tiny.curve) < 1e-6);
  pair[0].y += 22;
  assert.throws(() => mergeCurved(...pair));
  const e = createEditor(source);
  const boundary = block("boundary", "北区", 0, 0, "1", { w: 220, h: 180 });
  const { grid } = fillBoundary(boundary, [], 19, 22);
  grid.boundaryId = boundary.id;
  grid.overrides["1-2"] = { note: "保留", accessible: true };
  e.add(boundary);
  e.add(grid);
  const [zone, linked] = e.area.value.blocks;
  const originalCols = grid.cols;
  e.edit(() => {
    zone.w += 100;
    zone.rotation = 45;
    zone.band = "0";
  });
  assert.ok(linked.cols > originalCols);
  assert.equal(linked.rotation, 45);
  assert.equal(linked.band, "0");
  assert.equal(linked.overrides["1-2"].note, "保留");
  const count = seats(linked).length;
  e.edit(() => (linked.x += 20));
  assert.equal(zone.x, linked.x);
  assert.equal(seats(linked).length, count);
  e.edit(() => (zone.w = 5000));
  assert.equal(e.area.value.blocks[0].w, 320);
  e.newArea(true);
  const [copy, child] = e.area.value.blocks;
  assert.notEqual(copy.id, zone.id);
  assert.equal(child.boundaryId, copy.id);
  e.edit(() => e.area.value.blocks.shift());
  assert.equal(child.boundaryId, undefined);
  e.history();
  assert.equal(e.area.value.blocks[1].boundaryId, copy.id);
  console.log(
    "Multi-point paths, paired merges, linked fill rollback and cloning verified",
  );
}
{
  const { block } = await import("@itagan/venue-engine/layout");
  const { selectionBounds } = await import("@itagan/venue-engine/interaction");
  const { numberConflict } = await import("@itagan/venue-engine/core");
  const engine = createEditor(source);
  const gesture = createInteraction(engine, {
    worldAt: (e) => ({ x: e.clientX, y: e.clientY }),
    screenAt: (x, y) => ({ x, y }),
    scale: () => 1,
    origin: () => ({ x: 0, y: 0 }),
    pan: noOp,
    capture: noOp,
    release: noOp,
    hint: noOp,
    redraw: noOp,
  });
  for (const sign of [1, -1]) {
    engine.choose("rows");
    gesture.down({ ...at, clientX: 211, clientY: 98 });
    gesture.end({ ...at, clientX: 211 + sign * 104, clientY: 98 + sign * 58 });
    const o = engine.shapes.value[0];
    assert.equal(o.list.length, 18);
    assert.deepEqual(world(o.b, sign === 1 ? o.list[0] : o.list.at(-1)), {
      x: 211,
      y: 98,
    });
    engine.undo();
  }
  engine.add(
    block("stage", "主台", 15, 34, "0", { rotation: 32, w: 40, h: 30 }),
  );
  engine.add(
    block("rows", "侧台", 215, 165, "1", {
      rotation: -13,
      layout: "arc",
      curve: 29,
      rows: 3,
    }),
  );
  for (const axis of ["x", "y"])
    for (const edge of ["min", "center", "max"]) {
      engine.select(engine.area.value.blocks.map((b) => b.id));
      const anchor = (items) => {
        const [a, b] = selectionBounds(items)[axis];
        return edge === "min" ? a : edge === "max" ? b : (a + b) / 2;
      };
      const target = anchor(engine.shapes.value);
      const original = engine.exportPlan();
      engine.align(axis, edge);
      for (const o of engine.shapes.value)
        assert.ok(Math.abs(anchor([o]) - target) < 1e-6);
      engine.undo();
      assert.deepEqual(engine.exportPlan(), original);
    }
  const row = engine.shapes.value[1];
  const ids = [row.list[0].id, row.list[8].id];
  engine.choose("seat");
  engine.select(ids);
  engine.edit(() => engine.patchSeats({ rowLabel: "特" }));
  assert.deepEqual(
    numberConflict("正厅", engine.shapes.value, new Set(ids)).ids,
    ids,
  );
  assert.equal(
    numberConflict("正厅", engine.shapes.value, new Set([row.list[2].id])),
    undefined,
  );
  assert.match(validate(engine.exportPlan()), /座号重复/);
  engine.undo();
  assert.equal(validate(engine.exportPlan()), undefined);
  console.log(
    "Anchored drag, six bounds alignments and scoped numbering checks passed",
  );
}
{
  const { block, seats } = await import("@itagan/venue-engine/layout");
  const a = block("rows", "西区", 0, 0, "0", {
    cols: 4,
    rows: 2,
    extra: 1,
    first: 11,
    numbering: "center-parity",
    aisles: "2",
  });
  const nums = (b) => seats(b).map((s) => s.num);
  assert.deepEqual(nums(a), [4, 2, 1, 3, 4, 2, 1, 3, 5]);
  assert.deepEqual(nums({ ...a, reverse: true }), [3, 1, 2, 4, 5, 3, 1, 2, 4]);
  assert.deepEqual(
    nums({ ...a, numbering: "split-center" }).slice(0, 4),
    [13, 11, 12, 14],
  );
  a.overrides["0-1"] = { removed: true, accessible: true };
  assert.deepEqual(
    nums({ ...a, numbering: "serial", reverse: true, first: 4 }),
    [7, 5, 4, 12, 11, 10, 9, 8],
  );
  const b = block("rows", "东区", 100, 0, "1", {
    cols: 3,
    rows: 2,
    extra: 2,
    mirrored: true,
  });
  const options = {
    mode: "number",
    start: 1,
    first: 4,
    order: "left-to-right",
    reverse: false,
    acrossAisle: true,
  };
  const changes = numberingPreview([b, a], options);
  assert.equal(changes.length, 2);
  assert.deepEqual(
    nums({ ...b, ...changes[1].patch }),
    [10, 9, 8, 13, 12, 11, 10, 9],
  );
  const serial = numberingPreview([b, a], {
    ...options,
    acrossAisle: false,
    serial: true,
    reverse: true,
  });
  assert.deepEqual(
    nums({ ...a, ...serial[0].patch }),
    [7, 5, 4, 12, 11, 10, 9, 8],
  );
  assert.deepEqual(
    nums({ ...b, ...serial[1].patch }),
    [13, 14, 15, 16, 17, 18, 19, 20],
  );
  assert.equal(
    numberingPreview([a, b], {
      ...options,
      serial: true,
      acrossAisle: false,
      first: 9984,
    }).length,
    0,
  );
  assert.equal(numberingPreview([a, { ...b, rows: 1 }], options).length, 0);
  assert.equal(a.overrides["0-1"].accessible, true);
  console.log(
    "Fixed center parity, gaps, mirrored variable rows and section sequence verified",
  );
}
{
  // SDK 0.50.0 regressions: active transaction CONFLICT, wide fan (>150 cols), frozen history, single-mirror polygonPoints
  const { block, seats } = await import("@itagan/venue-engine/layout");
  const { fitFanArc } = await import("@itagan/venue-engine/core");
  const { polygonPoints } = await import("@itagan/venue-engine/geometry");
  const plan50 = {
    version: 1,
    id: "sdk-050-reg",
    name: "SDK 0.50 Regression",
    metersPerUnit: 0.05,
    bands: [{ id: "0", name: "A", color: "#3b82f6" }],
    areas: [
      { id: "a1", name: "一楼", elevation: 0, blocks: [] },
      { id: "a2", name: "二楼", elevation: 4, blocks: [] },
    ],
  };
  const ed50 = createEditor(plan50);
  const tx = ed50.beginTransaction("tx-conflict-check");
  assert.throws(
    () => ed50.add("rows"),
    (err) => err instanceof VenueError && err.code === "CONFLICT",
  );
  assert.throws(
    () => ed50.switchArea("a2"),
    (err) => err instanceof VenueError && err.code === "CONFLICT",
  );
  tx.cancel();
  assert.equal(ed50.area.value.id, "a1");
  assert.equal(ed50.area.value.blocks.length, 0);
  assert.equal(Object.isFrozen(ed50.past.value), true);
  assert.equal(Object.isFrozen(ed50.future.value), true);

  const wideFan = block("rows", "宽扇区", 0, 0, "0", {
    layout: "fan",
    rows: 2,
    cols: 180,
    fanAngle: 120,
    gap: 20,
    step: 28,
    innerRadius: 120,
    aisles: "90",
  });
  wideFan.overrides["0-10"] = { disabled: true };
  const beforeIds = seats(wideFan).map((s) => s.id);
  const fitted = { ...wideFan, fanAngle: 130 };
  fitFanArc(wideFan, fitted);
  assert.equal(fitted.cols, 180, "cols > 150 must not be truncated");
  assert.equal(fitted.aisles, "90");
  assert.equal(fitted.overrides["0-10"]?.disabled, true);
  assert.deepEqual(
    seats(fitted).map((s) => s.id),
    beforeIds,
    "seatId must remain stable after fitFanArc",
  );

  const polyBlock = {
    x: 100,
    y: 200,
    w: 80,
    h: 40,
    rotation: 30,
    mirrored: true,
    polygon: [
      { x: -0.5, y: -0.5 },
      { x: 0.4, y: -0.5 },
      { x: 0.5, y: 0.5 },
      { x: -0.5, y: 0.5 },
    ],
  };
  const localMirrored = polygonPoints(polyBlock);
  assert.equal(localMirrored.length, 4);
  assert.equal(localMirrored[0].x, 40);
  assert.equal(localMirrored[1].x, -32);
  const w0 = world(polyBlock, localMirrored[0]);
  const rad = (30 * Math.PI) / 180;
  const ex0 = 100 + 40 * Math.cos(rad) - -20 * Math.sin(rad);
  const ey0 = 200 + 40 * Math.sin(rad) + -20 * Math.cos(rad);
  assert.ok(Math.hypot(w0.x - ex0, w0.y - ey0) < 1e-9);
  ed50.destroy();
  console.log(
    "SDK 0.50.0 transaction CONFLICT, wide fan (>150 cols), frozen history, and single-mirror polygonPoints verified",
  );
}

// 0.51.0 regressions: REQ-038 block lock + BUG-006 offset locked linked fill isolation
{
  const { block } = await import("@itagan/venue-engine/layout");
  const plan51 = {
    version: 1,
    id: "p51",
    name: "0.51 锁定测试",
    metersPerUnit: 0.03,
    bands: [{ id: "0", name: "普通", color: "#3b82f6" }],
    areas: [
      {
        id: "a1",
        name: "一层",
        elevation: 0,
        blocks: [
          block("rows", "自由排", 0, 0, "0", { id: "b-free", rows: 2, cols: 3 }),
          block("boundary", "关联边界", 0, 240, "0", {
            id: "b-bound",
            w: 300,
            h: 160,
          }),
          block("rows", "锁定关联排", 0, 270, "0", {
            id: "b-linked-locked",
            boundaryId: "b-bound",
            locked: true,
            rows: 2,
            cols: 4,
          }),
        ],
      },
    ],
  };
  const ed51 = createEditor(plan51);
  assert.equal(ed51.isLocked("b-free"), false);
  assert.equal(ed51.isLocked("b-linked-locked"), true);

  // selectAll must skip locked blocks and boundaries linked to locked blocks
  ed51.selectAll();
  assert.deepEqual(ed51.ids.value, ["b-free"]);

  // BUG-006: editing unrelated free block must succeed even when linked locked block is offset from boundary center
  ed51.execute([{ op: "lock", blockId: "b-free", value: true }]);
  assert.equal(ed51.isLocked("b-free"), true);
  ed51.undo();
  assert.equal(ed51.isLocked("b-free"), false);
  ed51.redo();
  assert.equal(ed51.isLocked("b-free"), true);

  // Mixed selection nudge & remove must skip locked blocks
  ed51.execute([{ op: "lock", blockId: "b-free", value: false }]);
  ed51.select(["b-free", "b-linked-locked"]);
  const freeBefore = ed51.getBlock("b-free");
  const lockedBefore = ed51.getBlock("b-linked-locked");
  ed51.nudge(10, 5);
  assert.equal(ed51.getBlock("b-free").x, freeBefore.x + 10);
  assert.equal(ed51.getBlock("b-free").y, freeBefore.y + 5);
  assert.equal(ed51.getBlock("b-linked-locked").x, lockedBefore.x);
  assert.equal(ed51.getBlock("b-linked-locked").y, lockedBefore.y);

  ed51.remove();
  assert.equal(ed51.getBlock("b-free"), undefined);
  assert.equal(ed51.getBlock("b-linked-locked")?.locked, true);

  // JSON round-trip preserves Block.locked
  const exported = JSON.parse(JSON.stringify(ed51.exportPlan()));
  const roundTripLocked = exported.areas[0].blocks.find(
    (b) => b.id === "b-linked-locked",
  );
  assert.equal(roundTripLocked?.locked, true);

  ed51.destroy();
  console.log(
    "SDK 0.51.0 block lock, selectAll, mixed nudge/remove, JSON round-trip, and BUG-006 regression verified",
  );
}
