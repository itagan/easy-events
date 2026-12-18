import assert from "node:assert/strict";
import { block, sample, seats } from "@ep/venue-model";
import {
  splitRows,
  mergeGrids,
  mergeCurved,
  createEditor,
  validate,
} from "@ep/venue-core";
const ids = (b) =>
  seats(b)
    .map((s) => s.id)
    .sort();
for (const layout of ["直排", "弧形", "扇形"]) {
  const b = block("rows", "左区", 0, 0, "0", {
    layout,
    rows: 3,
    cols: 6,
    curve: layout === "弧形" ? 12 : 0,
  });
  delete b.seatNamespace;
  b.overrides["0-4"] = { removed: true };
  const old = ids(b);
  const [left, right] = JSON.parse(JSON.stringify(splitRows(b, 3)));
  assert.deepEqual([...ids(left), ...ids(right)].sort(), old);
  const merged =
    layout === "直排" ? mergeGrids(left, right) : mergeCurved(left, right);
  assert.deepEqual(ids(merged), old);
  delete merged.overrides["0-4"]?.removed;
  assert.ok(ids(merged).includes(b.id + "/0-4"));
  left.cols++;
  assert.equal(ids(left).filter((id) => ids(right).includes(id)).length, 0);
}
import { identityError, toVenueDocument, world } from "@ep/venue-model";
import { createViewer } from "@ep/venue-model/viewer";
import { inventory } from "../apps/pc/src/tickets/sales.ts";
const plan = sample();
const row = block("rows", "东看台", 10, -10, "0", {
  cols: 5,
  rows: 2,
  z: 2,
  rise: 0.5,
  rotation: 90,
});
plan.areas[0].blocks = [row];
plan.areas[0].elevation = 4;
plan.metersPerUnit = 0.1;
const doc = toVenueDocument(plan);
const first = doc.seats[0],
  last = doc.seats[9];
const pos = world(row, seats(row)[9]);
assert.deepEqual(last.position, { x: pos.x * 0.1, y: 6.5, z: pos.y * 0.1 });
assert.ok(!("band" in first));
assert.equal(first.id, inventory(plan)[0].id);
const ed = createEditor(plan);
ed.edit(() => (ed.area.value.blocks = splitRows(ed.area.value.blocks[0], 2)));
const split = ed.exportPlan();
assert.deepEqual(
  inventory(split)
    .map((s) => s.id)
    .sort(),
  inventory(plan)
    .map((s) => s.id)
    .sort(),
);
ed.undo();
assert.deepEqual(ids(ed.area.value.blocks[0]), ids(row));
ed.redo();
assert.deepEqual(ed.exportPlan(), split);
ed.select([ed.area.value.blocks[1].id]);
ed.duplicate(true);
ed.newArea(true);
assert.equal(identityError(ed.exportPlan()), undefined);
const bad = ed.exportPlan();
bad.areas[0].blocks[0].seatIds["0-0"] = last.id;
assert.match(validate(bad), /座位 ID/);
assert.throws(() => toVenueDocument(bad), /座位 ID/);
assert.throws(() => toVenueDocument({ ...plan, metersPerUnit: 0 }), RangeError);
const viewer = createViewer(doc);
const id = first.id;
first.position.x = 999;
assert.notEqual(viewer.getSeat(id).position.x, 999);
let changed = 0;
const off = viewer.onChange(() => changed++);
viewer.select([id, id]);
assert.throws(() => viewer.select([id, "missing"]), RangeError);
assert.deepEqual(viewer.selection, [id]);
const other = doc.seats.at(-1);
assert.deepEqual(viewer.focusSeat(other.id), other.position);
assert.equal(viewer.floorId, other.floorId);
off();
viewer.select([]);
assert.equal(changed, 2);
assert.equal(viewer.edit, undefined);
assert.throws(
  () => createViewer({ ...doc, seats: [first, first] }),
  RangeError,
);
viewer.destroy();
ed.destroy();
console.log(
  "Stable IDs, legacy slots, splits, copy, undo, projections and isolated viewer passed",
);
