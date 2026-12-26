import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** 在独立目录比较两种生产构建，避免污染开发者的 dist 和本地配置。 */
async function start(mode, root) {
  const config = {
    logLevel: "error",
    define: {
      "import.meta.env.VITE_DATA_SOURCE": JSON.stringify("mock"),
      "import.meta.env.VITE_H5_SEAT_NUMBERS": JSON.stringify(mode),
    },
    build: { outDir: join(root, mode) },
    preview: { host: "127.0.0.1", port: 0, strictPort: false },
  };
  await build(config);
  return preview(config);
}

/** 记录每次抬手后 320 ms 内的帧间隔，以及画布实际生成的数字字形。 */
function instrument() {
  const text = CanvasRenderingContext2D.prototype.fillText;
  const samples = [];
  window.zoomSamples = samples;
  CanvasRenderingContext2D.prototype.fillText = function (...args) {
    const sample = samples.at(-1);
    if (sample && /^\d+$/.test(args[0]) && /\b8px\b/.test(this.font)) sample.digits++;
    return text.apply(this, args);
  };
  window.addEventListener("pointerup", () => {
    const start = performance.now();
    const sample = { frames: [], digits: 0, done: false };
    samples.push(sample);
    let previous = start;
    /** 首次回调距抬手时间不足一帧，独立于后续完整帧间隔。 */
    function tick() {
      const now = performance.now();
      sample.frames.push(now - previous);
      previous = now;
      if (now - start < 320) requestAnimationFrame(tick);
      else sample.done = true;
    }
    requestAnimationFrame(tick);
  }, true);
}

/** 从同一张演示图逐级点击相邻贵宾席，检查身份和金额。 */
async function measure(browser, server, screenshot) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2,
  });
  try {
    await page.addInitScript(instrument);
    await page.goto(server.resolvedUrls.local[0] + "#/shows/demo-a/seats");
    await page.getByTestId("stage-floating").waitFor();
    await page.locator(".seat-map-surface canvas").waitFor();
    for (const [i, x, y] of [[0, 194, 414], [1, 217, 423]]) {
      await page.touchscreen.tap(x, y);
      await page.waitForFunction(index => window.zoomSamples[index]?.done, i, { timeout: 4000 });
      assert.equal(await page.getByTestId("selection-marker").count(), i + 1);
    }
    assert.match(await page.getByTestId("cart-drawer-trigger").innerText(), /1,760/);
    if (screenshot) {
      await mkdir("test-results", { recursive: true });
      await page.screenshot({ path: screenshot, scale: "css" });
    }
    return await page.evaluate(() => window.zoomSamples);
  } finally {
    await page.close();
  }
}

/** 交替运行，分别统计两次缩放，避免用平均帧率掩盖跨阈值的尖峰。 */
function summarize(samples) {
  const frames = samples.flatMap(s => s.frames.slice(1)).sort((a, b) => a - b);
  const peaks = samples.map(s => Math.max(...s.frames)).sort((a, b) => a - b);
  return {
    runs: samples.length,
    frames: frames.length,
    p95Ms: +frames[Math.ceil(frames.length * 0.95) - 1].toFixed(1),
    medianPeakMs: +peaks[Math.floor(peaks.length / 2)].toFixed(1),
    over33ms: frames.filter(t => t > 33.33).length,
    digits: samples.reduce((sum, s) => sum + s.digits, 0),
  };
}

const root = await mkdtemp(join(tmpdir(), "h5-zoom-"));
const servers = {};
const results = { auto: [], off: [] };
let browser;
try {
  for (const mode of Object.keys(results)) servers[mode] = await start(mode, root);
  browser = await chromium.launch({ channel: "chrome" });
  for (let i = 0; i < 5; i++) {
    for (const mode of i % 2 ? ["off", "auto"] : ["auto", "off"]) {
      const screenshot = i === 0 ? `test-results/zoom-${mode}.png` : undefined;
      results[mode].push(await measure(browser, servers[mode], screenshot));
    }
  }
  const rows = Object.entries(results).flatMap(([mode, runs]) =>
    [0, 1].map(i => ({ mode, tap: i + 1, ...summarize(runs.map(run => run[i])) })));
  console.table(rows);
  assert.ok(rows.some(r => r.mode === "auto" && r.digits > 0), "未触发座号绘制");
  assert.ok(rows.every(r => r.mode !== "off" || !r.digits), "仍有普通座号绘制");
} finally {
  await browser?.close();
  for (const server of Object.values(servers)) server.httpServer.close();
  await rm(root, { recursive: true });
}
