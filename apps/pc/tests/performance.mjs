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
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector("canvas");
  await page.waitForSelector(".venue-minimap .minimap-svg");

  // Collapse and re-expand minimap
  await page.getByRole("button", { name: "收起鸟瞰图" }).click();
  await page.waitForSelector(".minimap-pill");
  await page.getByRole("button", { name: "展开鸟瞰小地图" }).click();
  const svg = page.locator(".venue-minimap .minimap-svg");
  await svg.waitFor();

  // Click near the left side of minimap and verify viewport rect moves
  const before = await page.locator(".minimap-view").getAttribute("x");
  const box = await svg.boundingBox();
  assert.ok(box && box.width > 50 && box.height > 30);
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.5);
  await page.waitForTimeout(100);
  const after = await page.locator(".minimap-view").getAttribute("x");
  assert.notEqual(before, after, "clicking minimap should move viewport rect");

  // Reset via minimap fit button
  await page.getByRole("button", { name: "适应全场" }).click();
  assert.deepEqual(errors, []);
  console.log("PC minimap toggle, navigation and fit verified");
} finally {
  await browser.close();
  await server.close();
}
