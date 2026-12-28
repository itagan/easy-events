import { resolve, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";

/**
 * Dedicated 0.41.0 final diagnostics, hysteresis (1.50x up/down), seatLabelPitch,
 * chunkPaintBudgetMs (4ms vs 2ms), continuous step-down via viewer.scale(), and
 * settle/auto/never policy verification probe.
 */
const repoRoot = process.argv[2] || resolve(import.meta.dirname, "../../../..");
const outFile = process.argv[3] || resolve(import.meta.dirname, "final-diagnostics-probe.json");

const req = createRequire(join(repoRoot, "apps/h5/package.json"));
const { chromium } = req("playwright");
const { createServer } = await import(
  pathToFileURL(join(repoRoot, "node_modules/vite/dist/node/index.js")).href
);
const { createVenueEngineAliases } = await import(
  resolve(repoRoot, "config/local-sdk-alias.mjs")
);
const sdkDist = resolve(repoRoot, "node_modules/@itagan/venue-engine/dist");
const pkgInfo = JSON.parse(
  readFileSync(resolve(repoRoot, "node_modules/@itagan/venue-engine/package.json"), "utf8"),
);

const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "ee-final-diag-")));
mkdirSync(join(tempDir, "node_modules"), { recursive: true });
symlinkSync(resolve(repoRoot, "node_modules/pixi.js"), join(tempDir, "node_modules/pixi.js"), "dir");
writeFileSync(
  join(tempDir, "index.html"),
  `<!doctype html><html><body style="margin:0"><div id="host" style="width:390px;height:620px;position:relative"></div><script type="module" src="/entry.js"></script></body></html>`,
);
writeFileSync(
  join(tempDir, "entry.js"),
  `import { toVenueDocument } from "@itagan/venue-engine";
import { block } from "@itagan/venue-engine/layout";
import { createSceneViewer } from "@itagan/venue-engine/profiles";
window.__sdk = { toVenueDocument, block, createSceneViewer };`,
);

