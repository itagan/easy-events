import assert from "node:assert/strict";
import { once } from "node:events";
import { serve } from "@hono/node-server";
import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { block } from "@itagan/venue-engine/layout";
import { toShow } from "../../pc/src/data/http/mapping.ts";
import { createHttpBuyerApi } from "../../h5/src/data/http.ts";
import { buildPlaceIndex } from "../../h5/src/domain/places.ts";
import { quoteGroup } from "../../h5/src/domain/cart.ts";
import { createApp } from "../src/index.ts";
import { getPool } from "../src/db.ts";

assert.match(new URL(process.env.DATABASE_URL).pathname, /_(test|fixture)$/);
const db = getPool();
const plan = sample();
plan.id = crypto.randomUUID();
plan.areas = plan.areas.slice(0, 1);
plan.areas[0].blocks = [block("table", "桌一", 0, 0, "0", { cols: 6 })];
const members = toVenueDocument(plan).seats.map((s) => s.id);
const id = crypto.randomUUID();
const show = toShow(
  {
    id,
    name: "模拟场次",
    limit: 6,
    tickets: [{ id: "full", price: 10.01, name: "全价", quota: 6 }],
    links: { 0: { full: null } },
    saleGroups: [{ name: "桌一", mode: "whole", members }],
  },
  { zone: "Asia/Shanghai" },
);
const server = serve({
  fetch: createApp().fetch,
  hostname: "127.0.0.1",
  port: 0,
});
await once(server, "listening");
const baseUrl = "http://127.0.0.1:" + server.address().port + "/api/v1";
try {
  const res = await fetch(baseUrl + "/plans/" + plan.id, {
    method: "PUT",
    headers: {
      Authorization: "Bearer dev-pc",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      plan,
      revision: 0,
      bindings: [{ map: plan, show }],
    }),
  });
  assert.equal(res.status, 200);
  const buyer = createHttpBuyerApi({
    baseUrl,
    getToken: () => "dev-buyer-1",
    maxRetries: 0,
  });
  const cat = await buyer.getCatalog(id);
  assert.deepEqual(cat.show.saleGroups, show.saleGroups);
  const invalid = structuredClone(plan);
  invalid.areas[0].blocks[0].rotation = null;
  for (const [root, map] of [[invalid, plan], [plan, invalid]]) {
    const rejected = await fetch(baseUrl + "/plans/" + plan.id, {
      method: "PUT",
      headers: { Authorization: "Bearer dev-pc", "Content-Type": "application/json" },
      body: JSON.stringify({plan: root, revision: 1, bindings: [{ map, show }]}),
    });
    assert.equal(rejected.status, 422);
    assert.match((await rejected.json()).message, /rotation/);
  }
  assert.deepEqual(await buyer.getCatalog(id), cat);
  const inv = await buyer.getInventory(id);
  const quote = quoteGroup(
    members,
    [],
    buildPlaceIndex(cat.document),
    cat.show,
    new Map(inv.places.map((p) => [p.placeId, p])),
  );
  assert.equal(quote.price, 6006);
  const lock = await buyer.createLock(id, {
    items: quote.items,
    revision: cat.revision,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(lock.subtotalCents, 6006);
  const locked = await buyer.getInventory(id);
  const control = async () => {
    const r = await fetch(baseUrl + "/shows/" + id + "/control", {
      headers: { Authorization: "Bearer dev-pc" },
    });
    assert.equal(r.status, 200);
    return (await r.json()).inventory.ticketRemaining.full;
  };
  assert.equal(await control(), 0);
  assert.equal(locked.ticketRemaining.full, 0);
  assert.equal(locked.places.filter((p) => p.status === "LOCKED").length, 6);
  await buyer.releaseLock(id, lock.lockId);
  const released = await buyer.getInventory(id);
  assert.equal(released.ticketRemaining.full, 6);
  assert.equal(await control(), 6);
  assert.equal(
    released.places.filter((p) => p.status === "AVAILABLE").length,
    6,
  );
  console.log(
    "PC → HTTP → H5: six seats, 6006 cents, lock and release verified",
  );
} finally {
  server.close();
  await db.query("DELETE FROM idempotency_keys WHERE scope_key LIKE ?", [
    "POST:/shows/" + id + "/%",
  ]);
  await db.query("DELETE FROM shows WHERE show_id=?", [id]);
  await db.query("DELETE FROM workspaces WHERE plan_id=?", [plan.id]);
  await db.end();
}
