/**
 * REQ-001 (lod.showRowLabels), REQ-002 (theme.rowLabelColor), REQ-008 (projectRowRail anchor)
 * Real Chrome headless verification with pixel sampling, screenshots, hitTest反查, and latency stats.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { chromium } from "playwright";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const SDK_DIST = path.join(ROOT, "node_modules/@itagan/venue-engine/dist");
const PIXI_ESM = path.join(ROOT, "node_modules/pixi.js/dist/pixi.mjs");
const PIXI_DIR = path.join(ROOT, "node_modules/pixi.js/dist");
const OUT_DIR = import.meta.dirname;
const SHOT_DIR = path.join(OUT_DIR, "screenshots");
fs.mkdirSync(SHOT_DIR, { recursive: true });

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
<style>
  html, body { margin: 0; padding: 0; background: #ffffff; }
  #host { width: 390px; height: 560px; position: relative; overflow: hidden; }
</style>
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
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

/**
 * Helper to create a test VenueDocument in browser context via SDK core/layout
 */
function buildVenueFactorySource() {
  return `
    export function makeCinemaDoc({ mode = "straight", seatsPerRow = 18, rows = 10, rotation = 0, mirrored = false } = {}) {
      const m = 0.03;
      const entities = [];
      const seats = [];
      const floorId = "f1";
      const floors = [{ id: floorId, name: "1号厅", elevation: 0 }];
      if (mode === "multi-floor") {
        floors.push({ id: "f2", name: "2号厅", elevation: 4 });
      }

      const addBlock = (id, name, fId, cx, cz, rowCount, colsFn, opts = {}) => {
        const rot = opts.rotation ?? 0;
        const rad = (rot * Math.PI) / 180;
        const cos = Math.cos(rad), sin = Math.sin(rad);
        const pitchX = opts.pitchX ?? 0.9;
        const pitchZ = opts.pitchZ ?? 1.05;
        const curve = opts.curve ?? 0;
        entities.push({
          id, floorId: fId, kind: "rows", name,
          position: { x: cx, y: 0, z: cz },
          rotation: rot,
          width: 20, depth: rowCount * pitchZ + 1, height: 1,
          appearance: { color: "#4f7cac", mirrored: !!opts.mirrored },
        });
        for (let r = 0; r < rowCount; r++) {
          const cols = colsFn(r);
          const rowLabel = opts.letters ? String.fromCharCode(65 + r) : String(r + 1);
          const rowZ = (r - (rowCount - 1) / 2) * pitchZ;
          const stagX = opts.stagger && r % 2 === 1 ? pitchX * 0.5 : 0;
          for (let c = 0; c < cols; c++) {
            if (opts.skip && opts.skip(r, c)) continue;
            const norm = cols > 1 ? (c - (cols - 1) / 2) / ((cols - 1) / 2) : 0;
            const aisle = opts.aisleAt !== undefined && c >= opts.aisleAt ? 1.1 : 0;
            const lx = (c - (cols - 1) / 2) * pitchX + (opts.aisleAt !== undefined ? aisle - 0.55 : 0) + stagX;
            const lz = rowZ + curve * (1 - norm * norm);
            const wx = cx + lx * cos - lz * sin;
            const wz = cz + lx * sin + lz * cos;
            seats.push({
              id: id + "-r" + r + "-c" + c,
              entityId: id,
              floorId: fId,
              position: { x: wx, y: 0, z: wz },
              rotation: rot,
              rowLabel,
              seatLabel: String(c + 1),
              accessible: false,
              companion: false,
              aisleBefore: opts.aisleAt !== undefined && c === opts.aisleAt,
              rowIndex: r,
              columnIndex: c,
              localX: lx,
              styleId: "std",
            });
          }
        }
      };

      if (mode === "straight") {
        addBlock("blk-main", "主座区", floorId, 0, 0, rows, () => seatsPerRow, { rotation, mirrored });
      } else if (mode === "curved") {
        addBlock("blk-arc", "弧形影厅", floorId, 0, 0, rows, () => seatsPerRow, { curve: -2.4, rotation });
      } else if (mode === "tilted") {
        addBlock("blk-tilt", "倾斜影厅", floorId, 0, 0, rows, () => seatsPerRow, { rotation: 22, curve: -1.2 });
      } else if (mode === "staggered") {
        addBlock("blk-stag", "错位排", floorId, 0, 0, rows, () => seatsPerRow, { stagger: true });
      } else if (mode === "aisle") {
        addBlock("blk-aisle", "左右分区", floorId, 0, 0, rows, () => seatsPerRow, { aisleAt: Math.floor(seatsPerRow / 2) });
      } else if (mode === "broken") {
        addBlock("blk-broken", "断排缺席", floorId, 0, 0, rows, () => seatsPerRow, {
          skip: (r, c) => (r % 2 === 0 && c < 4) || (r === 3 && c >= 5 && c <= 9),
        });
      } else if (mode === "multi-block") {
        addBlock("blk-L", "左区", floorId, -10, 0, rows, () => 8, { letters: true });
        addBlock("blk-R", "右区", floorId, 10, 0, rows, () => 8, { letters: true });
      } else if (mode === "sparse-front") {
        addBlock("blk-sparse", "前疏后密", floorId, 0, 0, rows, (r) => r < 3 ? 6 : seatsPerRow);
      } else if (mode === "multi-floor") {
        addBlock("blk-f1", "1F", "f1", 0, 0, 6, () => 12);
        addBlock("blk-f2", "2F", "f2", 0, 0, 5, () => 10, { letters: true });
      }

      return {
        schemaVersion: 2,
        id: "doc-" + mode,
        name: "Test " + mode,
        coordinates: { unit: "m", up: "Y", plane: "XZ", rotation: "clockwise-degrees" },
        presentation: { metersPerUnit: m, palette: [{ id: "std", color: "#3b82f6" }] },
        floors,
        entities,
        seats,
      };
    }
  `;
}

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        const tick = () => {
          if (++i >= count) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    n,
  );
}

