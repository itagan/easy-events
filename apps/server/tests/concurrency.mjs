import assert from "node:assert/strict";
import { sample, toVenueDocument } from "@ep/venue-sdk";
import { getPool } from "../src/db.ts";
import { createApp } from "../src/index.ts";

assert.match(new URL(process.env.DATABASE_URL).pathname, /_(test|fixture)$/);
const db = getPool(),
  app = createApp();
const id = crypto.randomUUID();
const plan = sample();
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
  await db.query(
    "INSERT INTO shows (show_id,plan_id,name,revision,map_json,show_json) VALUES (?,?,'模拟抢座',1,?,?)",
    [id, plan.id, JSON.stringify(plan), JSON.stringify(show)],
  );
  await db.query(
    "INSERT INTO inventory_places (show_id,place_id,kind) VALUES (?,?,'seat')",
    [id, seat.id],
  );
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
    "SELECT locked,sold FROM inventory_places WHERE show_id=?",
    [id],
  );
  assert.deepEqual([stock.locked, stock.sold], [0, 1]);
  console.log("50 claims, 49 conflicts, 10 order retries, 1 sale");
} finally {
  await db.query("DELETE FROM idempotency_keys WHERE scope_key LIKE ?", [
    "POST:/shows/" + id + "/%",
  ]);
  await db.query("DELETE FROM shows WHERE show_id=?", [id]);
  await db.end();
}
