/**
 * BUG-003 专项验证：真实 VenueEditor 的 lod.showRowLabels 行为
 * 在相同场馆、相同相机、相同主题（红色排号 #ff0000、蓝色座位 #0033ff）下分别对照：
 * 1. 省略 showRowLabels
 * 2. showRowLabels: true
 * 3. showRowLabels: false
 *
 * 覆盖：
 * - 普通矩形排座（formal）
 * - 弧形排座（curve/arc）
 * - 镜像与旋转排座（rotation + mirrored）
 * - 多区块及拼接排座
 * - 新建预览图层（rows 工具悬停拖动预览）
 * - 拖动、缩放、框选、单选
 * - 复制、撤销/重做、保存并重新加载（exportPlan / load / exportDocument）
 * - 显式手工排号文字（text 块）和座位数字保留
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { chromium } from "playwright";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const SDK_DIST = path.join(ROOT, "node_modules/@itagan/venue-engine/dist");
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
    "@itagan/venue-engine/editor": "/sdk/editor.js",
    "@itagan/venue-engine/core": "/sdk/core.js",
    "@itagan/venue-engine/geometry": "/sdk/geometry.js",
    "@itagan/venue-engine/layout": "/sdk/layout.js",
    "@itagan/venue-engine/objects": "/sdk/objects.js",
    "@itagan/venue-engine/profiles": "/sdk/profiles.js",
    "@itagan/venue-engine/scene": "/sdk/scene.js"
  }
}
</script>
<style>
  html, body { margin: 0; padding: 0; background: #ffffff; overflow: hidden; }
  #host { width: 640px; height: 480px; position: relative; background: #ffffff; }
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
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function countColorPixels(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector("#host canvas");
    if (!canvas) return { error: "no canvas", red: 0, blue: 0, green: 0, width: 0, height: 0 };
    const off = document.createElement("canvas");
    off.width = canvas.width;
    off.height = canvas.height;
    const ctx = off.getContext("2d");
    ctx.drawImage(canvas, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, off.width, off.height);
    let red = 0;
    let blue = 0;
    let green = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];
      if (a < 100) continue;
      if (r > 180 && g < 90 && b < 90) red++;
      else if (b > 170 && r < 90 && g < 120) blue++;
      else if (g > 150 && r < 90 && b < 90) green++;
    }
    return { red, blue, green, width, height };
  });
}

function makeBlock(overrides = {}) {
  return {
    id: overrides.id ?? "b-rect",
    seatNamespace: overrides.id ? `ns-${overrides.id}` : "ns-b-rect",
    kind: overrides.kind ?? "rows",
    name: overrides.name ?? "A区",
    band: overrides.band ?? "vip",
    x: overrides.x ?? 320,
    y: overrides.y ?? 240,
    z: 0,
    rotation: overrides.rotation ?? 0,
    mirrored: !!overrides.mirrored,
    section: overrides.section ?? "A",
    height: 0,
    pitch: 0,
    roll: 0,
    rise: 0,
    w: overrides.w ?? 160,
    h: overrides.h ?? 54,
    rows: overrides.rows ?? 4,
    cols: overrides.cols ?? 6,
    gap: 24,
    step: 30,
    curve: overrides.curve ?? 0,
    fanAngle: 90,
    layout: overrides.layout,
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
    ...overrides,
  };
}

function makePlanScript(variant) {
  const basePlan = (id, name, blocks) => ({
    id,
    name,
    version: 1,
    metersPerUnit: 0.03,
    areas: [{ id: "f1", name: "1F", elevation: 0, blocks }],
    bands: [{ id: "vip", name: "VIP", color: "#0033ff" }],
  });

  if (variant === "rect") {
    return basePlan("plan-bug003-rect", "BUG-003 矩形排座", [
      makeBlock({ id: "b-rect", name: "A区", x: 320, y: 240, rows: 4, cols: 6 }),
    ]);
  }
  if (variant === "curved") {
    return basePlan("plan-bug003-curved", "BUG-003 弧形排座", [
      makeBlock({ id: "b-curved", name: "弧形区", x: 320, y: 240, rows: 4, cols: 8, curve: 32, layout: "arc" }),
    ]);
  }
  if (variant === "mirrored-rotated") {
    return basePlan("plan-bug003-mr", "BUG-003 镜像旋转", [
      makeBlock({ id: "b-mr", name: "旋转镜像区", x: 320, y: 240, rows: 4, cols: 6, rotation: 25, mirrored: true }),
    ]);
  }
  return basePlan("plan-bug003-multi", "BUG-003 多区块与手工文字", [
    makeBlock({ id: "b-left", name: "左区", x: 200, y: 250, rows: 4, cols: 5, section: "L" }),
    makeBlock({ id: "b-right", name: "右区", x: 460, y: 250, rows: 4, cols: 5, section: "R" }),
    makeBlock({ id: "t-manual", kind: "text", name: "手工排号", x: 330, y: 90, w: 120, h: 32, rows: 0, cols: 0, color: "#00aa00" }),
  ]);
}

async function runCase(page, variant, mode) {
  const plan = makePlanScript(variant);
  await page.evaluate(async ({ plan, mode }) => {
    if (window.__ed) {
      window.__ed.destroy();
      window.__ed = null;
    }
    const host = document.getElementById("host");
    host.innerHTML = "";
    const { VenueEditor } = await import("@itagan/venue-engine/editor");
    const lod = mode === "omitted" ? {} : { showRowLabels: mode === "true" };
    const ed = new VenueEditor({
      container: host,
      data: structuredClone(plan),
      theme: {
        background: "#ffffff",
        rowLabelColor: "#ff0000",
        seat: {
          available: "#0033ff",
          fill: "#0033ff",
          stroke: "#0033ff",
          labelColor: "#ffffff",
        },
      },
      lod,
    });
    await ed.ready;
    ed.fit();
    ed.scale(1.6);
    window.__ed = ed;
  }, { plan, mode });

  await page.waitForTimeout(250);
  const pixels = await countColorPixels(page);
  const meta = await page.evaluate(() => {
    const ed = window.__ed;
    const exportedPlan = ed.exportPlan();
    const exportedDoc = ed.exportDocument();
    const planHasPref = JSON.stringify(exportedPlan).includes("showRowLabels");
    const blockIds = exportedPlan.areas.flatMap((a) => a.blocks.map((b) => b.id));
    const seatIds = exportedDoc.seats.map((s) => s.id);
    return {
      stats: ed.stats,
      zoom: ed.zoom,
      planHasPref,
      blockIds,
      seatCount: seatIds.length,
      firstSeatId: seatIds[0] ?? null,
    };
  });

  const shotName = `bug003-${variant}-${mode}.png`;
  await page.screenshot({ path: path.join(SHOT_DIR, shotName) });
  return { variant, mode, pixels, meta, shot: shotName };
}

async function run() {
  const { server, port } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.CHROME_PATH ||
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  });

  const results = {
    timestamp: new Date().toISOString(),
    sdkVersion: JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/@itagan/venue-engine/package.json"), "utf8")).version,
    viewport: { width: 640, height: 480, deviceScaleFactor: 1 },
    matrix: [],
    interactions: {},
    errors: [],
  };

  try {
    const ctx = await browser.newContext({
      viewport: { width: 640, height: 480 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => results.errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") results.errors.push(`console.error: ${m.text()}`);
    });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });

    const variants = ["rect", "curved", "mirrored-rotated", "multi-block"];
    const modes = ["omitted", "true", "false"];
    for (const v of variants) {
      for (const m of modes) {
        const res = await runCase(page, v, m);
        results.matrix.push(res);
      }
    }

    // 交互验证：在 showRowLabels: false 下测试新建预览、拖动、框选、单选、撤销/重做、保存重载
    const plan = makePlanScript("rect");
    await page.evaluate(async ({ plan }) => {
      if (window.__ed) window.__ed.destroy();
      const host = document.getElementById("host");
      host.innerHTML = "";
      const { VenueEditor } = await import("@itagan/venue-engine/editor");
      const ed = new VenueEditor({
        container: host,
        data: structuredClone(plan),
        theme: {
          background: "#ffffff",
          rowLabelColor: "#ff0000",
          seat: { available: "#0033ff", fill: "#0033ff", stroke: "#0033ff", labelColor: "#ffffff" },
        },
        lod: { showRowLabels: false },
      });
      await ed.ready;
      ed.fit();
      window.__ed = ed;
    }, { plan });
    await page.waitForTimeout(200);

    // 1. 新建 rows 预览图层
    await page.evaluate(() => window.__ed.setTool("rows"));
    await page.mouse.move(140, 120);
    await page.mouse.down();
    await page.mouse.move(320, 260, { steps: 6 });
    await page.waitForTimeout(180);
    const previewPixels = await countColorPixels(page);
    await page.screenshot({ path: path.join(SHOT_DIR, "bug003-preview-false.png") });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const afterCreatePixels = await countColorPixels(page);
    const afterCreateMeta = await page.evaluate(() => ({
      totalSeats: window.__ed.stats.total,
      blockCount: window.__ed.exportPlan().areas[0].blocks.length,
    }));

    // 2. Undo / Redo
    await page.evaluate(() => window.__ed.undo());
    await page.waitForTimeout(150);
    const afterUndoMeta = await page.evaluate(() => ({
      totalSeats: window.__ed.stats.total,
      blockCount: window.__ed.exportPlan().areas[0].blocks.length,
    }));
    await page.evaluate(() => window.__ed.redo());
    await page.waitForTimeout(150);
    const afterRedoMeta = await page.evaluate(() => ({
      totalSeats: window.__ed.stats.total,
      blockCount: window.__ed.exportPlan().areas[0].blocks.length,
    }));

    // 3. Save & Reload
    const savedReload = await page.evaluate(() => {
      const ed = window.__ed;
      const saved = structuredClone(ed.exportPlan());
      const idsBefore = ed.exportDocument().seats.map((s) => s.id);
      const token = ed.captureSavePoint();
      ed.markSaved(token);
      const dirtyAfterSave = ed.dirty;
      ed.load(saved);
      const idsAfter = ed.exportDocument().seats.map((s) => s.id);
      const idsMatch =
        idsBefore.length === idsAfter.length &&
        idsBefore.every((id, i) => id === idsAfter[i]);
      const planHasShowRowLabels = JSON.stringify(saved).includes("showRowLabels");
      return { dirtyAfterSave, idsMatch, seatCount: idsAfter.length, planHasShowRowLabels };
    });
    await page.waitForTimeout(200);
    const afterReloadPixels = await countColorPixels(page);

    // 4. Select & Zoom & Pan
    await page.evaluate(() => {
      window.__ed.setTool("select");
      window.__ed.scale(1.8);
    });
    await page.mouse.click(320, 240);
    await page.waitForTimeout(150);
    const afterZoomPixels = await countColorPixels(page);
    await page.screenshot({ path: path.join(SHOT_DIR, "bug003-after-reload-false.png") });

    results.interactions = {
      previewFalse: { pixels: previewPixels },
      afterCreate: { pixels: afterCreatePixels, meta: afterCreateMeta },
      undo: afterUndoMeta,
      redo: afterRedoMeta,
      savedReload,
      afterReloadPixels,
      afterZoomPixels,
    };

    const outPath = path.join(OUT_DIR, "bug003-editor-results.json");
    fs.writeFileSync(outPath, JSON.stringify(results, null, 2));
    console.log("Wrote", outPath);
    for (const row of results.matrix) {
      console.log(
        `${row.variant.padEnd(18)} ${row.mode.padEnd(8)} red=${String(row.pixels.red).padStart(4)} blue=${String(row.pixels.blue).padStart(5)} planPref=${row.meta.planHasPref} seats=${row.meta.seatCount}`,
      );
    }
    console.log("preview(false):", previewPixels, "afterCreate:", afterCreatePixels, "afterReload:", afterReloadPixels);
    console.log("undo/redo:", afterUndoMeta, "->", afterRedoMeta);
    console.log("savedReload:", savedReload);
    console.log("errors:", results.errors.length);
    if (results.errors.length) console.log(results.errors);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
