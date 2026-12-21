import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "vite";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "../../..");

const scaleArg = process.argv.find((a) => a.startsWith("--scale="));
const scales = scaleArg
  ? [Number(scaleArg.split("=")[1])]
  : [500, 2000, 10000, 30000, 60000];

const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "h5-bench-")));
mkdirSync(join(tempDir, "node_modules"), { recursive: true });
for (const dep of ["pixi.js"]) {
  symlinkSync(
    resolve(repoRoot, "node_modules", dep),
    join(tempDir, "node_modules", dep),
    "dir",
  );
}
writeFileSync(
  join(tempDir, "index.html"),
  `<!doctype html><html><body style="margin:0"><div id="host" style="width:390px;height:620px"></div><script type="module" src="/bench-entry.js"></script></body></html>`,
);
writeFileSync(
  join(tempDir, "bench-entry.js"),
  `import { toVenueDocument } from "@itagan/venue-engine";
import { block } from "@itagan/venue-engine/layout";
import { createSceneViewer } from "@itagan/venue-engine/profiles";
import { attachMap, seatMapCacheBudget } from "/@fs${join(repoRoot, "apps/h5/src/map/pixi.ts")}";
window.__sdk = { attachMap, seatMapCacheBudget, toVenueDocument, block, createSceneViewer };
`,
);

