import assert from "node:assert/strict";
import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { syncShowSnapshot } from "../src/repo.ts";
import { getPool } from "../src/db.ts";
import { createApp } from "../src/index.ts";

assert.match(new URL(process.env.DATABASE_URL).pathname, /_(test|fixture)$/);
const db = getPool(),
  app = createApp();
const id = crypto.randomUUID();
const plan = sample();
plan.id=crypto.randomUUID();
const seat = toVenueDocument(plan).seats[0];
const show = {
  id,
  limit: 6,
  tickets: [{ id: "full", priceCents: 100 }],
  linksCents: { [seat.styleId]: { full: null } },
};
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
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await syncShowSnapshot(conn, id, plan.id, plan, toVenueDocument(plan), show, 1);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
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
    "SELECT locked,sold FROM inventory_places WHERE show_id=? AND place_id=?",
    [id, seat.id],
  );
  assert.deepEqual([stock.locked, stock.sold], [0, 1]);
  console.log("50 claims, 49 conflicts, 10 order retries, 1 sale");
  const changed=structuredClone(plan);
  changed.areas[0].blocks=changed.areas[0].blocks.filter(b=>b.id!==seat.entityId);
  /** 校验真实冲突对象，避免把无关的修订冲突当作位置保护成功。 */
  async function rejectSave(next) {
    const response = await app.request("/api/v1/plans/" + plan.id, {
      method: "PUT",
      headers: { Authorization: "Bearer dev-pc", "Content-Type": "application/json" },
      body: JSON.stringify({plan: next, revision: 0, bindings: [{map: next, show}]}),
    });
    assert.equal(response.status, 409);
    const conflict = await response.json();
    assert.equal(conflict.code, "REVISION_CONFLICT");
    assert.equal(conflict.currentRevision, undefined);
    return conflict;
  }
  assert.deepEqual((await rejectSave(changed)).placeIds, [seat.id]);
  const members = toVenueDocument(plan)
    .seats.slice(1, 7)
    .map((s) => s.id);
  /** syncShowSnapshot 已写入完整位置表，直接使用同一份库存。 */
  const items = members.map((placeId) => ({
    placeId,
    ticketId: "full",
    qty: 1,
  }));
  // One completed order has already used one of two tickets. Different seats
  // must still compete for the same last ticket, even with separate lock keys.
  await db.query("UPDATE show_tickets SET quota=2 WHERE show_id=? AND ticket_id='full'", [id]);
  const quotaRace = await Promise.all(items.slice(0, 2).map((item, i) =>
    post("locks", "quota-" + i, {revision: 1, items: [item]})));
  assert.deepEqual(quotaRace.map(r => r.status).sort(), [201, 409]);
  const quotaLock = await quotaRace.find(r => r.status === 201).json();
  const remaining = async () => {
    const res = await app.request("/api/v1/shows/" + id + "/inventory", {
      headers: {Authorization: "Bearer dev-buyer-1"},
    });
    return (await res.json()).ticketRemaining.full;
  };
  assert.equal(await remaining(), 0);
  await db.query("UPDATE locks SET expires_at=UTC_TIMESTAMP(3) WHERE lock_id=?", [quotaLock.lockId]);
  assert.equal(await remaining(), 1);
  console.log("Distinct seats compete for one remaining ticket, expiry restores only the lock");
  /** 配额竞争已结束，后续整桌竞争不受该用例临时设置的余量影响。 */
  await db.query("UPDATE show_tickets SET quota=NULL WHERE show_id=? AND ticket_id='full'", [id]);
  const setMode = (mode) =>
    db.query("UPDATE shows SET sale_groups_json=? WHERE show_id=?", [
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
    "SELECT COUNT(*) AS n FROM inventory_places WHERE show_id=? AND locked=1",
    [id],
  );
  assert.equal(n, claims[0].status === 201 ? 2 : 6);
  console.log("Whole-only validation and mixed claims passed");
  const {block}=await import("@itagan/venue-engine/layout");
  const zone=block("standing","后区",0,500,seat.styleId,{capacity:2});
  plan.areas[0].blocks.push(zone);
  const conn2 = await db.getConnection();
  try {
    await conn2.beginTransaction();
    await syncShowSnapshot(conn2, id, plan.id, plan, toVenueDocument(plan), show, 1);
    await conn2.commit();
  } catch (err) {
    await conn2.rollback();
    throw err;
  } finally {
    conn2.release();
  }
  assert.match((await rejectSave(plan)).message, /临时锁/);
  await db.query("UPDATE inventory_places SET held=2 WHERE show_id=? AND place_id=?", [id, zone.id]);
  const smaller = structuredClone(plan);
  smaller.areas[0].blocks.at(-1).capacity = 1;
  assert.deepEqual((await rejectSave(smaller)).placeIds, [zone.id]);
  await db.query("UPDATE inventory_places SET held=1 WHERE show_id=? AND place_id=?", [id, zone.id]);
  const line={placeId:zone.id,qty:1,ticketId:"full"};
  const last=await Promise.all([1,2].map(n=>post("locks","standing-"+n,{revision:1,items:[line]})));
  assert.deepEqual(last.map(r=>r.status).sort(),[201,409]);
  const lock=(await last.find(r=>r.status===201).json()).lockId;
  await db.query("UPDATE locks SET expires_at=UTC_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE lock_id=?",[lock]);
  assert.equal((await post("locks","after-expiry",{revision:1,items:[line]})).status,201);
  console.log("Sold-seat edit protection, last standing ticket and expiry passed");
} finally {
  await db.query("DELETE FROM idempotency_keys WHERE scope_key LIKE ?", [
    "POST:/shows/" + id + "/%",
  ]);
  await db.query("DELETE FROM shows WHERE show_id=?", [id]);
  await db.query("DELETE FROM workspaces WHERE plan_id=?",[plan.id]);
  await db.end();
}
