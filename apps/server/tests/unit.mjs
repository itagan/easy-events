import assert from "node:assert/strict";
import { toVenueDocument } from "@itagan/venue-engine";
import { createVenueTemplate } from "@ep/scenarios/templates";
import { resolveToken } from "../src/auth.ts";
import {
  canAcceptSubscriber,
  getChangedPlaceIdsSince,
  publishInventoryEvent,
  resetInventoryEvents,
  subscribeInventory,
} from "../src/events.ts";
import {
  checkRateLimit,
  classifyRateLimitTier,
  resetRateLimiter,
} from "../src/middleware/rate-limit.ts";
import { planSchemaMigrations, SCHEMA_MIGRATIONS } from "../src/migrate.ts";
import { applyPlaceBandOverridesToPlan } from "../src/repo.ts";
import { diffVersionPlaces, normalizeTagsJson } from "../src/services/show-helpers.ts";
import {
  assembleOrders,
  buildOrphanInput,
  resolveEffectivePreventSinglesMode,
  resolveLockTtlSeconds,
  validateCounterSettlement,
  validateExtraQty,
} from "../src/services/trade-helpers.ts";

// 1. SSE event bus strict version continuity & RESET handling
{
  resetInventoryEvents();
  publishInventoryEvent("s1", "LOCKED", 1, ["a"]);
  publishInventoryEvent("s1", "SOLD", 2, ["b", "b"]);
  // Missing version 3 -> gap must force full snapshot fallback (null)
  publishInventoryEvent("s1", "LOCKED", 4, ["c"]);

  assert.deepEqual(getChangedPlaceIdsSince("s1", 2, 2), []);
  assert.deepEqual(getChangedPlaceIdsSince("s1", 0, 2), ["a", "b"]);
  assert.equal(getChangedPlaceIdsSince("s1", 2, 3), null, "缺失版本 3 时应回退全量");
  assert.equal(getChangedPlaceIdsSince("s1", 2, 4), null, "存在跳号缺口时应回退全量");
  assert.deepEqual(getChangedPlaceIdsSince("s1", 3, 4), ["c"]);
  assert.equal(getChangedPlaceIdsSince("s1", 4, 5), null, "最新事件落后于 currentVersion 时应回退全量");

  // RESET event in range invalidates incremental delta
  publishInventoryEvent("s1", "RESET", 5, []);
  assert.equal(getChangedPlaceIdsSince("s1", 3, 5), null, "包含 RESET 时应回退全量");
  assert.deepEqual(getChangedPlaceIdsSince("s1", 5, 5), []);

  // Non-monotonic replay event must not corrupt contiguous history
  publishInventoryEvent("s1", "SOLD", 6, ["d"]);
  publishInventoryEvent("s1", "SOLD", 6, ["dup"]);
  assert.deepEqual(getChangedPlaceIdsSince("s1", 5, 6), ["d"]);

  // Per-show connection limit check
  const prevLimit = process.env.MAX_SSE_PER_SHOW;
  process.env.MAX_SSE_PER_SHOW = "2";
  try {
    const off1 = subscribeInventory("lim-show", () => {});
    const off2 = subscribeInventory("lim-show", () => {});
    assert.equal(canAcceptSubscriber("lim-show"), false);
    off1();
    assert.equal(canAcceptSubscriber("lim-show"), true);
    off2();
  } finally {
    if (prevLimit === undefined) delete process.env.MAX_SSE_PER_SHOW;
    else process.env.MAX_SSE_PER_SHOW = prevLimit;
  }
  resetInventoryEvents();
}