const sdkDist = resolve(repoRoot, "node_modules/@itagan/venue-engine/dist");
const server = await createServer({
  root: tempDir,
  resolve: {
    alias: {
      "@itagan/venue-engine/scene": join(sdkDist, "scene.js"),
      "@itagan/venue-engine/layout": join(sdkDist, "layout.js"),
      "@itagan/venue-engine/profiles": join(sdkDist, "profiles.js"),
      "@itagan/venue-engine": join(sdkDist, "index.js"),
    },
  },
  server: { host: "127.0.0.1", port: 0, fs: { allow: [repoRoot, tempDir] } },
  optimizeDeps: { include: ["pixi.js"] },
});
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: "chrome" });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(url);
  await page.waitForFunction(() => Boolean(window.__sdk), null, { timeout: 15000 });

  const results = await page.evaluate(async (targetScales) => {
    const { toVenueDocument, block, createSceneViewer, seatMapCacheBudget } = window.__sdk;

    function makePlan(targetSeats) {
      const cols = 25;
      const rowsPerBlock = 20;
      const seatsPerBlock = cols * rowsPerBlock; // 500
      const blockCount = Math.max(1, Math.ceil(targetSeats / seatsPerBlock));
      const blocks = [];
      for (let i = 0; i < blockCount; i++) {
        const b = block("rows", `B${i + 1}`, (i % 5) * 560, Math.floor(i / 5) * 520, "0", {
          rows: rowsPerBlock,
          cols,
          gap: 20,
          step: 22,
        });
        b.id = `blk-${i}`;
        b.seatNamespace = `ns-${i}`;
        blocks.push(b);
      }
      return {
        id: `bench-${targetSeats}`,
        name: `Bench ${targetSeats}`,
        version: 1,
        metersPerUnit: 0.03,
        bands: [{ id: "0", name: "Standard", color: "#10b981" }],
        areas: [{ id: "f1", name: "Main", elevation: 0, blocks }],
      };
    }

    const host = document.getElementById("host");
    const out = [];

    for (const target of targetScales) {
      const plan = makePlan(target);
      const t0 = performance.now();
      const doc = toVenueDocument(plan);
      const projectMs = +(performance.now() - t0).toFixed(1);

      const t1 = performance.now();
      let painted = 0;
      const viewer = createSceneViewer(doc, {
        preset: "performance",
        cacheBudget: seatMapCacheBudget,
        markers: { labelMode: "external" },
        onPaint() { painted++; },
      });
      await viewer.mount(host);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const checkBudget = () => {
        const { limits, overviewBytes, rowBytes, staticCanvasBytes } = viewer.textureBudget();
        if (limits.overviewBytes !== 4 * 1024 ** 2 || limits.rowBytes !== 12 * 1024 ** 2 ||
            limits.stampBytes !== 2 * 1024 ** 2 || overviewBytes > limits.overviewBytes ||
            rowBytes > limits.rowBytes || staticCanvasBytes > limits.stampBytes)
          throw Error("画布缓存超出场景预算");
        return { overviewBytes, rowBytes, staticCanvasBytes };
      };
      const initialCache = checkBudget();
      const mountMs = +(performance.now() - t1).toFixed(1);

      const t2 = performance.now();
      const palette = [
        ...(doc.presentation?.palette ?? []),
        { id: "__sold", color: "#d1d5db" },
      ];
      const states = new Map();
      for (let i = 0; i < doc.seats.length; i += 4) {
        states.set(doc.seats[i].id, { colorKey: "__sold" });
      }
      viewer.setPalette(palette);
      viewer.setSeatStates(states);
      await new Promise((r) => requestAnimationFrame(r));
      const fullStateMs = +(performance.now() - t2).toFixed(1);

      const t2b = performance.now();
      const patch = [];
      for (let i = 1; i < Math.min(doc.seats.length, 400); i += 4) {
        patch.push([doc.seats[i].id, { colorKey: "__sold" }]);
      }
      viewer.patchSeatStates(patch);
      await new Promise((r) => requestAnimationFrame(r));
      const patchMs = +(performance.now() - t2b).toFixed(1);

      const t3 = performance.now();
      viewer.select([doc.seats[1].id, doc.seats[2].id]);
      const selectMs = +(performance.now() - t3).toFixed(3);

      /** 预设与业务端相同，检查切换选座序号后下一帧的可见投影。 */
      const pins = doc.seats.slice(0, 2).map((seat, i) => ({
        id: "selection:" + seat.id, anchor: { kind: "seat", id: seat.id },
        label: String(i + 1), style: "selection",
      }));
      viewer.setMarkers(pins);
      await new Promise(r => requestAnimationFrame(r));
      if (viewer.projectMarkers().length !== 2) throw Error("选座序号未投影");
      const samples = [];
      for (let i = 0; i < 32; i++) {
        const start = performance.now();
        viewer.patchMarkers([[pins[0].id, { ...pins[0], label: String(i + 1) }]]);
        await new Promise(r => requestAnimationFrame(r));
        samples.push(performance.now() - start);
      }
      const markerP95 = +samples.sort((a,b) => a-b)[30].toFixed(1);
      let offscreenDraws, foregroundPaints;
      if (doc.seats.length >= 60000) {
        /**
         * 视口停在末座时更新首座。屏外补丁不得触发绘制，切回首座后应能读到新标签。
         * 可见角标更新只重绘覆盖瓦片，不重画底层座位。
         */
        const first = doc.seats[0].id, last = doc.seats.at(-1).id;
        const settle = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        viewer.focusSeat(last);
        viewer.setSeatOverlays(new Map(doc.seats.map(s => [s.id, { badgeColor: "#e11d48" }])));
        await settle();
        const draws = viewer.textureBudget().draws;
        viewer.patchSeatOverlays([[first, { label: "首", badgeColor: "#2563eb" }]]);
        await settle();
        offscreenDraws = viewer.textureBudget().draws - draws;
        painted = 0;
        viewer.patchSeatOverlays([[last, { label: "末", badgeColor: "#2563eb" }]]);
        await settle();
        foregroundPaints = painted;
        if (offscreenDraws || painted || viewer.textureBudget().draws !== draws + 1)
          throw Error("座位提示触发了多余绘制");
        if (!viewer.projectLabels().some(l => l.id === last && l.text === "末")) throw Error("末座提示缺失");
        viewer.focusSeat(first);
        await settle();
        if (!viewer.projectLabels().some(l => l.id === first && l.text === "首")) throw Error("屏外提示更新丢失");
      }
      const focusedCache = checkBudget();
      viewer.destroy();
      out.push({ initialCache, focusedCache, seats: doc.seats.length, projectMs, mountMs, fullStateMs, patchMs, selectMs, markerP95, offscreenDraws, foregroundPaints });
    }

    // 20x rapid mount/destroy resource cleanup check
    const smallDoc = toVenueDocument(makePlan(500));
    for (let i = 0; i < 20; i++) {
      const v = createSceneViewer(smallDoc, { preset: "performance" });
      await v.mount(host);
      v.destroy();
    }
    const leftoverCanvas = host.querySelectorAll("canvas").length;
    // 经过真实 H5 适配器挂载合成底图，移除底图后保留购物车标记。
    const image = document.createElement("canvas");
    const ctx = image.getContext("2d");
    ctx.fillStyle = "#ff00ff";
    ctx.fillRect(0, 0, image.width, image.height);
    const seat = smallDoc.seats[0];
    smallDoc.underlays = [{ floorId: seat.floorId, url: "local", width: 100, depth: 100 }];
    const state = { palette: smallDoc.presentation.palette, selected: [seat.id], styles: new Map() };
    const underlayImages = new Map([["local", image]]);
    const picked = [];
    let map, pins = [];
    await new Promise((ready, fail) => {
      map = window.__sdk.attachMap(host, smallDoc, { ...state, underlayImages },
        id => picked.push(id), ready, fail, undefined, items => { pins = items; });
    });
    map.focus(seat.id);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    window.__plan = { map, state, underlayImages, picked, pin: () => pins[0], getPin: () => pins[0]?.id, expected: "selection:" + seat.id };

    return { out, leftoverCanvas };
  }, scales);

  const sample = async () => {
    const png = await page.screenshot({clip:{x:5,y:5,width:1,height:1}});
    return page.evaluate(async src => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(0,0,1,1).data].slice(0,3);
    }, "data:image/png;base64," + png.toString("base64"));
  };
  assert.deepEqual(await sample(), [255,0,255]);
  /** 使用同一张解码图片反复切换显隐，确保不卸载画布、不清空选座序号。 */
  const original = await page.locator("#host canvas").elementHandle();
  for (const hideUnderlay of [true, false]) {
    await page.evaluate(async hideUnderlay => {
      const { map, state, underlayImages } = window.__plan;
      map.update({ ...state, underlayImages, hideUnderlay });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, hideUnderlay);
    assert.equal(await original.evaluate(el => el.isConnected), true);
    assert.equal(JSON.stringify(await sample()) === "[255,0,255]", !hideUnderlay);
  }
  const pin = await page.evaluate(() => window.__plan.pin());
  assert.equal(pin.interactive, true);
  await page.mouse.click(pin.x, pin.y);
  assert.deepEqual(await page.evaluate(() => window.__plan.picked), [
    await page.evaluate(() => window.__plan.state.selected[0]),
  ]);
  await page.mouse.click(pin.x, pin.y, {delay: 700});
  assert.equal(await page.evaluate(() => window.__plan.picked.length), 1);
  await page.evaluate(async () => {
    const { map, state } = window.__plan;
    map.update(state);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  assert.notDeepEqual(await sample(), [255,0,255]);
  assert.equal(await page.evaluate(() => {
    const { map, getPin, expected } = window.__plan;
    const retained = getPin() === expected;
    map.destroy();
    return retained && !document.querySelector("#host canvas");
  }), true);
  assert.equal(results.leftoverCanvas, 0, "Expected 0 leftover canvas elements after 20 mount/destroy cycles");
  console.log("H5 PixiViewer Benchmark (Chrome 390x844 headless):");
  console.table(results.out.map(({ initialCache, focusedCache, ...timings }) => timings));
  console.table(results.out.map(({ seats, initialCache, focusedCache }) => ({
    seats, initialOverviewBytes: initialCache.overviewBytes, ...focusedCache,
  })));
  console.log(`20x mount/destroy leftover canvases: ${results.leftoverCanvas}`);
} finally {
  await browser.close();
  await server.close();
  rmSync(tempDir, { force: true, recursive: true });
}
