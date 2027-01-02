import assert from "node:assert/strict";
import { toVenueDocument } from "@itagan/venue-engine";
import { createVenueTemplate } from "@ep/scenarios/templates";
import {
  canAcceptSubscriber,
  getChangedPlaceIdsSince,
  publishInventoryEvent,
  resetInventoryEvents,
  subscribeInventory,
} from "../src/events.ts";
import { applyPlaceBandOverridesToPlan } from "../src/repo.ts";
import {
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

// 3. trade-helpers validation & three-state orphan policy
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
}

console.log("@ep/server unit tests (events continuity, band override sync, trade helpers) passed");
