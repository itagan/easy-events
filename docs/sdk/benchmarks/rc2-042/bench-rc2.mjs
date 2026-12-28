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
 * EasyEvents benchmark suite for Venue Engine 0.40.0 vs 0.41.0-rc.1.
 *
 * Usage:
 *   node bench-suite.mjs <repoRoot> <outJson> [--scales=500,2000,5000,10000,30000,60000] [--repeats=5] [--rc1-extras] [--pixel-check]
 */
const args = process.argv.slice(2);
const repoRoot = args[0] || resolve(import.meta.dirname, "../../../..");
const outFile = args[1] || resolve(import.meta.dirname, "results.json");
const scalesArg = args.find((a) => a.startsWith("--scales="));
const repeatsArg = args.find((a) => a.startsWith("--repeats="));
const rc1Extras = args.includes("--rc1-extras");
const pixelCheck = args.includes("--pixel-check");
const budgetArg = args.find((a) => a.startsWith("--chunk-budget="));
const chunkBudget = budgetArg ? Number(budgetArg.split("=")[1]) : undefined;
const tagArg = args.find((a) => a.startsWith("--tag="));
const tag = tagArg ? tagArg.split("=")[1] : "default";
const sdkDistArg = args.find((a) => a.startsWith("--sdk-dist="));
const versionArg = args.find((a) => a.startsWith("--version="));

const targetScales = scalesArg
  ? scalesArg.split("=")[1].split(",").map(Number)
  : [500, 2000, 5000, 10000, 30000, 60000];
const repeats = repeatsArg ? Number(repeatsArg.split("=")[1]) : 5;

const req = createRequire(join(repoRoot, "apps/h5/package.json"));
const { chromium } = req("playwright");
const { createServer } = await import(
  pathToFileURL(join(repoRoot, "node_modules/vite/dist/node/index.js")).href
);
const { createVenueEngineAliases } = await import(
  resolve(repoRoot, "config/local-sdk-alias.mjs")
);
const sdkDist = sdkDistArg ? resolve(sdkDistArg.split("=")[1]) : resolve(repoRoot, "node_modules/@itagan/venue-engine/dist");
const pkgInfo = JSON.parse(
  readFileSync(resolve(repoRoot, "node_modules/@itagan/venue-engine/package.json"), "utf8"),
);

const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "ee-rc1-bench-")));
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

const browser = await chromium.launch({
  channel: "chrome",
  args: ["--enable-precise-memory-info"],
});