const server = await createServer({
  root: tempDir,
  resolve: { alias: createVenueEngineAliases(sdkDist) },
  server: { host: "127.0.0.1", port: 0, fs: { allow: [repoRoot, tempDir] } },
  optimizeDeps: { include: ["pixi.js"] },
});
await server.listen();

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => Boolean(window.__sdk), null, { timeout: 15000 });

  const data = await page.evaluate(async (version) => {
    const { toVenueDocument, block, createSceneViewer } = window.__sdk;
    const host = document.getElementById("host");

    function makePlan(targetSeats) {
      const cols = 25, rowsPerBlock = 20, perBlock = cols * rowsPerBlock;
      const count = Math.max(1, Math.ceil(targetSeats / perBlock));
      const blocks = [];
      for (let i = 0; i < count; i++) {
        const b = block("rows", `B${i + 1}`, (i % 5) * 560, Math.floor(i / 5) * 520, String(i % 3), {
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
        id: `diag-${targetSeats}`,
        name: `Diag ${targetSeats}`,
        version: 1,
        metersPerUnit: 0.03,
        bands: [
          { id: "0", name: "VIP", color: "#f59e0b" },
          { id: "1", name: "STD", color: "#10b981" },
          { id: "2", name: "ECO", color: "#3b82f6" },
        ],
        areas: [{ id: "f1", name: "Main", elevation: 0, blocks }],
      };
    }

    function waitRaf(n = 2) {
      return new Promise((res) => {
        let left = n;
        const step = () => (--left <= 0 ? res() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      });
    }

    function settleToScale(viewer, targetScale) {
      const cur = viewer.getViewportMetrics().scale;
      if (Math.abs(cur - targetScale) > 1e-4) {
        viewer.scale(targetScale / cur);
      }
    }

    async function waitChunksSettled(viewer, maxFrames = 45, expectLabels = false) {
      const t0 = performance.now();
      let frames = 0;
      while (frames < maxFrames) {
        await waitRaf(1);
        frames++;
        const d = viewer.getRenderDiagnostics();
        const settled = d && d.pendingChunks === 0 && !d.overviewActive && !d.deferred;
        if (settled && (!expectLabels || d.seatLabels !== "deferred")) {
          return { frames, ms: +(performance.now() - t0).toFixed(2), diag: d };
        }
      }
      return { frames, ms: +(performance.now() - t0).toFixed(2), diag: viewer.getRenderDiagnostics() };
    }

    function centerHitCheck(viewer, midSeat) {
      const rect = host.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const hit = viewer.hitTest({ clientX: cx, clientY: cy });
      if (hit?.placeId === midSeat.id) return { ok: true, placeId: hit.placeId };
      for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4], [8, 0], [-8, 0], [0, 8], [0, -8]]) {
        const h = viewer.hitTest({ clientX: cx + dx, clientY: cy + dy });
        if (h?.placeId === midSeat.id) return { ok: true, placeId: h.placeId, offset: [dx, dy] };
      }
      return { ok: false, placeId: hit?.placeId ?? null };
    }

    /** Test 1: 2k and 10k diagnostics comparing chunkPaintBudgetMs 4ms vs 2ms */
    const scaleDiag = [];
    for (const seats of [2000, 10000]) {
      const doc = toVenueDocument(makePlan(seats));
      const midSeat = doc.seats[Math.floor(doc.seats.length / 2)];
      for (const budget of [4, 2]) {
        const viewer = createSceneViewer(doc, {
          profile: "compact",
          diagnostics: true,
          lod: {
            deferDetailDuringTransition: true,
            seatLabelPolicy: "settle",
            detailLabelMinScale: 1.65,
            chunkPaintBudgetMs: budget,
          },
          markers: { labelMode: "external" },
        });
        await viewer.mount(host);
        await waitRaf(3);
        for (const z of [1.64, 1.65, 1.7, 3.0]) {
          viewer.fit({ durationMs: 0 });
          await waitRaf(2);
          await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: z, durationMs: 0, onComplete: res }));
          await waitRaf(1);
          settleToScale(viewer, z);
          const settled = await waitChunksSettled(viewer, 30);
          scaleDiag.push({
            seats,
            chunkBudget: budget,
            targetScale: z,
            actualScale: +viewer.getViewportMetrics().scale.toFixed(3),
            restoreFrames: settled.frames,
            restoreMs: settled.ms,
            centerHit: centerHitCheck(viewer, midSeat),
            diag: settled.diag,
          });
        }
        viewer.destroy();
      }
    }

    /** Test 2: Continuous step-down from 3.0x -> 1.70x -> 1.65x -> 1.64x via viewer.scale() */
    const stepDown = [];
    {
      const doc10k = toVenueDocument(makePlan(10000));
      const midSeat = doc10k.seats[Math.floor(doc10k.seats.length / 2)];
      const viewer = createSceneViewer(doc10k, {
        profile: "compact",
        diagnostics: true,
        lod: {
          deferDetailDuringTransition: true,
          seatLabelPolicy: "settle",
          detailLabelMinScale: 1.65,
        },
        markers: { labelMode: "external" },
      });
      await viewer.mount(host);
      await waitRaf(2);
      await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: 3.0, durationMs: 0, onComplete: res }));
      await waitChunksSettled(viewer, 20);
      for (const z of [3.0, 1.7, 1.65, 1.64, 1.7, 1.64]) {
        settleToScale(viewer, z);
        const settled = await waitChunksSettled(viewer, 45, z >= 1.65);
        stepDown.push({
          targetScale: z,
          actualScale: +viewer.getViewportMetrics().scale.toFixed(3),
          seatLabels: settled.diag?.seatLabels,
          detailMode: settled.diag?.detailMode,
          pendingChunks: settled.diag?.pendingChunks,
        });
      }
      viewer.destroy();
    }

    /** Test 3: seatLabelPitch { showPx: 32, hidePx: 28 } hysteresis (1.50x up=hidden, down=visible) */
    const pitchHysteresis = [];
    {
      const doc10k = toVenueDocument(makePlan(10000));
      const midSeat = doc10k.seats[Math.floor(doc10k.seats.length / 2)];
      const viewer = createSceneViewer(doc10k, {
        profile: "compact",
        diagnostics: true,
        lod: {
          deferDetailDuringTransition: true,
          seatLabelPolicy: "settle",
          seatLabelPitch: { showPx: 32, hidePx: 28 },
        },
        markers: { labelMode: "external" },
      });
      await viewer.mount(host);
      await waitRaf(2);
      await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: 1.0, durationMs: 0, onComplete: res }));
      await waitChunksSettled(viewer, 20);
      const sequence = [
        { dir: "up", z: 1.0, expect: false },
        { dir: "up", z: 1.3, expect: false },
        { dir: "up", z: 1.5, expect: false },
        { dir: "up", z: 1.6, expect: true },
        { dir: "up", z: 1.7, expect: true },
        { dir: "down", z: 1.5, expect: true },
        { dir: "down", z: 1.45, expect: true },
        { dir: "down", z: 1.39, expect: false },
      ];
      for (const s of sequence) {
        settleToScale(viewer, s.z);
        const settled = await waitChunksSettled(viewer, 45, s.expect);
        pitchHysteresis.push({
          dir: s.dir,
          targetScale: s.z,
          actualScale: +viewer.getViewportMetrics().scale.toFixed(3),
          pitchPx: +(20 * s.z).toFixed(1),
          seatLabels: settled.diag?.seatLabels,
          detailMode: settled.diag?.detailMode,
          pendingChunks: settled.diag?.pendingChunks,
        });
      }
      viewer.destroy();
    }

    /** Test 4: Pixel readback for settle / auto / never policies + pan/zoom-further no-flicker check */
    const policyChecks = [];
    {
      const doc10k = toVenueDocument(makePlan(10000));
      const midSeat = doc10k.seats[Math.floor(doc10k.seats.length / 2)];
      for (const policy of ["never", "auto", "settle"]) {
        let paints = 0;
        const viewer = createSceneViewer(doc10k, {
          profile: "compact",
          diagnostics: true,
          lod: {
            deferDetailDuringTransition: true,
            seatLabelPolicy: policy,
            detailLabelMinScale: 1.65,
          },
          markers: { labelMode: "external" },
          onPaint() { paints++; },
        });
        await viewer.mount(host);
        await waitRaf(2);
        await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: 3.0, durationMs: 0, onComplete: res }));
        const settled = await waitChunksSettled(viewer, 25);
        const canvas = host.querySelector("canvas");
        const tmp = document.createElement("canvas");
        tmp.width = 160;
        tmp.height = 160;
        const ctx = tmp.getContext("2d", { willReadFrequently: true });
        const sx = Math.max(0, Math.floor(canvas.width / 2 - 80));
        const sy = Math.max(0, Math.floor(canvas.height / 2 - 80));
        ctx.drawImage(canvas, sx, sy, 160, 160, 0, 0, 160, 160);
        const px = ctx.getImageData(0, 0, 160, 160).data;
        let dark = 0;
        for (let i = 0; i < px.length; i += 4) {
          const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
          if (l < 90) dark++;
        }
        // Check zoom-further (3.0 -> 3.3) does not hide labels or cause excessive repaints
        const paintsBeforeZoom = paints;
        viewer.scale(3.3 / viewer.getViewportMetrics().scale);
        await waitRaf(4);
        const paintsAfterZoom = paints - paintsBeforeZoom;
        const diagAfterZoom = viewer.getRenderDiagnostics();
        viewer.destroy();
        policyChecks.push({
          policy,
          seatLabelsAt3x: settled.diag?.seatLabels,
          darkPixels: dark,
          paintsOnZoomFurther: paintsAfterZoom,
          seatLabelsAt33x: diagAfterZoom?.seatLabels,
        });
      }
    }

    return {
      version,
      timestamp: new Date().toISOString(),
      viewport: { width: 390, height: 844, dpr: 2, hasTouch: true },
      scaleDiag,
      stepDown,
      pitchHysteresis,
      policyChecks,
    };
  }, pkgInfo.version);

  writeFileSync(outFile, JSON.stringify(data, null, 2));
  console.log(`Saved ${outFile}`);
  console.log("Scale diagnostics (2k & 10k, budget 4ms vs 2ms):");
  console.table(
    data.scaleDiag.map((r) => ({
      seats: r.seats,
      budget: r.chunkBudget,
      z: r.targetScale,
      frames: r.restoreFrames,
      ms: r.restoreMs,
      labels: r.diag?.seatLabels,
      mode: r.diag?.detailMode,
      pending: r.diag?.pendingChunks,
      cpuMs: r.diag?.cpuFrameMs != null ? +r.diag.cpuFrameMs.toFixed(2) : null,
      detMs: r.diag?.cpuDetailMs != null ? +r.diag.cpuDetailMs.toFixed(2) : null,
      hitOk: r.centerHit.ok,
    })),
  );
  console.log("Continuous step-down via viewer.scale():");
  console.table(data.stepDown);
  console.log("seatLabelPitch (32/28) hysteresis:");
  console.table(data.pitchHysteresis);
  console.log("Policy checks (never / auto / settle):");
  console.table(data.policyChecks);
} finally {
  await browser.close();
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
}