// 2. applyPlaceBandOverridesToPlan syncs show_place_bands back into Plan snapshot
{
  const plan = createVenueTemplate("演唱会体育馆");
  const bands = plan.bands.map((b) => b.id);
  assert.ok(bands.length >= 2);
  const doc = toVenueDocument(plan);
  const targetSeat = doc.seats[0];
  const altBand = bands.find((id) => id !== targetSeat.styleId);
  assert.ok(altBand);
  const targetStanding = doc.entities.find((e) => e.kind === "standing");
  const altStandingBand = targetStanding
    ? bands.find((id) => id !== targetStanding.styleId)
    : undefined;

  const overrideMap = new Map([[targetSeat.id, altBand]]);
  if (targetStanding && altStandingBand) {
    overrideMap.set(targetStanding.id, altStandingBand);
  }
  const patched = applyPlaceBandOverridesToPlan(plan, overrideMap);
  const patchedDoc = toVenueDocument(patched);
  const patchedSeat = patchedDoc.seats.find((s) => s.id === targetSeat.id);
  assert.equal(patchedSeat?.styleId, altBand, "指定座价位覆盖应同步回写 Catalog 快照");
  // Original plan must remain unmutated
  assert.equal(toVenueDocument(plan).seats[0].styleId, targetSeat.styleId);
  if (targetStanding && altStandingBand) {
    const patchedStanding = patchedDoc.entities.find((e) => e.id === targetStanding.id);
    assert.equal(patchedStanding?.styleId, altStandingBand, "站区价位覆盖应同步回写 Catalog 快照");
  }
}

// 3. trade-helpers validation, three-state orphan policy & assembleOrders refund fields
{
  assert.equal(validateExtraQty(undefined), 0);
  assert.equal(validateExtraQty(3), 3);
  assert.throws(() => validateExtraQty(-1), { code: "VALIDATION_FAILED" });
  assert.throws(() => validateExtraQty(1.5), { code: "VALIDATION_FAILED" });
  assert.throws(() => validateExtraQty(101), { code: "VALIDATION_FAILED" });

  assert.equal(validateCounterSettlement(10000, undefined), 10000);
  assert.equal(
    validateCounterSettlement(10000, { method: "COMPLIMENTARY", discountPercent: 0 }),
    0,
  );
  assert.equal(
    validateCounterSettlement(10000, { method: "CASH", discountPercent: 15 }),
    8500,
  );
  assert.equal(
    validateCounterSettlement(10000, { method: "CARD_TERMINAL", discountPercent: 0, overrideCents: 6600 }),
    6600,
  );
  assert.throws(
    () => validateCounterSettlement(10000, { method: "CASH", discountPercent: 0, overrideCents: -10 }),
    { code: "VALIDATION_FAILED" },
  );
  assert.throws(
    () => validateCounterSettlement(10000, { method: "CASH", discountPercent: 120 }),
    { code: "VALIDATION_FAILED" },
  );
  assert.throws(
    () => validateCounterSettlement(10000, { method: "CASH", discountPercent: 12.5 }),
    { code: "VALIDATION_FAILED" },
  );

  assert.equal(resolveLockTtlSeconds("5"), 30);
  assert.equal(resolveLockTtlSeconds("99999"), 3600);
  assert.equal(resolveLockTtlSeconds("invalid"), 900);
  assert.equal(resolveLockTtlSeconds("600"), 600);

  assert.equal(resolveEffectivePreventSinglesMode(1, "warn"), "warn");
  assert.equal(resolveEffectivePreventSinglesMode(1, "off"), "off");
  assert.equal(resolveEffectivePreventSinglesMode(0, "block"), "block");
  assert.equal(resolveEffectivePreventSinglesMode(1, null), "block");
  assert.equal(resolveEffectivePreventSinglesMode(0, null), "off");

  const orphanSeats = buildOrphanInput(
    [
      {
        placeId: "s1",
        kind: "seat",
        floorId: "f1",
        floorName: "F1",
        entityId: "b1",
        sectionName: "A",
        name: null,
        rowLabel: "1",
        seatLabel: "1",
        rowIndex: 0,
        columnIndex: 0,
        aisleBefore: false,
        accessible: false,
        companion: false,
        disabled: false,
        tags: [],
        capacity: 1,
      },
      {
        placeId: "s2",
        kind: "seat",
        floorId: "f1",
        floorName: "F1",
        entityId: "b2",
        sectionName: "B",
        name: null,
        rowLabel: "1",
        seatLabel: "1",
        rowIndex: 0,
        columnIndex: 0,
        aisleBefore: false,
        accessible: false,
        companion: false,
        disabled: false,
        tags: [],
        capacity: 1,
      },
    ],
    new Set(["b1"]),
    new Set(["s1", "s2"]),
    new Set(),
    new Map([["s1", "vip"], ["s2", "vip"]]),
    { vip: { full: 10000 } },
  );
  assert.deepEqual(
    orphanSeats.map((s) => s.id),
    ["s1"],
    "buildOrphanInput 应仅纳入目标排块 b1 内座位",
  );

  const refundedAt = new Date("2027-01-02T04:00:00.000Z");
  const mockDb = {
    async query() {
      return [
        [
          {
            order_id: "ORD-1",
            line_no: 0,
            place_id: "s1",
            kind: "seat",
            floor_name: "正厅",
            section_name: "中区",
            row_label: "A",
            seat_label: "1",
            label: "正厅 中区 A排 1座",
            band_id: "vip",
            band_name: "贵宾席",
            ticket_id: "full",
            ticket_name: "全价票",
            qty: 1,
            unit_cents: 58000,
            line_cents: 58000,
          },
        ],
      ];
    },
  };
  const [assembled] = await assembleOrders(
    mockDb,
    [
      {
        order_id: "ORD-1",
        lock_id: "lk-1",
        show_id: "show-1",
        owner_id: "buyer-1",
        plan_version: 2,
        show_revision: 3,
        version: 2,
        status: "REFUNDED",
        refund_reason: "行程变更",
        refunded_at: refundedAt,
        show_currency: "USD",
        stock_version: 9,
        extra_qty: 0,
        extra_cents: 0,
        total_cents: 58000,
        created_at: new Date("2027-01-02T03:00:00.000Z"),
      },
    ],
  );
  assert.equal(assembled.currency, "USD");
  assert.equal(assembled.refundReason, "行程变更");
  assert.equal(assembled.refundedAt, refundedAt.toISOString());
}

