import assert from "node:assert/strict";
import { chromium } from "playwright";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const sdkDir = resolve(__dirname, "../../../packages/venue-sdk/dist");

const MIME = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".html": "text/html",
  ".css": "text/css",
};

function startStaticServer() {
  return new Promise((res) => {
    const server = createServer((req, reply) => {
      const urlPath = (req.url || "/").split("?")[0];
      if (urlPath === "/") {
        reply.writeHead(200, { "Content-Type": "text/html" });
        reply.end(`<!doctype html><html><body style="margin:0"><div id="host" style="width:390px;height:620px"></div></body></html>`);
        return;
      }
      const file = resolve(sdkDir, "." + urlPath);
      if (file.startsWith(sdkDir) && existsSync(file)) {
        const ext = file.slice(file.lastIndexOf("."));
        reply.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
        reply.end(readFileSync(file));
        return;
      }
      reply.writeHead(404);
      reply.end("Not found");
    });
    server.listen(0, "127.0.0.1", () => {
      res({ server, url: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

const scaleArg = process.argv.find((a) => a.startsWith("--scale="));
const scales = scaleArg ? [Number(scaleArg.split("=")[1])] : [500, 2000, 10000];

const { server, url } = await startStaticServer();
const browser = await chromium.launch({ channel: "chrome" });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(url);

  const results = await page.evaluate(async (targetScales) => {
    const { toVenueDocument } = await import("/index.js");
    const { block } = await import("/layout.js");
    const { createPixiViewer } = await import("/viewer.js");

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
      const viewer = createPixiViewer(doc);
      await viewer.mount(host);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const mountMs = +(performance.now() - t1).toFixed(1);

      const t2 = performance.now();
      const palette = [
        ...(doc.presentation?.palette ?? []),
        { id: "__sold", color: "#d1d5db" },
      ];
      const styles = new Map();
      for (let i = 0; i < doc.seats.length; i += 4) {
        styles.set(doc.seats[i].id, "__sold");
      }
      viewer.setStyles(palette, (id, base) => styles.get(id) ?? base);
      await new Promise((r) => requestAnimationFrame(r));
      const styleMs = +(performance.now() - t2).toFixed(1);

      const t3 = performance.now();
      viewer.select([doc.seats[1].id, doc.seats[2].id]);
      const selectMs = +(performance.now() - t3).toFixed(3);

      viewer.destroy();
      out.push({ seats: doc.seats.length, projectMs, mountMs, styleMs, selectMs });
    }

    // 20x rapid mount/destroy resource cleanup check
    const smallDoc = toVenueDocument(makePlan(500));
    for (let i = 0; i < 20; i++) {
      const v = createPixiViewer(smallDoc);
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
  server.close();
}
