import assert from "node:assert/strict";
import { toVenueDocument } from "@itagan/venue-engine";
import { seats } from "@itagan/venue-engine/layout";
import { createVenueTemplate } from "@ep/scenarios/templates";
import { resolveFloorEnvelopeConfig } from "@ep/scenarios/envelope";
import {
  collectBlockSeatWorldMeters,
  collectCinemaGuidesByFloor,
  createDisabledSeatTheme,
  drawCinemaGuideLayer,
  drawDashedLine,
  drawFloorEnvelopeLayer,
} from "@ep/scenarios/overlays";

/**
 * 创建轻量绘图指令记录器，用于在 Node 环境中无 DOM 验证叠加层输出。
 */
function createMockGraphics() {
  const ops = [];
  const g = {
    ops,
    clear() {
      ops.push(["clear"]);
      return g;
    },
    moveTo(x, y) {
      ops.push(["moveTo", x, y]);
      return g;
    },
    lineTo(x, y) {
      ops.push(["lineTo", x, y]);
      return g;
    },
    closePath() {
      ops.push(["closePath"]);
      return g;
    },
    fill(style) {
      ops.push(["fill", style]);
      return g;
    },
    stroke(style) {
      ops.push(["stroke", style]);
      return g;
    },
  };
  return g;
}

const mockFrame = {
  floorId: "floor-1",
  toDraw: (x, z) => ({ x: x * 20, y: z * 20 }),
  worldStrokeWidth: (px) => px * 0.5,
};

// 1. Regression test: mirrored asymmetric rotated block must match toVenueDocument world coords (no double-mirroring)
{
  const plan = createVenueTemplate("镜框剧场");
  const baseBlock = plan.areas[0].blocks.find((b) => b.kind === "rows");
  assert.ok(baseBlock, "镜框剧场应包含排座块");
  const mirroredBlock = {
    ...baseBlock,
    rows: 2,
    cols: 3,
    extra: 2,
    rowOffsets: [0, 40],
    rotation: 30,
    mirrored: true,
  };
  const testPlan = {
    ...plan,
    areas: [{ ...plan.areas[0], blocks: [mirroredBlock] }],
  };
  const doc = toVenueDocument(testPlan);
  const actual = collectBlockSeatWorldMeters(
    [{ b: mirroredBlock, list: seats(mirroredBlock) }],
    testPlan.metersPerUnit,
  );
  assert.equal(actual.length, doc.seats.length);
  for (let i = 0; i < doc.seats.length; i++) {
    assert.ok(
      Math.abs(actual[i].x - doc.seats[i].position.x) < 1e-6 &&
        Math.abs(actual[i].z - doc.seats[i].position.z) < 1e-6,
      `seat[${i}] 坐标不一致: actual=(${actual[i].x},${actual[i].z}) vs doc=(${doc.seats[i].position.x},${doc.seats[i].position.z})`,
    );
  }
}

// 2. createDisabledSeatTheme helper
{
  const theme = createDisabledSeatTheme("#64748b", { seatNumberRotation: "seat" });
  assert.equal(theme.seat.disabled.color, "#64748b");
  assert.equal(theme.seat.disabled.strike, true);
  assert.equal(theme.seat.disabled.showNote, false);
  assert.equal(theme.text?.seatNumber?.rotation, "seat");
}

// 3. drawDashedLine emits discrete segments
{
  const g = createMockGraphics();
  drawDashedLine(g, { x: 0, y: 0 }, { x: 25, y: 0 }, 6, 4);
  const moves = g.ops.filter((op) => op[0] === "moveTo");
  const lines = g.ops.filter((op) => op[0] === "lineTo");
  assert.equal(moves.length, 3);
  assert.equal(lines.length, 3);
  assert.equal(lines[2][1], 25);
}

// 4. drawFloorEnvelopeLayer respects enabled toggle & draws closed filled+stroked polygon
{
  const g = createMockGraphics();
  const disabledCfg = resolveFloorEnvelopeConfig({ enabled: false });
  assert.equal(
    drawFloorEnvelopeLayer(g, mockFrame, [{ x: 0, z: 0 }], disabledCfg),
    false,
  );
  const enabledCfg = resolveFloorEnvelopeConfig({
    enabled: true,
    fill: "#ffffff",
    stroke: "#d4dce2",
  });
  const drawn = drawFloorEnvelopeLayer(
    g,
    mockFrame,
    [
      { x: 0, z: 0 },
      { x: 2, z: 0 },
      { x: 2, z: 2 },
      { x: 0, z: 2 },
    ],
    enabledCfg,
  );
  assert.equal(drawn, true);
  assert.ok(g.ops.some((op) => op[0] === "closePath"));
  assert.ok(g.ops.some((op) => op[0] === "fill"));
  assert.ok(g.ops.some((op) => op[0] === "stroke"));
}

// 5. collectCinemaGuidesByFloor & drawCinemaGuideLayer
{
  const cinema = createVenueTemplate("巨幕影厅");
  const doc = toVenueDocument(cinema);
  const guides = collectCinemaGuidesByFloor(doc, "auto");
  const guide = guides.get(cinema.areas[0].id);
  assert.ok(guide, "应自动识别巨幕影厅引导区");
  const g = createMockGraphics();
  let polyCalls = 0;
  const drew = drawCinemaGuideLayer(
    g,
    mockFrame,
    guide,
    () => {
      polyCalls++;
    },
    {
      axisColor: "#94a3b8",
      axisWidth: 1.2,
      axisAlpha: 0.55,
      axisDashPx: 6,
      axisGapPx: 5,
      zoneFill: "#f43f5e",
      zoneFillAlpha: 0.035,
      zoneStroke: "#f43f5e",
      zoneStrokeWidth: 1.4,
      zoneStrokeAlpha: 0.62,
      zoneDashPx: 7,
      zoneGapPx: 5,
    },
  );
  assert.equal(drew, true);
  assert.equal(polyCalls, 1);
  assert.ok(g.ops.some((op) => op[0] === "closePath"));
}

console.log("Shared overlays, mirrored world coords, envelope and cinema guide layers verified");
