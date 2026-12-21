import assert from "node:assert/strict";
import { createEditor } from "@itagan/venue-engine/core";
import { createVenueTemplate } from "@ep/scenarios/templates";
import { block } from "@itagan/venue-engine/layout";
import { readPlan } from "@itagan/venue-engine";
import { inspectShow } from "../apps/pc/src/tickets/preflight.ts";
import { inventory, recommend } from "../apps/pc/src/tickets/sales.ts";
import { buildPlaceIndex } from "../apps/h5/src/domain/places.ts";
import { findBestContiguousSeats } from "../apps/h5/src/domain/cart.ts";

// The same rotated grid has a local fallback, then two targets on this floor.
{
  const plan = createVenueTemplate("镜框剧场");
  const band = plan.bands[0].id;
  const grid = block("rows", "网格", 150, 220, band, { rotation: 37, rows: 3, cols: 5 });
  const floor = plan.areas[0];
  floor.blocks = [grid, block("stage", "舞台旁", 150, 220, band, { objectType: "屏幕" })];
  plan.areas = [floor, { id: "other", name: "上层", elevation: 4,
    blocks: [block("stage", "舞台", 150, 220, band)] }];
  for (const withStages of [false, true]) {
    if (withStages) floor.blocks.push(
      block("stage", "舞台", 300, 220, band),
      block("stage", "B", 100, 220, band, { objectType: "舞台" }),
    );
    const doc = readPlan(plan).document;
    const h5 = buildPlaceIndex(doc);
    const pc = new Map(inventory(plan).map(p => [p.id, p.distance]));
    for (const seat of doc.seats) {
      assert.ok(!("stageDistance" in seat));
      const { x, z } = seat.position, scale = plan.metersPerUnit;
      const expected = withStages
        ? Math.min(...[100, 300].map(cx => Math.hypot(x - cx * scale, z - 220 * scale)))
        : Math.hypot(seat.localX, seat.rowIndex * grid.step * scale);
      assert.ok(Math.abs(pc.get(seat.id) - expected) < 1e-8);
      assert.ok(Math.abs(h5.byId.get(seat.id).stageDistance - expected) < 1e-8);
    }
  }
}

// Freeze the legacy block-based identifiers, independent of template UUIDs.
for (const name of [
  "镜框剧场",
  "扇形看台",
  "音乐俱乐部",
  "宴会厅",
  "临时场地",
]) {
  const plan = createVenueTemplate(name === "临时场地" ? "三面舞台" : name);
  const blocks = plan.areas[0].blocks;
  const band = plan.bands[0].id;
  if (name === "临时场地") {
    blocks.push(
      block("boundary", "临建", 0, 0, band, {
        polygon: [
          { x: -350, y: -260 },
          { x: 350, y: -260 },
          { x: 350, y: 280 },
          { x: -300, y: 280 },
        ],
      }),
    );
    blocks.push(block("standing", "后区", 0, 340, band, { capacity: 45 }));
  }
  if (name === "宴会厅") blocks.find((b) => b.kind === "table").cols = 6;
  const row = blocks.find((b) => b.kind === "rows");
  if (row) {
    row.overrides["0-0"] = { accessible: true };
    row.overrides["0-1"] = { companion: true };
    row.overrides["0-3"] = { removed: true };
  }
  plan.areas
    .flatMap((a) => a.blocks)
    .forEach((b, i) => {
      b.id = "legacy-" + i;
      delete b.seatNamespace;
    });
  const pc = inventory(plan);
  const editor = createEditor(plan);
  const before = JSON.stringify(editor.exportPlan());
  editor.edit(() => {
    for (const b of editor.area.value.blocks) b.x += 20;
  });
  assert.notEqual(JSON.stringify(editor.exportPlan()), before);
  editor.undo();
  assert.equal(JSON.stringify(editor.exportPlan()), before);
  editor.redo();
  const saved = JSON.stringify(editor.exportPlan());
  editor.destroy();
  const imported = readPlan(saved);
  const reopened = createEditor(imported.plan);
  assert.equal(JSON.stringify(reopened.exportPlan()), saved);
  reopened.destroy();
  const h5 = buildPlaceIndex(imported.document);
  assert.equal(pc.length, h5.byId.size);
  for (const p of pc) {
    const q = h5.byId.get(p.id);
    assert.ok(q, p.id);
    assert.deepEqual(
      [q.styleId, q.capacity, q.accessible, q.companion],
      [p.band, p.capacity, p.accessible, p.companion],
    );
  }
  const tickets = [
    {
      id: "free",
      name: "赠票",
      price: 0,
      priceCents: 0,
      quota: null,
      perOrder: null,
    },
  ];
  const links = Object.fromEntries(plan.bands.map((b) => [b.id, { free: 0 }]));
  const show = { tickets, links, linksCents: links, limit: 8 };
  assert.ok(inspectShow(plan, { ...show, links: {} }).some(f=>f.message.includes("未关联票种")));
  assert.ok(!inspectShow(plan, show).some(f=>f.message.includes("未关联票种")));
  const inv = new Map(
    pc.map((p, i) => [
      p.id,
      { status: i === 0 ? "SOLD" : i === 1 ? "LOCKED" : "AVAILABLE" },
    ]),
  );
  for (let n = 1; n <= 8; n++) {
    const left =
      recommend(show, pc.slice(2), [], n)?.map((i) => i.place.id) ?? [];
    const right = findBestContiguousSeats(n, h5, show, inv).map(
      (p) => p.placeId,
    );
    assert.deepEqual(right, left, name + " " + n);
    if (n === 2) assert.equal(left.length, n);
    for (const id of left) assert.equal(inv.get(id).status, "AVAILABLE");
  }
  console.log(name, pc.length, "1–8 人推荐一致");
}

