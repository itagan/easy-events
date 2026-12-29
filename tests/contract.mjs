import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { sample } from "@ep/scenarios/fixtures";
import { inventory, newShow } from "../apps/pc/src/tickets/sales.ts";
import {
  toPlanDraftRequest,
  toCreateShowRequest,
  toUpdateShowRequest,
  fromShow,
  lockRequest,
  orderRequest,
} from "../docs/api/mapping.ts";
const spec = parse(readFileSync("docs/api/openapi.yaml", "utf8"));
const ajv = new Ajv({ strict: true, allErrors: true });
addFormats(ajv);
const schemas = spec.components.schemas;
const validators = new Map();
for (const name of Object.keys(schemas)) {
  const schema = JSON.parse(
    JSON.stringify({
      $defs: schemas,
      $ref: "#/components/schemas/" + name,
    }).replaceAll("#/components/schemas/", "#/$defs/"),
  );
  validators.set(name, ajv.compile(schema));
}
function check(name, data, expected = true) {
  const validate = validators.get(name);
  assert.equal(
    validate(data),
    expected,
    name + " " + ajv.errorsText(validate.errors),
  );
}
const flow = JSON.parse(readFileSync("docs/api/flow.json", "utf8"));
const guide = readFileSync("docs/api/README.md", "utf8");
function checkReferences(node) {
  if (!node || typeof node !== "object") return;
  if (node.$ref) {
    assert.ok(node.$ref.startsWith("#/components/"));
    assert.ok(
      node.$ref
        .split("/")
        .slice(1)
        .reduce((parent, key) => parent?.[key], spec),
      node.$ref,
    );
  }
  if (node.example && node.schema?.$ref) {
    const name = node.schema.$ref.split("/").at(-1);
    assert.deepEqual(node.example, flow[name], name + " example drift");
  }
  for (const value of Object.values(node)) checkReferences(value);
}
checkReferences(spec);
const operations = new Set();
for (const [path, methods] of Object.entries(spec.paths))
  for (const [verb, op] of Object.entries(methods)) {
    assert.ok(!operations.has(op.operationId));
    operations.add(op.operationId);
    const shortPath = path
      .replace("/plans/{planId}", "P")
      .replace("/shows/{showId}", "S");
    assert.ok(
      guide.includes(
        "|" + verb.toUpperCase() + " " + shortPath + "|" + op.operationId + "|",
      ),
      "Missing endpoint in guide: " + path,
    );
    const params = op.parameters.map((p) =>
      p.$ref ? spec.components.parameters[p.$ref.split("/").pop()] : p,
    );
    assert.deepEqual(
      params.filter((p) => p.in === "path").map((p) => p.name),
      [...path.matchAll(/{(\w+)}/g)].map((m) => m[1]),
    );
    if (verb !== "get")
      assert.ok(params.some((p) => p.name === "Idempotency-Key" && p.required));
  }
for (const [name, data] of Object.entries(flow)) check(name, data);
const plan = sample(),
  show = newShow(plan, 0);
