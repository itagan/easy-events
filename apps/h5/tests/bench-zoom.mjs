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

/** 记录每次抬手后动画期（0–320ms）与动画后（320–620ms）的帧间隔，避免漏掉补绘尖峰。 */
function instrument() {
  const samples = [];
  window.zoomSamples = samples;
  window.addEventListener("pointerup", () => {
    const start = performance.now();
    const sample = { animFrames: [], postFrames: [], done: false };
    samples.push(sample);
    let previous = start;
    /** 首次回调距抬手时间不足一帧，统计时单独剥离。 */
    function tick() {
      const now = performance.now();
      const dt = now - previous;
      const elapsed = now - start;
      previous = now;
      if (elapsed <= 320) sample.animFrames.push(dt);
      else sample.postFrames.push(dt);
      if (elapsed < 620) requestAnimationFrame(tick);
      else sample.done = true;
    }
    requestAnimationFrame(tick);
  }, true);
}

/** 计算给定帧间隔数组的分位值与长帧次数。 */
function stats(list) {
  if (!list.length) return { p95Ms: 0, longestMs: 0, over33ms: 0 };
  const sorted = [...list].sort((a, b) => a - b);
  return {
    p95Ms: +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(1),
    longestMs: +sorted[sorted.length - 1].toFixed(1),
    over33ms: sorted.filter((t) => t > 33.33).length,
  };
}

/**
 * 读取实际合成截图（DPR 2）中未选普通席内部数字区域的像素对比度，
 * 避免依赖 fillText 计数导致字形复用误报，也不与选中序号徽标混淆。
 */
async function inspectUnselectedSeatPixels(page, targetCss, halfBoxCss = 6) {
  const pngBuffer = await page.screenshot({ animations: "disabled" });
  const base64 = pngBuffer.toString("base64");
  return page.evaluate(
    async ({ b64, target, halfBox }) => {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "image/png" });
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(bitmap, 0, 0);
      const dpr = bitmap.width / window.innerWidth;
      const xScan = Math.round(target.x * dpr);
      const yStart = Math.round(target.y * dpr);
      // 从徽标中心正下方扫描，自动锁定相邻未选普通席的真实实体垂直范围（避免采到徽标上方的空白背景）
      const colMaxY = Math.min(bitmap.height - 1, yStart + Math.round(60 * dpr));
      const isSeatColor = (r, g, b) => r > 180 && g > 90 && g < 185 && b < 130;
      let seatTop = -1;
      let seatBottom = -1;
      for (let y = yStart; y <= colMaxY; y++) {
        const p = ctx.getImageData(xScan, y, 1, 1).data;
        if (isSeatColor(p[0], p[1], p[2])) {
          if (seatTop === -1) seatTop = y;
          seatBottom = y;
        } else if (seatTop !== -1 && y - seatBottom > Math.round(4 * dpr)) {
          break;
        }
      }
      const cy = seatTop !== -1 ? Math.round((seatTop + seatBottom) / 2) : yStart;
      // 同时在水平方向居中到该座位实体中心（允许中间穿过白色数字笔画）
      let seatLeft = xScan;
      let seatRight = xScan;
      const rowMaxSpan = Math.round(30 * dpr);
      const maxGap = Math.round(10 * dpr);
      for (let x = xScan; x >= Math.max(0, xScan - rowMaxSpan); x--) {
        const p = ctx.getImageData(x, cy, 1, 1).data;
        if (isSeatColor(p[0], p[1], p[2])) seatLeft = x;
        else if (seatLeft - x > maxGap) break;
      }
      for (let x = xScan; x <= Math.min(bitmap.width - 1, xScan + rowMaxSpan); x++) {
        const p = ctx.getImageData(x, cy, 1, 1).data;
        if (isSeatColor(p[0], p[1], p[2])) seatRight = x;
        else if (x - seatRight > maxGap) break;
      }
      const cx = seatTop !== -1 ? Math.round((seatLeft + seatRight) / 2) : xScan;
      const radius = Math.max(2, Math.round(halfBox * dpr));
      const x0 = Math.max(0, cx - radius);
      const y0 = Math.max(0, cy - radius);
      const w = Math.min(bitmap.width - x0, radius * 2);
      const h = Math.min(bitmap.height - y0, radius * 2);
      const { data } = ctx.getImageData(x0, y0, w, h);
      const rs = [];
      const gs = [];
      const bs = [];
      const lumas = [];
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        rs.push(r);
        gs.push(g);
        bs.push(b);
        lumas.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
      }
      const med = (arr) => {
        const s = [...arr].sort((a, b) => a - b);
        return s[Math.floor(s.length / 2)];
      };
      const mr = med(rs);
      const mg = med(gs);
      const mb = med(bs);
      let contrastPixels = 0;
      for (let i = 0; i < data.length; i += 4) {
        const diff = Math.max(
          Math.abs(data[i] - mr),
          Math.abs(data[i + 1] - mg),
          Math.abs(data[i + 2] - mb),
        );
        if (diff >= 45) contrastPixels++;
      }
      const meanLuma = lumas.reduce((s, v) => s + v, 0) / lumas.length;
      const variance = lumas.reduce((s, v) => s + (v - meanLuma) ** 2, 0) / lumas.length;
      const lumaMin = Math.min(...lumas);
      const lumaMax = Math.max(...lumas);
      bitmap.close();
      return {
        x: +(cx / dpr).toFixed(1),
        y: +(cy / dpr).toFixed(1),
        seatFound: seatTop !== -1,
        boxPx: `${w}x${h}`,
        medianRgb: [mr, mg, mb],
        contrastPixels,
        totalPixels: lumas.length,
        lumaRange: +(lumaMax - lumaMin).toFixed(1),
        lumaStd: +Math.sqrt(variance).toFixed(2),
      };
    },
    { b64: base64, target: targetCss, halfBox: halfBoxCss },
  );
}

