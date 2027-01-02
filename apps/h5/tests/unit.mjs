import { mergeInventory, normalizeCatalog, normalizeInventory } from "../src/data/normalize.ts";
import assert from "node:assert/strict";
import { buildPlaceIndex, listZoneSummaries } from "../src/domain/places.ts";
import { formatCents, priceOptions, resolvePreventSinglesMode } from "../src/domain/pricing.ts";
import {
  findCartOrphanSeat,
  getOrphanSeatNotice,
  quoteGroup,
  findBestContiguousSeats,
  reconcileCartWithInventory,
  validateAddOrUpdate,
  validateCheckoutPairing,
} from "../src/domain/cart.ts";
import { createMockBuyerApi } from "../src/data/mock.ts";
import { BuyerApiError } from "../src/data/buyer-api.ts";
import { createHttpBuyerApi } from "../src/data/http.ts";
import { decodeH5BundleParam, findStandingOverlaps } from "../src/data/bundle.ts";
import { formatPlaceStatus } from "../src/utils/format.ts";
import { block } from "@itagan/venue-engine/layout";
import { diffSeatStates } from "@itagan/venue-engine/scene";
import { buildCustomCatalogFromPlan } from "../src/fixtures/demos.ts";
import pcDesignedRaw from "../src/fixtures/pc-designed.json" with { type: "json" };

