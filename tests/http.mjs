import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { sample } from "@ep/scenarios/fixtures";
import { createDataApi } from "../apps/pc/src/data/config.ts";
import { createHttpApi } from "../apps/pc/src/data/http/index.ts";
import { createEndpoints } from "../apps/pc/src/data/http/client.ts";
import { usage } from "../apps/pc/src/tickets/stock.ts";

const flow = JSON.parse(readFileSync("docs/api/flow.json", "utf8"));
const plan = { ...sample(), id: "p1" };
const show = {
  id: "s1",
  name: "晚场",
  limit: null,
  currency: "CNY",
  timeZone: "Asia/Shanghai",
  startsAt: flow.Lock.serverTime,
  tickets: [{ id: "adult", name: "成人", quota: 5, priceCents: 8800 }],
  linksCents: { vip: { adult: null } },
};
const planDraft = {
  plan,
  draftRevision: 3,
  latestVersionNo: 1,
  versions: [
    {
      planId: "p1",
      versionNo: 1,
      seatCount: 482,
      standingCapacity: 0,
      disabledCount: 0,
      createdAt: flow.Lock.serverTime,
    },
  ],
};
const showDetail = {
  showId: "s1",
  planId: "p1",
  planVersion: 1,
  status: "ON_SALE",
  showRevision: 7,
  map: plan,
  show,
};
const page = (items = [], nextCursor = null) => ({ items, nextCursor });
const inventory = {
  revision: 7,
  stockVersion: 30,
  serverTime: flow.Lock.serverTime,
  places: [{ placeId: "b1/0-0", held: 0, locked: 0, sold: 0, remaining: 1 }],
  ticketRemaining: { adult: 5 },
};
const control = { inventory, holds: [], expiresAtBySeat: {} };
const requests = [],
  queue = [];
