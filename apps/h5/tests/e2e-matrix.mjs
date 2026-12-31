import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { chromium, devices, webkit } from "playwright";

/** 预览服务器监听端口，与默认 e2e.mjs (5183) 隔离。 */
const PORT = Number(process.env.E2E_MATRIX_PORT || 5184);

/** 预览服务器基础地址。 */
const BASE_URL = `http://127.0.0.1:${PORT}`;

/** 截图输出目录（仅保存在本地 test-results，不入库）。 */
const RESULTS_DIR = new URL("../test-results", import.meta.url).pathname;

/**
 * 移动端设备矩阵定义。
 * 覆盖主流 Android Chrome 与 iOS Safari（Playwright WebKit）内核、DPR 与小屏边界。
 */
const MOBILE_PROFILES = [
  {
    id: "android-pixel-7",
    label: "Android Chrome · Pixel 7",
    browserType: chromium,
    launchOptions: { channel: "chrome" },
    device: devices["Pixel 7"],
    supportsCdpPinch: true,
  },
  {
    id: "ios-iphone-15",
    label: "iOS WebKit · iPhone 15",
    browserType: webkit,
    launchOptions: {},
    device: devices["iPhone 15"],
    supportsCdpPinch: false,
  },
  {
    id: "ios-iphone-se",
    label: "iOS WebKit · iPhone SE",
    browserType: webkit,
    launchOptions: {},
    device: devices["iPhone SE"],
    supportsCdpPinch: false,
  },
];

/**
 * 启动 H5 生产构建预览服务器。
 *
 * @returns {Promise<import("node:child_process").ChildProcess>} 预览服务进程句柄。
 */
function startPreviewServer() {
  const proc = spawn(
    "npx",
    ["vite", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    {
      cwd: new URL("..", import.meta.url).pathname,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Preview server timeout")), 15000);
    proc.stdout.on("data", (chunk) => {
      if (chunk.toString().includes(String(PORT))) {
        clearTimeout(timer);
        resolve(proc);
      }
    });
    proc.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      if (text.includes("Error")) {
        clearTimeout(timer);
        reject(new Error(text));
      }
    });
  });
}

/**
 * 断言当前页面无水平溢出，防止窄屏与 WebKit 下出现横向滚动条。
 *
 * @param {import("playwright").Page} page Playwright 页面实例。
 * @param {string} contextLabel 报错上下文标签。
 */
async function assertNoHorizontalOverflow(page, contextLabel) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `[${contextLabel}] horizontal overflow: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`,
  );
}

/**
 * 在 Chromium 移动端通过 CDP 发送双指捏合放大手势，验证缩放后小地图 HUD 显隐。
 *
 * @param {import("playwright").BrowserContext} context 浏览器上下文。
 * @param {import("playwright").Page} page Playwright 页面实例。
 */
async function runCdpPinchZoom(context, page) {
  const host = page.getByTestId("seat-map-host");
  const box = await host.boundingBox();
  assert.ok(box && box.width > 100 && box.height > 100, "seat-map-host bounding box missing");

  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;
  const client = await context.newCDPSession(page);

  /**
   * 构造单次多点触控事件参数。
   *
   * @param {number} spread 两指距离中心点的横向偏移像素。
   */
  const touchPoints = (spread) => [
    { x: Math.round(cx - spread), y: Math.round(cy), id: 1, radiusX: 10, radiusY: 10 },
    { x: Math.round(cx + spread), y: Math.round(cy), id: 2, radiusX: 10, radiusY: 10 },
  ];

  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: touchPoints(28),
  });
  for (let step = 1; step <= 6; step += 1) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: touchPoints(28 + step * 18),
    });
    await page.waitForTimeout(30);
  }
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await page.getByTestId("minimap-hud").waitFor({ state: "visible", timeout: 5000 });
}

/**
 * 在单个移动端设备配置下执行核心选座、降级、多看台与触摸手势回归。
 *
 * @param {typeof MOBILE_PROFILES[number]} profile 设备配置描述。
 */
