import { resolve, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";

const repoRoot = process.argv[2] || resolve(import.meta.dirname, "../../../..");
const outFile = process.argv[3] || resolve(import.meta.dirname, "results-rc.json");
const benchMode = process.argv[4] || "rc2"; // "rc1" | "rc2"
const scalesArg = process.argv[5] || "500,2000,5000,10000,30000,60000";
const zoomArg = process.argv[6] || "0.8,1.1,1.65,3.0";
const targetScales = scalesArg.split(",").map(Number);
const targetZooms = zoomArg.split(",").map(Number);

const req = createRequire(join(repoRoot, "apps/h5/package.json"));
const { chromium } = req("playwright");
const { createServer } = await import(pathToFileURL(join(repoRoot, "node_modules/vite/dist/node/index.js")).href);
const { createVenueEngineAliases } = await import(resolve(repoRoot, "config/local-sdk-alias.mjs"));
const sdkDist = resolve(repoRoot, "node_modules/@itagan/venue-engine/dist");
const pkgInfo = req(resolve(repoRoot, "node_modules/@itagan/venue-engine/package.json"));

const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "h5-rc2-trans-")));
mkdirSync(join(tempDir, "node_modules"), { recursive: true });
symlinkSync(resolve(repoRoot, "node_modules/pixi.js"), join(tempDir, "node_modules/pixi.js"), "dir");
writeFileSync(
  join(tempDir, "index.html"),
  `<!doctype html><html><body style="margin:0"><div id="host" style="width:390px;height:620px"></div><script type="module" src="/entry.js"></script></body></html>`,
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
    async ({ scales, zooms, mode, version }) => {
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
          id: `t-${targetSeats}`,
          name: `T ${targetSeats}`,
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

      function statsOf(list) {
        if (!list.length) return { count: 0, avgFps: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, gt16: 0, gt33: 0, gt50: 0, gt100: 0 };
        const sorted = [...list].sort((a, b) => a - b);
        const sum = list.reduce((s, v) => s + v, 0);
        const pick = (p) => +sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * p) - 1))].toFixed(1);
        return {
          count: list.length,
          avgFps: +(1000 / (sum / list.length)).toFixed(1),
          p50Ms: pick(0.5),
          p95Ms: pick(0.95),
          p99Ms: pick(0.99),
          maxMs: +sorted[sorted.length - 1].toFixed(1),
          gt16: list.filter((t) => t > 16.7).length,
          gt33: list.filter((t) => t > 33.3).length,
          gt50: list.filter((t) => t > 50).length,
          gt100: list.filter((t) => t > 100).length,
        };
      }

      function median(arr) {
        if (!arr.length) return 0;
        const s = [...arr].sort((a, b) => a - b);
        return +s[Math.floor(s.length / 2)].toFixed(1);
      }

      async function waitRaf(n = 2) {
        for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r));
      }

      /**
       * Capture exact onComplete boundary:
       * - animFrames: from focusSeat call until onComplete
       * - postFirstMs: first rAF delta after onComplete
       * - post32Frames: 32 rAF frames after onComplete
       * - centerDigitReadyMs: time from onComplete to first paint of target entity
       * - fullRestoreMs: time from onComplete to last paint observed in 32-frame window
       */
      async function runSingleTransition(viewer, targetSeat, targetScale, paintState) {
        const animFrames = [];
        const postFrames = [];
        const postCallsPerFrame = [];
        let completeAt = 0;
        let animDone = false;
        let prev = performance.now();
        let lastFrameCalls = paintState.calls;
        let animCalls = 0;
        let postFirstMs = 0;
        let postFirstPaintDone = false;
        let centerPaintAt = 0;
        let lastPaintAt = 0;

        paintState.onPaintHook = (entityId) => {
          const now = performance.now();
          if (animDone) {
            lastPaintAt = now;
            if (!centerPaintAt && entityId === targetSeat.entityId) centerPaintAt = now;
          }
        };

        await new Promise((resolve) => {
          function tick() {
            const now = performance.now();
            const dt = now - prev;
            prev = now;
            const frameCalls = paintState.calls - lastFrameCalls;
            lastFrameCalls = paintState.calls;

            if (!animDone) {
              animFrames.push(dt);
            } else {
              if (!postFirstPaintDone) {
                postFirstPaintDone = true;
                postFirstMs = +dt.toFixed(1);
              }
              postFrames.push(dt);
              postCallsPerFrame.push(frameCalls);
            }

            if (postFrames.length >= 32) {
              resolve();
            } else {
              requestAnimationFrame(tick);
            }
          }
          viewer.focusSeat(targetSeat.id, {
            minScale: targetScale,
            durationMs: 260,
            onComplete() {
              animDone = true;
              completeAt = performance.now();
              animCalls = paintState.calls - paintState.baseCalls;
            },
          });
          requestAnimationFrame(tick);
        });

        paintState.onPaintHook = null;
        return {
          anim: statsOf(animFrames.slice(1)),
          post: statsOf(postFrames),
          postFirstMs,
          postMaxMs: postFrames.length ? +Math.max(...postFrames).toFixed(1) : 0,
          animCalls,
          postCalls: postCallsPerFrame.reduce((s, v) => s + v, 0),
          postCallsMaxPerFrame: postCallsPerFrame.length ? Math.max(...postCallsPerFrame) : 0,
          postActiveFrames: postCallsPerFrame.filter((c) => c > 0).length,
          centerDigitReadyMs: centerPaintAt && completeAt ? +Math.max(0, centerPaintAt - completeAt).toFixed(1) : 0,
          fullRestoreMs: lastPaintAt && completeAt ? +Math.max(0, lastPaintAt - completeAt).toFixed(1) : 0,
        };
      }

      const policies =
        mode === "rc1"
          ? [{ id: "settle", lod: { deferDetailDuringTransition: true, seatLabelPolicy: "settle", detailLabelMinScale: 1.65 } }]
          : [
              { id: "settle", lod: { deferDetailDuringTransition: true, seatLabelPolicy: "settle", detailLabelMinScale: 1.65 } },
              { id: "auto", lod: { deferDetailDuringTransition: true, seatLabelPolicy: "auto", detailLabelMinScale: 1.65 } },
              { id: "never", lod: { deferDetailDuringTransition: true, seatLabelPolicy: "never", detailLabelMinScale: 1.65 } },
              { id: "no_defer", lod: { deferDetailDuringTransition: false, seatLabelPolicy: "settle", detailLabelMinScale: 1.65 } },
            ];

      const rows = [];
      const repeats = 5;

      for (const n of scales) {
        const plan = makePlan(n);
        const doc = toVenueDocument(plan);
        const midSeat = doc.seats[Math.floor(doc.seats.length / 2)];

        for (const pol of policies) {
          // For auto/never/no_defer run full matrix on 10k/30k/60k & 3.0/1.1/0.8; settle runs ALL scales x ALL zooms x 5 repeats
          for (const targetScale of zooms) {
            if (pol.id !== "settle" && ![10000, 30000, 60000].includes(n)) continue;
            if (pol.id === "no_defer" && targetScale === 1.65) continue;

            const runs = [];
            let initMs = 0, mountMs = 0, state100Ms = 0, state1000Ms = 0, panCalls = 0, overviewKB = 0, rowKB = 0, heapMb = 0;

            for (let r = 0; r < repeats; r++) {
              const paintState = { calls: 0, seats: 0, baseCalls: 0, onPaintHook: null };
              const t0 = performance.now();
              const viewer = createSceneViewer(doc, {
                profile: "compact",
                lod: pol.lod,
                markers: { labelMode: "external" },
                onPaint(entityId, count) {
                  paintState.calls++;
                  paintState.seats += count;
                  paintState.onPaintHook?.(entityId, count);
                },
              });
              const tInit = +(performance.now() - t0).toFixed(1);
              const tM0 = performance.now();
              await viewer.mount(host);
              await waitRaf(2);
              const tMount = +(performance.now() - tM0).toFixed(1);
              paintState.baseCalls = paintState.calls;

              const tr = await runSingleTransition(viewer, midSeat, targetScale, paintState);
              runs.push(tr);

              if (r === 0) {
                initMs = tInit;
                mountMs = tMount;
                const b = viewer.textureBudget();
                overviewKB = Math.round(b.overviewBytes / 1024);
                rowKB = Math.round(b.rowBytes / 1024);

                const p0 = paintState.calls;
                for (let i = 0; i < 8; i++) {
                  viewer.panBy(i % 2 ? 20 : -16, 4);
                  await waitRaf(1);
                }
                panCalls = paintState.calls - p0;

                const t100 = performance.now();
                viewer.patchSeatStates(doc.seats.slice(0, 100).map((s) => [s.id, { color: "#cbd5e1" }]));
                await waitRaf(1);
                state100Ms = +(performance.now() - t100).toFixed(1);

                const t1000 = performance.now();
                viewer.patchSeatStates(doc.seats.slice(0, Math.min(1000, doc.seats.length)).map((s) => [s.id, { color: "#94a3b8" }]));
                await waitRaf(1);
                state1000Ms = +(performance.now() - t1000).toFixed(1);
                heapMb = performance.memory ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(1) : 0;
              }
              viewer.destroy();
            }

            const allPostFrames = runs.flatMap((x) => x.post.maxMs);
            rows.push({
              version,
              seats: n,
              policy: pol.id,
              targetScale,
              repeats,
              initMs,
              mountMs,
              animAvgFpsMed: median(runs.map((x) => x.anim.avgFps)),
              animP95Med: median(runs.map((x) => x.anim.p95Ms)),
              animTrueMaxMs: +Math.max(...runs.map((x) => x.anim.maxMs)).toFixed(1),
              animGt33Total: runs.reduce((s, x) => s + x.anim.gt33, 0),
              postFirstMed: median(runs.map((x) => x.postFirstMs)),
              postP50Med: median(runs.map((x) => x.post.p50Ms)),
              postP95Med: median(runs.map((x) => x.post.p95Ms)),
              postP99Med: median(runs.map((x) => x.post.p99Ms)),
              postMedPeakMs: median(allPostFrames),
              postTrueMaxMs: +Math.max(...allPostFrames).toFixed(1),
              postColdPeakMs: runs[0].postMaxMs,
              postWarmMedPeakMs: median(runs.slice(1).map((x) => x.postMaxMs)),
              postRoundsGt33: runs.filter((x) => x.post.gt33 > 0).length,
              postGt16Total: runs.reduce((s, x) => s + x.post.gt16, 0),
              postGt33Total: runs.reduce((s, x) => s + x.post.gt33, 0),
              postGt50Total: runs.reduce((s, x) => s + x.post.gt50, 0),
              postGt100Total: runs.reduce((s, x) => s + x.post.gt100, 0),
              animCallsMed: median(runs.map((x) => x.animCalls)),
              postCallsMed: median(runs.map((x) => x.postCalls)),
              postCallsMaxPerFrame: Math.max(...runs.map((x) => x.postCallsMaxPerFrame)),
              postActiveFramesMed: median(runs.map((x) => x.postActiveFrames)),
              centerDigitReadyMed: median(runs.map((x) => x.centerDigitReadyMs)),
              fullRestoreMed: median(runs.map((x) => x.fullRestoreMs)),
              fullRestoreMax: +Math.max(...runs.map((x) => x.fullRestoreMs)).toFixed(1),
              panCalls,
              state100Ms,
              state1000Ms,
              overviewKB,
              rowKB,
              heapMb,
            });
          }
        }
      }

      // 20x mount/destroy resource cleanup
      const doc5k = toVenueDocument(makePlan(5000));
      const h0 = performance.memory ? performance.memory.usedJSHeapSize : 0;
      for (let i = 0; i < 20; i++) {
        const v = createSceneViewer(doc5k, { profile: "compact" });
        await v.mount(host);
        await waitRaf(1);
        v.destroy();
      }
      const h1 = performance.memory ? performance.memory.usedJSHeapSize : 0;

      return {
        version,
        env: { viewport: "390x844", canvas: "390x620", dpr: 2, hasTouch: true, ua: navigator.userAgent },
        timestamp: new Date().toISOString(),
        rows,
        cleanup20x: {
          leftoverCanvas: host.querySelectorAll("canvas").length,
          heapDeltaMb: +((h1 - h0) / (1024 * 1024)).toFixed(2),
        },
      };
    },
    { scales: targetScales, zooms: targetZooms, mode: benchMode, version: pkgInfo.version },
  );

  writeFileSync(outFile, JSON.stringify(result, null, 2));
  console.log(`=== ${result.version} (${benchMode}) ===`);
  console.table(result.rows.map((r) => ({
    seats: r.seats,
    pol: r.policy,
    z: r.targetScale,
    animMax: r.animTrueMaxMs,
    postMedPk: r.postMedPeakMs,
    postMax: r.postTrueMaxMs,
    gt33Rds: `${r.postRoundsGt33}/${r.repeats}`,
    maxChF: r.postCallsMaxPerFrame,
    actFr: r.postActiveFramesMed,
    ctrMs: r.centerDigitReadyMed,
    rstMed: r.fullRestoreMed,
    rstMax: r.fullRestoreMax,
  })));
  console.log("Cleanup 20x:", result.cleanup20x);
} finally {
  await browser.close();
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
}