// 4. Idempotent schema migration planner
{
  const allMissing = planSchemaMigrations(new Set(), new Set());
  assert.equal(allMissing.length, SCHEMA_MIGRATIONS.length);

  const partialCols = new Set(["shows.prevent_singles_mode", "orders.refund_reason"]);
  const partialCons = new Set(["inventory_places.chk_inv_capacity"]);
  const partial = planSchemaMigrations(partialCols, partialCons).map((m) => m.id);
  assert.ok(!partial.includes("shows.prevent_singles_mode"));
  assert.ok(!partial.includes("orders.refund_reason"));
  assert.ok(!partial.includes("inventory_places.chk_inv_capacity"));
  assert.ok(partial.includes("orders.refunded_at"));
  assert.ok(partial.includes("inventory_places.chk_inv_total"));

  const allCols = new Set(
    SCHEMA_MIGRATIONS.filter((m) => m.kind === "column").map((m) =>
      `${m.table}.${m.name}`.toLowerCase(),
    ),
  );
  const allCons = new Set(
    SCHEMA_MIGRATIONS.filter((m) => m.kind === "constraint").map((m) =>
      `${m.table}.${m.name}`.toLowerCase(),
    ),
  );
  assert.deepEqual(planSchemaMigrations(allCols, allCons), []);
}

// 5. Auth EP_API_TOKENS parsing & production dev-token disabling
{
  const prevTokens = process.env.EP_API_TOKENS;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevAllowDev = process.env.ALLOW_DEV_TOKENS;
  try {
    process.env.EP_API_TOKENS = "custom-admin:ops-9:admin,custom-buyer:b-9:buyer";
    process.env.NODE_ENV = "production";
    delete process.env.ALLOW_DEV_TOKENS;
    assert.deepEqual(resolveToken("custom-admin"), { id: "ops-9", role: "admin" });
    assert.deepEqual(resolveToken("custom-buyer"), { id: "b-9", role: "buyer" });
    assert.throws(() => resolveToken("dev-pc"), { code: "UNAUTHENTICATED" });

    process.env.ALLOW_DEV_TOKENS = "1";
    assert.deepEqual(resolveToken("dev-pc"), { id: "operator-1", role: "admin" });

    process.env.EP_API_TOKENS = JSON.stringify([
      { token: "json-tok", id: "json-admin", role: "admin" },
    ]);
    assert.deepEqual(resolveToken("json-tok"), { id: "json-admin", role: "admin" });
  } finally {
    if (prevTokens === undefined) delete process.env.EP_API_TOKENS;
    else process.env.EP_API_TOKENS = prevTokens;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAllowDev === undefined) delete process.env.ALLOW_DEV_TOKENS;
    else process.env.ALLOW_DEV_TOKENS = prevAllowDev;
  }
}

