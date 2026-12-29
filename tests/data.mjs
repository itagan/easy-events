import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createMockApi } from "../apps/pc/src/data/mock/index.ts";
import {
  plansKey,
  showKey,
  stockKey,
  versionsKey,
} from "../apps/pc/src/data/mock/storage.ts";
import { inventory } from "../apps/pc/src/tickets/sales.ts";

// Mock storage is injected. These tests must never use a developer's browser data.
const values = new Map();
const locks = new Set();
let failKey;
const store = {
  read: (key) => values.get(key) ?? null,
  write(key, value) {
    if (key === failKey) throw Error("simulated quota failure");
    if (value === null) values.delete(key);
    else values.set(key, value);
  },
  async lock(key, fn) {
    assert.ok(!locks.has(key));
    locks.add(key);
    try {
      return await fn();
    } finally {
      locks.delete(key);
    }
  },
  subscribe() {
    return () => {};
  },
};
const api = createMockApi(store);
const [plan] = await api.listPlans();
const draft = await api.getShowWorkspace(plan);
const invalidPlan = structuredClone(plan);
invalidPlan.areas[0].blocks[0].rotation = null;
await assert.rejects(api.savePlan(invalidPlan), /rotation/);
assert.equal(draft.planState.latestVersionNo, 0);
assert.equal(draft.shows.length, 2);
assert.equal(draft.shows[0].persisted, false);
assert.equal(values.size, 0);

// Rollback if show persistence fails during initial v1 auto-publish
failKey = showKey(plan.id);
await assert.rejects(api.saveShows(plan, draft.shows), { code: "SAVE_FAILED" });
assert.equal(values.size, 0);
failKey = undefined;

const first = await api.saveShows(plan, draft.shows);
assert.equal(first.planState.latestVersionNo, 1);
assert.equal(first.shows[0].planVersion, 1);
assert.equal(first.shows[0].persisted, true);

// Pure designer draft save never modifies persisted shows or blocks on show locks
await api.savePlan({ ...plan, name: "纯草稿修改" });
const reloadWs = await api.getShowWorkspace({ ...plan, name: "纯草稿修改" });
assert.equal(reloadWs.shows[0].map.name, plan.name);
assert.equal(reloadWs.shows[0].planVersion, 1);

const binding = first.shows[0];
const session = api.forShow(binding, "BUYER");
const control = api.forShow(binding, "CONTROL");
const key = stockKey(binding.show.id);
const [a, b] = inventory(plan);
values.set(
  key,
  JSON.stringify({ holds: {}, locks: { old: { expires: 1, items: [] } } }),
);
assert.deepEqual(await session.getStock(), {
  holds: {},
  orders: {},
  locks: {},
});
const request = {
  items: [{ placeId: a.id, ticketId: binding.show.tickets[0].id, qty: 1 }],
};
await assert.rejects(
  session.createLock({
    ...request,
    items: [{ ...request.items[0], ticketId: "missing" }],
  }),
  { code: "INVALID_LINE" },
);
await assert.rejects(
  control.changeHolds({ action: "HOLD", placeIds: [a.id, "unknown"] }),
  { code: "INVALID_PLACE" },
);
assert.deepEqual((await session.getStock()).holds, {});
await control.changeHolds({ action: "HOLD", placeIds: [a.id] });
await assert.rejects(session.createLock(request), /占用/);
await control.changeHolds({ action: "RELEASE", placeIds: [a.id] });
await assert.rejects(api.forShow(binding, "PREVIEW").createLock(request), {
  code: "FORBIDDEN",
});
await assert.rejects(
  session.changeHolds({ action: "HOLD", placeIds: [a.id] }),
  { code: "FORBIDDEN" },
);
const lock = await session.createLock(request);
await assert.rejects(control.releaseLock(lock.lockId), { code: "FORBIDDEN" });
assert.ok(lock.stock.locks[lock.lockId]);

// Saving designer draft and publishing v2 succeeds even while lock is active!
const publishedV2 = await api.publishPlanVersion(
  { ...plan, name: "版本二微调" },
  "v2",
);
assert.equal(publishedV2.version.versionNo, 2);
// Applying v2 (unchanged seats) succeeds while active lock is held
const applied = await api.applyVersionToShow(plan.id, binding.show.id, {
  planVersion: 2,
  expectedShowRevision: 1,
});
assert.equal(applied.report.canApply, true);
assert.equal(applied.report.applied, true);

// Rebind session to updated show snapshot
const updatedBinding = applied.show;
const sessionV2 = api.forShow(updatedBinding, "BUYER");
const controlV2 = api.forShow(updatedBinding, "CONTROL");
await session.releaseLock(lock.lockId);

const { lockId } = await sessionV2.createLock(request);
await assert.rejects(
  sessionV2.createOrder({
    lockId,
    extraQty: 0,
    counter: { method: "赠票", discount: 0, override: null },
  }),
  /渠道/,
);
const order = await sessionV2.createOrder({ lockId, extraQty: 0 });
const [orderId] = Object.keys(order.orders);
await assert.rejects(sessionV2.createOrder({ lockId, extraQty: 0 }), /到期/);
const moved = await controlV2.moveSeat({
  orderId,
  fromPlaceId: a.id,
  toPlaceId: b.id,
});
assert.equal(moved.orders[orderId].items[0].id, b.id);
assert.deepEqual(
  (await api.forShow(first.shows[1], "CONTROL").getStock()).orders,
  {},
);
const next = await api.getShowWorkspace(plan);
next.shows[0].show.name = "新版场次名";
await api.saveShows(plan, next.shows);
await assert.rejects(sessionV2.createLock(request), {
  code: "REVISION_CONFLICT",
});
values.set(plansKey, "{broken");
await assert.rejects(api.listPlans(), { code: "INVALID_DATA" });
assert.equal(values.get(plansKey), "{broken");
assert.ok(values.has(versionsKey(plan.id)));
assert.equal(locks.size, 0);

// Keep storage and concrete implementations behind the data boundary.
const src = "apps/pc/src/";
for (const file of readdirSync(src, { recursive: true })) {
  if (!/\.(ts|vue)$/.test(file) || file.startsWith("data/")) continue;
  const text = readFileSync(src + file, "utf8");
  assert.doesNotMatch(
    text,
    /localStorage|sessionStorage|navigator\.locks|ep\.(stock|plans|shows|versions)\.v1/,
    file,
  );
  if (file !== "main.ts") assert.doesNotMatch(text, /data\/mock/, file);
}
console.log(
  "PC decoupled data boundary, draft/version isolation, rollback, holds, lock lifecycle and orders verified",
);