async function runProfile(profile) {
  const startedAt = Date.now();
  const browser = await profile.browserType.launch(profile.launchOptions);
  const errors = [];

  try {
    // 1. 小剧院完整流程：推荐选座 -> 抽屉清空 -> 列表选座 -> 下单
    {
      const context = await browser.newContext({
        ...profile.device,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(`[${profile.id}/demo-a] ${e.message}`));

      await page.goto(`${BASE_URL}/#/shows/demo-a`);
      await assertNoHorizontalOverflow(page, `${profile.id}/demo-a-detail`);
      await page.getByTestId("btn-enter-seats").tap();
      await page.getByTestId("seat-map-host").waitFor({ state: "visible" });
      await page.locator('[data-testid="seat-map-host"] canvas').waitFor({ state: "visible" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });
      await assertNoHorizontalOverflow(page, `${profile.id}/demo-a-seats`);

      await page.getByTestId("btn-rec-2").tap();
      const markers = page.getByTestId("selection-marker");
      await markers.nth(1).waitFor({ timeout: 5000 });
      assert.deepEqual(await markers.allTextContents(), ["1", "2"]);

      await page.screenshot({ path: `${RESULTS_DIR}/matrix-${profile.id}.png` });

      await page.getByTestId("cart-drawer-trigger").tap();
      await page.getByTestId("btn-clear-cart").tap();
      await markers.first().waitFor({ state: "detached", timeout: 5000 });

      await page.getByTestId("btn-toggle-list").tap();
      await page.getByTestId("fallback-list").waitFor({ state: "visible" });
      await page.locator('[data-testid^="list-place-"]:not(.is-disabled)').first().tap();
      const ticketOpt = page.locator('[data-testid^="ticket-opt-"]').first();
      if (await ticketOpt.isVisible().catch(() => false)) {
        await ticketOpt.tap();
      }
      await page.getByTestId("btn-checkout").tap();
      await page.getByTestId("lock-countdown").waitFor({ state: "visible" });
      await page.getByTestId("btn-submit-order").tap();
      await page.getByTestId("btn-back-home").waitFor({ state: "visible" });
      await context.close();
    }

    // 2. 大型体育场看台下钻、连座推荐与冲突恢复
    {
      const context = await browser.newContext({
        ...profile.device,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(`[${profile.id}/demo-b] ${e.message}`));

      await page.goto(`${BASE_URL}/#/shows/demo-b/seats`);
      await page.getByTestId("zone-overview").waitFor({ state: "visible" });
      await assertNoHorizontalOverflow(page, `${profile.id}/demo-b-overview`);
      await page.getByTestId("zone-card-stand-105").tap();
      await page.getByTestId("btn-back-overview").waitFor({ state: "visible" });
      await page.getByTestId("btn-rec-2").tap();
      await page.getByTestId("quick-seat-chips").waitFor({ state: "visible" });
      await page.getByTestId("btn-sim-claim").tap();
      await page.locator(".conflict-btn").tap();
      await page.getByTestId("btn-back-overview").tap();
      await page.getByTestId("zone-overview").waitFor({ state: "visible" });
      await context.close();
    }

    // 3. 触摸点选放大与小地图 HUD / 回到全局
    {
      const context = await browser.newContext({
        ...profile.device,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(`[${profile.id}/touch-zoom] ${e.message}`));

      await page.goto(`${BASE_URL}/#/shows/demo-a/seats`);
      const host = page.getByTestId("seat-map-host");
      await host.waitFor({ state: "visible" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });
      const box = await host.boundingBox();
      assert.ok(box && box.width > 100 && box.height > 100);
      await page.touchscreen.tap(box.x + box.width * 0.5, box.y + box.height * 0.5);
      await page.getByTestId("minimap-hud").waitFor({ state: "visible" });

      const fullPrice = page.getByRole("button", { name: /全价票.*¥580/ });
      if (await fullPrice.isVisible().catch(() => false)) {
        await fullPrice.tap();
        await fullPrice.waitFor({ state: "hidden" });
      }
      await page.getByTestId("btn-back-to-global").waitFor({ state: "visible", timeout: 4500 });
      await page.getByTestId("btn-back-to-global").tap();
      await page.getByTestId("btn-back-to-global").waitFor({ state: "hidden" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });
      await context.close();
    }

    // 4. WebGL 失败降级列表
    {
      const context = await browser.newContext({
        ...profile.device,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(`[${profile.id}/fallback] ${e.message}`));

      await page.goto(`${BASE_URL}/#/shows/demo-a/seats?mockFailWebgl=1`);
      await page.getByTestId("fallback-list").waitFor({ state: "visible" });
      await assertNoHorizontalOverflow(page, `${profile.id}/fallback`);
      await context.close();
    }

    // 5. Chromium CDP 双指捏合缩放手势（WebKit 无 CDP 接口，显式跳过并记录）
    if (profile.supportsCdpPinch) {
      const context = await browser.newContext({
        ...profile.device,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      page.on("pageerror", (e) => errors.push(`[${profile.id}/cdp-pinch] ${e.message}`));

      await page.goto(`${BASE_URL}/#/shows/demo-a/seats`);
      await page.getByTestId("seat-map-host").waitFor({ state: "visible" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });
      await runCdpPinchZoom(context, page);
      await context.close();
    }

    assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    const pinchNote = profile.supportsCdpPinch ? "incl. CDP pinch" : "CDP pinch skipped (WebKit)";
    console.log(
      `PASS ${profile.label} (${profile.device.viewport.width}x${profile.device.viewport.height}, DPR ${profile.device.deviceScaleFactor}, ${pinchNote}) in ${elapsed}s`,
    );
  } finally {
    await browser.close();
  }
}

/**
 * 解析环境变量并执行全部或指定的移动端设备矩阵。
 */
async function run() {
  mkdirSync(RESULTS_DIR, { recursive: true });
  const filter = (process.env.E2E_PROFILES || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const selected = filter.length
    ? MOBILE_PROFILES.filter((profile) => filter.includes(profile.id))
    : MOBILE_PROFILES;

  assert.ok(
    selected.length > 0,
    `No matching profiles for E2E_PROFILES=${process.env.E2E_PROFILES}. Valid IDs: ${MOBILE_PROFILES.map((p) => p.id).join(", ")}`,
  );

  const server = await startPreviewServer();
  try {
    for (const profile of selected) {
      await runProfile(profile);
    }
    console.log(`H5 mobile device matrix passed (${selected.length} profiles).`);
  } finally {
    server.kill("SIGTERM");
  }
}

await run();