// 6. Rate limiter tier classification, window enforcement & reset
{
  resetRateLimiter();
  assert.equal(classifyRateLimitTier("GET", "/api/v1/shows/s1/events"), "sse");
  assert.equal(classifyRateLimitTier("GET", "/api/v1/shows/s1/inventory"), "read");
  assert.equal(classifyRateLimitTier("POST", "/api/v1/shows/s1/locks"), "write");

  const t0 = 1_700_000_000_000;
  assert.equal(checkRateLimit("write:u1", "write", 2, 1000, t0).allowed, true);
  assert.equal(checkRateLimit("write:u1", "write", 2, 1000, t0 + 100).allowed, true);
  const blocked = checkRateLimit("write:u1", "write", 2, 1000, t0 + 200);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSec, 1);
  // After window expires, counter resets
  assert.equal(checkRateLimit("write:u1", "write", 2, 1000, t0 + 1001).allowed, true);
  resetRateLimiter();
}

// 7. show-helpers diffVersionPlaces & tag normalization
{
  assert.equal(normalizeTagsJson(["b", "a", "b"]), normalizeTagsJson(["a", "b"]));
  const plan = createVenueTemplate("演唱会体育馆");
  const doc = toVenueDocument(plan);
  const firstSeat = doc.seats[0];
  const prevPlaces = [
    {
      placeId: firstSeat.id,
      kind: "seat",
      floorId: firstSeat.floorId,
      floorName: "F1",
      entityId: firstSeat.entityId,
      sectionName: null,
      name: null,
      rowLabel: firstSeat.rowLabel ?? null,
      seatLabel: firstSeat.seatLabel ?? null,
      rowIndex: firstSeat.rowIndex ?? null,
      columnIndex: firstSeat.columnIndex ?? null,
      aisleBefore: Boolean(firstSeat.aisleBefore),
      accessible: Boolean(firstSeat.accessible),
      companion: Boolean(firstSeat.companion),
      disabled: Boolean(firstSeat.disabled),
      tags: ["vip", "front"],
      capacity: 1,
    },
    {
      placeId: "removed-seat",
      kind: "seat",
      floorId: firstSeat.floorId,
      floorName: "F1",
      entityId: firstSeat.entityId,
      sectionName: null,
      name: null,
      rowLabel: "Z",
      seatLabel: "99",
      rowIndex: 99,
      columnIndex: 99,
      aisleBefore: false,
      accessible: false,
      companion: false,
      disabled: false,
      tags: [],
      capacity: 1,
    },
  ];
  const nextDoc = {
    ...doc,
    seats: [
      { ...firstSeat, tags: ["front", "vip", "front"] },
      doc.seats[1],
    ],
  };
  const prevBandMap = new Map([[firstSeat.id, firstSeat.styleId ?? ""]]);
  const diff = diffVersionPlaces(prevPlaces, prevBandMap, nextDoc, new Map());
  assert.equal(diff.summary.added, 1);
  assert.equal(diff.summary.removed, 1);
  assert.equal(diff.affectedSeatOrMetaIds.has(firstSeat.id), false, "标签乱序去重不应误判变更");
  assert.equal(diff.affectedSeatOrMetaIds.has("removed-seat"), true);
}

console.log(
  "@ep/server unit tests (events, band overrides, trade helpers, migrations, auth, rate-limit, show diff) passed",
);
