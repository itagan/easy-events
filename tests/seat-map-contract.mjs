import assert from "node:assert/strict";
import { toVenueDocument } from "@itagan/venue-engine";
import { block } from "@itagan/venue-engine/core";
import {
  DEFAULT_METERS_PER_UNIT,
  fromSeatMapDetail,
  inspectSeatMapCompatibility,
  toSeatMapSavePayload,
} from "../apps/pc/src/data/http/seatMapContract.ts";

/**
 * 构造覆盖排座、圆桌、站区、物体、分区边界、轮椅/陪同/备注/移除座与无损扩展字段的测试方案。
 */
function buildRichPlan() {
  const rowsBlock = block("rows", "A区", 40, 60, "b1", {
    rows: 2,
    cols: 4,
    gap: 20,
    step: 22,
    aisles: "2",
    curve: 12,
    extra: 1,
    letters: true,
    reverse: false,
    start: 1,
    first: 1,
    numbering: "consecutive",
    section: "池座",
    seatNamespace: "ns-a",
    rowBands: { "1": "b2" },
    mirrored: true,
    rowOffsets: [0, 8],
    overrides: {
      "0-0": { accessible: true, note: "无障碍通道旁" },
      "0-1": { companion: true },
      "0-2": { removed: true },
    },
  });
  rowsBlock.id = "blk-rows";

  const tableBlock = block("table", "VIP圆桌", 280, 80, "b1", {
    cols: 6,
    tableShape: "round",
  });
  tableBlock.id = "blk-table";

  const standingBlock = block("standing", "站立摇滚区", 420, 60, "b2", {
    capacity: 150,
    polygon: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
      { x: 0, y: 80 },
    ],
  });
  standingBlock.id = "blk-standing";

  const stageBlock = block("stage", "主舞台", 120, 10, "b1", {
    w: 200,
    h: 40,
    objectType: "stage",
  });
  stageBlock.id = "blk-stage";

  const boundaryBlock = block("boundary", "VIP边界", 0, 0, "b1", {
    polygon: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 150 },
      { x: 0, y: 150 },
    ],
  });
  boundaryBlock.id = "blk-boundary";

  return {
    id: "plan-map-1",
    name: "测试剧场母图",
    version: 1,
    metersPerUnit: 0.04,
    bands: [
      { id: "b1", name: "VIP", color: "#f59e0b" },
      { id: "b2", name: "标准", color: "#10b981" },
    ],
    areas: [
      {
        id: "area-1",
        name: "一层",
        elevation: 0,
        blocks: [rowsBlock, tableBlock, standingBlock, stageBlock, boundaryBlock],
      },
    ],
  };
}

// 1. 保存请求映射（必/推字段、座位展开一致性、价格带统计）
const plan = buildRichPlan();
const meta = {
  organizerId: "org-1001",
  projectId: "proj-2002",
  mapStatus: 1,
  isTemplate: 0,
  mapVersion: 3,
  sourceMapId: "tpl-9",
  remark: "首轮联调测试图",
};

const payload = toSeatMapSavePayload(plan, meta);
assert.equal(payload.organizerId, "org-1001");
assert.equal(payload.projectId, "proj-2002");
assert.equal(payload.mapName, "测试剧场母图");
assert.equal(payload.mapStatus, 1);
assert.equal(payload.isTemplate, 0);
assert.equal(payload.mapVersion, 3);
assert.equal(payload.sourceMapId, "tpl-9");
assert.equal(payload.remark, "首轮联调测试图");
assert.equal(payload.metersPerUnit, 0.04);

assert.equal(payload.areas.length, 1);
assert.equal(payload.areas[0].areaName, "一层");
assert.equal(payload.areas[0].displayOrder, 0);
assert.equal(payload.areas[0].blocks.length, 5);