async function run() {
  let fakeNow = 1_700_000_000_000;
  const api = createMockBuyerApi({
    lockTtlMs: 60_000,
    now: () => fakeNow,
  });

  // 1. Catalog & Pricing rules (inherited null, free 0, unlinked)
  const catA = await api.getCatalog("demo-a");
  const invA = await api.getInventory("demo-a");
  assert.equal(catA.revision, invA.revision);

  const vipOpts = priceOptions(catA.show, "0");
  assert.equal(vipOpts.length, 1);
  assert.equal(vipOpts[0].unitCents, 88000);

  const stdOpts = priceOptions(catA.show, "1");
  assert.equal(stdOpts.length, 2);
  assert.equal(stdOpts.find((o) => o.id === "adult")?.unitCents, 58000); // null inherited
  assert.equal(stdOpts.find((o) => o.id === "student")?.unitCents, 38000); // null inherited

  const ecoOpts = priceOptions(catA.show, "2");
  assert.equal(ecoOpts.find((o) => o.id === "welfare")?.unitCents, 0); // free
  assert.equal(formatCents(126000), "¥1,260");

  // 2. Place index & Stadium zone summaries & Contiguous recommendation
  const catB = await api.getCatalog("demo-b");
  const invB = await api.getInventory("demo-b");
  const placesB = buildPlaceIndex(catB.document);
  const zonesB = listZoneSummaries(catB.document, placesB);
  assert.ok(zonesB.some((z) => z.kind === "standing" && z.entityId === "pit-stand"));
  assert.ok(zonesB.some((z) => z.kind === "stand" && z.entityId === "stand-105"));
  assert.ok(catB.document.seats.length > 1500);

  const invMapB = new Map(invB.places.map((p) => [p.placeId, p]));
  const rec2 = findBestContiguousSeats(2, placesB, catB.show, invMapB, {
    entityId: "stand-105",
  });
  assert.equal(rec2.length, 2);
  assert.equal(rec2[0].rowLabel, rec2[1].rowLabel);
  assert.equal((rec2[1].columnIndex ?? 0) - (rec2[0].columnIndex ?? 0), 1);
  assert.equal(rec2[1].aisleBefore, false);

  // 3. Accessible pairing, limits & conflict reconciliation
  const placesA = buildPlaceIndex(catA.document);
  const invMapA = new Map(invA.places.map((p) => [p.placeId, p]));
  const wheelchairPlace = Array.from(placesA.byId.values()).find((p) => p.accessible);
  const companionPlace = Array.from(placesA.byId.values()).find((p) => p.companion);
  assert.ok(wheelchairPlace && companionPlace);

  // Companion without wheelchair is blocked
  const noPair = validateAddOrUpdate(
    [],
    companionPlace,
    "adult",
    1,
    placesA,
    catA.show,
    invMapA,
  );
  assert.equal(noPair.ok, false);

  // Wheelchair + companion succeeds
  const withWheelchair = [
    { placeId: wheelchairPlace.placeId, kind: "seat", ticketId: "adult", qty: 1 },
  ];
  const pairOk = validateAddOrUpdate(
    withWheelchair,
    companionPlace,
    "adult",
    1,
    placesA,
    catA.show,
    invMapA,
  );
  assert.equal(pairOk.ok, true);

  // Removing wheelchair while companion remains fails checkout pairing
  const brokenPairing = validateCheckoutPairing(
    [{ placeId: companionPlace.placeId, kind: "seat", ticketId: "adult", qty: 1 }],
    placesA,
  );
  assert.ok(brokenPairing);

  // Per-ticket limit (student max 2)
  const stdSeats = Array.from(placesA.byId.values()).filter(
    (p) => p.kind === "seat" && p.styleId === "1" && invMapA.get(p.placeId)?.status === "AVAILABLE",
  );
  const members=stdSeats.slice(0,2).map(s=>s.placeId);
  const grouped={...catA.show,saleGroups:[{name:"双人包厢",mode:"whole",members}]};
  const quote=quoteGroup(members,[],placesA,grouped,invMapA);
  assert.equal(quote.items.length,2);
  assert.equal(quote.price,2*priceOptions(grouped,"1")[0].unitCents);
  assert.match(validateCheckoutPairing(quote.items.slice(1),placesA,grouped,invMapA),/整组/);
  const unavailable=new Map(invMapA);
  unavailable.set(members[0],{status:"SOLD"});
  assert.ok(quoteGroup(members,[],placesA,grouped,unavailable).error);
  const capped={...grouped,tickets:grouped.tickets.map(t=>({...t,quota:1}))};
  const splitQuote=quoteGroup(members,[],placesA,capped,invMapA);
  assert.equal(new Set(splitQuote.items.map(i=>i.ticketId)).size,2);
  assert.ok(quoteGroup(members,[],placesA,{...capped,tickets:capped.tickets.slice(0,1)},invMapA).error);
  const studentCart = [
    { placeId: stdSeats[0].placeId, kind: "seat", ticketId: "student", qty: 1 },
    { placeId: stdSeats[1].placeId, kind: "seat", ticketId: "student", qty: 1 },
  ];
  const overStudent = validateAddOrUpdate(
    studentCart,
    stdSeats[2],
    "student",
    1,
    placesA,
    catA.show,
    invMapA,
  );
  assert.equal(overStudent.ok, false);

  // A ticket change replaces a seat, including at the total order limit.
  const atLimit = { ...catA.show, limit: 2 };
  assert.ok(validateAddOrUpdate(studentCart, stdSeats[0], "adult", 1, placesA, atLimit, invMapA).ok);
  const delta = normalizeInventory({
    revision: 1, stockVersion: 2, ticketRemaining: {student: 0, adult: null},
    places: [{placeId: "other", status:"SOLD"}],
  }, "demo-a");
  const merged = mergeInventory(invMapA, {...delta, incremental:true});
  assert.equal(merged.get(stdSeats[0].placeId).ticketRemaining.student, 0);
  assert.ok(!Object.hasOwn(merged.get(stdSeats[0].placeId).ticketRemaining,"adult"));
  assert.equal(invMapA.get(stdSeats[0].placeId).ticketRemaining, undefined);
  const stale = reconcileCartWithInventory(studentCart,placesA,atLimit,merged);
  assert.ok(stale.every(item => item.conflictReason.includes("票种余量")));
  const reduced = mergeInventory(merged, {...delta, places: [], incremental:true, ticketRemaining: { student:1 }});
  assert.deepEqual(reconcileCartWithInventory(studentCart,placesA,atLimit,reduced).map(i=>!!i.conflictReason),[false,true]);
  assert.equal(validateAddOrUpdate([],stdSeats[1],"student",1,placesA,atLimit,merged).ok,false);
  assert.ok(validateAddOrUpdate([],stdSeats[1],"adult",1,placesA,atLimit,merged).ok);

  // Conflict reconciliation preserves cart & marks conflictReason
  api.simulateClaimSeats("demo-a", [stdSeats[0].placeId]);
  const invA2 = await api.getInventory("demo-a");
  const invMapA2 = new Map(invA2.places.map((p) => [p.placeId, p]));
  const reconciled = reconcileCartWithInventory(studentCart, placesA, catA.show, invMapA2);
  assert.ok(reconciled[0].conflictReason);
  assert.equal(reconciled[1].conflictReason, undefined);

  // 4. Lock, Idempotency, Expiry (410), and Order (201)
  const targetSeat = stdSeats[3].placeId;
  const lock1 = await api.createLock("demo-a", {
    revision: catA.revision,
    items: [{ placeId: targetSeat, ticketId: "adult", qty: 1 }],
    idempotencyKey: "k-lock-1",
  });
  // Idempotent replay
  const lock1Replay = await api.createLock("demo-a", {
    revision: catA.revision,
    items: [{ placeId: targetSeat, ticketId: "adult", qty: 1 }],
    idempotencyKey: "k-lock-1",
  });
  assert.equal(lock1Replay.lockId, lock1.lockId);

  // Advance clock past TTL -> lock expires
  fakeNow += 61_000;
  await assert.rejects(
    () => api.getLock("demo-a", lock1.lockId),
    (err) => err instanceof BuyerApiError && err.status === 410,
  );

  // Seat is available again -> re-lock & submit order idempotently
  const lock2 = await api.createLock("demo-a", {
    revision: catA.revision,
    items: [{ placeId: targetSeat, ticketId: "adult", qty: 1 }],
    idempotencyKey: "k-lock-2",
  });
  const ord1 = await api.createOrder("demo-a", {
    lockId: lock2.lockId,
    extraQty: 1,
    idempotencyKey: "k-ord-1",
  });
  const ord1Replay = await api.createOrder("demo-a", {
    lockId: lock2.lockId,
    extraQty: 1,
    idempotencyKey: "k-ord-1",
  });
  assert.equal(ord1Replay.orderId, ord1.orderId);
  assert.equal(ord1.totalCents, 58000 + 3000);

  // 4b. Precise orphan-seat message and 3-mode policy (off / warn / block)
  {
    const rowSeats = stdSeats
      .filter((s) => s.entityId === stdSeats[0].entityId && s.rowIndex === stdSeats[0].rowIndex)
      .sort((a, b) => a.columnIndex - b.columnIndex);
    if (rowSeats.length >= 4) {
      const invAfter = normalizeInventory(await api.getInventory("demo-a"));
      const invMapAfter = mergeInventory(new Map(), invAfter);
      const showBlock = { ...catA.show, preventSingles: true };
      const showWarn = { ...catA.show, preventSingles: true, preventSinglesMode: "warn" };
      const showOff = { ...catA.show, preventSingles: true, preventSinglesMode: "off" };
      assert.equal(resolvePreventSinglesMode(showBlock), "block");
      assert.equal(resolvePreventSinglesMode(showWarn), "warn");
      assert.equal(resolvePreventSinglesMode(showOff), "off");
      assert.equal(resolvePreventSinglesMode({ ...catA.show, preventSingles: false }), "off");

      const orphanCart = [
        { placeId: rowSeats[1].placeId, kind: "seat", ticketId: "adult", qty: 1 },
      ];
      const stranded = findCartOrphanSeat(orphanCart, placesA, invMapAfter, showBlock);
      if (stranded) {
        const blockErr = validateCheckoutPairing(orphanCart, placesA, showBlock, invMapAfter);
        assert.ok(blockErr && blockErr.includes("请勿留下单个空座位：") && blockErr.includes(`${stranded.seatLabel}座`));
        const warnNotice = getOrphanSeatNotice(orphanCart, placesA, showWarn, invMapAfter);
        assert.ok(warnNotice && warnNotice.includes("请勿留下单个空座位："));
        assert.equal(validateCheckoutPairing(orphanCart, placesA, showWarn, invMapAfter), null);
        assert.equal(getOrphanSeatNotice(orphanCart, placesA, showOff, invMapAfter), null);
        assert.equal(validateCheckoutPairing(orphanCart, placesA, showOff, invMapAfter), null);
      }
    }
  }

  // Second order on consumed lock fails with 409 LOCK_CONSUMED
  await assert.rejects(
    () =>
      api.createOrder("demo-a", {
        lockId: lock2.lockId,
        extraQty: 0,
        idempotencyKey: "k-ord-2",
      }),
    (err) => err instanceof BuyerApiError && err.status === 409,
  );

  // 5. PC-designed custom fixture & importCustomPlan validation
  const catPc = await api.getCatalog("pc-custom");
  assert.equal(catPc.document.seats.length, 482);
  const pcStanding = catPc.document.entities.filter((e) => e.kind === "standing");
  assert.equal(pcStanding.length, 1);
  assert.equal(pcStanding[0].capacity, 100);

  assert.throws(() => api.importCustomPlan("not-json"));
  const imported = api.importCustomPlan(
    JSON.stringify({ ...catA, id: undefined, name: undefined, ...((await import("../src/fixtures/pc-designed.json", { with: { type: "json" } })).default) }),
  );
  assert.equal(imported.seatCount, 482);
  assert.equal(imported.standingCount, 100);

  // 6. PcH5Bundle 1:1 yuan-to-cents show sync & overlap detection
  assert.equal(findStandingOverlaps(pcDesignedRaw).length, 0);
  const overlappingPlan = structuredClone(pcDesignedRaw);
  overlappingPlan.areas[0].blocks.push({
    ...overlappingPlan.areas[0].blocks.find((b) => b.kind === "standing"),
    id: "overlap-stand",
    x: 0,
    y: -80,
  });
  assert.ok(findStandingOverlaps(overlappingPlan).length > 0);

  const pcBundle = {
    schema: "ep-pc-h5-v1",
    plan: pcDesignedRaw,
    show: {
      id: "pc-s1",
      name: "PC 同步测试场 · 20:00",
      limit: 4,
      preventSingles: true,
      extra: { name: "场刊", price: 35 },
      tickets: [
        { id: "t-full", name: "成人票", price: 420, perOrder: null, quota: null },
        { id: "t-free", name: "赠票", price: 0, perOrder: 1, quota: null },
      ],
      links: {
        "0": { "t-full": 680 },
        "1": { "t-full": null, "t-free": 0 },
      },
    },
  };
  {
    const local = createMockBuyerApi({now: () => fakeNow, lockTtlMs: 1000});
    const limited = structuredClone(pcBundle);
    limited.show.tickets[0].quota = 1;
    limited.show.preventSingles = false;
    const {showId} = local.importCustomPlan(JSON.stringify(limited));
    const {revision, document} = await local.getCatalog(showId);
    const available = (await local.getInventory(showId)).places.filter(i => i.status === "AVAILABLE");
    const targets = document.seats.filter(s => !s.accessible && !s.companion &&
      ["0","1"].includes(s.styleId) && available.some(i => i.placeId === s.id));
    const claim = (i, key) => local.createLock(showId, {
      revision, items: [{placeId:targets[i].id, ticketId:"t-full", qty:1}], idempotencyKey:key,
    });
    await claim(0,"one");
    await assert.rejects(claim(1,"two"), e => e.code === "TICKET_QUOTA_EXHAUSTED");
    fakeNow += 1100;
    assert.equal((await local.getInventory(showId)).ticketRemaining["t-full"],1);
    const lock = await claim(1,"three");
    await local.createOrder(showId,{lockId:lock.lockId,extraQty:0,idempotencyKey:"order"});
    fakeNow += 1100;
    assert.equal((await local.getInventory(showId)).ticketRemaining["t-full"],0);
    await assert.rejects(claim(0,"four"), e => e.code === "TICKET_QUOTA_EXHAUSTED");
  }
  const b64 = Buffer.from(JSON.stringify(pcBundle)).toString("base64url");
  const decoded = await decodeH5BundleParam(`raw_${b64}`);
  const bundleImport = api.importCustomPlan(decoded);
  assert.equal(bundleImport.overlapWarnings.length, 0);
  const syncedCat = await api.getCatalog("pc-custom");
  const invalidBundle = structuredClone(pcBundle);
  invalidBundle.plan.areas[0].blocks[0].rotation = null;
  assert.throws(() => api.importCustomPlan(JSON.stringify(invalidBundle)), /rotation/);
  assert.deepEqual(await api.getCatalog("pc-custom"), syncedCat);
  assert.equal(syncedCat.show.limit, 4);
  assert.equal(syncedCat.show.extra?.priceCents, 3500);
  assert.equal(priceOptions(syncedCat.show, "0")[0].unitCents, 68000);
  assert.equal(priceOptions(syncedCat.show, "1")[0].unitCents, 42000); // null inherited
  assert.equal(priceOptions(syncedCat.show, "1")[1].unitCents, 0);

  // 7. HTTP adapter bounded retry on 5xx
  const origFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify({ code: "INTERNAL_ERROR", message: "temp" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ items: [{ id: "s1" }], nextCursor: null }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const httpApi = createHttpBuyerApi({
      baseUrl: "http://example.test/api/v1",
      maxRetries: 2,
      retryDelayMs: 5,
    });
    const shows = await httpApi.listShows("p1");
    assert.equal(calls, 2);
    assert.equal(shows.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 7. Multi-city tour series listing, city filtering, chronological order, and 404
  {
    const seriesRes = await api.listSeriesShows("tour-star-ring-2026");
    assert.deepEqual(seriesRes.series.cities, ["上海", "北京"]);
    assert.deepEqual(
      seriesRes.items.map((s) => s.id),
      ["demo-b", "demo-b-2", "demo-b-bj"],
    );
    const bjOnly = await api.listSeriesShows("tour-star-ring-2026", undefined, "北京");
    assert.deepEqual(
      bjOnly.items.map((s) => s.id),
      ["demo-b-bj"],
    );
    await assert.rejects(
      () => api.listSeriesShows("non-existent-series"),
      (err) => err instanceof BuyerApiError && err.status === 404,
    );
  }

  // 8. PC bundle holds sync: held seats imported as RESERVED in H5 inventory
  {
    const baseCat = await api.getCatalog("pc-custom");
    const targetSeatId = baseCat.document.seats[0].id;
    api.importCustomPlan(
      JSON.stringify({
        schema: "ep-pc-h5-v1",
        plan: pcDesignedRaw,
        holds: { [targetSeatId]: { reason: "嘉宾预留" } },
      }),
    );
    const heldInv = await api.getInventory("pc-custom");
    const targetPlace = heldInv.places.find((p) => p.placeId === targetSeatId);
    assert.equal(targetPlace?.status, "RESERVED");
  }

  // 9. Cinema demo sweet-spot, Concert real-name 1-ticket-1-ID, and H5 atomic self-service moveSeat
  {
    const local = createMockBuyerApi({ now: () => fakeNow, lockTtlMs: 60_000 });
    const cinCat = await local.getCatalog("demo-cinema");
    const cinInv = normalizeInventory(await local.getInventory("demo-cinema"), "demo-cinema");
    const cinInvMap = mergeInventory(new Map(), cinInv);
    const cinPlaces = buildPlaceIndex(cinCat.document);
    const cinRec = findBestContiguousSeats(2, cinPlaces, cinCat.show, cinInvMap);
    assert.equal(cinRec.length, 2);
    assert.ok(cinRec.every((p) => Number(p.rowLabel) >= 5 && Number(p.rowLabel) <= 8));

    // Self-service moveSeat on demo-cinema
    const lkCin = await local.createLock("demo-cinema", {
      revision: cinCat.revision,
      items: [{ placeId: cinRec[0].placeId, ticketId: "std", qty: 1 }],
      idempotencyKey: "cin-lk-1",
    });
    const ordCin = await local.createOrder("demo-cinema", {
      lockId: lkCin.lockId,
      extraQty: 0,
      idempotencyKey: "cin-ord-1",
    });
    const sameBandFree = [...cinPlaces.byId.values()].find(
      (p) =>
        p.kind === "seat" &&
        p.styleId === cinRec[0].styleId &&
        p.placeId !== cinRec[0].placeId &&
        !cinCat.show.saleGroups?.some((g) => g.members.includes(p.placeId)) &&
        cinInvMap.get(p.placeId)?.status === "AVAILABLE" &&
        p.rowIndex !== cinRec[0].rowIndex,
    );
    assert.ok(sameBandFree, "应找到同价位区可换入空闲座位");
    const movedOrd = await local.moveSeat("demo-cinema", ordCin.orderId, {
      orderVersion: ordCin.version,
      fromPlaceId: cinRec[0].placeId,
      toPlaceId: sameBandFree.placeId,
      idempotencyKey: "cin-move-1",
    });
    assert.equal(movedOrd.version, ordCin.version + 1);
    assert.equal(movedOrd.items[0].placeId, sameBandFree.placeId);
    const postMoveInv = await local.getInventory("demo-cinema");
    assert.equal(
      postMoveInv.places.find((p) => p.placeId === cinRec[0].placeId)?.status,
      "AVAILABLE",
    );
    assert.equal(
      postMoveInv.places.find((p) => p.placeId === sameBandFree.placeId)?.status,
      "SOLD",
    );

    // Concert real-name enforcement on demo-arena
    const arCat = await local.getCatalog("demo-arena");
    const arInv = await local.getInventory("demo-arena");
    const arAvail = arInv.places.filter((p) => p.status === "AVAILABLE");
    const arSeats = arCat.document.seats
      .filter((s) => !s.accessible && !s.companion && arAvail.some((a) => a.placeId === s.id))
      .slice(0, 2);
    const lkAr = await local.createLock("demo-arena", {
      revision: arCat.revision,
      items: arSeats.map((s) => ({ placeId: s.id, ticketId: "adult", qty: 1 })),
      idempotencyKey: "ar-lk-1",
    });
    await assert.rejects(
      () =>
        local.createOrder("demo-arena", {
          lockId: lkAr.lockId,
          extraQty: 0,
          attendees: [{ name: "张*明", idNo: "3101**********1234" }],
          idempotencyKey: "ar-ord-fail-count",
        }),
      (err) => err instanceof BuyerApiError && err.code === "REAL_NAME_REQUIRED",
    );
    await assert.rejects(
      () =>
        local.createOrder("demo-arena", {
          lockId: lkAr.lockId,
          extraQty: 0,
          attendees: [
            { name: "张*明", idNo: "3101**********1234" },
            { name: "李*华", idNo: "3101**********1234" },
          ],
          idempotencyKey: "ar-ord-fail-dup",
        }),
      (err) => err instanceof BuyerApiError && err.code === "DUPLICATE_ATTENDEE",
    );
    const ordAr = await local.createOrder("demo-arena", {
      lockId: lkAr.lockId,
      extraQty: 0,
      attendees: [
        { name: "张*明", idNo: "3101**********1234" },
        { name: "李*华", idNo: "3101**********5678" },
      ],
      idempotencyKey: "ar-ord-ok",
    });
    assert.equal(ordAr.attendees?.length, 2);
  }

  console.log("H5 domain rules, pricing, pairing, lock expiry & idempotency tests passed");
}

await run();

/** 突发通知合并，切场后旧请求没有补拉资格。 */
{
  const { createInventoryRefresh } = await import("../src/session/inventoryRefresh.ts");
  const pending = [];
  let scope = "A:1";
  const refresh = createInventoryRefresh(() => scope, () => new Promise(resolve => pending.push(resolve)));
  const first = refresh();
  for (let i = 0; i < 100; i++) assert.equal(refresh(), first);
  assert.equal(pending.length, 1);
  pending.shift()();
  await Promise.resolve();
  assert.equal(pending.length, 1);
  refresh();
  scope = "B:2";
  const next = refresh();
  pending.shift()();
  await first;
  assert.equal(pending.length, 1);
  pending.shift()();
  await next;
}

/** EE-046-002: Physical disabled seats must never be available, recommended, quoted, added, or locked. */
{
  // P0: All 32 seats disabled
  const allDisabledBlock = block("rows", "A区", 0, 0, "vip", { rows: 4, cols: 8, gap: 20, step: 22 });
  allDisabledBlock.id = "blk-all-dis";
  allDisabledBlock.overrides = {};
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 8; c++) {
      allDisabledBlock.overrides[`${r}-${c}`] = {
        disabled: true,
        ...(r === 0 && c === 0 ? { accessible: true } : {}),
        ...(r === 0 && c === 1 ? { companion: true } : {}),
      };
    }
  }
  const allDisabledPlan = {
    id: "ee046-002-all-disabled",
    name: "全禁用回归",
    version: 1,
    metersPerUnit: 0.03,
    bands: [{ id: "vip", name: "贵宾席", color: "#0ea5e9" }],
    areas: [{ id: "f1", name: "正厅", elevation: 0, blocks: [allDisabledBlock] }],
  };
  const customApi = createMockBuyerApi();
  customApi.importCustomPlan(JSON.stringify(allDisabledPlan));
  const disCat = await customApi.getCatalog("pc-custom");
  const disInv = await customApi.getInventory("pc-custom");
  const disPlaces = buildPlaceIndex(disCat.document);
  const disInvMap = new Map(disInv.places.map((p) => [p.placeId, p]));

  assert.equal(disCat.document.seats.length, 32);
  assert.equal(
    disInv.places.filter((p) => p.status === "AVAILABLE").length,
    0,
    "All-disabled venue must have 0 AVAILABLE seats (including disabled accessible/companion)",
  );
  assert.deepEqual(
    findBestContiguousSeats(2, disPlaces, disCat.show, disInvMap),
    [],
    "All-disabled venue must recommend 0 contiguous seats",
  );

  // P0: Forged AVAILABLE inventory still cannot add, quote, or lock disabled seat
  const firstSeat = [...disPlaces.byId.values()][0];
  const forgedMap = new Map([[firstSeat.placeId, { placeId: firstSeat.placeId, status: "AVAILABLE" }]]);
  assert.equal(
    validateAddOrUpdate([], firstSeat, disCat.show.tickets[0].id, 1, disPlaces, disCat.show, forgedMap).ok,
    false,
  );
  assert.ok(
    "error" in quoteGroup([firstSeat.placeId], [], disPlaces, disCat.show, forgedMap),
  );
  await assert.rejects(
    () =>
      customApi.createLock("pc-custom", {
        revision: disCat.revision,
        items: [{ placeId: firstSeat.placeId, ticketId: disCat.show.tickets[0].id, qty: 1 }],
        idempotencyKey: "dis-lock-fail",
      }),
    (err) => err instanceof BuyerApiError && err.code === "SEAT_UNAVAILABLE",
  );
  assert.equal(
    formatPlaceStatus(firstSeat, { placeId: firstSeat.placeId, status: "UNAVAILABLE" }, false),
    "已禁用",
  );
  assert.equal(
    formatPlaceStatus({ ...firstSeat, disabled: false }, { placeId: firstSeat.placeId, status: "UNAVAILABLE" }, false),
    "不可售",
  );

  // P1: Mixed venue — disabled seat breaks contiguity: [normal, disabled, normal, normal, normal]
  const mixedBlock = block("rows", "混合区", 0, 0, "vip", { rows: 1, cols: 5, gap: 20, step: 22 });
  mixedBlock.id = "blk-mixed";
  mixedBlock.overrides = {
    "0-0": { disabled: false },
    "0-1": { disabled: true },
  };
  const mixedPlan = {
    id: "ee046-002-mixed",
    name: "混合禁用回归",
    version: 1,
    metersPerUnit: 0.03,
    bands: [{ id: "vip", name: "贵宾席", color: "#0ea5e9" }],
    areas: [{ id: "f1", name: "正厅", elevation: 0, blocks: [mixedBlock] }],
  };
  const mixedCat = buildCustomCatalogFromPlan(mixedPlan);
  const mixedPlaces = buildPlaceIndex(mixedCat.plan ? (await (() => {
    const m = createMockBuyerApi();
    m.importCustomPlan(JSON.stringify(mixedPlan));
    return m.getCatalog("pc-custom");
  })()).document : disCat.document);
  const mixedSeatList = [...mixedPlaces.byId.values()];
  const allAvailInv = new Map(mixedSeatList.map((p) => [p.placeId, { placeId: p.placeId, status: "AVAILABLE" }]));

  // Even if inventory falsely marks all 5 AVAILABLE, rec(2) must skip [0, 1] and [1, 2]
  const rec2 = findBestContiguousSeats(2, mixedPlaces, { ...mixedCat.show, preventSingles: false }, allAvailInv);
  assert.equal(rec2.length, 2);
  assert.ok(rec2.every((p) => !p.disabled));
  assert.ok(!rec2.some((p) => p.columnIndex === 0 || p.columnIndex === 1));

  // Group quote containing [normal, disabled] fails atomically and leaves cart untouched
  const origCart = [];
  const mixedGroup = quoteGroup([mixedSeatList[0].placeId, mixedSeatList[1].placeId], origCart, mixedPlaces, mixedCat.show, allAvailInv);
  assert.ok("error" in mixedGroup);
  assert.equal(origCart.length, 0);

  // Reconcile marks previously selected seat as conflicted if disabled, and checkout rejects it
  const cartWithDisabled = [{ placeId: mixedSeatList[1].placeId, kind: "seat", ticketId: mixedCat.show.tickets[0].id, qty: 1 }];
  const reconciled = reconcileCartWithInventory(cartWithDisabled, mixedPlaces, mixedCat.show, allAvailInv);
  assert.ok(reconciled[0].conflictReason);
  assert.ok(validateCheckoutPairing(cartWithDisabled, mixedPlaces, mixedCat.show, allAvailInv));

  // Price-filter diff regression: removing __dimmed must emit [id, null] so restored seats regain color
  {
    const prev = new Map([["s1", "__sold"], ["s2", "__dimmed"]]);
    const next = new Map([["s1", "__sold"], ["s3", "__dimmed"]]);
    const patch = new Map(
      diffSeatStates(prev, next, {
        getState: (id) => {
          const colorKey = prev.get(id);
          return colorKey === undefined ? undefined : { colorKey };
        },
      }),
    );
    assert.equal(patch.get("s2"), null);
    assert.equal(patch.get("s3")?.colorKey, "__dimmed");
    assert.equal(patch.has("s1"), false);
  }

  console.log("EE-046-002 disabled seat domain, mock & contiguity regression tests passed");
}

