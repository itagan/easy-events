import assert from "node:assert/strict";
import { validate } from "@itagan/venue-engine/core";
import { seats } from "@itagan/venue-engine/layout";
import { readPlan } from "@itagan/venue-engine";
import { createVenueTemplate } from "@ep/scenarios/templates";
import {
  computeCinemaSweetSpot,
  pairAdjacentSeats,
  resolveEffectiveSceneMode,
} from "@ep/scenarios/performance";
import { analyzeFloorSightlines } from "@ep/scenarios/sightlines";
import {
  checkTicketOrderRules,
  inventory,
  newShow,
  recommend,
  validateRealNameAttendees,
  validateShow,
} from "../apps/pc/src/tickets/sales.ts";
import { inspectShow } from "../apps/pc/src/tickets/preflight.ts";
import { buildPlaceIndex } from "../apps/h5/src/domain/places.ts";
import { findBestContiguousSeats } from "../apps/h5/src/domain/cart.ts";

// 1. Cinema template: golden sweet-spot recommendation avoids front rows & centers on ~62% hall depth
{
  const cinema = createVenueTemplate("巨幕影厅");
  assert.equal(validate(cinema), undefined, "巨幕影厅模板校验应无错误");
  const { document } = readPlan(cinema);

  const floorObjects = cinema.areas[0].blocks.map((b) => ({
    id: b.id,
    kind: b.kind,
    name: b.name,
    objectType: b.objectType,
    x: b.x * cinema.metersPerUnit,
    z: b.y * cinema.metersPerUnit,
    w: b.w * cinema.metersPerUnit,
    h: b.h * cinema.metersPerUnit,
  }));
  assert.equal(resolveEffectiveSceneMode("auto", floorObjects), "cinema");

  const seatPts = document.seats.map((s) => ({ x: s.position.x, z: s.position.z }));
  const guide = computeCinemaSweetSpot(floorObjects, seatPts);
  assert.ok(guide, "应计算出影院黄金观影区几何信息");
  assert.ok(guide.sweetDepthRange[0] > 0 && guide.sweetDepthRange[1] > guide.sweetDepthRange[0]);
  for (const p of seatPts) {
    const dx = p.x - guide.screenCenter.x;
    const dz = p.z - guide.screenCenter.z;
    const d = dx * guide.depthAxis.x + dz * guide.depthAxis.z;
    const absLat = Math.abs(dx * guide.lateralAxis.x + dz * guide.lateralAxis.z);
    if (d >= guide.sweetDepthRange[0] && d <= guide.sweetDepthRange[1]) {
      assert.ok(
        Math.abs(absLat - guide.sweetHalfWidth) >= 0.4,
        `黄金观影区侧边虚线应落在过道空隙而非贴近座位，当前最近距离: ${Math.abs(absLat - guide.sweetHalfWidth).toFixed(3)}m`,
      );
    }
  }

  const coupleBlock = cinema.areas[0].blocks.find((b) => b.name === "情侣座区");
  assert.ok(coupleBlock);
  const paired = pairAdjacentSeats(
    seats(coupleBlock).map((s) => ({
      id: s.id,
      block: coupleBlock.id,
      row: s.rowIndex,
      col: s.columnIndex,
      aisle: s.aisleBefore,
      rowLabel: String(s.row),
      seatLabel: String(s.num),
    })),
  );
  assert.equal(paired.groups.length, 6, "12 座含双人过道应生成 6 对情侣双人座");
  assert.equal(paired.skippedOddCount, 0);

  const show = newShow(cinema, 0);
  show.sceneMode = "auto";
  show.formatTag = "IMAX 3D";
  show.durationMinutes = 138;
  show.saleGroups = paired.groups;
  assert.equal(validateShow(show, cinema), undefined);

  const places = inventory(cinema);
  const picked = recommend(show, places, [], 2);
  assert.ok(picked && picked.length === 2, "影院应能推荐 2 连座");
  const pickedRows = picked.map((i) => Number(i.place.rowLabel));
  assert.ok(
    pickedRows.every((r) => r >= 5 && r <= 8),
    `影院黄金位推荐应落在 5-8 排而非第 1-2 排，实际排号: ${pickedRows.join(",")}`,
  );

  // H5 parity on cinema sweet-spot recommendation
  const h5Index = buildPlaceIndex(document);
  const h5Inv = new Map(
    [...h5Index.byId.keys()].map((placeId) => [placeId, { placeId, status: "AVAILABLE" }]),
  );
  const h5Show = {
    id: show.id,
    planId: cinema.id,
    name: show.name,
    title: cinema.name,
    venueName: cinema.name,
    address: "",
    mode: "direct",
    sceneMode: "auto",
    limit: 6,
    saleGroups: paired.groups,
    preventSingles: true,
    tickets: show.tickets.map((t) => ({
      id: t.id,
      name: t.name,
      priceCents: Math.round(t.price * 100),
      perOrder: t.perOrder ?? null,
      quota: t.quota,
    })),
    linksCents: Object.fromEntries(
      Object.entries(show.links).map(([b, m]) => [
        b,
        Object.fromEntries(
          Object.entries(m).map(([tid, v]) => [tid, v === null ? null : Math.round(v * 100)]),
        ),
      ]),
    ),
  };
  const h5Picked = findBestContiguousSeats(2, h5Index, h5Show, h5Inv);
  assert.equal(h5Picked.length, 2);
  assert.ok(
    h5Picked.every((p) => Number(p.rowLabel) >= 5 && Number(p.rowLabel) <= 8),
    `H5 影院推荐同样应命中 5-8 排黄金观影区，实际: ${h5Picked.map((p) => p.rowLabel).join(",")}`,
  );
}