async function countColorPixels(page, rgbPred) {
  return page.evaluate((predStr) => {
    const pred = new Function("r", "g", "b", "a", `return (${predStr});`);
    const canvas = document.querySelector("#host canvas");
    if (!canvas) return -1;
    // Try drawing canvas to a 2d temp canvas (works if preserveDrawingBuffer or after screenshot)
    const tmp = document.createElement("canvas");
    tmp.width = canvas.width;
    tmp.height = canvas.height;
    const ctx = tmp.getContext("2d");
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, 0, tmp.width, tmp.height).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (pred(data[i], data[i + 1], data[i + 2], data[i + 3])) count++;
    }
    return count;
  }, rgbPred);
}

async function run() {
  const { server, port } = await startServer();
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });

  const results = {
    timestamp: new Date().toISOString(),
    req001: {},
    req002: {},
    req008: {
      modes: {},
      viewports: {},
      latency: {},
    },
  };

  try {
    // --- REQ-001 & REQ-002 pixel & dynamic theme verification ---
    const ctx = await browser.newContext({
      viewport: { width: 640, height: 640 },
      deviceScaleFactor: 2,
    });
    const page = await ctx.newPage();
    await page.goto(baseUrl, { waitUntil: "load" });
    page.on("pageerror", (e) => console.error("[pageerror]", e.message));
    await page.addScriptTag({ type: "module", content: `
      import { createSceneViewer } from "@itagan/venue-engine/profiles";
      window.__createSceneViewer = createSceneViewer;
      ${buildVenueFactorySource().replace(/export function /g, "window.makeCinemaDoc = function ")}
    ` });
    await page.waitForFunction(() => typeof window.makeCinemaDoc === "function" && typeof window.__createSceneViewer === "function", { timeout: 10000 });
    await page.evaluate(() => {
      const host = document.getElementById("host");
      host.style.width = "520px";
      host.style.height = "460px";
    });

    // Helper to mount a viewer and return canvas PNG + pixel stats via Playwright screenshot buffer (reliable for WebGL)
    const testVariant = async (name, docOpts, viewerOpts, patchAfter) => {
      await page.evaluate(async ({ docOpts, viewerOpts, patchAfter }) => {
        if (window.__v) { window.__v.destroy(); window.__v = null; }
        const doc = window.makeCinemaDoc(docOpts);
        const v = window.__createSceneViewer(doc, viewerOpts);
        window.__v = v;
        await v.mount(document.getElementById("host"));
        v.fit({ padding: 24 });
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        if (patchAfter) {
          v.patchAppearance(patchAfter);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
        }
      }, { docOpts, viewerOpts, patchAfter });
      await waitFrames(page, 6);
      const shotPath = path.join(SHOT_DIR, `${name}.png`);
      await page.locator("#host").screenshot({ path: shotPath });
      // Sample pixels inside browser using PNG data from screenshot via offscreen canvas? Simpler: decode inside evaluate using HTMLImageElement!
      const buf = fs.readFileSync(shotPath);
      const b64 = buf.toString("base64");
      const stats = await page.evaluate(async (base64) => {
        const img = new Image();
        img.src = "data:image/png;base64," + base64;
        await new Promise((res) => { img.onload = res; });
        const c = document.createElement("canvas");
        c.width = img.width; c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        let red = 0, blue = 0, darkGray = 0;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], gr = d[i + 1], b = d[i + 2];
          if (r > 180 && gr < 80 && b < 80) red++;
          if (b > 170 && r < 60 && gr < 120) blue++;
          if (r > 60 && r < 110 && gr > 90 && gr < 130 && b > 95 && b < 135) darkGray++;
        }
        return { width: c.width, height: c.height, red, blue, darkGray };
      }, b64);
      // Verify hitTest on a known seat works
      const hitCheck = await page.evaluate(() => {
        const v = window.__v;
        const rail = v.projectRowRail({ anchor: "viewport-left" });
        const first = rail[0];
        if (!first) return { railCount: 0, hitOk: false };
        const rect = document.getElementById("host").getBoundingClientRect();
        const hit = v.hitTest({ clientX: rect.left + first.screenX, clientY: rect.top + first.screenY });
        const seat = hit.placeId ? v.getSeat(hit.placeId) : null;
        return {
          railCount: rail.length,
          hitPlaceId: hit.placeId,
          hitRowLabel: seat?.rowLabel,
          expectedRowLabel: first.rowLabel,
          hitOk: seat?.rowLabel === first.rowLabel,
        };
      });
      return { shot: path.relative(OUT_DIR, shotPath), stats, hitCheck };
    };

    // REQ-001: omitted vs true vs false (vector quality & compact rowRaster)
    results.req001.vectorOmittedRed = await testVariant(
      "req001-vector-omitted-red",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { seatLabelPolicy: "settle" } },
    );
    results.req001.vectorTrueRed = await testVariant(
      "req001-vector-true-red",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true, seatLabelPolicy: "settle" } },
    );
    results.req001.vectorFalseRed = await testVariant(
      "req001-vector-false-red",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: false, seatLabelPolicy: "settle" } },
    );
    results.req001.compactFalseRed = await testVariant(
      "req001-compact-false-red",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "compact", renderProfile: "compact", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: false, seatLabelPolicy: "settle" } },
    );
    results.req001.compactTrueRed = await testVariant(
      "req001-compact-true-red",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "compact", renderProfile: "compact", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true, seatLabelPolicy: "settle" } },
    );

    // REQ-002: patchAppearance red -> blue (zero red residual!) on vector & compact + curved
    results.req002.vectorRedToBlue = await testVariant(
      "req002-vector-red-to-blue",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true } },
      { theme: { rowLabelColor: "#0033ff" } },
    );
    results.req002.compactRedToBlue = await testVariant(
      "req002-compact-red-to-blue",
      { mode: "straight", rows: 6, seatsPerRow: 10 },
      { profile: "compact", renderProfile: "compact", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true } },
      { theme: { rowLabelColor: "#0033ff" } },
    );
    results.req002.curvedRed = await testVariant(
      "req002-curved-red",
      { mode: "curved", rows: 6, seatsPerRow: 12 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true } },
    );
    results.req002.curvedRedToBlue = await testVariant(
      "req002-curved-red-to-blue",
      { mode: "curved", rows: 6, seatsPerRow: 12 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true } },
      { theme: { rowLabelColor: "#0033ff" } },
    );
    results.req002.rotatedRed = await testVariant(
      "req002-rotated-red",
      { mode: "tilted", rows: 6, seatsPerRow: 12 },
      { profile: "balanced", renderProfile: "quality", theme: { rowLabelColor: "#ff0000" }, lod: { showRowLabels: true } },
    );

    // --- REQ-008: projectRowRail anchor matrix ---
    const modes = [
      "straight",
      "curved",
      "tilted",
      "staggered",
      "aisle",
      "broken",
      "multi-block",
      "sparse-front",
      "multi-floor",
    ];
    for (const mode of modes) {
      const check = await page.evaluate(async (m) => {
        if (window.__v) { window.__v.destroy(); window.__v = null; }
        const doc = window.makeCinemaDoc({ mode: m, rows: 10, seatsPerRow: 18 });
        const v = window.__createSceneViewer(doc, {
          profile: "compact",
          renderProfile: "compact",
          lod: { showRowLabels: false, seatLabelPolicy: "settle" },
        });
        window.__v = v;
        const host = document.getElementById("host");
        host.style.width = "390px";
        host.style.height = "560px";
        await v.mount(host);
        v.fit({ padding: 12 });
        const rect = host.getBoundingClientRect();

        // Zoom to 2.0x and test pan left / center / right across all 4 anchor options
        const curScale = v.getViewportMetrics().scale;
        v.scale(2.0 / curScale);
        const panOffsets = [0, -140, 280, -140];
        const anchors = ["row-center", "viewport-left", "viewport-right", { screenX: 18 }];
        let totalChecks = 0;
        let hitMatches = 0;
        let maxErrPx = 0;
        let samples = [];

        for (const dx of panOffsets) {
          if (dx !== 0) v.panBy(dx, 0);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const metrics = v.getViewportMetrics();
          const wb = metrics.content.worldBounds;
          const sb = metrics.content.screenBounds;
          const sw = Math.max(1e-6, sb.maxX - sb.minX);
          const sh = Math.max(1e-6, sb.maxY - sb.minY);
          const ww = Math.max(1e-6, wb.maxX - wb.minX);
          const wh = Math.max(1e-6, wb.maxZ - wb.minZ);
          const toScreen = (wx, wz) => ({
            sx: sb.minX + ((wx - wb.minX) / ww) * sw,
            sy: sb.minY + ((wz - wb.minZ) / wh) * sh,
          });
          const curFloor = v.floorId;

          for (const anchor of anchors) {
            const items = v.projectRowRail({ anchor, floorId: curFloor });
            for (const item of items) {
              if (anchor === "row-center") continue; // row center can land on an aisle gap
              totalChecks++;
              const hit = v.hitTest({
                clientX: rect.left + item.screenX,
                clientY: rect.top + item.screenY,
              });
              const seat = hit.placeId ? v.getSeat(hit.placeId) : null;
              if (seat && seat.rowLabel === item.rowLabel) {
                hitMatches++;
              } else if (samples.length < 3) {
                samples.push({
                  anchor,
                  expected: item.rowLabel,
                  got: seat?.rowLabel ?? null,
                  x: +item.screenX.toFixed(2),
                  y: +item.screenY.toFixed(2),
                });
              }

              // Independent projection comparison for viewport-left / viewport-right / screenX
              const targetX =
                anchor === "viewport-left"
                  ? 0
                  : anchor === "viewport-right"
                    ? metrics.screen.width
                    : anchor.screenX;
              let best = null;
              for (const s of doc.seats) {
                if (s.floorId !== curFloor || s.rowLabel !== item.rowLabel) continue;
                const pt = toScreen(s.position.x, s.position.z);
                if (pt.sx < 0 || pt.sx > metrics.screen.width || pt.sy < 0 || pt.sy > metrics.screen.height) continue;
                const dist = Math.abs(pt.sx - targetX);
                if (!best || dist < best.dist) best = { ...pt, dist };
              }
              if (best) {
                const err = Math.hypot(best.sx - item.screenX, best.sy - item.screenY);
                if (err > maxErrPx) maxErrPx = err;
              }
            }
          }
        }
        return {
          mode: m,
          totalChecks,
          hitMatches,
          hitRate: totalChecks > 0 ? +(hitMatches / totalChecks * 100).toFixed(2) : 100,
          maxErrPx: +maxErrPx.toFixed(3),
          samples,
        };
      }, mode);
      results.req008.modes[mode] = check;
    }

    // Multi-viewport & multi-scale matrix (360 / 390 / 430, scales 1.0..4.0) + latency P95
    for (const width of [360, 390, 430]) {
      const vpRes = await page.evaluate(async (w) => {
        if (window.__v) { window.__v.destroy(); window.__v = null; }
        const doc = window.makeCinemaDoc({ mode: "curved", rows: 12, seatsPerRow: 20 });
        const v = window.__createSceneViewer(doc, {
          profile: "compact",
          renderProfile: "compact",
          lod: { showRowLabels: false, seatLabelPolicy: "settle" },
        });
        window.__v = v;
        const host = document.getElementById("host");
        host.style.width = `${w}px`;
        host.style.height = "640px";
        await v.mount(host);
        v.fit({ padding: 8 });
        const baseScale = v.getViewportMetrics().scale;
        const scales = [1.0, 1.64, 1.65, 1.70, 2.0, 3.0, 4.0];
        const perScale = [];
        const durations = [];
        for (const sc of scales) {
          const cur = v.getViewportMetrics().scale;
          v.scale(sc / cur);
          await new Promise((r) => requestAnimationFrame(r));
          const t0 = performance.now();
          const rail = v.projectRowRail({ anchor: "viewport-left" });
          const dt = performance.now() - t0;
          durations.push(dt);
          perScale.push({ scale: sc, visibleRows: rail.length, ms: +dt.toFixed(3) });
        }
        // Continuous 50-call P95
        const cont = [];
        for (let i = 0; i < 50; i++) {
          const t0 = performance.now();
          v.projectRowRail({ anchor: "viewport-left" });
          cont.push(performance.now() - t0);
        }
        cont.sort((a, b) => a - b);
        const p95 = cont[Math.floor(cont.length * 0.95)];
        const p50 = cont[Math.floor(cont.length * 0.5)];
        return { width: w, baseScale: +baseScale.toFixed(3), perScale, p50Ms: +p50.toFixed(3), p95Ms: +p95.toFixed(3) };
      }, width);
      results.req008.viewports[`w${width}`] = vpRes;
    }

    await ctx.close();
  } finally {
    await browser.close();
    server.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, "req001-002-008-results.json"), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
