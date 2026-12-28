/**
 * 0.42.0 正式版扩充专项验证：
 * 1. REQ-008 扩充矩阵：
 *    - DPR 1 / 2 / 3
 *    - 横屏 (844x390) 与竖屏 (390x844)
 *    - 紧凑双区块同名排 (multi-block-tight)
 *    - 整排中心离屏但部分座位可见
 *    - 连续平移与缩放过程中的重叠检测 (overlap count) 与投影耗时
 * 2. createEditorProjection 逐席对照全量投影（新建、修改、删除、重排）
 * 3. 高频库存三路径对照（10k / 30k / 60k 席；1/100/1000 席；20x单席+全量；区分宿主构造耗时与 SDK 耗时）
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { toVenueDocument } from "@itagan/venue-engine";
import { createSceneSync, diffSeatStates } from "@itagan/venue-engine/scene";
import { createEditor, createEditorProjection } from "@itagan/venue-engine/core";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const SDK_DIST = path.join(ROOT, "node_modules/@itagan/venue-engine/dist");
const OUT_FILE = path.join(import.meta.dirname, "expanded-042-results.json");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      if (urlPath === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<script type="importmap">
{
  "imports": {
    "pixi.js": "/node_modules/pixi.js/dist/pixi.mjs",
    "@itagan/venue-engine": "/sdk/index.js",
    "@itagan/venue-engine/profiles": "/sdk/profiles.js",
    "@itagan/venue-engine/scene": "/sdk/scene.js"
  }
}
</script>
<style>html, body { margin: 0; padding: 0; background: #fff; } #host { position: relative; overflow: hidden; }</style>
</head>
<body><div id="host"></div></body>
</html>`);
        return;
      }
      if (urlPath.startsWith("/sdk/")) {
        const fp = path.join(SDK_DIST, urlPath.slice(5));
        if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          fs.createReadStream(fp).pipe(res);
          return;
        }
      }
      if (urlPath.startsWith("/node_modules/")) {
        const fp = path.join(ROOT, urlPath.slice(1));
        if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
          const ext = path.extname(fp);
          res.writeHead(200, { "Content-Type": MIME[ext] || "application/javascript; charset=utf-8" });
          fs.createReadStream(fp).pipe(res);
          return;
        }
      }
      res.writeHead(404);
      res.end("not found");
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function runInventoryThreePath(seatCount) {
  const mkBase = () => {
    const m = new Map();
    for (let i = 0; i < seatCount; i++) {
      m.set(`s-${i}`, { colorKey: i % 3 === 0 ? "a" : i % 3 === 1 ? "b" : "c" });
    }
    return m;
  };
  const makeTarget = () => {
    const states = new Map();
    return {
      states,
      setSeatStates(next) {
        states.clear();
        for (const [k, v] of next instanceof Map ? next : Object.entries(next)) {
          if (v) states.set(k, { ...v });
        }
      },
      patchSeatStates(patch) {
        for (const [k, v] of patch instanceof Map ? patch : Object.entries(patch)) {
          if (v === null) states.delete(k);
          else states.set(k, { ...v });
        }
      },
    };
  };

  const base = mkBase();

  // Path A: full Map snapshot diff (like existing app diffSeatStates)
  const targetA = makeTarget();
  const syncA = createSceneSync(targetA);
  syncA.seatStates.update(base);
  let hostTimeA = 0;
  let sdkTimeA = 0;
  let prevA = new Map(base);
  const tAStart = performance.now();
  for (let k = 0; k < 20; k++) {
    const h0 = performance.now();
    const next = new Map(prevA);
    next.set(`s-${k * 10}`, { colorKey: "sold" });
    hostTimeA += performance.now() - h0;
    const s0 = performance.now();
    const diff = diffSeatStates(prevA, next);
    syncA.seatStates.patch(diff);
    sdkTimeA += performance.now() - s0;
    prevA = next;
  }
  const h0A = performance.now();
  const fullA = new Map(prevA);
  fullA.set(`s-${seatCount - 1}`, { colorKey: "held" });
  hostTimeA += performance.now() - h0A;
  const s0A = performance.now();
  const diffFullA = diffSeatStates(prevA, fullA);
  syncA.seatStates.patch(diffFullA);
  sdkTimeA += performance.now() - s0A;
  const totalA = performance.now() - tAStart;

  // Path B: app-side known changed IDs patch
  const targetB = makeTarget();
  const syncB = createSceneSync(targetB);
  syncB.seatStates.update(base);
  let hostTimeB = 0;
  let sdkTimeB = 0;
  const tBStart = performance.now();
  for (let k = 0; k < 20; k++) {
    const h0 = performance.now();
    const patch = new Map([[`s-${k * 10}`, { colorKey: "sold" }]]);
    hostTimeB += performance.now() - h0;
    const s0 = performance.now();
    syncB.seatStates.patch(patch);
    sdkTimeB += performance.now() - s0;
  }
  const h0B = performance.now();
  const fullPatchB = new Map([[`s-${seatCount - 1}`, { colorKey: "held" }]]);
  hostTimeB += performance.now() - h0B;
  const s0B = performance.now();
  syncB.seatStates.patch(fullPatchB);
  sdkTimeB += performance.now() - s0B;
  const totalB = performance.now() - tBStart;

  // Path C: direct batch patch for 1 / 100 / 1000 seats
  const benchBatch = (n) => {
    const t = makeTarget();
    const s = createSceneSync(t);
    s.seatStates.update(base);
    const h0 = performance.now();
    const patch = new Map();
    for (let i = 0; i < n; i++) {
      patch.set(`s-${Math.min(seatCount - 1, i * Math.floor(seatCount / n))}`, { colorKey: "sold" });
    }
    const hostMs = performance.now() - h0;
    const s0 = performance.now();
    s.seatStates.patch(patch);
    const sdkMs = performance.now() - s0;
    return { hostMs: +hostMs.toFixed(3), sdkMs: +sdkMs.toFixed(3) };
  };

  // Parity check
  let parityOk = targetA.states.size === targetB.states.size;
  if (parityOk) {
    for (const [k, v] of targetA.states) {
      if (targetB.states.get(k)?.colorKey !== v.colorKey) {
        parityOk = false;
        break;
      }
    }
  }

  return {
    seatCount,
    pathA_fullDiff: { totalMs: +totalA.toFixed(2), hostMs: +hostTimeA.toFixed(2), sdkMs: +sdkTimeA.toFixed(2) },
    pathB_knownId: { totalMs: +totalB.toFixed(2), hostMs: +hostTimeB.toFixed(2), sdkMs: +sdkTimeB.toFixed(2) },
    speedupTotal: +(totalA / Math.max(0.01, totalB)).toFixed(2),
    speedupSdk: +(sdkTimeA / Math.max(0.01, sdkTimeB)).toFixed(2),
    batch1: benchBatch(1),
    batch100: benchBatch(100),
    batch1000: benchBatch(1000),
    parityOk,
  };
}

function runEditorProjectionCheck() {
  const mkPlan = (rows = 4, cols = 6) => ({
    id: "plan-proj-check",
    name: "Projection Parity",
    version: 1,
    metersPerUnit: 0.03,
    areas: [{
      id: "f1",
      name: "1F",
      elevation: 0,
      blocks: [
        {
          id: "b1",
          seatNamespace: "ns-b1",
          kind: "rows",
          name: "A区",
          band: "vip",
          x: 200,
          y: 200,
          z: 0,
          rotation: 0,
          section: "A",
          height: 0,
          pitch: 0,
          roll: 0,
          rise: 0,
          w: 160,
          h: 54,
          rows,
          cols,
          gap: 24,
          step: 30,
          curve: 0,
          extra: 0,
          start: 1,
          first: 1,
          letters: false,
          reverse: false,
          numbering: "continuous",
          aisles: "",
          capacity: 100,
          color: "#0033ff",
          overrides: {},
        },
        {
          id: "b2",
          seatNamespace: "ns-b2",
          kind: "rows",
          name: "B区",
          band: "vip",
          x: 450,
          y: 200,
          z: 0,
          rotation: 15,
          section: "B",
          height: 0,
          pitch: 0,
          roll: 0,
          rise: 0,
          w: 160,
          h: 54,
          rows: 3,
          cols: 5,
          gap: 24,
          step: 30,
          curve: 20,
          extra: 0,
          start: 1,
          first: 1,
          letters: false,
          reverse: false,
          numbering: "continuous",
          aisles: "",
          capacity: 100,
          color: "#00aa00",
          overrides: {},
        },
      ],
    }],
    bands: [{ id: "vip", name: "VIP", color: "#0033ff" }],
  });

  const hasCreateEditorProjection = typeof createEditorProjection === "function";
  if (!hasCreateEditorProjection) {
    return { available: false, reason: "not exported from @itagan/venue-engine/scene" };
  }
  const initialPlan = mkPlan(4, 6);
  const ed = createEditor(initialPlan);
  const proj = createEditorProjection(ed);
  const compareDocs = (label) => {
    const fullDoc = toVenueDocument(ed.exportPlan());
    const projDoc = proj.document;
    let mismatches = 0;
    if (fullDoc.seats.length !== projDoc.seats.length) {
      return { label, fullSeats: fullDoc.seats.length, projSeats: projDoc.seats.length, parityOk: false, mismatches: Math.abs(fullDoc.seats.length - projDoc.seats.length) };
    }
    for (let i = 0; i < fullDoc.seats.length; i++) {
      const a = fullDoc.seats[i];
      const b = projDoc.seats[i];
      if (a.id !== b.id || a.row !== b.row || a.seat !== b.seat || Math.abs(a.x - b.x) > 1e-6 || Math.abs(a.y - b.y) > 1e-6) {
        mismatches++;
      }
    }
    return { label, fullSeats: fullDoc.seats.length, projSeats: projDoc.seats.length, parityOk: mismatches === 0, mismatches };
  };

  const steps = [];
  steps.push(compareDocs("initial"));
  ed.execute({ blockId: "b1", op: "pose", value: { x: 260, y: 230 } });
  steps.push(compareDocs("after-move"));
  ed.execute({ blockId: "b1", op: "pose", value: { rotation: 12 } });
  steps.push(compareDocs("after-rotate"));
  ed.execute({ blockId: "b1", op: "rows", value: { rows: 5, cols: 7 } });
  steps.push(compareDocs("after-resize-rows"));
  ed.select(["b1"]);
  ed.duplicate();
  steps.push(compareDocs("after-duplicate"));
  ed.undo();
  steps.push(compareDocs("after-undo"));
  ed.redo();
  steps.push(compareDocs("after-redo"));
  proj.dispose();
  return {
    available: true,
    allParityOk: steps.every((s) => s.parityOk),
    steps,
  };
}

async function runExpandedReq008() {
  const { server, port } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });
  const cases = [
    { name: "portrait-dpr1", width: 390, height: 844, dpr: 1 },
    { name: "portrait-dpr2", width: 390, height: 844, dpr: 2 },
    { name: "portrait-dpr3", width: 390, height: 844, dpr: 3 },
    { name: "landscape-dpr2", width: 844, height: 390, dpr: 2 },
  ];
  const out = [];
  try {
    for (const c of cases) {
      const ctx = await browser.newContext({
        viewport: { width: c.width, height: c.height },
        deviceScaleFactor: c.dpr,
      });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
      const res = await page.evaluate(async ({ width, height }) => {
        const host = document.getElementById("host");
        host.style.width = `${width}px`;
        host.style.height = `${height - 120}px`;
        const { createSceneViewer } = await import("@itagan/venue-engine/profiles");
        // Tight two-block same row names + curved rows
        const m = 0.03;
        const entities = [];
        const seats = [];
        const addArc = (id, cx, rows, cols) => {
          entities.push({
            id, floorId: "f1", kind: "rows", name: id,
            position: { x: cx, y: 0, z: 0 }, rotation: 0,
            width: 14, depth: rows * 1.1, height: 1,
            appearance: { color: "#4f7cac" },
          });
          for (let r = 0; r < rows; r++) {
            for (let col = 0; col < cols; col++) {
              const norm = (col - (cols - 1) / 2) / ((cols - 1) / 2);
              seats.push({
                id: `${id}-r${r}-c${col}`,
                entityId: id,
                floorId: "f1",
                rowLabel: String(r + 1),
                seatLabel: String(col + 1),
                accessible: false,
                companion: false,
                aisleBefore: false,
                rowIndex: r,
                columnIndex: col,
                localX: (col - (cols - 1) / 2) * 0.9,
                styleId: "std",
                position: {
                  x: cx + (col - (cols - 1) / 2) * 0.9,
                  y: 0,
                  z: (r - (rows - 1) / 2) * 1.1 + 1.8 * (1 - norm * norm),
                },
                rotation: 0,
              });
            }
          }
        };
        addArc("blk-L", -6, 10, 12);
        addArc("blk-R", 6, 10, 12);
        const doc = {
          schemaVersion: 2,
          id: "expanded-req008",
          name: "Expanded REQ-008",
          coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
          presentation: { metersPerUnit: m, palette: [{ id: "std", color: "#4f7cac" }] },
          floors: [{ id: "f1", name: "1号厅", elevation: 0 }],
          entities,
          seats,
        };
        const viewer = createSceneViewer(doc, {
          profile: "compact",
          lod: { showRowLabels: false },
        });
        await viewer.mount(host);
        viewer.fit();
        viewer.scale(2.4);
        const panSteps = [-160, -80, 0, 80, 160];
        let totalChecks = 0;
        let hitMatches = 0;
        let overlaps = 0;
        const times = [];
        for (const dx of panSteps) {
          viewer.panBy(dx, 0);
          const t0 = performance.now();
          const rail = viewer.projectRowRail({
            anchor: "viewport-left",
            floorId: "f1",
            seatPitchMeters: 0.9,
            minHeight: 14,
            maxHeight: 48,
          });
          times.push(performance.now() - t0);
          // Count vertical overlaps within rail
          const sorted = [...rail].sort((a, b) => a.screenY - b.screenY);
          for (let i = 1; i < sorted.length; i++) {
            const prevBottom = sorted[i - 1].screenY + sorted[i - 1].height / 2;
            const currTop = sorted[i].screenY - sorted[i].height / 2;
            if (currTop < prevBottom - 0.5) overlaps++;
          }
          const rect = host.getBoundingClientRect();
          for (const item of rail) {
            totalChecks++;
            const hit = viewer.hitTest({
              clientX: rect.left + item.screenX,
              clientY: rect.top + item.screenY,
            });
            if (hit?.placeId) {
              const seat = viewer.getSeat(hit.placeId);
              if (seat && seat.rowLabel === item.rowLabel) hitMatches++;
            }
          }
          viewer.panBy(-dx, 0);
        }
        viewer.destroy();
        times.sort((a, b) => a - b);
        return {
          totalChecks,
          hitMatches,
          overlaps,
          p50Ms: +times[Math.floor(times.length * 0.5)].toFixed(2),
          p95Ms: +times[Math.min(times.length - 1, Math.floor(times.length * 0.95))].toFixed(2),
        };
      }, { width: c.width, height: c.height });
      out.push({ ...c, ...res });
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
  return out;
}

async function run() {
  const results = {
    timestamp: new Date().toISOString(),
    sdkVersion: JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/@itagan/venue-engine/package.json"), "utf8")).version,
    inventoryThreePath: {
      s10k: runInventoryThreePath(10000),
      s30k: runInventoryThreePath(30000),
      s60k: runInventoryThreePath(60000),
    },
    editorProjection: runEditorProjectionCheck(),
    expandedReq008: await runExpandedReq008(),
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
