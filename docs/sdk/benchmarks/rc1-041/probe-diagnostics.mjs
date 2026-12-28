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

/**
 * Dedicated RC.1 diagnostics, hysteresis, seatLabelPitch, and pixel-readback probe.
 * Kept separate from pure performance timing rounds (diagnostics: true).
 */
const repoRoot = process.argv[2] || resolve(import.meta.dirname, "../../../..");
const outFile = process.argv[3] || resolve(import.meta.dirname, "rc1-diagnostics-probe.json");

const req = createRequire(join(repoRoot, "apps/h5/package.json"));
const { chromium } = req("playwright");
const { createServer } = await import(
  pathToFileURL(join(repoRoot, "node_modules/vite/dist/node/index.js")).href
);
const { createVenueEngineAliases } = await import(
  resolve(repoRoot, "config/local-sdk-alias.mjs")
);
const sdkDist = resolve(repoRoot, "node_modules/@itagan/venue-engine/dist");
const pkgInfo = req(resolve(repoRoot, "node_modules/@itagan/venue-engine/package.json"));

const tempDir = realpathSync(mkdtempSync(join(tmpdir(), "ee-rc1-diag-")));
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

    const doc10k = toVenueDocument(makePlan(10000));
    const midSeat = doc10k.seats[Math.floor(doc10k.seats.length / 2)];

    /** Test 1: default 1.65x diagnostics across scales */
    const scaleDiag = [];
    for (const budget of [4, 2]) {
      const viewer = createSceneViewer(doc10k, {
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
        await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: z, durationMs: 120, onComplete: res }));
        await waitRaf(12);
        const diag = viewer.getRenderDiagnostics();
        scaleDiag.push({ chunkBudget: budget, targetScale: z, zoom: +viewer.zoom.toFixed(1), diag });
      }
      viewer.destroy();
    }

    /** Test 2: seatLabelPitch { showPx: 32, hidePx: 28 } */
    const pitchDiag = [];
    {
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
      await waitRaf(3);
      for (const z of [1.0, 1.3, 1.5, 1.6, 1.7, 2.0, 2.5]) {
        viewer.fit({ durationMs: 0 });
        await waitRaf(2);
        await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: z, durationMs: 80, onComplete: res }));
        await waitRaf(10);
        pitchDiag.push({ targetScale: z, zoom: +viewer.zoom.toFixed(1), diag: viewer.getRenderDiagnostics() });
      }
      viewer.destroy();
    }

    /** Test 3: Pixel readback confirming center seat digits differ between never vs settle */
    async function measureCenterInk(policy) {
      const viewer = createSceneViewer(doc10k, {
        profile: "compact",
        lod: {
          deferDetailDuringTransition: true,
          seatLabelPolicy: policy,
          detailLabelMinScale: 1.65,
        },
        markers: { labelMode: "external" },
      });
      await viewer.mount(host);
      await waitRaf(2);
      await new Promise((res) => viewer.focusSeat(midSeat.id, { minScale: 3.0, durationMs: 80, onComplete: res }));
      await waitRaf(14);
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
      let highContrast = 0;
      for (let i = 0; i < px.length; i += 4) {
        const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (l < 90) dark++;
        if (l < 90 || l > 235) highContrast++;
      }
      viewer.destroy();
      return { policy, darkPixels: dark, highContrastPixels: highContrast };
    }

    const inkNever = await measureCenterInk("never");
    const inkSettle = await measureCenterInk("settle");

    return {
      version,
      timestamp: new Date().toISOString(),
      scaleDiag,
      pitchDiag,
      pixelReadback: { inkNever, inkSettle, labelInkDelta: inkSettle.darkPixels - inkNever.darkPixels },
    };
  }, pkgInfo.version);

  writeFileSync(outFile, JSON.stringify(data, null, 2));
  console.log(`Saved ${outFile}`);
  console.log("Scale diagnostics (chunkBudget=4 vs 2):");
  console.table(
    data.scaleDiag.map((r) => ({
      budget: r.chunkBudget,
      z: r.targetScale,
      mode: r.diag?.detailMode,
      labels: r.diag?.seatLabels,
      pending: r.diag?.pendingChunks,
      painted: r.diag?.paintedChunks,
      rowB: r.diag?.rowTextureBytes,
      rowW: r.diag?.rowTextureWrites,
      cpuMs: r.diag?.cpuFrameMs != null ? +r.diag.cpuFrameMs.toFixed(2) : null,
      detMs: r.diag?.cpuDetailMs != null ? +r.diag.cpuDetailMs.toFixed(2) : null,
      skips: JSON.stringify(r.diag?.rowCacheSkippedReasons || {}),
    })),
  );
  console.log("seatLabelPitch (32/28):");
  console.table(
    data.pitchDiag.map((r) => ({
      z: r.targetScale,
      mode: r.diag?.detailMode,
      labels: r.diag?.seatLabels,
      painted: r.diag?.paintedChunks,
      rowB: r.diag?.rowTextureBytes,
    })),
  );
  console.log("Pixel readback:", data.pixelReadback);
} finally {
  await browser.close();
  await server.close();
  rmSync(tempDir, { recursive: true, force: true });
}
