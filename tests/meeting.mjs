import assert from "node:assert/strict";
import {
  meetingLayout,
  meetingDocument,
} from "../packages/venue-sdk/src/meeting.ts";
import { projectDocument } from "../packages/venue-renderer/src/project.ts";
import { createSeatLookup } from "@ep/venue-geometry";
import { createViewer } from "@ep/venue-model/viewer";
const kinds = {
  ROUND_TABLE: 10,
  LONG_TABLE: 8,
  U_SHAPE: 8,
  CLASSROOM: 6,
  THEATER: 12,
  VIP_SOFA: 3,
};
const entities = Object.entries(kinds).map(([kind, count], i) => {
  const { slots, ...layout } = meetingLayout(kind);
  assert.equal(slots.length, count);
  assert.equal(new Set(slots.map((s) => s.slot)).size, count);
  return {
    ...layout,
    entityId: kind,
    name: kind,
    x: 5 + i * 6,
    z: 5,
    rotationY: Math.PI / 2,
    anchors: slots.map((s) => ({
      ...s,
      seatId: kind + s.slot,
      anchorId: "a" + kind + s.slot,
      locked: true,
    })),
  };
});
assert.deepEqual(
  meetingLayout("LONG_TABLE", {
    seatsA: 2,
    seatsB: 1,
    start: 8,
    prefix: "嘉",
  }).slots.at(-1),
  { x: -0, z: 0.9, slot: "B-1", code: "嘉10" },
);
assert.equal(meetingLayout("ROUND_TABLE", { seatsA: 24 }).slots.length, 24);
for (const options of [
  { seatsA: 25 },
  { prefix: "\n" },
  { width: NaN },
  { start: 0 },
  { seatsB: 1 },
])
  assert.throws(() => meetingLayout("ROUND_TABLE", options), RangeError);
assert.throws(() => meetingLayout("THEATER", { seatsA: 1 }), RangeError);
const scene = {
  schemaVersion: 2,
  sceneId: "s",
  coordinateSystem: "Y_UP_METERS",
  origin: "NORTHWEST_FLOOR",
  room: { roomId: "f", name: "厅", width: 40, depth: 12, height: 5 },
  entities,
  features: [
    {
      featureId: "z",
      kind: "ZONE",
      name: "区",
      x: 6,
      z: 6,
      width: 10,
      depth: 10,
    },
  ],
  people: ["PRIVATE"],
};
const id = entities[0].anchors[0].seatId;
const doc = meetingDocument(scene, new Map([[id, "available"]]));
assert.equal(doc.seats.length, 47);
assert.equal(doc.entities[1].styleId, "zone");
assert.equal(JSON.stringify(doc).includes("PRIVATE"), false);
assert.deepEqual(doc.seats[0].position, { x: 5, y: 0, z: 3.8 });
assert.equal(doc.seats[0].rotation, -90);
assert.equal(doc.seats[0].styleId, "available");
assert.equal(doc.seats[1].styleId, "locked");
const shapes = projectDocument(doc).floors.get("f");
assert.equal(shapes[4].b.parts.length, 3);
assert.equal(shapes[5].b.parts.length, 2);
assert.equal(createSeatLookup()(shapes[2], { x: 48, y: 0 }).id, id);
entities[0].anchors[0].code = "改号";
assert.equal(meetingDocument(scene).seats[0].id, id);
assert.throws(() => meetingDocument({ ...scene, origin: "CENTER" }));
assert.throws(() =>
  meetingDocument(scene, new Map([["missing", "available"]])),
);
assert.throws(() => meetingDocument(scene, new Map([[id, "unknown"]])));
doc.entities[4].appearance.parts[0].width = 0;
assert.throws(() => createViewer(doc));
entities[0].anchors[1].seatId = id;
assert.throws(() => meetingDocument(scene), /座位身份/);
entities[0].anchors[1].anchorId = entities[0].anchors[0].anchorId;
assert.throws(() => meetingDocument(scene), /锚点/);