/** 基于两个已选席位的屏幕中心计算相邻未选普通席坐标，并确保不与任何选中序号徽标重叠。 */
async function findAdjacentUnselectedSeat(page) {
  const markers = await page.getByTestId("selection-marker").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        text: el.textContent?.trim(),
      };
    }),
  );
  assert.equal(markers.length, 2, "需要恰好两个选中序号徽标以定位相邻未选席");
  const sorted = [...markers].sort((a, b) => a.cx - b.cx);
  const dx = sorted[1].cx - sorted[0].cx;
  const dy = sorted[1].cy - sorted[0].cy;
  const candidates = [
    { x: sorted[1].cx + dx, y: sorted[1].cy + dy },
    { x: sorted[0].cx - dx, y: sorted[0].cy - dy },
  ];
  for (const c of candidates) {
    const overlaps = markers.some(
      (m) =>
        c.x >= m.left - 2 &&
        c.x <= m.right + 2 &&
        c.y >= m.top - 2 &&
        c.y <= m.bottom + 2,
    );
    if (!overlaps && c.x > 20 && c.x < 370 && c.y > 80 && c.y < 700) {
      return { target: c, pitchPx: Math.hypot(dx, dy), markers: sorted };
    }
  }
  throw new Error("未能定位到不与选中徽标重叠的相邻未选普通席");
}

/** 从同一张演示图逐级点击相邻贵宾席，检查身份、金额、帧耗时及可选像素对比。 */
async function measure(browser, server, screenshot, capturePixels) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  try {
    await page.addInitScript(instrument);
    await page.goto(server.resolvedUrls.local[0] + "#/shows/demo-a/seats");
    await page.getByTestId("stage-floating").waitFor();
    await page.locator(".seat-map-surface canvas").waitFor();
    for (const [i, x, y] of [[0, 194, 414], [1, 217, 423]]) {
      await page.touchscreen.tap(x, y);
      await page.waitForFunction((index) => window.zoomSamples[index]?.done, i, { timeout: 4000 });
      assert.equal(await page.getByTestId("selection-marker").count(), i + 1);
    }
    const drawerText = await page.getByTestId("cart-drawer-trigger").innerText();
    assert.match(drawerText, /1,760/);
    const chipsText = await page.getByTestId("quick-seat-chips").innerText();
    assert.match(chipsText, /A\s*排\s*5\s*座/);
    assert.match(chipsText, /A\s*排\s*6\s*座/);
    if (screenshot) {
      await mkdir("test-results", { recursive: true });
      await page.screenshot({ path: screenshot, scale: "css" });
    }
    let pixels;
    if (capturePixels) {
      const { target, pitchPx } = await findAdjacentUnselectedSeat(page);
      const halfBox = Math.max(4, Math.min(7, pitchPx * 0.28));
      pixels = await inspectUnselectedSeatPixels(page, target, halfBox);
    }
    const samples = await page.evaluate(() => window.zoomSamples);
    return { samples, pixels };
  } finally {
    await page.close();
  }
}

/** 验证 auto 模式下缩小回全局后再次放大，未选普通席座号能够恢复渲染。 */
async function verifyZoomRestore(browser, server) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  try {
    await page.goto(server.resolvedUrls.local[0] + "#/shows/demo-a/seats");
    await page.getByTestId("stage-floating").waitFor();
    await page.locator(".seat-map-surface canvas").waitFor();
    await page.touchscreen.tap(194, 414);
    await page.waitForTimeout(450);
    await page.touchscreen.tap(217, 423);
    await page.waitForTimeout(450);
    const { target, pitchPx } = await findAdjacentUnselectedSeat(page);
    const halfBox = Math.max(4, Math.min(7, pitchPx * 0.28));
    const before = await inspectUnselectedSeatPixels(page, target, halfBox);

    // 回到全局视图，确认座号区域退出细节层级
    await page.getByTestId("btn-back-to-global").waitFor({ state: "visible", timeout: 4500 });
    await page.getByTestId("btn-back-to-global").click();
    await page.getByTestId("btn-back-to-global").waitFor({ state: "hidden", timeout: 4500 });
    await page.getByTestId("stage-floating").waitFor({ state: "visible" });
    await page.waitForTimeout(350);

    // 清空已选席位后回到完全相同的初始全局状态，再按同一路径两次点选放大
    await page.getByTestId("cart-drawer-trigger").click();
    await page.getByTestId("btn-clear-cart").click();
    await page.getByTestId("selection-marker").first().waitFor({ state: "detached", timeout: 4000 });
    await page.locator(".drawer-header").waitFor({ state: "hidden", timeout: 4000 });
    if (await page.getByTestId("btn-back-to-global").isVisible().catch(() => false)) {
      await page.getByTestId("btn-back-to-global").click();
      await page.getByTestId("btn-back-to-global").waitFor({ state: "hidden", timeout: 4500 });
    }
    await page.getByTestId("stage-floating").waitFor({ state: "visible" });
    await page.waitForTimeout(450);

    await page.touchscreen.tap(194, 414);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="selection-marker"]').length === 1, null, { timeout: 4000 });
    await page.waitForTimeout(650);
    await page.touchscreen.tap(217, 423);
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="selection-marker"]').length === 2, null, { timeout: 4000 });
    await page.waitForTimeout(650);
    const afterTarget = await findAdjacentUnselectedSeat(page);
    const after = await inspectUnselectedSeatPixels(page, afterTarget.target, halfBox);
    return { before, after };
  } finally {
    await page.close();
  }
}

