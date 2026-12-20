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
window.__sdk = { toVenueDocument, block, createSceneViewer };
`,
);

const sdkDist = resolve(repoRoot, "node_modules/@itagan/venue-engine/dist");
const server = await createServer({
  root: tempDir,
  resolve: {
    alias: {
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
    const { toVenueDocument, block, createSceneViewer } = window.__sdk;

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
      const viewer = createSceneViewer(doc, { preset: "performance", markers: { labelMode: "external" } });
      await viewer.mount(host);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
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
      viewer.destroy();
      out.push({ seats: doc.seats.length, projectMs, mountMs, fullStateMs, patchMs, selectMs, markerP95 });
    }

    // 20x rapid mount/destroy resource cleanup check
    const smallDoc = toVenueDocument(makePlan(500));
    for (let i = 0; i < 20; i++) {
      const v = createSceneViewer(smallDoc, { preset: "performance" });
      await v.mount(host);
      v.destroy();
    }
    const leftoverCanvas = host.querySelectorAll("canvas").length;

    return { out, leftoverCanvas };
  }, scales);

  assert.equal(results.leftoverCanvas, 0, "Expected 0 leftover canvas elements after 20 mount/destroy cycles");
  console.log("H5 PixiViewer Benchmark (Chrome 390x844 headless):");
  console.table(results.out);
  console.log(`20x mount/destroy leftover canvases: ${results.leftoverCanvas}`);
} finally {
  await browser.close();
  await server.close();
  rmSync(tempDir, { force: true, recursive: true });
}