// 9. Modular architecture regressions: seat overlay diff, ZoneOverview polygon projection, disabledSeatColor & storage boundary
{
  const { readFileSync, readdirSync } = await import("node:fs");
  const { join } = await import("node:path");
  const {
    buildInitialSeatOverlays,
    buildSeatOverlayIndex,
    computeSeatOverlayDiff,
  } = await import("../src/map/overlays.ts");
  const { projectOverviewShapes } = await import(
    "../src/components/ZoneOverview/projection.ts"
  );

  // Overlay priority: disabled > note > couple, plus incremental diff
  const ovIdx = buildSeatOverlayIndex([
    { id: "s-normal" },
    { id: "s-note", hasNote: true },
    { id: "s-disabled", disabled: true, hasNote: true },
    { id: "s-couple-a" },
    { id: "s-couple-b" },
  ]);
  const initOv = buildInitialSeatOverlays(
    ovIdx,
    new Set(["s-disabled", "s-note", "s-couple-a"]),
    () => true,
  );
  assert.equal(initOv.overlays.has("s-disabled"), false);
  assert.equal(initOv.overlays.get("s-note")?.badgeColor, "#f59e0b");
  assert.equal(initOv.overlays.get("s-couple-a")?.badgeColor, "#ec4899");
  const diffOv = computeSeatOverlayDiff(
    ovIdx,
    initOv.nextCoupleOverlayIds,
    new Set(["s-couple-b"]),
    () => true,
  );
  assert.equal(diffOv.delta.get("s-couple-a"), null);
  assert.equal(diffOv.delta.get("s-couple-b")?.badgeColor, "#ec4899");

  // ZoneOverview polygon outline + holes SVG projection & rect fallback
  const dummyDoc = {
    schemaVersion: 1,
    id: "ov-test",
    name: "OV",
    coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
    presentation: { metersPerUnit: 1, palette: [{ id: "vip", color: "#f43f5e" }] },
    floors: [{ id: "f1", name: "F1", elevation: 0 }],
    entities: [
      {
        id: "poly-zone",
        floorId: "f1",
        kind: "standing",
        name: "环形站区",
        position: { x: 0, y: 0, z: 0 },
        rotation: 0,
        width: 10,
        depth: 10,
        height: 1,
        outline: [
          { x: -5, y: 0, z: -5 },
          { x: 5, y: 0, z: -5 },
          { x: 5, y: 0, z: 5 },
          { x: -5, y: 0, z: 5 },
        ],
        holes: [
          [
            { x: -1, y: 0, z: -1 },
            { x: 1, y: 0, z: -1 },
            { x: 1, y: 0, z: 1 },
            { x: -1, y: 0, z: 1 },
          ],
        ],
      },
      {
        id: "rect-stage",
        floorId: "f1",
        kind: "stage",
        name: "主舞台",
        position: { x: 0, y: 0, z: -10 },
        rotation: 0,
        width: 8,
        depth: 3,
        height: 1,
      },
    ],
    seats: [],
  };
  const proj = projectOverviewShapes(dummyDoc, "f1", new Map(), (s) => s);
  assert.equal(proj.shapes.length, 2);
  const polyShape = proj.shapes.find((s) => s.entity.id === "poly-zone");
  const rectShape = proj.shapes.find((s) => s.entity.id === "rect-stage");
  assert.ok(polyShape?.pathD?.startsWith("M-5.000 -5.000"));
  assert.equal((polyShape?.pathD?.match(/Z/g) ?? []).length, 2, "外环与内孔应生成两条闭合子路径");
  assert.equal(rectShape?.pathD, undefined, "无 outline 实体应回退矩形路径");

  // normalizeCatalog propagates optional disabledSeatColor and omits it when absent
  const { createVenueTemplate } = await import("@ep/scenarios/templates");
  const api2 = createMockBuyerApi();
  const baseCat = await api2.getCatalog("demo-a");
  assert.equal(baseCat.disabledSeatColor, undefined);
  const customPlan = createVenueTemplate("镜框剧场");
  const withColor = normalizeCatalog(
    {
      revision: 99,
      map: { ...customPlan, disabledSeatColor: "#475569" },
      show: baseCat.show,
    },
    "color-check-show",
  );
  assert.equal(withColor.disabledSeatColor, "#475569");

  // Static storage boundary check: only apps/h5/src/data/* may touch browser storage APIs
  const h5Root = new URL("../src", import.meta.url).pathname;
  const walkFiles = (dir) => {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full));
      else if (/\.(ts|vue)$/.test(entry.name)) out.push(full);
    }
    return out;
  };
  const violations = [];
  for (const file of walkFiles(h5Root)) {
    if (file.includes("/src/data/")) continue;
    const text = readFileSync(file, "utf8");
    if (/\b(localStorage|sessionStorage|navigator\.locks)\b/.test(text)) {
      violations.push(file);
    }
  }
  assert.deepEqual(
    violations,
    [],
    `H5 页面/组件/Store 禁止直接访问浏览器存储API: ${violations.join(", ")}`,
  );

  // Scene-mode seat skins (cinema hollow, theater native circle, concert armchair w/ size fallback) & smooth rounded corners
  const {
    CONCERT_ARMCHAIR_MAX_SEATS,
    createSeatSkinHooks,
    getSeatSelectionTheme,
    resolveSeatSkin,
    rotatedRoundedRect,
  } = await import("../src/map/seatSkins.ts");
  const { createDisabledSeatTheme } = await import("@ep/scenarios/overlays");
  assert.equal(resolveSeatSkin("cinema", "", 500), "hollow");
  assert.equal(resolveSeatSkin("theater", "", 800), "circle");
  assert.equal(resolveSeatSkin("concert", "", CONCERT_ARMCHAIR_MAX_SEATS), "armchair");
  assert.equal(resolveSeatSkin("concert", "", CONCERT_ARMCHAIR_MAX_SEATS + 1), "solid");
  assert.equal(resolveSeatSkin("concert", "", undefined), "armchair");
  assert.equal(resolveSeatSkin("general", "", 500), "solid");
  assert.equal(resolveSeatSkin("auto", "", 500), "solid");
  assert.equal(resolveSeatSkin("cinema", "?skin=circle", 500), "circle");
  assert.equal(resolveSeatSkin("concert", "?skin=solid", 500), "solid");
  assert.equal(resolveSeatSkin("theater", "?skin=armchair", 500), "armchair");
  assert.equal(createSeatSkinHooks("solid"), undefined);
  assert.equal(
    createSeatSkinHooks("circle"),
    undefined,
    "circle 应改走 SDK 0.51.0 原生 theme.seat.selection，保持 rowRaster 快路径",
  );
  assert.deepEqual(getSeatSelectionTheme("circle"), {
    mode: "fill",
    fill: "#10b981",
    iconColor: "#ffffff",
  });
  assert.equal(getSeatSelectionTheme("solid"), undefined);
  assert.equal(getSeatSelectionTheme("hollow"), undefined);
  assert.equal(getSeatSelectionTheme("armchair"), undefined);
  assert.ok(createSeatSkinHooks("hollow")?.drawSeat);
  assert.ok(createSeatSkinHooks("armchair")?.drawSeat);
  assert.deepEqual(
    createDisabledSeatTheme("#64748b", {
      seatShape: "circle",
      seatSelection: getSeatSelectionTheme("circle"),
    }).seat.selection,
    {
      mode: "fill",
      fill: "#10b981",
      iconColor: "#ffffff",
    },
  );
  assert.equal(
    createDisabledSeatTheme("#64748b", { seatShape: "circle" }).seat.shape,
    "circle",
  );
  assert.equal(
    createDisabledSeatTheme("#64748b").seat.shape,
    undefined,
  );
  const roundedPts = rotatedRoundedRect(0, 0, 0, 14, 14, 3.4);
  assert.equal(roundedPts.length, 4 * 5 * 2, "四季圆弧采样应生成 20 个平滑顶点而非 8 个斜切角");
  // Check top-right arc midpoint (segments=4 -> index 2 of corner 0) sits on radius 3.4 from (3.6, -3.6)
  const midX = roundedPts[2 * 2];
  const midY = roundedPts[2 * 2 + 1];
  assert.ok(Math.abs(Math.hypot(midX - 3.6, midY - (-3.6)) - 3.4) < 1e-6);

  console.log("H5 overlays, seatSkins, ZoneOverview projection, disabledSeatColor & storage boundary checks passed");
}