const rowsDto = payload.areas[0].blocks.find((b) => b.blockType === "rows");
assert.ok(rowsDto);
assert.equal(rowsDto.sectionName, "池座");
assert.equal(rowsDto.rowCount, 2);
assert.equal(rowsDto.seatsPerRow, 4);
assert.equal(rowsDto.rowSpacing, 22);
assert.equal(rowsDto.seatSpacing, 20);
assert.equal(rowsDto.blockCurve, 12);
assert.equal(rowsDto.extraSeatsPerRow, 1);
assert.equal(rowsDto.rowLabelStyle, "letter");
assert.equal(rowsDto.numberingDirection, "ltr");
assert.equal(rowsDto.aislesAfterSeats, "2");
assert.equal(rowsDto.seatNamespace, "ns-a");
assert.deepEqual(rowsDto.rowBands, { "1": "b2" });
assert.equal(rowsDto.mirrored, true);
assert.deepEqual(rowsDto.rowOffsets, [0, 8]);
assert.deepEqual(rowsDto.removedSeatKeys, ["0-2"]);

const tableDto = payload.areas[0].blocks.find((b) => b.blockType === "table");
assert.ok(tableDto);
assert.equal(tableDto.blockShape, "round");
assert.equal(tableDto.chairCount, 6);

const standingDto = payload.areas[0].blocks.find((b) => b.blockType === "standing");
assert.ok(standingDto);
assert.equal(standingDto.blockCapacity, 150);
assert.equal(standingDto.blockPolygon?.length, 4);

const stageDto = payload.areas[0].blocks.find((b) => b.blockType === "stage");
assert.ok(stageDto);
assert.equal(stageDto.objectType, "stage");

// 座位与 SDK 投影一致
const sdkDoc = toVenueDocument(plan);
assert.equal(payload.seats.length, sdkDoc.seats.length);
const accSeat = payload.seats.find((s) => s.accessible);
assert.ok(accSeat);
assert.equal(accSeat.seatFlag, 2);
assert.equal(accSeat.seatNote, "无障碍通道旁");
const compSeat = payload.seats.find((s) => s.companion);
assert.ok(compSeat);
assert.equal(compSeat.seatFlag, 3);

// 价格带 seatCount 统计与展开座位一致
const bandTotal = payload.bands.reduce((sum, b) => sum + (b.seatCount ?? 0), 0);
assert.equal(bandTotal, payload.seats.length);
assert.equal(payload.bands[0].displayOrder, 0);
assert.equal(payload.bands[1].displayOrder, 1);

// 2. 兼容性检查（检测需后端补列字段）
const issues = inspectSeatMapCompatibility(plan);
const issueFields = new Set(issues.map((i) => i.field));
for (const expected of [
  "metersPerUnit",
  "boundary",
  "seatNamespace",
  "rowBands",
  "Override.removed",
  "mirrored",
  "rowOffsets",
]) {
  assert.ok(issueFields.has(expected), `expected compatibility issue for ${expected}`);
}
assert.equal(issues.find((i) => i.field === "seatNamespace")?.severity, "risk");
assert.equal(issues.find((i) => i.field === "Override.removed")?.severity, "risk");

// 3. 无损回显往返一致性
const restored = fromSeatMapDetail({
  ...payload,
  id: 9001,
});
assert.equal(restored.warnings.length, 0);
assert.equal(restored.meta.id, 9001);
assert.equal(restored.plan.metersPerUnit, 0.04);
const restoredDoc = toVenueDocument(restored.plan);
assert.equal(restoredDoc.seats.length, sdkDoc.seats.length);
for (let i = 0; i < sdkDoc.seats.length; i++) {
  assert.equal(restoredDoc.seats[i].id, sdkDoc.seats[i].id);
  assert.equal(restoredDoc.seats[i].rowLabel, sdkDoc.seats[i].rowLabel);
  assert.equal(restoredDoc.seats[i].seatLabel, sdkDoc.seats[i].seatLabel);
  assert.equal(restoredDoc.seats[i].accessible, sdkDoc.seats[i].accessible);
  assert.equal(restoredDoc.seats[i].companion, sdkDoc.seats[i].companion);
}

// 4. 缺省 metersPerUnit 安全降级并产生明确警告
const degraded = fromSeatMapDetail({
  ...payload,
  id: 9002,
  metersPerUnit: undefined,
});
assert.equal(degraded.plan.metersPerUnit, DEFAULT_METERS_PER_UNIT);
assert.equal(degraded.warnings.length, 1);
assert.match(degraded.warnings[0], /metersPerUnit/);

console.log("Seat map contract tests passed (save, echo, round-trip, compatibility warnings)");
