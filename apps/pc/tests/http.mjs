import { chromium } from "playwright";
import { createServer } from "vite";
import assert from "node:assert/strict";
process.env.VITE_DATA_SOURCE = "http";
process.env.VITE_API_BASE_URL = "/fixture/v1";
const server = await createServer({
  server: { host: "127.0.0.1", port: 0, strictPort: false, open: false },
});
await server.listen();
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(10000);
  const calls = [];
  await page.route("**/fixture/v1/**", async (route) => {
    const r = route.request();
    calls.push(r);
    if (r.method() === "GET")
      return route.fulfill({ json: { items: [], nextCursor: null } });
    const payload = r.postDataJSON();
    return route.fulfill({
      json: {
        plan: payload.plan,
        draftRevision: 1,
        latestVersionNo: 0,
        versions: [],
      },
    });
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.getByText(/未取得登录凭据/).waitFor();
  assert.equal(calls.length, 0);
  await page.evaluate(() => {
    window.easyEventsAccessToken = () => "fixture";
  });
  await page.getByRole("button", { name: "重新加载" }).click();
  await page.waitForFunction(() => document.querySelector("canvas")?.width > 500);
  const field = page.getByLabel("座位图名称");
  await field.fill("HTTP 联调");
  await field.blur();
  await page.getByText("未保存", { exact: true }).waitFor();
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText("已保存到服务器", { exact: true }).waitFor();
  assert.deepEqual(
    calls.map((r) => r.method()),
    ["GET", "PUT"],
  );
  assert.equal(calls[1].headers().authorization, "Bearer fixture");
  assert.equal(calls[1].postDataJSON().plan.name, "HTTP 联调");
  assert.equal(calls[1].postDataJSON().draftRevision, 0);
  assert.equal(calls[1].postDataJSON().bindings, undefined);
  assert.deepEqual(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((k) => k.startsWith("ep.")),
    ),
    [],
  );
  console.log("PC HTTP mode passed");
} finally {
  await browser.close();
  await server.close();
}