function reply(data, status = 200) {
  queue.push({ status, data });
}
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const { status, data } = queue.shift() ?? {
    status: 400,
    data: { message: "unexpected", code: "unexpected" },
  };
  requests.push({
    path: req.method + " " + req.url,
    body: body && JSON.parse(body),
    auth: req.headers.authorization,
    key: req.headers["idempotency-key"],
  });
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const opts = {
    baseUrl: "http://127.0.0.1:" + server.address().port + "/api/v1/",
    token: () => "fixture",
  };
  const api = createHttpApi(opts),
    client = createEndpoints(opts);
  assert.equal(createDataApi({}).mode, "mock");
  assert.equal(createDataApi({ VITE_DATA_SOURCE: "http" }).mode, "http");
  assert.throws(() => createDataApi({ VITE_DATA_SOURCE: "other" }));
  await assert.rejects(
    createHttpApi({ ...opts, token: () => "" }).listPlans(),
    { code: "UNAUTHORIZED" },
  );

  // 1. Designer listPlans loads ONLY plan drafts (zero show/ticket N+1)
  reply(page([{ id: "p1" }], "x+y"));
  reply(page());
  reply(planDraft);
  const [p] = await api.listPlans();
  assert.match(requests[1].path, /cursor=x%2By/);
  assert.equal(requests[2].path, "GET /api/v1/plans/p1");

  // 2. Show workspace loads plan state + show details separately
  reply(planDraft);
  reply(page([{ id: "s1", name: "晚场", timeZone: "Asia/Shanghai", revision: 7 }]));
  reply(showDetail);
  const workspace = await api.getShowWorkspace(p);
  const b = workspace.shows[0];
  assert.equal(b.planVersion, 1);
  assert.equal(b.showRevision, 7);
  assert.equal(b.show.tickets[0].price, 88);

  const preview = api.forShow(b, "PREVIEW");
  await preview.getStock();
  await assert.rejects(preview.createLock(flow.CreateLock), {
    code: "FORBIDDEN",
  });

  reply({ show, map: p, revision: 7, planVersion: 1 });
  await client.show("s1").getCatalog();

  // 3. Buyer lock -> order -> move -> refund
  const buyer = api.forShow(b, "BUYER");
  reply(inventory);
  reply(page());
  await buyer.getStock();
  assert.match(requests.at(-1).path, /scope=MINE/);
  reply({}, 503);
  reply(flow.Lock, 201);
  const { stock, lockId } = await buyer.createLock({
    items: flow.CreateLock.items,
  });
  assert.deepEqual(requests.at(-2), requests.at(-1));
  assert.deepEqual(requests.at(-1).body, flow.CreateLock);
  assert.equal(usage(stock).seats.get("b1/0-0"), 1);
  assert.equal(usage(stock, lockId).seats.size, 0);
  assert.ok(Math.abs(stock.locks.lk1.expires - Date.now() - 900000) < 1000);

  const occupied = {
    ...inventory,
    stockVersion: 31,
    places: [{ ...inventory.places[0], locked: 1, remaining: 0 }],
    ticketRemaining: { adult: 4 },
  };
  reply(occupied);
  reply(page());
  reply(flow.Lock);
  assert.equal(usage(await buyer.getStock()).tickets.get("adult"), 1);
  await assert.rejects(
    buyer.createOrder({ ...flow.CreateOrder, counter: {} }),
    { code: "FORBIDDEN" },
  );
  reply(flow.Order, 201);
  const sold = await buyer.createOrder(flow.CreateOrder);
  assert.deepEqual(requests.at(-1).body, flow.CreateOrder);
  assert.equal(usage(sold).seats.get("b1/0-0"), 1);
  await assert.rejects(buyer.createOrder(flow.CreateOrder), {
    code: "LOCK_EXPIRED",
  });

  reply(flow.Order);
  reply({
    ...flow.Order,
    version: 2,
    stockVersion: 33,
    items: [{ ...flow.Order.items[0], placeId: flow.Move.toPlaceId }],
  });
  const moved = await buyer.moveSeat({ ...flow.Move, orderId: "ord1" });
  assert.deepEqual(requests.at(-1).body, flow.Move);
  assert.equal(usage(moved).seats.has(flow.Move.fromPlaceId), false);

  // Refund releases seat locally
  reply({ ...flow.Order, version: 2 });
  reply({
    ...flow.Order,
    version: 3,
    stockVersion: 34,
    status: "REFUNDED",
    items: [{ ...flow.Order.items[0], placeId: flow.Move.toPlaceId }],
  });
  const afterRefund = await buyer.refundOrder("ord1", "行程变更");
  assert.equal(afterRefund.orders.ord1, undefined);

  reply(inventory);
  reply(page());
  await assert.rejects(buyer.getStock(), { code: "STALE_STOCK" });

  // 4. Counter & Control
  const counter = api.forShow(b, "COUNTER");
  reply(flow.Lock, 201);
  await counter.createLock(flow.CreateLock);
  assert.equal(requests.at(-1).body.channel, "COUNTER");
  reply(undefined, 204);
  await counter.releaseLock("lk1");
  assert.equal(requests.at(-1).path, "DELETE /api/v1/shows/s1/locks/lk1");
  reply(flow.Lock, 201);
  await counter.createLock(flow.CreateLock);
  reply(occupied);
  reply(page());
  reply({ ...flow.Error, code: "LOCK_EXPIRED" }, 410);
  assert.deepEqual((await counter.getStock()).locks, {});

  const staff = api.forShow(b, "CONTROL");
  reply(control);
  reply(page());
  await staff.getStock();
  assert.match(requests.at(-1).path, /scope=ALL/);
  reply({
    ...control,
    holds: [{ placeId: "a", reason: "test", at: flow.Lock.serverTime }],
  });
  assert.equal(
    (await staff.changeHolds(flow.HoldChange)).holds.a.reason,
    "test",
  );

  // 5. Pure designer draft save sends ONLY { plan, draftRevision } (zero bindings!)
  reply({ ...planDraft, draftRevision: 4 });
  await api.savePlan(p);
  assert.deepEqual(requests.at(-1).body, {
    plan: JSON.parse(JSON.stringify(p)),
    draftRevision: 3,
  });

  // 6. Publish plan version & apply to show
  reply(flow.PlanVersionSummary, 201);
  const published = await api.publishPlanVersion(p, "修复二楼挑台损坏座");
  assert.equal(published.version.versionNo, 2);

  reply(flow.ApplyVersionResult);
  reply({ ...showDetail, planVersion: 2, showRevision: 8 });
  const applied = await api.applyVersionToShow("p1", "s1", {
    planVersion: 2,
    expectedShowRevision: 7,
  });
  assert.equal(applied.report.applied, true);
  assert.equal(applied.show.planVersion, 2);
  assert.equal(applied.show.showRevision, 8);

  // 7. Update show pricing independently of plan draft
  applied.show.show.tickets[0].price = 12.34;
  reply({
    ...showDetail,
    planVersion: 2,
    showRevision: 9,
    show: {
      ...show,
      tickets: [{ ...show.tickets[0], priceCents: 1234 }],
    },
  });
  const savedWs = await api.saveShows(p, [applied.show]);
  assert.equal(requests.at(-1).path, "PUT /api/v1/shows/s1");
  assert.equal(requests.at(-1).body.showRevision, 8);
  assert.equal(requests.at(-1).body.show.tickets[0].priceCents, 1234);
  assert.equal(savedWs.shows[0].showRevision, 9);

  // 8. Draft revision conflict handling
  reply({ ...flow.Error, code: "REVISION_CONFLICT" }, 409);
  await assert.rejects(api.savePlan(p), {
    code: "REVISION_CONFLICT",
    status: 409,
  });

  // 9. Blank initial draft creation sends draftRevision: 0
  reply(page());
  const [blank] = await api.listPlans();
  assert.equal(blank.areas[0].blocks.length, 0);
  reply({ plan: blank, draftRevision: 1, latestVersionNo: 0, versions: [] });
  await api.savePlan(blank);
  assert.equal(requests.at(-1).body.draftRevision, 0);

  reply({});
  await assert.rejects(api.listPlans(), { code: "INVALID_RESPONSE" });
  reply(page([], "x"));
  reply(page([], "x"));
  await assert.rejects(api.listPlans(), { code: "INVALID_RESPONSE" });
  for (const r of requests) {
    assert.equal(r.auth, "Bearer fixture");
    if (!r.path.startsWith("GET")) assert.match(r.key, /^[a-f0-9-]{36}$/);
  }
  assert.equal(queue.length, 0);
  console.log("Decoupled HTTP adapter integration passed");
} finally {
  server.close();
  server.closeAllConnections();
}