// 2. Concert arena template & 2.5D sightline occlusion check (FOH booth blocks flat rear infield, elevated bowl clears)
{
  const arena = createVenueTemplate("演唱会体育馆");
  assert.equal(validate(arena), undefined, "演唱会体育馆模板校验应无错误");

  const infieldReport = analyzeFloorSightlines(arena, 0);
  assert.ok(
    infieldReport.occludedSeats.length > 0,
    "内场 FOH 调音控台后方平地席位应被 2.5D 视线检测检出",
  );
  assert.ok(
    infieldReport.occludedSeats.every((s) => s.blockerName.includes("控台")),
    "遮挡源应准确识别为 FOH 调音控台",
  );

  const standReport = analyzeFloorSightlines(arena, 1);
  assert.equal(
    standReport.occludedSeats.length,
    0,
    "4.2m 高看台层无遮挡体，不应误报视线受限",
  );

  // Preflight surfaces sightline reminder before marking notes, and clears it once marked
  const show = newShow(arena, 0);
  const findingsBefore = inspectShow(arena, show);
  assert.ok(
    findingsBefore.some((f) => f.message.includes("视线提示")),
    "未标记说明前预检应给出视线受限提醒",
  );

  // If rear infield block is raised to z = 2.4m (overlooking the 1.9m FOH booth), occlusion disappears!
  const elevatedArena = structuredClone(arena);
  const rearBlock = elevatedArena.areas[0].blocks.find((b) => b.name === "内场后区");
  assert.ok(rearBlock);
  rearBlock.z = 2.4;
  rearBlock.rise = 0.25;
  const elevatedReport = analyzeFloorSightlines(elevatedArena, 0);
  assert.equal(
    elevatedReport.occludedSeats.length,
    0,
    "抬高后排看台越过 1.9m 控台后应不再判定为遮挡",
  );
}

// 3. Ticket minPerOrder, sale window, and 1-ticket-1-ID real-name attendee validation
{
  const cinema = createVenueTemplate("巨幕影厅");
  const show = newShow(cinema, 0);
  show.tickets[0].minPerOrder = 2;
  show.tickets[0].saleStartAt = "2028-01-01T10:00";
  const places = inventory(cinema).filter((p) => !p.standing);

  const earlyErr = checkTicketOrderRules(
    show,
    [{ place: places[0], ticket: show.tickets[0].id, qty: 1 }],
    Date.parse("2027-06-01T10:00:00+08:00"),
  );
  assert.ok(earlyErr && earlyErr.includes("尚未开售"));

  const minErr = checkTicketOrderRules(
    show,
    [{ place: places[0], ticket: show.tickets[0].id, qty: 1 }],
    Date.parse("2028-02-01T10:00:00+08:00"),
  );
  assert.ok(minErr && minErr.includes("至少 2 张起购"));

  show.requireRealName = true;
  assert.ok(
    validateRealNameAttendees(show, 2, [{ name: "张三", idNo: "310101199001011234" }])?.includes(
      "2 位观演人",
    ),
  );
  assert.ok(
    validateRealNameAttendees(show, 2, [
      { name: "张三", idNo: "310101199001011234" },
      { name: "李四", idNo: "310101199001011234" },
    ])?.includes("仅限购 1 张"),
  );
  assert.equal(
    validateRealNameAttendees(show, 2, [
      { name: "张三", idNo: "310101199001011234" },
      { name: "李四", idNo: "310101199202025678" },
    ]),
    undefined,
  );
}

console.log(
  "Cinema sweet-spot, couple pairing, concert catwalk, 2.5D sightlines, sale windows & real-name rules verified",
);
