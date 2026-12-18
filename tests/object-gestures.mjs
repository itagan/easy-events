import assert from "node:assert/strict";
import { objectGesture, objectAt, objectHandle } from "@ep/venue-interaction";
const a = { id: "a", x: 0, y: 0, w: 40, h: 20, rotation: 0 };
const b = { ...a, id: "b", x: 100, y: 100 };
const items = [a, b, { ...b, id: "c", x: 200, locked: true }];
const before = JSON.stringify(items);
assert.equal(objectAt([{ ...a, rotation: 90 }], { x: 0, y: 17 }).id, "a");
assert.deepEqual(objectGesture(items, [], a, 1)(a).ids, ["a"]);
assert.equal(objectGesture(items, [], a, 1)({ x: 2, y: 0 }).change, undefined);
assert.deepEqual(objectGesture(items, ["a"], b, 1, true)(b).ids, ["a", "b"]);
assert.deepEqual(objectGesture(items, ["a", "b"], b, 1, true)(b).ids, ["a"]);
assert.deepEqual(
  objectGesture(items, [], { x: 120, y: 130 }, 1)({ x: -10, y: -20 }).ids,
  ["a", "b"],
);
assert.equal(objectGesture(items, ["a", "c"], a, 1)(b).change, undefined);
const drag = objectGesture(items, [], a, 1);
assert.equal(drag({ x: 97, y: 15 }).change.delta.x, 100);
assert.equal(drag({ x: 97, y: 15 }, false).change.delta.x, 97);
assert.equal(
  objectGesture(items, [], a, 3)({ x: 97, y: 15 }).change.delta.x,
  97,
);
const turn = objectGesture(items, ["a", "b"], objectHandle(a, 2), 2);
assert.deepEqual(turn({ x: 25, y: 1 }).change, {
  ids: ["a", "b"],
  degrees: 90,
  delta: { x: 0, y: 0 },
});
assert.ok(turn({ x: 25, y: 1 }, false).change.degrees > 90);
assert.equal(turn(a).change, undefined);
assert.throws(() => objectGesture([a, a], [], a, 1));
assert.throws(() => objectGesture(items, [], a, 0));
assert.equal(JSON.stringify(items), before);