try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(() => Boolean(window.__sdk), null, { timeout: 15000 });

  const result = await page.evaluate(
    async ({ scales, repeats, version, rc1Extras, pixelCheck, chunkBudget, tag }) => {
      const { toVenueDocument, block, createSceneViewer } = window.__sdk;
      const host = document.getElementById("host");

      /** Deterministic multi-block venue plan generator */
      function makePlan(targetSeats) {
        const cols = 25;
        const rowsPerBlock = 20;
        const perBlock = cols * rowsPerBlock;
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
          id: `bench-${targetSeats}`,
          name: `Bench ${targetSeats}`,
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

      /** Percentile helper */
      function percentile(arr, p) {
        if (!arr.length) return 0;
        const s = [...arr].sort((a, b) => a - b);
        return +s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))].toFixed(2);
      }

      /** Median helper */
      function median(arr) {
        if (!arr.length) return 0;
        const s = [...arr].sort((a, b) => a - b);
        const mid = Math.floor(s.length / 2);
        return s.length % 2 === 1 ? +s[mid].toFixed(2) : +((s[mid - 1] + s[mid]) / 2).toFixed(2);
      }

      function waitRaf(n = 2) {
        return new Promise((res) => {
          let left = n;
          const step = () => (--left <= 0 ? res() : requestAnimationFrame(step));
          requestAnimationFrame(step);
        });
      }

      function makeLod(extra = {}) {
        const lod = {
          deferDetailDuringTransition: true,
          seatLabelPolicy: "settle",
          detailLabelMinScale: 1.65,
          ...extra,
        };
        if (typeof chunkBudget === "number") lod.chunkPaintBudgetMs = chunkBudget;
        return lod;
      }

      /** Read center patch pixel variance to detect label rendering */
      function sampleCanvasPatch() {
        const canvas = host.querySelector("canvas");
        if (!canvas) return null;
        const tmp = document.createElement("canvas");
        tmp.width = 64;
        tmp.height = 64;
        const ctx = tmp.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        const sx = Math.max(0, Math.floor(canvas.width / 2 - 32));
        const sy = Math.max(0, Math.floor(canvas.height / 2 - 32));
        ctx.drawImage(canvas, sx, sy, 64, 64, 0, 0, 64, 64);
        const data = ctx.getImageData(0, 0, 64, 64).data;
        let dark = 0;
        let bright = 0;
        for (let i = 0; i < data.length; i += 4) {
          const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (l < 80) dark++;
          else if (l > 210) bright++;
        }
        return { dark, bright };
      }

      /** Run one zoom transition + drag segment and record exact frame intervals */
      async function runRound(doc, midSeat, targetScale, lodOpts, opts = {}) {
        const paintState = { calls: 0, seats: 0, events: [] };
        const viewer = createSceneViewer(doc, {
          profile: "compact",
          lod: lodOpts,
          markers: { labelMode: "external" },
          onPaint(entityId, count) {
            paintState.calls++;
            paintState.seats += count;
            if (opts.onPaint) opts.onPaint(entityId, count);
          },
        });

        const tMount0 = performance.now();
        await viewer.mount(host);
        await waitRaf(2);

        // Measure mount to first correct hit on midSeat after focusing it to center
        await new Promise((res) => {
          viewer.focusSeat(midSeat.id, { minScale: Math.max(1.65, targetScale), durationMs: 0, onComplete: res });
        });
        await waitRaf(2);
        const hostRect = host.getBoundingClientRect();
        const centerClientX = hostRect.left + hostRect.width / 2;
        const centerClientY = hostRect.top + hostRect.height / 2;
        const hit = viewer.hitTest({ clientX: centerClientX, clientY: centerClientY });
        let firstHitOk = hit?.placeId === midSeat.id;
        if (!firstHitOk) {
          // Small spiral probe around center in case odd seat alignment shifts by a few px
          for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4], [8, 0], [-8, 0], [0, 8], [0, -8]]) {
            const h = viewer.hitTest({ clientX: centerClientX + dx, clientY: centerClientY + dy });
            if (h?.placeId === midSeat.id) { firstHitOk = true; break; }
          }
        }
        const mountToFirstHitMs = +(performance.now() - tMount0).toFixed(2);

        // Reset back to overview for timed zoom transition
        viewer.fit({ durationMs: 0 });
        await waitRaf(3);
        const prePaintCalls = paintState.calls;

        // Timed zoom transition
        const zoomFrames = [];
        const postFrames = [];
        let animDone = false;
        let completeAt = 0;
        let centerPaintAt = 0;
        let lastPaintAt = 0;
        let prev = performance.now();
        let lastCalls = paintState.calls;
        const postCallsPerFrame = [];

        opts.onPaint = (entityId) => {
          const now = performance.now();
          if (animDone) {
            lastPaintAt = now;
            if (!centerPaintAt && entityId === midSeat.entityId) centerPaintAt = now;
          }
        };

        await new Promise((res) => {
          function tick() {
            const now = performance.now();
            const dt = now - prev;
            prev = now;
            const fc = paintState.calls - lastCalls;
            lastCalls = paintState.calls;
            if (!animDone) {
              zoomFrames.push(dt);
            } else {
              postFrames.push(dt);
              postCallsPerFrame.push(fc);
            }
            if (postFrames.length >= 36) res();
            else requestAnimationFrame(tick);
          }
          viewer.focusSeat(midSeat.id, {
            minScale: targetScale,
            durationMs: 260,
            onComplete() {
              animDone = true;
              completeAt = performance.now();
            },
          });
          requestAnimationFrame(tick);
        });
        opts.onPaint = null;

        // Optional pixel diff check (separate from pure perf round)
        let centerPatchAfter = null;
        if (pixelCheck) {
          centerPatchAfter = sampleCanvasPatch();
        }

        // Timed drag segment (8 frames alternating/sweeping pan)
        const dragFrames = [];
        let dragPrev = performance.now();
        const dragCallsBefore = paintState.calls;
        for (let i = 0; i < 12; i++) {
          viewer.panBy(i % 2 === 0 ? 18 : -10, 6);
          await waitRaf(1);
          const now = performance.now();
          dragFrames.push(now - dragPrev);
          dragPrev = now;
        }
        const dragCalls = paintState.calls - dragCallsBefore;

        const zoomP95 = percentile(zoomFrames.slice(1), 0.95);
        const dragP95 = percentile(dragFrames.slice(1), 0.95);
        const budget = viewer.textureBudget();
        const diag = typeof viewer.getRenderDiagnostics === "function" ? viewer.getRenderDiagnostics() : null;
        const heapMb = performance.memory ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2) : 0;

        viewer.destroy();

        return {
          mountToFirstHitMs,
          firstHitOk,
          zoomP95Ms: zoomP95,
          dragP95Ms: dragP95,
          dragZoomP95MaxMs: +Math.max(zoomP95, dragP95).toFixed(2),
          zoomMaxMs: +Math.max(...zoomFrames.slice(1)).toFixed(2),
          postMaxMs: +Math.max(...postFrames).toFixed(2),
          postGt33: postFrames.filter((t) => t > 33.3).length,
          postCallsMaxPerFrame: Math.max(...postCallsPerFrame),
          postActiveFrames: postCallsPerFrame.filter((c) => c > 0).length,
          animCalls: paintState.calls - prePaintCalls,
          dragCalls,
          centerDigitReadyMs: centerPaintAt && completeAt ? +Math.max(0, centerPaintAt - completeAt).toFixed(2) : 0,
          fullRestoreMs: lastPaintAt && completeAt ? +Math.max(0, lastPaintAt - completeAt).toFixed(2) : 0,
          overviewKB: Math.round(budget.overviewBytes / 1024),
          rowKB: Math.round(budget.rowBytes / 1024),
          heapMb,
          diagnostics: diag,
          centerPatchAfter,
        };
      }

      /** Main scale matrix: focus 10k + 500, 2k, 5k, 30k, 60k */
      const scaleRows = [];
      for (const n of scales) {
        const plan = makePlan(n);
        const doc = toVenueDocument(plan);
        const midSeat = doc.seats[Math.floor(doc.seats.length / 2)];
        const rounds = [];
        for (let r = 0; r < repeats; r++) {
          rounds.push(await runRound(doc, midSeat, 3.0, makeLod(), {}));
        }
        scaleRows.push({
          seats: n,
          targetScale: 3.0,
          repeats,
          cold: rounds[0],
          warmMed: {
            mountToFirstHitMs: median(rounds.slice(1).map((x) => x.mountToFirstHitMs)),
            dragZoomP95MaxMs: median(rounds.slice(1).map((x) => x.dragZoomP95MaxMs)),
            centerDigitReadyMs: median(rounds.slice(1).map((x) => x.centerDigitReadyMs)),
            fullRestoreMs: median(rounds.slice(1).map((x) => x.fullRestoreMs)),
          },
          allMed: {
            mountToFirstHitMs: median(rounds.map((x) => x.mountToFirstHitMs)),
            zoomP95Ms: median(rounds.map((x) => x.zoomP95Ms)),
            dragP95Ms: median(rounds.map((x) => x.dragP95Ms)),
            dragZoomP95MaxMs: median(rounds.map((x) => x.dragZoomP95MaxMs)),
            centerDigitReadyMs: median(rounds.map((x) => x.centerDigitReadyMs)),
            fullRestoreMs: median(rounds.map((x) => x.fullRestoreMs)),
            postMaxMs: median(rounds.map((x) => x.postMaxMs)),
            postCallsMaxPerFrame: median(rounds.map((x) => x.postCallsMaxPerFrame)),
            postActiveFrames: median(rounds.map((x) => x.postActiveFrames)),
            rowKB: median(rounds.map((x) => x.rowKB)),
            overviewKB: median(rounds.map((x) => x.overviewKB)),
          },
          allHitOk: rounds.every((x) => x.firstHitOk),
          rounds,
        });
      }

      /** Threshold probes: 1.64x, 1.65x, 1.70x up and down on 10k (and 2k) */
      const thresholdRows = [];
      for (const n of scales.filter((s) => s === 2000 || s === 10000)) {
        const doc = toVenueDocument(makePlan(n));
        const midSeat = doc.seats[Math.floor(doc.seats.length / 2)];
        for (const z of [1.64, 1.65, 1.7]) {
          // Upward from overview
          const upRounds = [];
          for (let r = 0; r < repeats; r++) {
            upRounds.push(await runRound(doc, midSeat, z, makeLod(), {}));
          }
          thresholdRows.push({
            seats: n,
            direction: "up",
            targetScale: z,
            allMed: {
              dragZoomP95MaxMs: median(upRounds.map((x) => x.dragZoomP95MaxMs)),
              centerDigitReadyMs: median(upRounds.map((x) => x.centerDigitReadyMs)),
              fullRestoreMs: median(upRounds.map((x) => x.fullRestoreMs)),
              postMaxMs: median(upRounds.map((x) => x.postMaxMs)),
              postActiveFrames: median(upRounds.map((x) => x.postActiveFrames)),
              postCallsMaxPerFrame: median(upRounds.map((x) => x.postCallsMaxPerFrame)),
            },
            lastDiag: upRounds[upRounds.length - 1].diagnostics,
            rounds: upRounds,
          });
        }
      }

      /** RC.1 downward hysteresis probe (3.0 -> 1.70 -> 1.65 -> 1.64) on 10k */
      let downwardProbes = [];
      if (scales.includes(10000)) {
        const doc = toVenueDocument(makePlan(10000));
        const midSeat = doc.seats[Math.floor(doc.seats.length / 2)];
        const viewer = createSceneViewer(doc, {
          profile: "compact",
          lod: makeLod(),
          markers: { labelMode: "external" },
        });
        await viewer.mount(host);
        await waitRaf(2);
        for (const z of [3.0, 1.7, 1.65, 1.64, 1.65, 1.7]) {
          await new Promise((res) => {
            viewer.focusSeat(midSeat.id, { minScale: z, durationMs: 120, onComplete: res });
          });
          await waitRaf(10);
          const diag = typeof viewer.getRenderDiagnostics === "function" ? viewer.getRenderDiagnostics() : null;
          downwardProbes.push({
            scale: z,
            zoom: +viewer.zoom.toFixed(3),
            diagnostics: diag,
            budget: viewer.textureBudget(),
          });
        }
        viewer.destroy();
      }

      /** RC.1 seatLabelPitch probe (mixed density, rotated, curved, aisle, orphan) */
      let pitchProbes = null;
      if (rc1Extras) {
        const doc = toVenueDocument(makePlan(2000));
        const midSeat = doc.seats[Math.floor(doc.seats.length / 2)];
        const viewer = createSceneViewer(doc, {
          profile: "compact",
          lod: {
            deferDetailDuringTransition: true,
            seatLabelPolicy: "settle",
            seatLabelPitch: { showPx: 32, hidePx: 28 },
            ...(typeof chunkBudget === "number" ? { chunkPaintBudgetMs: chunkBudget } : {}),
          },
          markers: { labelMode: "external" },
        });
        await viewer.mount(host);
        await waitRaf(2);
        const steps = [];
        for (const z of [1.2, 1.4, 1.5, 1.6, 1.7, 1.5, 1.35, 1.2]) {
          await new Promise((res) => {
            viewer.focusSeat(midSeat.id, { minScale: z, durationMs: 80, onComplete: res });
          });
          await waitRaf(8);
          steps.push({
            requestedScale: z,
            actualZoom: +viewer.zoom.toFixed(3),
            diagnostics: typeof viewer.getRenderDiagnostics === "function" ? viewer.getRenderDiagnostics() : null,
          });
        }
        viewer.destroy();
        pitchProbes = { config: { showPx: 32, hidePx: 28, chunkBudget: chunkBudget ?? 4 }, steps };
      }

      return {
        version,
        tag,
        chunkBudget: chunkBudget ?? "default",
        timestamp: new Date().toISOString(),
        env: {
          viewport: "390x844",
          canvas: "390x620",
          dpr: 2,
          hasTouch: true,
          ua: navigator.userAgent,
        },
        scaleRows,
        thresholdRows,
        downwardProbes,
        pitchProbes,
      };
    },
    { scales: targetScales, repeats, version: versionArg ? versionArg.split("=")[1] : pkgInfo.version, rc1Extras, pixelCheck, chunkBudget, tag },
  );

  writeFileSync(outFile, JSON.stringify(result, null, 2));
  console.log(`Saved ${outFile} (version=${result.version}, tag=${result.tag})`);
  console.table(
    result.scaleRows.map((r) => ({
      seats: r.seats,
      hitOk: r.allHitOk,
      hitMs: r.allMed.mountToFirstHitMs,
      dzP95: r.allMed.dragZoomP95MaxMs,
      ctrMs: r.allMed.centerDigitReadyMs,
      rstMs: r.allMed.fullRestoreMs,
      postMax: r.allMed.postMaxMs,
      actFr: r.allMed.postActiveFrames,
      rowKB: r.allMed.rowKB,
    })),
  );
  if (result.thresholdRows.length) {
    console.log("Thresholds (up):");
    console.table(
      result.thresholdRows.map((r) => ({
        seats: r.seats,
        z: r.targetScale,
        dzP95: r.allMed.dragZoomP95MaxMs,
        ctrMs: r.allMed.centerDigitReadyMs,
        rstMs: r.allMed.fullRestoreMs,
        postMax: r.allMed.postMaxMs,
        actFr: r.allMed.postActiveFrames,
      })),
    );
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
}
