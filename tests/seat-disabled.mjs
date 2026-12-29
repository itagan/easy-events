import assert from "node:assert/strict";
import { toVenueDocument } from "@itagan/venue-engine";
import { createEditor } from "@itagan/venue-engine/core";
import { block, seats } from "@itagan/venue-engine/layout";
import { inventory } from "../apps/pc/src/tickets/sales.ts";
import { buildPlaceIndex } from "../apps/h5/src/domain/places.ts";

const plan = {
  id: "disabled-test",
  name: "Disabled Seat Regression",
  version: 1,
  metersPerUnit: 0.03,
  bands: [{ id: "vip", name: "贵宾席", color: "#0d9488" }],
  areas: [
    {
      id: "a1",
      name: "主厅",
      elevation: 0,
      blocks: [
        block("rows", "正厅", 0, 0, "vip", {
          id: "b1",
          rows: 2,
          cols: 3,
          overrides: {
            "0-1": { disabled: true, tags: ["损坏", "维修"] },
          },
        }),
      ],
    },
  ],
};

// 1. Editor patchSeats supports toggling disabled and updating tags with undo/redo
const ed = createEditor(plan);
const rowBlock = ed.plan.value.areas[0].blocks[0];
const seatList = seats(rowBlock);
const target = seatList.find((s) => s.key === "0-1");
assert.ok(target, "Expected seat 0-1 to exist");
assert.equal(target.disabled, true);
assert.deepEqual(target.tags, ["损坏", "维修"]);

// 2. PC inventory propagates disabled and tags while preserving seat identity
const places = inventory(ed.plan.value);
const pcSeat = places.find((p) => p.id === target.id);
assert.ok(pcSeat, "Expected target seat in PC inventory");
assert.equal(pcSeat.disabled, true);
assert.deepEqual(pcSeat.tags, ["损坏", "维修"]);
const normalSeat = places.find((p) => p.id !== target.id && !p.standing);
assert.equal(normalSeat.disabled, false);
assert.deepEqual(normalSeat.tags, []);

// 3. SDK toVenueDocument -> H5 buildPlaceIndex propagates disabled and tags
const doc = toVenueDocument(ed.plan.value);
const docSeat = doc.seats.find((s) => s.id === target.id);
assert.ok(docSeat, "Expected target seat in VenueDocument");
assert.equal(docSeat.disabled, true);
assert.deepEqual(docSeat.tags, ["损坏", "维修"]);

const h5Index = buildPlaceIndex(doc);
const h5Seat = h5Index.byId.get(target.id);
assert.ok(h5Seat, "Expected target seat in H5 PlaceIndex");
assert.equal(h5Seat.disabled, true);
assert.deepEqual(h5Seat.tags, ["损坏", "维修"]);

// 4. Clearing disabled/tags via editor overrides command works cleanly
ed.execute([
  {
    op: "overrides",
    blockId: "b1",
    changes: {
      "0-1": { ...rowBlock.overrides["0-1"], disabled: false, tags: [] },
    },
  },
]);
const clearedDoc = toVenueDocument(ed.plan.value);
const clearedSeat = clearedDoc.seats.find((s) => s.id === target.id);
assert.equal(clearedSeat.disabled, false);
assert.deepEqual(clearedSeat.tags, []);

// 5. Undo restores disabled and tags
ed.undo();
const undoneDoc = toVenueDocument(ed.plan.value);
const undoneSeat = undoneDoc.seats.find((s) => s.id === target.id);
assert.equal(undoneSeat.disabled, true);
assert.deepEqual(undoneSeat.tags, ["损坏", "维修"]);

console.log("Seat disabled & tags end-to-end regression passed");