{
  // Sold vs unsellable seats must render distinguishably
  const { classifySeatTone, armchairColors } = await import("../src/map/seatSkins.ts");
  const { SEAT_SOLD_COLOR, SEAT_RESERVED_COLOR } = await import("../src/map/seatStatusColors.ts");
  assert.equal(classifySeatTone(SEAT_SOLD_COLOR, false), "sold");
  assert.equal(classifySeatTone(SEAT_RESERVED_COLOR, false), "unsellable");
  assert.equal(classifySeatTone("#cbd5e1", true), "unsellable");
  assert.equal(classifySeatTone(SEAT_SOLD_COLOR, true), "unsellable");
  assert.equal(classifySeatTone("#e5e7eb", false), "muted");
  assert.equal(classifySeatTone("#10b981", false), "active");
  const sold = armchairColors("sold", SEAT_SOLD_COLOR);
  const unsellable = armchairColors("unsellable", SEAT_RESERVED_COLOR);
  assert.notEqual(sold.fill, unsellable.fill, "sold is filled, unsellable is hollow");
  assert.equal(unsellable.fill, "#ffffff");
  console.log("H5 sold vs unsellable seat tone checks passed");
}

{
  // One-tap auto-zoom target calculation for comfortable thumb seat picking
  const {
    ONE_TAP_ZOOM_TRIGGER_PX,
    OPTIMAL_SEAT_PICK_PX,
    resolveOneTapZoomTarget,
  } = await import("../src/map/viewport.ts");
  assert.deepEqual(resolveOneTapZoomTarget(100, 8), {
    targetSeatPx: OPTIMAL_SEAT_PICK_PX,
    minZoomPct: 160,
  });
  assert.deepEqual(resolveOneTapZoomTarget(100, 22), {
    targetSeatPx: OPTIMAL_SEAT_PICK_PX,
    minZoomPct: 160,
  });
  assert.deepEqual(
    resolveOneTapZoomTarget(180, ONE_TAP_ZOOM_TRIGGER_PX - 0.1),
    {
      targetSeatPx: OPTIMAL_SEAT_PICK_PX,
      minZoomPct: 160,
    },
  );
  assert.equal(resolveOneTapZoomTarget(100, ONE_TAP_ZOOM_TRIGGER_PX), undefined);
  assert.equal(resolveOneTapZoomTarget(220, 38), undefined);
  assert.deepEqual(resolveOneTapZoomTarget(100, 0), {
    targetSeatPx: OPTIMAL_SEAT_PICK_PX,
    minZoomPct: 260,
  });
  assert.equal(resolveOneTapZoomTarget(180, 0), undefined);
  console.log("H5 one-tap auto-zoom target checks passed");
}