/** 交替运行，分别统计两次缩放的动画期与动画后帧耗时。 */
function summarize(samples) {
  const anim = samples.flatMap((s) => s.animFrames.slice(1));
  const post = samples.flatMap((s) => s.postFrames);
  const animPeaks = samples.map((s) => Math.max(...s.animFrames));
  const postPeaks = samples.map((s) => (s.postFrames.length ? Math.max(...s.postFrames) : 0));
  const animStats = stats(anim);
  const postStats = stats(post);
  animPeaks.sort((a, b) => a - b);
  postPeaks.sort((a, b) => a - b);
  return {
    runs: samples.length,
    animFrames: anim.length,
    p95Ms: animStats.p95Ms,
    longestMs: animStats.longestMs,
    medianPeakMs: +animPeaks[Math.floor(animPeaks.length / 2)].toFixed(1),
    over33ms: animStats.over33ms,
    postFrames: post.length,
    postP95Ms: postStats.p95Ms,
    postLongestMs: postStats.longestMs,
    postOver33ms: postStats.over33ms,
  };
}

const root = await mkdtemp(join(tmpdir(), "h5-zoom-"));
const servers = {};
const results = { settle: [], auto: [], never: [] };
const pixelAudit = {};
let browser;
try {
  for (const mode of Object.keys(results)) servers[mode] = await start(mode, root);
  browser = await chromium.launch({ channel: "chrome" });
  for (let i = 0; i < 5; i++) {
    const order = i % 2 ? ["never", "auto", "settle"] : ["settle", "auto", "never"];
    for (const mode of order) {
      const screenshot = i === 0 ? `test-results/zoom-${mode}.png` : undefined;
      const measured = await measure(browser, servers[mode], screenshot, i === 0);
      results[mode].push(measured.samples);
      if (i === 0) pixelAudit[mode] = measured.pixels;
    }
  }
  const restore = await verifyZoomRestore(browser, servers.settle);
  const rows = Object.entries(results).flatMap(([mode, runs]) =>
    [0, 1].map((i) => ({ mode, tap: i + 1, ...summarize(runs.map((run) => run[i])) })),
  );
  console.log("=== FRAME TIMING (demo-a, 390x844, DPR 2, 5 alternating rounds) ===");
  console.table(rows);
  console.log("=== COMPOSITED PIXEL AUDIT (unselected normal seat digit region) ===");
  console.table([
    { case: "settle", ...pixelAudit.settle },
    { case: "auto", ...pixelAudit.auto },
    { case: "never", ...pixelAudit.never },
    { case: "settle-restore-before", ...restore.before },
    { case: "settle-restore-after", ...restore.after },
  ]);
  assert.ok(
    pixelAudit.settle.contrastPixels > pixelAudit.never.contrastPixels + 10,
    `settle 模式下未选普通席数字区域未检测到显著像素对比 (settle=${pixelAudit.settle.contrastPixels}, never=${pixelAudit.never.contrastPixels})`,
  );
  assert.ok(
    pixelAudit.auto.contrastPixels > pixelAudit.never.contrastPixels + 10,
    `auto 模式下未选普通席数字区域未检测到显著像素对比 (auto=${pixelAudit.auto.contrastPixels}, never=${pixelAudit.never.contrastPixels})`,
  );
  assert.ok(
    restore.after.contrastPixels > pixelAudit.never.contrastPixels + 10,
    `settle 模式下缩小再放大后座号未恢复 (after=${restore.after.contrastPixels}, never=${pixelAudit.never.contrastPixels})`,
  );
  assert.ok(
    pixelAudit.never.contrastPixels <= 2,
    `never 模式下未选普通席数字区域仍存在异常高对比像素 (${pixelAudit.never.contrastPixels})`,
  );
} finally {
  await browser?.close();
  for (const server of Object.values(servers)) server.httpServer.close();
  await rm(root, { recursive: true });
}