import {
  groupIssue,
  incompleteGroup,
  wholeSeatIds,
  stageMetric,
} from "@ep/scenarios/performance";
const members = ["a", "b", "c", "d", "e", "f"];
const group = { name: "卡座", mode: "whole", members };
assert.equal(groupIssue([group], members, 6), undefined);
assert.match(groupIssue([group], members, 5), /限购/);
assert.match(groupIssue([group, group], members, 6), /重复/);
assert.deepEqual([...wholeSeatIds([group])], members);
assert.match(incompleteGroup([group], ["a"]), /整组/);
assert.equal(incompleteGroup([group], members), undefined);
assert.equal(incompleteGroup([{ ...group, mode: "mixed" }], ["a"]), undefined);

// Nearest section has physical seats but only one remaining ticket.
{
  const plan = createVenueTemplate("镜框剧场");
  const [a, b] = plan.bands.map(b => b.id);
  plan.areas = plan.areas.slice(0, 1);
  plan.areas[0].blocks = [
    block("stage", "舞台", 0, 0, a),
    block("rows", "前", 0, 100, a, { cols: 2 }),
    block("rows", "后", 0, 200, b, { cols: 2 }),
  ];
  const tickets = ["early", "adult", "free"].map((id, i) => ({
    id, name: id, quota: null, perOrder: null, price: 10 + i, priceCents: 1000 + 100 * i,
  }));
  const links = { [a]: {early:null}, [b]: {adult:null, free:0} };
  const show = { tickets, links, linksCents:links, limit:2 };
  const index = buildPlaceIndex(readPlan(plan).document);
  const places = inventory(plan);
  const inv = new Map(places.map(p => [p.id, { status:"AVAILABLE",ticketRemaining:{early:1} }]));
  const pc = recommend({...show,tickets:tickets.map(t => t.id==="early"?{...t,quota:1}:t)}, places, [], 2, undefined, "free");
  const selected = findBestContiguousSeats(2,index,show,inv);
  assert.deepEqual(selected.map(p=>p.placeId), pc.map(i=>i.place.id));
  assert.equal(findBestContiguousSeats(2,index,show,inv,{bandId:a}).length,0);
  const { quoteGroup } = await import("../apps/h5/src/domain/cart.ts");
  const { totalCents } = await import("../apps/pc/src/tickets/sales.ts");
  const quote = quoteGroup(selected.map(p=>p.placeId),[],index,show,inv,"free");
  assert.deepEqual(quote.items.map(i=>i.ticketId),pc.map(i=>i.ticket));
  assert.equal(quote.price,totalCents(show,pc));
  assert.equal(quote.price,0);
}

{
  const plan = createVenueTemplate("镜框剧场");
  const doc = readPlan(plan).document;
  const ids = doc.seats.slice(0, 3).map(s => s.id);
  const show = {limit: 6, tickets: [], links: {}, saleGroups:[
    {name:"甲包厢",mode:"mixed",members:[...ids,"missing"]},
    {name:"乙包厢",mode:"whole",members:[ids[0],ids[1]]},
    {name:"已拆除",mode:"whole",members:["old-a","old-b"]},
  ]};
  const issues = inspectShow(plan,show).filter(i=>i.blocking);
  assert.equal(issues.length,3);
  assert.deepEqual(issues[0].ids,ids);
  assert.ok(issues[0].seat && issues[0].floor===0);
  assert.match(issues[1].message,/乙包厢/);
  assert.equal(issues[2].floor,-1);
  assert.deepEqual(issues[2].ids,[]);
  const upper = doc.seats.find(s=>s.floorId !== doc.seats[0].floorId);
  const across = {name:"跨层",mode:"mixed",members:[ids[0],upper.id,"gone"]};
  assert.deepEqual(inspectShow(plan,{...show,saleGroups:[across]}).filter(i=>i.blocking)
    .map(i=>[i.floor,i.ids]), [[0,[ids[0]]],[1,[upper.id]]]);
}

// stageMetric supports optional target stage IDs with safe fallback.
{
  const stages = [
    { id: "main", kind: "stage", name: "主舞台", x: 0, z: 0 },
    { id: "side", kind: "stage", name: "副舞台", x: 10, z: 0 },
    { id: "pillar", kind: "stage", name: "立柱", x: 9, z: 0 },
  ];
  assert.equal(stageMetric(stages)(9, 0, 9, 0), 1);
  assert.equal(stageMetric(stages, ["main"])(9, 0, 9, 0), 9);
  assert.equal(stageMetric(stages, ["side"])(2, 0, 2, 0), 8);
  assert.equal(stageMetric(stages, ["missing"])(9, 0, 9, 0), 1);
  assert.equal(stageMetric([])(3, 4, 3, 4), 5);
}

// inspectShow optionally reports non-blocking clearance findings via checkClearance.
{
  const plan = createVenueTemplate("镜框剧场");
  const base = plan.areas[0].blocks[0];
  const overlapping = { ...base, id: "clearance-overlap-b", seatNamespace: "clearance-overlap-b", x: base.x + 1, y: base.y };
  const closePlan = {
    ...plan,
    areas: [{ ...plan.areas[0], blocks: [base, overlapping] }, ...plan.areas.slice(1)],
  };
  const show = { limit: 6, tickets: [], links: {} };
  const withClearance = inspectShow(closePlan, show, { minClearanceMeters: 0.6 });
  assert.ok(withClearance.some((f) => f.blocking === false && f.message.startsWith("净距提示 ·")));
}
