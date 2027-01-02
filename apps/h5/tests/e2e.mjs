import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import net from "node:net";
import { chromium } from "playwright";

/**
 * 解析 E2E 预览服务器端口：优先使用合法正整数 `H5_E2E_PORT`，否则动态申请本机空闲端口。
 */
async function resolvePreviewPort() {
  const configured = Number(process.env.H5_E2E_PORT);
  if (Number.isInteger(configured) && configured > 0 && configured <= 65535) {
    return configured;
  }
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      if (!addr || typeof addr === "string") {
        probe.close();
        reject(new Error("Failed to allocate an ephemeral port"));
        return;
      }
      const { port } = addr;
      probe.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function startPreviewServer(port) {
  const proc = spawn(
    "npx",
    ["vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: new URL("..", import.meta.url).pathname,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Preview server timeout")), 15000);
    proc.stdout.on("data", (chunk) => {
      if (chunk.toString().includes(String(port))) {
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

async function run() {
  const port = await resolvePreviewPort();
  const BASE_URL = `http://127.0.0.1:${port}`;
  const server = await startPreviewServer(port);
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    // A three-seat request should retain the preferred two discounted tickets.
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      page.setDefaultTimeout(8000);
      await page.goto(`${BASE_URL}/#/shows/demo-a/seats`);
      await page.getByRole("button", { name: /标准席/ }).click();
      await page.getByTestId("btn-rec-2").click();
      const markers = page.getByTestId("selection-marker");
      await markers.nth(1).waitFor({ timeout: 5000 });
      assert.deepEqual(await markers.allTextContents(), ["1","2"]);
      await page.screenshot({path:"test-results/sdk-order.png"});
      await page.waitForTimeout(320);
      await page.locator(".seat-map-surface canvas").focus();
      await page.keyboard.press("ArrowRight");
      await page.locator(".keyboard-cursor").waitFor();
      await page.keyboard.press("Escape");
      await page.locator(".keyboard-cursor").waitFor({state:"detached"});
      assert.deepEqual(await markers.allTextContents(), ["1","2"]);
      await page.getByTestId("cart-drawer-trigger").click();
      await page.locator(".ticket-chip").first().click();
      await page.locator(".seat-map-host[inert]").waitFor({state:"attached"});
      await page.getByTestId("ticket-opt-student").click();
      await page.locator(".seat-map-host[inert]").waitFor({state:"detached"});
      await page.locator(".ticket-chip").filter({hasText:"学生优待票"}).waitFor();
      await page.getByTestId("btn-clear-cart").click();
      await markers.first().waitFor({state:"detached",timeout:5000});
      await page.locator(".drawer-header").waitFor({ state: "hidden" });
      await page.getByTestId("btn-rec-3").click();
      await page.getByText(/已搭配其他票种/).waitFor();
      assert.match(await page.getByTestId("cart-drawer-trigger").innerText(), /1,340/);
      const chips = await page.getByTestId("quick-seat-chips").innerText();
      assert.equal(chips.match(/¥380/g)?.length, 2);
      assert.equal(chips.match(/¥580/g)?.length, 1);
      await page.close();
    }
    // 1. Small Theater (demo-a) at 390x844
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto(`${BASE_URL}/#/shows/demo-a`);
      await page.getByTestId("btn-open-notes").click();
      await page.locator(".notes-sheet").waitFor({ state: "visible" });
      await page.locator(".van-popup__close-icon").first().click();
      await page.getByTestId("btn-enter-seats").click();
      await page.getByTestId("seat-map-host").waitFor({ state: "visible" });
      await page.locator('[data-testid="seat-map-host"] canvas').waitFor({ state: "visible" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });

      // Switch to list mode, pick first available seat, verify cart & checkout
      await page.getByTestId("btn-toggle-list").click();
      await page.getByTestId("fallback-list").waitFor({ state: "visible" });
      const availRow = page.locator('[data-testid^="list-place-"]:not(.is-disabled)').first();
      await availRow.click();

      // If multi-ticket popup opens, pick first ticket
      const ticketOpt = page.locator('[data-testid^="ticket-opt-"]').first();
      if (await ticketOpt.isVisible().catch(() => false)) {
        await ticketOpt.click();
      }

      await page.getByTestId("btn-checkout").click();
      await page.getByTestId("lock-countdown").waitFor({ state: "visible" });
      await page.getByTestId("btn-submit-order").click();
      await page.getByTestId("btn-back-home").waitFor({ state: "visible" });
      assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
      await context.close();
    }

    // 2. Large Stadium (demo-b) at 360x800: macro zone overview -> stand -> overview -> standing pit -> order
    {
      const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto(`${BASE_URL}/#/shows/demo-b/seats`);
      await page.getByTestId("zone-overview").waitFor({ state: "visible" });

      // Drill down into 105 stand, test contiguous recommendation, then return to overview
      await page.getByTestId("zone-card-stand-105").click();
      await page.getByTestId("btn-back-overview").waitFor({ state: "visible" });
      await page.getByTestId("btn-rec-2").click();
      await page.getByTestId("quick-seat-chips").waitFor({ state: "visible" });
      await page.getByTestId("btn-sim-claim").click();
      await page.locator(".conflict-btn").click();
      await page.getByTestId("btn-back-overview").click();
      await page.getByTestId("zone-overview").waitFor({ state: "visible" });

      // Select standing pit
      await page.getByTestId("zone-card-pit-stand").click();
      await page.getByTestId("btn-confirm-standing").click();

      await page.getByTestId("btn-checkout").click();
      await page.getByTestId("btn-submit-order").click();
      await page.getByTestId("btn-back-home").waitFor({ state: "visible" });
      assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
      await context.close();
    }

    // 3. WebGL failure fallback at 430x932
    {
      const context = await browser.newContext({ viewport: { width: 430, height: 932 } });
      const page = await context.newPage();
      await page.goto(`${BASE_URL}/#/shows/demo-a/seats?mockFailWebgl=1`);
      await page.getByTestId("fallback-list").waitFor({ state: "visible" });
      await context.close();
    }

    // 4. PC-designed venue (pc-custom) at 390x844
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto(`${BASE_URL}/#/shows/pc-custom`);
      await page.getByTestId("btn-open-import").waitFor({ state: "visible" });
      await page.getByTestId("btn-enter-seats").click();
      await page.getByTestId("seat-map-host").waitFor({ state: "visible" });
      await page.getByTestId("btn-rec-2").click();
      await page.getByTestId("btn-checkout").click();
      await page.getByTestId("btn-submit-order").click();
      await page.getByTestId("btn-back-home").waitFor({ state: "visible" });
      assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
      await context.close();
    }

    // 5. Direct ?bundle= URL sync from PC { plan, show } bundle
    {
      const pcPlan = JSON.parse(
        readFileSync(new URL("../src/fixtures/pc-designed.json", import.meta.url), "utf8"),
      );
      const bundle = {
        schema: "ep-pc-h5-v1",
        plan: pcPlan,
        show: {
          id: "pc-e2e",
          name: "PC 直达同步场 · 20:00",
          limit: 4,
          preventSingles: true,
          tickets: [{ id: "adult", name: "全价票", price: 520, perOrder: null, quota: null }],
          links: { "0": { adult: 780 }, "1": { adult: null } },
        },
      };
      const encoded = "raw_" + Buffer.from(JSON.stringify(bundle)).toString("base64url");
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(`${BASE_URL}/#/shows/pc-custom/seats?bundle=${encodeURIComponent(encoded)}`);
      await page.getByTestId("seat-map-host").waitFor({ state: "visible" });
      await page.locator(".nav-sub").filter({ hasText: "PC 直达同步场" }).waitFor({ state: "visible" });
      await page.getByTestId("btn-rec-2").click();
      await page.getByTestId("btn-checkout").click();
      await page.getByTestId("btn-submit-order").click();
      await page.getByTestId("btn-back-home").waitFor({ state: "visible" });
      await page.getByTestId("btn-go-orders").click();
      await page.getByTestId("orders-list").waitFor({ state: "visible" });
      await context.close();
    }

    // 6. Paginated FallbackList load more at 390x844
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(`${BASE_URL}/#/shows/demo-b/seats?mockFailWebgl=1`);
      await page.getByTestId("fallback-list").waitFor({ state: "visible" });
      const loadMore = page.getByTestId("btn-load-more-seats");
      await loadMore.waitFor({ state: "visible" });
      await loadMore.click();
      await context.close();
    }

    // 7. Multi-city tour series landing route & cross-city switch (Shanghai -> Beijing -> Shanghai)
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));

      await page.goto(`${BASE_URL}/#/series/tour-star-ring-2026`);
      await page.waitForURL(/#\/shows\/demo-b$/);
      await page.getByTestId("series-city-tabs").waitFor({ state: "visible" });
      await page.getByTestId("city-tab-北京").click();
      await page.waitForURL(/#\/shows\/demo-b-bj$/);
      await page.getByText("国家体育馆").first().waitFor({ state: "visible" });
      await page.getByTestId("city-tab-上海").click();
      await page.waitForURL(/#\/shows\/demo-b$/);
      await page.getByText("东方体育中心体育场").first().waitFor({ state: "visible" });
      assert.equal(errors.length, 0, `Unexpected page errors: ${errors.join("; ")}`);
      await context.close();
    }

    // 8. Damai-style tap-to-zoom, minimap HUD, and 2s idle -> "回到全局" reset
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(`${BASE_URL}/#/shows/demo-a/seats`);
      const host = page.getByTestId("seat-map-host");
      await host.waitFor({ state: "visible" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });
      const box = await host.boundingBox();
      assert.ok(box && box.width > 100 && box.height > 100);
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
      await page.getByTestId("minimap-hud").waitFor({ state: "visible" });
      // 中心点命中多票种席位，先完成票种选择，避免遮罩拦截回到全局。
      const fullPrice = page.getByRole("button", { name: /全价票.*¥580/ });
      await fullPrice.click({ timeout: 5000 });
      await fullPrice.waitFor({ state: "hidden" });
      await page.getByTestId("btn-back-to-global").waitFor({ state: "visible", timeout: 4500 });
      await page.getByTestId("btn-back-to-global").click();
      await page.getByTestId("btn-back-to-global").waitFor({ state: "hidden" });
      await page.getByTestId("stage-floating").waitFor({ state: "visible" });
      assert.match(await page.getByTestId("cart-drawer-trigger").innerText(), /已选 1 张[\s\S]*¥580/);
      await context.close();
    }

    console.log("H5 Playwright mobile E2E tests passed (360px, 390px, 430px)");
  } finally {
    await browser.close();
    server.kill("SIGTERM");
  }
}

await run();
