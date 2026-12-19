import assert from "node:assert/strict";
import { createEditor, createVenueTemplate } from "@ep/venue-core";
import { block, readPlan } from "@ep/venue-model";
import { inspectShow } from "../apps/pc/src/tickets/preflight.ts";
import { inventory, recommend } from "../apps/pc/src/tickets/sales.ts";
import { buildPlaceIndex } from "../apps/h5/src/domain/places.ts";
import { findBestContiguousSeats } from "../apps/h5/src/domain/cart.ts";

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
} from "@ep/venue-sdk/performance";
const members = ["a", "b", "c", "d", "e", "f"];
const group = { name: "卡座", mode: "whole", members };
assert.equal(groupIssue([group], members, 6), undefined);
assert.match(groupIssue([group], members, 5), /限购/);
assert.match(groupIssue([group, group], members, 6), /重复/);
assert.deepEqual([...wholeSeatIds([group])], members);
assert.match(incompleteGroup([group], ["a"]), /整组/);
assert.equal(incompleteGroup([group], members), undefined);
assert.equal(incompleteGroup([{ ...group, mode: "mixed" }], ["a"]), undefined);
