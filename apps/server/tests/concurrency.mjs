import assert from "node:assert/strict";
import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { getPool } from "../src/db.ts";
import { createApp } from "../src/index.ts";

assert.match(new URL(process.env.DATABASE_URL).pathname, /_(test|fixture)$/);
const db = getPool(),
  app = createApp();
const id = crypto.randomUUID();
const plan = sample();
plan.id = crypto.randomUUID();
const seat = toVenueDocument(plan).seats[0];
const show = {
  id,
  name: "高并发压测场次",
  limit: 6,
  currency: "CNY",
  timeZone: "Asia/Shanghai",
  tickets: [{ id: "full", name: "全价票", quota: null, priceCents: 100 }],
  linksCents: { [seat.styleId]: { full: null } },
};

const adminReq = (method, path, body) =>
  app.request("/api/v1" + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer dev-pc",
      "Idempotency-Key": crypto.randomUUID(),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const post = (path, key, body) =>
  app.request("/api/v1/shows/" + id + "/" + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer dev-buyer-1",
      "Idempotency-Key": key,
    },
    body: JSON.stringify(body),
  });

try {
  // 1. Save draft -> publish v1 -> create show bound to v1
  let draftRes = await adminReq("PUT", `/plans/${plan.id}`, {
    plan,
    draftRevision: 0,
  });
  assert.equal(draftRes.status, 200);
  let draftBody = await draftRes.json();

  const v1Res = await adminReq("POST", `/plans/${plan.id}/versions`, {
    draftRevision: draftBody.draftRevision,
    label: "初始版本",
  });
  assert.equal(v1Res.status, 201);

  const createShowRes = await adminReq("POST", "/shows", {
    planId: plan.id,
    planVersion: 1,
    show,
  });
  assert.equal(createShowRes.status, 201);

  // 2. 50 concurrent lock claims on the same seat -> 1 win, 49 conflicts
  const body = {
    revision: 1,
    items: [{ placeId: seat.id, ticketId: "full", qty: 1 }],
  };
  const results = await Promise.all(
    Array.from({ length: 50 }, (_, i) => post("locks", "seat-" + i, body)),
  );
  const win = results.findIndex((r) => r.status === 201);
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 49);
  const { lockId } = await results[win].json();
  assert.equal(
    (await (await post("locks", "seat-" + win, body)).json()).lockId,
    lockId,
  );
  const orders = await Promise.all(
    Array.from({ length: 10 }, () => post("orders", "same", { lockId })),
  );
  const receipts = await Promise.all(orders.map((r) => r.json()));
  assert.ok(receipts[0].orderId);
  assert.ok(receipts.every((r) => r.orderId === receipts[0].orderId));
  const [[stock]] = await db.query(
    "SELECT locked, sold FROM inventory_places WHERE show_id = ? AND place_id = ?",
    [id, seat.id],
  );
  assert.deepEqual([stock.locked, stock.sold], [0, 1]);
  console.log("50 claims, 49 conflicts, 10 order retries, 1 sale");

  // 3. Removing sold seat: draft save & version publish SUCCEED, only applying version to show rejects with 409 PUBLISH_CONFLICT
  const changed = structuredClone(plan);
  changed.areas[0].blocks = changed.areas[0].blocks.filter(
    (b) => b.id !== seat.entityId,
  );
  draftRes = await adminReq("PUT", `/plans/${plan.id}`, {
    plan: changed,
    draftRevision: draftBody.draftRevision,
  });
  assert.equal(draftRes.status, 200);
  draftBody = await draftRes.json();

  const v2Res = await adminReq("POST", `/plans/${plan.id}/versions`, {
    draftRevision: draftBody.draftRevision,
    label: "删除已售排块",
  });
  assert.equal(v2Res.status, 201);
  const v2 = await v2Res.json();

  const rejectApply = await adminReq("POST", `/shows/${id}/apply-version`, {
    planVersion: v2.versionNo,
    expectedShowRevision: 1,
  });
  assert.equal(rejectApply.status, 409);
  const conflict = await rejectApply.json();
  assert.equal(conflict.code, "PUBLISH_CONFLICT");
  assert.ok(conflict.placeIds.includes(seat.id));

  // 4. Shared ticket quota competition across distinct seats + lock expiry restoration
  const members = toVenueDocument(plan)
    .seats.slice(1, 7)
    .map((s) => s.id);
  const items = members.map((placeId) => ({
    placeId,
    ticketId: "full",
    qty: 1,
  }));
  await db.query(
    "UPDATE show_tickets SET quota = 2 WHERE show_id = ? AND ticket_id = 'full'",
    [id],
  );
  const quotaRace = await Promise.all(
    items.slice(0, 2).map((item, i) =>
      post("locks", "quota-" + i, { revision: 1, items: [item] }),
    ),
  );
  assert.deepEqual(quotaRace.map((r) => r.status).sort(), [201, 409]);
  const quotaLock = await quotaRace.find((r) => r.status === 201).json();
  const remaining = async () => {
    const res = await app.request("/api/v1/shows/" + id + "/inventory", {
      headers: { Authorization: "Bearer dev-buyer-1" },
    });
    return (await res.json()).ticketRemaining.full;
  };
  assert.equal(await remaining(), 0);
  await db.query(
    "UPDATE locks SET expires_at = UTC_TIMESTAMP(3) WHERE lock_id = ?",
    [quotaLock.lockId],
  );
  assert.equal(await remaining(), 1);
  console.log("Distinct seats compete for one remaining ticket, expiry restores only the lock");

  await db.query(
    "UPDATE show_tickets SET quota = NULL WHERE show_id = ? AND ticket_id = 'full'",
    [id],
  );
  const setMode = (mode) =>
    db.query("UPDATE shows SET sale_groups_json = ? WHERE show_id = ?", [
      JSON.stringify([{ name: "六人桌", mode, members }]),
      id,
    ]);
  await setMode("whole");
  assert.equal(
    (await post("locks", "partial", { revision: 1, items: items.slice(0, 2) }))
      .status,
    422,
  );
  await setMode("mixed");
  const claims = await Promise.all(
    [2, 6].map((n) =>
      post("locks", "group-" + n, { revision: 1, items: items.slice(0, n) }),
    ),
  );
  assert.deepEqual(claims.map((r) => r.status).sort(), [201, 409]);
  const [[{ n }]] = await db.query(
    "SELECT COUNT(*) AS n FROM inventory_places WHERE show_id = ? AND locked = 1",
    [id],
  );
  assert.equal(n, claims[0].status === 201 ? 2 : 6);
  console.log("Whole-only validation and mixed claims passed");

  // 5. Adding a standing zone while buyers hold active locks on UNCHANGED seats SUCCEEDS cleanly!
  const { block } = await import("@itagan/venue-engine/layout");
  const zone = block("standing", "后区", 0, 500, seat.styleId, { capacity: 2 });
  const withStanding = structuredClone(plan);
  withStanding.areas[0].blocks.push(zone);

  draftRes = await adminReq("PUT", `/plans/${plan.id}`, {
    plan: withStanding,
    draftRevision: draftBody.draftRevision,
  });
  draftBody = await draftRes.json();
  const v3 = await (
    await adminReq("POST", `/plans/${plan.id}/versions`, {
      draftRevision: draftBody.draftRevision,
    })
  ).json();
  const applyV3 = await adminReq("POST", `/shows/${id}/apply-version`, {
    planVersion: v3.versionNo,
    expectedShowRevision: 1,
  });
  assert.equal(applyV3.status, 200);
  const appliedV3 = await applyV3.json();
  assert.equal(appliedV3.applied, true);
  assert.equal(appliedV3.showRevision, 2);

  // 6. Shrinking occupied standing zone below held count rejects with 409 PUBLISH_CONFLICT
  await db.query(
    "UPDATE inventory_places SET held = 2 WHERE show_id = ? AND place_id = ?",
    [id, zone.id],
  );
  const smaller = structuredClone(withStanding);
  smaller.areas[0].blocks.at(-1).capacity = 1;
  draftRes = await adminReq("PUT", `/plans/${plan.id}`, {
    plan: smaller,
    draftRevision: draftBody.draftRevision,
  });
  draftBody = await draftRes.json();
  const v4 = await (
    await adminReq("POST", `/plans/${plan.id}/versions`, {
      draftRevision: draftBody.draftRevision,
    })
  ).json();
  const rejectShrink = await adminReq("POST", `/shows/${id}/apply-version`, {
    planVersion: v4.versionNo,
    expectedShowRevision: 2,
  });
  assert.equal(rejectShrink.status, 409);
  assert.deepEqual((await rejectShrink.json()).placeIds, [zone.id]);

  await db.query(
    "UPDATE inventory_places SET held = 1 WHERE show_id = ? AND place_id = ?",
    [id, zone.id],
  );
  const line = { placeId: zone.id, qty: 1, ticketId: "full" };
  const last = await Promise.all(
    [1, 2].map((num) =>
      post("locks", "standing-" + num, { revision: 2, items: [line] }),
    ),
  );
  assert.deepEqual(last.map((r) => r.status).sort(), [201, 409]);
  const lock = (await last.find((r) => r.status === 201).json()).lockId;
  await db.query(
    "UPDATE locks SET expires_at = UTC_TIMESTAMP(3) - INTERVAL 1 SECOND WHERE lock_id = ?",
    [lock],
  );
  assert.equal(
    (await post("locks", "after-expiry", { revision: 2, items: [line] })).status,
    201,
  );
  console.log("Sold-seat edit protection, non-disruptive publish, last standing ticket and expiry passed");
} finally {
  await db.query("DELETE FROM idempotency_keys WHERE scope_key LIKE ?", [
    "POST:/shows/" + id + "/%",
  ]);
  await db.query("DELETE FROM shows WHERE show_id = ?", [id]);
  await db.query("DELETE FROM venue_plans WHERE plan_id = ?", [plan.id]);
  await db.end();
}
