import { selectEp, setEpCheckbox } from "./ep.mjs";
import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
const root = fileURLToPath(new URL("../", import.meta.url));
const out = root + "test-results/";
mkdirSync(out, { recursive: true });
const server = process.env.PC_URL
  ? null
  : await preview({ root, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(4000);
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e);
  console.log(e.message);
});
const click = (name) => page.getByRole("button", { name, exact: true }).click();
const title = (name) => page.getByTitle(name, { exact: true }).click();
const label = (name) => page.getByLabel(name, { exact: true });
const shot = (name) => page.screenshot({ path: out + name + ".png" });
try {
  await page.goto(process.env.PC_URL || server.resolvedUrls.local[0]);
  await page.waitForSelector("canvas");
  // Select two row blocks and preview their order before changing labels.
  await page.mouse.click(587, 502);
  await page.keyboard.down("Shift");
  await page.mouse.click(587, 401);
  await page.keyboard.up("Shift");
  await selectEp(page, "bn-order", "从下到上");
  await selectEp(page, "bn-row-mode", "字母");
  await label("批量首排排号").fill("M");
  await shot("batch-numbering");
  await click("应用连续编号");
  await page.getByText("已连续编排 2 个排块").waitFor();
  await title("撤销");
  await click("管理价位区");
  await title("上移标准席");
  assert.equal(await label("价位区名称").first().inputValue(), "标准席");
  await click("完成");
  await title("区域选项");
  await click("区域右移");
  assert.match(await page.locator(".tabs button").first().innerText(), /楼座/);
  await title("撤销");
  await click("关联票务");
  await page.locator(".zone", { hasText: "贵宾席" }).locator(".el-checkbox", { hasText: "学生票" }).click();
  await label("贵宾席学生票分区价").fill("399.50");
  await label("每单限购").fill("2");
  await page.setViewportSize({ width: 1024, height: 680 });
  for (const selector of [".bar", ".mapping", ".options"]) {
    assert.ok(
      await page
        .locator(selector)
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      selector,
    );
  }
  await shot("ticket-compact");
  await page.setViewportSize({ width: 1440, height: 900 });
  await click("保存场次票务");
  await page.getByText("场次票务配置已保存到本机").waitFor();
  await shot("ticket-settings");
  await click("观众试选");
  await page.waitForSelector(".mapHost canvas");
  const viewport = await page.locator(".mapHost").boundingBox();
  const px = viewport.x + viewport.width * 0.51,
    py = viewport.y + viewport.height * 0.324;
  await page.mouse.click(px, py);
  assert.equal(await page.getByTestId("buyer-ticket-select").count(), 1);
  await page.mouse.click(px, py);
  assert.equal(await page.getByTestId("buyer-ticket-select").count(), 0);
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.mouse.move(px + 50, py + 20, { steps: 4 });
  await page.mouse.up();
  assert.equal(await page.getByTestId("buyer-ticket-select").count(), 0);
  await title("全图");
  await click("查找连座");
  assert.equal(await page.getByTestId("buyer-ticket-select").count(), 2);
  await selectEp(page, page.getByTestId("buyer-ticket-select").first(), { index: 1 });
  assert.equal(await page.locator(".bottom strong").innerText(), "¥1,279.50");
  await page.waitForTimeout(150);
  await shot("ticket-buyer");
  await click("核对模拟订单");
  await click("返回选座");
  await click("列表选座");
  await page.locator(".listSeats button:not(.active)").first().click();
  assert.match(
    await page.locator(".bottom .warn").innerText(),
    /最多选择 2 张/,
  );
  await selectEp(page, "studio-show-select", { index: 1 });
  await page.locator(".el-message-box__btns button", { hasText: "取消" }).click();
  assert.equal(await page.getByTestId("buyer-ticket-select").count(), 2);
  await selectEp(page, "studio-show-select", { index: 1 });
  await page.locator(".el-message-box__btns button", { hasText: "确定" }).click();
  await page.waitForSelector(".mapHost canvas");
  assert.equal(await page.getByTestId("buyer-ticket-select").count(), 0);
  await click("查找连座");
  assert.equal(await page.locator(".bottom strong").innerText(), "¥1,560");
  await page.reload();
  await click("关联票务");
  assert.equal(await label("贵宾席学生票分区价").inputValue(), "399.5");
  await click("返回编辑器");
  await click("管理价位区");
  await title("上移贵宾席");
  await click("完成");
  await click("关联票务");
  await click("同步当前座位图");
  await page.getByText(/已将座位图版本 v\d+ 应用到本场/).waitFor();
  assert.match(await page.locator(".zone").first().innerText(), /贵宾席/);
  await selectEp(page, "studio-show-select", { index: 1 });
  assert.match(await page.locator(".zone").first().innerText(), /标准席/);
  await selectEp(page, "studio-show-select", { index: 0 });
  await page.locator(".zone", { hasText: "贵宾席" }).locator(".el-checkbox", { hasText: "全价票" }).click();
  await page.locator(".zone", { hasText: "贵宾席" }).locator(".el-checkbox", { hasText: "学生票" }).click();
  await page.getByText(/104 个位置未关联票种/).waitFor();
  await click("观众试选");
  await click("列表选座");
  assert.equal(await page.locator(".listSeats button:disabled").count(), 104);
  await selectEp(page, "buyer-sort-select", "票价从低到高");
  assert.match(
    await page.locator(".listSeats button").first().innerText(),
    /标准席/,
  );
  await click("楼座");
  await selectEp(page, "buyer-sort-select", "排座号");
  assert.match(
    await page.locator(".listSeats button").first().innerText(),
    /经济席/,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Order, ticket links, band override, area sorting, recommendation, basket limits, session isolation and persistence verified",
  );
} finally {
  await shot("tickets-last");
  await browser.close();
  server?.httpServer.close();
}
