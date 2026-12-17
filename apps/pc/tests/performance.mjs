import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
process.env.VITE_DATA_SOURCE = "mock";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, strictPort: false, open: false },
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector("canvas");
  const root = process.cwd().split("/apps/pc")[0];
  const result = await page.evaluate(async (root) => {
    const { paintShape } = await import(
      "/@fs/" + root + "/packages/venue-renderer/src/render.ts"
    );
    const { block, geometry } = await import(
      "/@fs/" + root + "/packages/venue-model/src/index.ts"
    );
    const shape = geometry(
      block("rows", "主厅", 0, 0, "a", { rows: 100, cols: 150 }),
    );
    const bands = [{ id: "a", color: "#248d86", name: "标准席" }];
    function measure(clip) {
      const times = [];
      let children;
      for (let i = 0; i < 7; i++) {
        const start = performance.now();
        const node = paintShape(shape, bands, new Set(), true, false, clip);
        times.push(performance.now() - start);
        children = node.children.length;
        node.destroy({ children: true });
      }
      return {
        seats: shape.list.length,
        children,
        medianMs: times.sort((a, b) => a - b)[3],
      };
    }
    return {
      full: measure(),
      clipped: measure({ x: -420, y: -320, right: 420, bottom: 320 }),
    };
  }, root);
  console.log(result);
  assert.equal(result.clipped.seats, 15000);
  assert.ok(result.full.children >= 15000);
  assert.ok(result.clipped.children < 2000 && result.clipped.children > 1000);
} finally {
  await browser.close();
  await server.close();
}
