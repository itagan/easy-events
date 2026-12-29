import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { getPool } from "../src/db.ts";
import { createApp } from "../src/index.ts";

assert.match(new URL(process.env.DATABASE_URL).pathname, /_(test|fixture)$/);
const db = getPool();
const app = createApp();

/**
 * 在 Plan 的指定座位上设置局部 override（disabled / tags / note 等）。
 */
function patchSeatOverride(plan, seatId, patch) {
  const next = structuredClone(plan);
  for (const area of next.areas) {
    for (const blk of area.blocks) {
      if (blk.kind !== "rows" && blk.kind !== "table") continue;
      const prefix = (blk.seatNamespace || blk.id) + "/";
      if (seatId.startsWith(prefix)) {
        const key = seatId.slice(prefix.length);
        blk.overrides = blk.overrides ?? {};
        blk.overrides[key] = { ...(blk.overrides[key] ?? {}), ...patch };
        return next;
      }
    }
  }
  throw new Error(`Seat not found: ${seatId}`);
}

const req = async (role, method, path, body, idemKey = randomUUID()) => {
  const token = role === "admin" ? "dev-pc" : "dev-buyer-1";
  const headers = {
    Authorization: `Bearer ${token}`,
    ...(body ? { "Content-Type": "application/json" } : {}),
    ...(method !== "GET" ? { "Idempotency-Key": idemKey } : {}),
  };
  const res = await app.request(`/api/v1${path}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = res.status === 204 ? null : await res.json();
  return { status: res.status, data };
};

const planId = `plan-dec-${randomUUID().slice(0, 8)}`;
const show1Id = `show-s1-${randomUUID().slice(0, 8)}`;
const show2Id = `show-s2-${randomUUID().slice(0, 8)}`;

let basePlan = sample();
basePlan.id = planId;
basePlan.name = "三层解耦验收剧院";

const doc0 = toVenueDocument(basePlan);
const firstRowSeats = doc0.seats.filter(
  (s) => s.entityId === doc0.seats[0].entityId && s.rowIndex === doc0.seats[0].rowIndex,
);
const secondRowSeats = doc0.seats.filter(
  (s) => s.entityId === doc0.seats[0].entityId && s.rowIndex !== doc0.seats[0].rowIndex,
);
assert.ok(firstRowSeats.length >= 5, "fixture first row must have >= 5 seats");
assert.ok(secondRowSeats.length >= 2, "fixture must have >= 2 seats in other rows");

// Row 1: [col0=disabled, col1=sSold, col2=sInFlightLock, col3=sMoveTarget]
// Locking col1 adjacent to col0(disabled) also verifies disabled seats are excluded from orphan checks!
const [sDisabledInit, sSold, sInFlightLock, sMoveTarget] = firstRowSeats;
const [sMediaTag, sFutureDisable] = secondRowSeats;

// 在 v1 图纸上标记 sDisabledInit 为物理禁用、sMediaTag 带 ["media"] 标签
basePlan = patchSeatOverride(basePlan, sDisabledInit.id, { disabled: true });
basePlan = patchSeatOverride(basePlan, sMediaTag.id, { tags: ["media", "camera"] });

const linksCents = Object.fromEntries(
  basePlan.bands.map((b) => [b.id, { adult: null }]),
);

try {
  // 1. 保存草稿并定版 v1
  const draft1 = await req("admin", "PUT", `/plans/${planId}`, {
    plan: basePlan,
    draftRevision: 0,
  });
  assert.equal(draft1.status, 200);
  assert.equal(draft1.data.draftRevision, 1);

  const ver1 = await req("admin", "POST", `/plans/${planId}/versions`, {
    draftRevision: 1,
    label: "开售基线 v1",
  });
  assert.equal(ver1.status, 201);
  assert.equal(ver1.data.versionNo, 1);
  assert.equal(ver1.data.disabledCount, 1);

  // 2. 创建场次 S1（绑定 v1，开启防孤座与自助换座，自动把 media 标签转为初始预留）
  const createS1 = await req("admin", "POST", "/shows", {
    planId,
    planVersion: 1,
    holdTags: ["media"],
    show: {
      id: show1Id,
      name: "首演夜",
      limit: 6,
      currency: "CNY",
      timeZone: "Asia/Shanghai",
      allowMove: true,
      preventSingles: true,
      startsAt: new Date(Date.now() + 86400_000).toISOString(),
      tickets: [{ id: "adult", name: "首演标准票", quota: 10, priceCents: 38000 }],
      linksCents,
    },
  });
  assert.equal(createS1.status, 201);
  assert.equal(createS1.data.planVersion, 1);

  // 验证库存快照：sDisabledInit 余量为 0，sMediaTag 自动转为 held=1
  const inv1 = await req("buyer", "GET", `/shows/${show1Id}/inventory`);
  assert.equal(inv1.status, 200);
  const invMap1 = new Map(inv1.data.places.map((p) => [p.placeId, p]));
  assert.equal(invMap1.get(sDisabledInit.id).remaining, 0);
  assert.equal(invMap1.get(sMediaTag.id).held, 1);
  assert.equal(invMap1.get(sMediaTag.id).remaining, 0);

  // 3. 物理禁用座禁预留、并发 10 路禁锁座，且不触发虚假孤座阻断
  const holdDisabled = await req("admin", "POST", `/shows/${show1Id}/holds`, {
    revision: 1,
    action: "HOLD",
    placeIds: [sDisabledInit.id],
    reason: "尝试保留损坏座",
  });
  assert.equal(holdDisabled.status, 409);

  const disabledRaces = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      req("buyer", "POST", `/shows/${show1Id}/locks`, {
        revision: 1,
        items: [{ placeId: sDisabledInit.id, ticketId: "adult", qty: 1 }],
      }, `dis-lock-${i}`),
    ),
  );
  assert.ok(disabledRaces.every((r) => r.status === 409));

  // 4. 买家成交 sSold，并锁定 sInFlightLock（保持未结算在途锁状态）
  const lockSold = await req("buyer", "POST", `/shows/${show1Id}/locks`, {
    revision: 1,
    items: [{ placeId: sSold.id, ticketId: "adult", qty: 1 }],
  });
  assert.equal(lockSold.status, 201);
  const order1 = await req("buyer", "POST", `/shows/${show1Id}/orders`, {
    lockId: lockSold.data.lockId,
    extraQty: 0,
  });
  assert.equal(order1.status, 201);

  const activeLock = await req("buyer", "POST", `/shows/${show1Id}/locks`, {
    revision: 1,
    items: [{ placeId: sInFlightLock.id, ticketId: "adult", qty: 1 }],
  });
  assert.equal(activeLock.status, 201);

  // 5. 核心验证：在途锁座与已售订单存在期间，设计器任意编辑并保存草稿（甚至删除全部排块）100% 成功且不影响 S1！
  const radicalDraft = structuredClone(basePlan);
  radicalDraft.areas[0].blocks = [radicalDraft.areas[0].blocks[0]];
  const saveRadical = await req("admin", "PUT", `/plans/${planId}`, {
    plan: radicalDraft,
    draftRevision: 1,
  });
  assert.equal(saveRadical.status, 200);
  assert.equal(saveRadical.data.draftRevision, 2);

  const s1CatStillV1 = await req("buyer", "GET", `/shows/${show1Id}/catalog`);
  assert.equal(s1CatStillV1.data.planVersion, 1);
  assert.equal(s1CatStillV1.data.revision, 1);

  // 6. 发布 v2（仅将空闲座位 sFutureDisable 标记为物理禁用，未触碰 sSold 与在途锁 sInFlightLock）
  const planV2 = patchSeatOverride(basePlan, sFutureDisable.id, { disabled: true });
  const saveV2Draft = await req("admin", "PUT", `/plans/${planId}`, {
    plan: planV2,
    draftRevision: 2,
  });
  assert.equal(saveV2Draft.status, 200);
  const ver2 = await req("admin", "POST", `/plans/${planId}/versions`, {
    draftRevision: 3,
    label: "禁用空闲损坏座",
  });
  assert.equal(ver2.status, 201);
  assert.equal(ver2.data.versionNo, 2);

  // dryRun 预检通过（在途锁 sInFlightLock 未受变更影响，不阻塞发布！）
  const dryV2 = await req("admin", "POST", `/shows/${show1Id}/apply-version`, {
    planVersion: 2,
    expectedShowRevision: 1,
    dryRun: true,
  });
  assert.equal(dryV2.status, 200);
  assert.equal(dryV2.data.canApply, true);
  assert.equal(dryV2.data.applied, false);
  assert.equal(dryV2.data.summary.disabled, 1);

  // 正式将 v2 应用到 S1 -> 成功切换至 v2，且买家之前的在途锁 activeLock 仍能正常完成下单！
  const applyV2 = await req("admin", "POST", `/shows/${show1Id}/apply-version`, {
    planVersion: 2,
    expectedShowRevision: 1,
  });
  assert.equal(applyV2.status, 200);
  assert.equal(applyV2.data.applied, true);
  assert.equal(applyV2.data.showRevision, 2);

  const lockNewDisabled = await req("buyer", "POST", `/shows/${show1Id}/locks`, {
    revision: 2,
    items: [{ placeId: sFutureDisable.id, ticketId: "adult", qty: 1 }],
  });
  assert.equal(lockNewDisabled.status, 409);

  const orderFromInFlightLock = await req("buyer", "POST", `/shows/${show1Id}/orders`, {
    lockId: activeLock.data.lockId,
    extraQty: 0,
  });
  assert.equal(orderFromInFlightLock.status, 201);

  // 7. 发布 v3（尝试禁用已售座位 sSold）：版本创建成功，应用到 S1 精准报 409 PUBLISH_CONFLICT，但 S2 可正常绑定 v3！
  const planV3 = patchSeatOverride(planV2, sSold.id, { disabled: true });
  await req("admin", "PUT", `/plans/${planId}`, {
    plan: planV3,
    draftRevision: 3,
  });
  const ver3 = await req("admin", "POST", `/plans/${planId}/versions`, {
    draftRevision: 4,
    label: "次日场维修禁用",
  });
  assert.equal(ver3.status, 201);

  const conflictV3 = await req("admin", "POST", `/shows/${show1Id}/apply-version`, {
    planVersion: 3,
    expectedShowRevision: 2,
  });
  assert.equal(conflictV3.status, 409);
  assert.equal(conflictV3.data.code, "PUBLISH_CONFLICT");
  assert.deepEqual(conflictV3.data.placeIds, [sSold.id]);

  // 新场次 S2 可直接绑定 v3 正常创建
  const createS2 = await req("admin", "POST", "/shows", {
    planId,
    planVersion: 3,
    show: {
      id: show2Id,
      name: "次日场",
      limit: 4,
      currency: "CNY",
      timeZone: "Asia/Shanghai",
      tickets: [{ id: "adult", name: "标准票", quota: null, priceCents: 38000 }],
      linksCents,
    },
  });
  assert.equal(createS2.status, 201);

  // 8. 换座禁入禁用座、允许换入空闲座并更新 order_items 票面快照
  const moveToDisabled = await req(
    "buyer",
    "POST",
    `/shows/${show1Id}/orders/${order1.data.orderId}/moves`,
    {
      orderVersion: 1,
      fromPlaceId: sSold.id,
      toPlaceId: sFutureDisable.id,
    },
  );
  assert.equal(moveToDisabled.status, 409);

  const moveOk = await req(
    "buyer",
    "POST",
    `/shows/${show1Id}/orders/${order1.data.orderId}/moves`,
    {
      orderVersion: 1,
      fromPlaceId: sSold.id,
      toPlaceId: sMoveTarget.id,
    },
  );
  assert.equal(moveOk.status, 200);
  assert.equal(moveOk.data.version, 2);
  assert.equal(moveOk.data.items[0].placeId, sMoveTarget.id);

  // 9. 历史订单自包含票面快照验证：即使后续场次票种改名涨价，已成交订单仍保留原票种名与成交单价
  const reprice = await req("admin", "PUT", `/shows/${show1Id}/pricing`, {
    showRevision: 2,
    tickets: [{ id: "adult", name: "涨价后VIP票", quota: 10, priceCents: 99900 }],
    linksCents,
  });
  assert.equal(reprice.status, 200);

  const historicOrder = await req(
    "buyer",
    "GET",
    `/shows/${show1Id}/orders/${order1.data.orderId}`,
  );
  assert.equal(historicOrder.status, 200);
  assert.equal(historicOrder.data.items[0].ticketName, "首演标准票");
  assert.equal(historicOrder.data.items[0].unitCents, 38000);
  assert.ok(historicOrder.data.items[0].floorName.length > 0);

  // 10. 退票释座与配额恢复 + 幂等重放
  const refundKey = randomUUID();
  const refunded = await req(
    "buyer",
    "POST",
    `/shows/${show1Id}/orders/${order1.data.orderId}/refunds`,
    { orderVersion: 2, reason: "行程变更" },
    refundKey,
  );
  assert.equal(refunded.status, 200);
  assert.equal(refunded.data.status, "REFUNDED");

  const refundRetry = await req(
    "buyer",
    "POST",
    `/shows/${show1Id}/orders/${order1.data.orderId}/refunds`,
    { orderVersion: 2, reason: "行程变更" },
    refundKey,
  );
  assert.equal(refundRetry.status, 200);
  assert.equal(refundRetry.data.version, refunded.data.version);

  const invAfterRefund = await req("buyer", "GET", `/shows/${show1Id}/inventory`);
  const releasedSeat = invAfterRefund.data.places.find(
    (p) => p.placeId === sMoveTarget.id,
  );
  assert.equal(releasedSeat.sold, 0);
  assert.equal(releasedSeat.remaining, 1);
  assert.equal(invAfterRefund.data.ticketRemaining.adult, 9);

  console.log(
    "Decoupled draft/version/publish gate, disabled seats, self-contained order_items & refunds verified",
  );
} finally {
  await db.query("DELETE FROM idempotency_keys WHERE scope_key LIKE ?", [
    `POST:/shows/${show1Id}/%`,
  ]);
  await db.query("DELETE FROM idempotency_keys WHERE scope_key LIKE ?", [
    `POST:/shows/${show2Id}/%`,
  ]);
  await db.query("DELETE FROM shows WHERE show_id IN (?, ?)", [show1Id, show2Id]);
  await db.query("DELETE FROM venue_plans WHERE plan_id = ?", [planId]);
  await db.end();
}