const clock = {
  zone: "Asia/Shanghai",
  encode: (t) => t + ":00+08:00",
  decode: (t) => t.slice(0, 16),
};
show.startsAt = "2027-05-02T19:30";
show.office = {
  discount: true,
  override: false,
  instructions: "检票",
  start: "2027-05-02T18:00",
  end: "",
};
show.extra = { name: "节目单", price: 1.99 };
show.sceneMode = "cinema";
show.formatTag = "IMAX 3D";
show.durationMinutes = 138;
show.requireRealName = true;
show.tickets[0].minPerOrder = 2;
show.tickets[0].saleStartAt = "2027-04-20T10:00";
show.tickets[0].saleEndAt = "2027-05-02T19:00";
show.links["2"][show.tickets[1].id] = 0;
show.links["2"][show.tickets[0].id] = 399.5;
const draftReq = JSON.parse(JSON.stringify(toPlanDraftRequest(plan, 0)));
check("SavePlanDraft", draftReq);
const createShowReq = JSON.parse(
  JSON.stringify(
    toCreateShowRequest(plan.id, 1, show, clock, {
      status: "ON_SALE",
      holdTags: ["media"],
    }),
  ),
);
check("CreateShow", createShowReq);
const updateShowReq = JSON.parse(
  JSON.stringify(toUpdateShowRequest(show, 7, clock, "ON_SALE")),
);
check("UpdateShow", updateShowReq);
assert.deepEqual(fromShow(createShowReq.show, clock), show);
assert.equal(
  createShowReq.show.linksCents["2"][show.tickets[0].id],
  39950,
);
assert.equal(createShowReq.show.extra.priceCents, 199);
const request = lockRequest(
  [{ place: inventory(plan)[0], ticket: show.tickets[0].id, qty: 1 }],
  7,
);
check("CreateLock", request);
check("CreateLock", { ...request, items: [] }, false);
check("CreateLock", { ...request, totalCents: 0 }, false);
check(
  "HoldChange",
  { action: "HOLD", revision: 7, placeIds: ["x", "x"] },
  false,
);
check(
  "CreateOrder",
  orderRequest("lk1", 0, { method: "现金", discount: 10, override: 0 }),
);
check("CreateOrder", orderRequest("lk1", 100), false);
check(
  "Show",
  { ...createShowReq.show, startsAt: show.startsAt },
  false,
);
assert.throws(() =>
  orderRequest("lk1", 0, { method: "现金", discount: 0, override: 1.001 }),
);
console.log(
  operations.size +
    " operations, " +
    validators.size +
    " schemas, example flow and domain mappings verified",
);

const { createVenueTemplate, venueTemplates } = await import("@ep/scenarios/templates");
for (const name of venueTemplates) check("Plan", createVenueTemplate(name));
const { block } = await import("@itagan/venue-engine/layout");
check("Block", block("boundary", "内场", 0, 0, "b"));
check(
  "Block",
  block("rows", "看台", 0, 0, "b", { rows: 2, rowOffsets: [0, 2] }),
);
check("Block", block("rows", "看台", 0, 0, "b", { rowOffsets: [-1] }), false);

const { splitRows, fillBoundary } = await import("@itagan/venue-engine/core");
for (const part of splitRows(
  block("rows", "A", 12, 15, "1", {
    layout: "fan",
    rows: 5,
    cols: 10,
    aisles: "3,6",
    overrides: { "2-3": { offset: { x: 2, y: -1 } } },
  }),
  4,
))
  check("Block", part);
check(
  "Block",
  fillBoundary(block("boundary", "区", 0, 0, "1"), [], 19, 22).grid,
);
check("Override", { offset: { x: "1", y: 0 } }, false);
check("Override", { disabled: true, tags: ["media", "obstructed"] });
check("Override", { tags: ["dup", "dup"] }, false);
check("Plan", { ...plan, disabledSeatColor: "#cbd5e1" });
check("Plan", { ...plan, disabledSeatColor: "red" }, false);
check(
  "Block",
  block("rows", "曲线", 0, 0, "b", {
    rows: 1,
    cols: 3,
    path: [
      { x: -19, y: 0 },
      { x: 19, y: 0 },
    ],
  }),
);
check("Block", block("rows", "联动", 0, 0, "b", { boundaryId: "north" }));
check(
  "Block",
  block("rows", "错误", 0, 0, "b", { path: [{ x: 0, y: 0 }] }),
  false,
);
for (const numbering of ["center-parity", "split-center", "serial"])
  check(
    "Block",
    block("rows", "保留缺口", 0, 0, "1", {
      numbering,
      first: 4,
      reverse: true,
      aisles: "2",
      overrides: { "0-1": { removed: true } },
    }),
  );

const withIds = block("rows", "历史排块", 0, 0, "1", {
  seatNamespace: "new-slots",
  seatIds: { "0-0": "original/0-2" },
});
check("Block", withIds);
check("Block", { ...withIds, seatIds: { "0-0": "" } }, false);
check("Block", { ...withIds, seatNamespace: "" }, false);

const orderWithAttendees = orderRequest("lk-real", 0, undefined, [
  { name: "张*明", idNo: "3101**********1234" },
]);
check("CreateOrder", orderWithAttendees);
check(
  "CreateOrder",
  { ...orderWithAttendees, attendees: [{ name: "", idNo: "12" }] },
  false,
);
