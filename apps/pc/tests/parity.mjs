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
  await click("关联票务");
  await setEpCheckbox(page, "开场前允许免费同区换座", true);
  await setEpCheckbox(page, "核单时提供附加项", true);
  await page.getByLabel("单价 ¥").fill("8");
  await label("每单限购").fill("");
  const start = page.getByLabel("开场时间（本地时间）");
  await start.fill("2099-02-04T19:30");
  await selectEp(page, "studio-show-select", { index: 1 });
  await start.fill("2099-02-05T14:30");
  await click("复制场次");
  await start.fill("2099-02-05T19:30");
  await selectEp(page, "studio-show-select", { index: 0 });
  await click("保存场次票务");
  await page.getByText("场次票务配置已保存到本机").waitFor();
  assert.match(await page.getByTestId("bound-plan-version").innerText(), /v1/);
  await click("返回编辑器");
  await label("座位图名称").fill("首场特设");
  await click("关联票务");
  await click("同步当前座位图");
  await page.getByText(/已将座位图版本 v\d+ 应用到本场/).waitFor();
  assert.match(await page.getByTestId("bound-plan-version").innerText(), /v2/);
  await selectEp(page, "studio-show-select", { index: 1 });
  assert.match(await page.getByTestId("bound-plan-version").innerText(), /v1/);
  await selectEp(page, "studio-show-select", { index: 0 });
  await click("观众试选");
  await click("2099-02-05");
  assert.match(await page.getByTestId("studio-show-select").innerText(), /周六 · 19:30/);
  await click("19:30");
  assert.match(await page.getByTestId("studio-show-select").innerText(), /场次 3/);
  await click("2099-02-04");
  await click("全屏选座");
  await page.keyboard.press("Escape");
  await click("价目表");
  assert.ok((await page.locator(".ticketSheet tbody tr").count()) >= 3);
  await click("关闭");
  await click("列表选座");
  await page
    .locator(".listSeats .el-collapse-item__header")
    .filter({ hasText: "无障碍席" })
    .click();
  const partner = page
    .locator(".listSeats button")
    .filter({ hasText: "陪同座位" });
  const wheel = page.locator(".listSeats button").filter({ hasText: "轮椅位" });
  const choose = page.getByRole("button", { name: "选择此座位" });
  await partner.first().click();
  assert.ok(await choose.isDisabled());
  await click("关闭");
  await wheel.first().click();
  await choose.click();
  await partner.last().click();
  await choose.click();
  await partner.first().click();
  assert.ok(await choose.isDisabled());
  await click("关闭");
  await wheel.first().click();
  assert.ok(
    await page.getByRole("button", { name: "核对模拟订单" }).isDisabled(),
  );
  await partner.last().click();
  await click("地图选座");
  await click("查找连座");
  await click("核对模拟订单");
  await label("附加项数量").fill("2");
  await click("返回选座");
  await click("核对模拟订单");
  assert.equal(await label("附加项数量").inputValue(), "2");
  await click("提交模拟订单");
  await page
    .getByText(/模拟观众 1/)
    .first()
    .waitFor();
  await page.getByRole("button", { name: "换座", exact: true }).first().click();
  await page.getByTestId("move-target-select").click();
  await page.locator(".el-select-dropdown__item:visible").first().click();
  await click("确认换座");
  await page.getByText(/换座成功/).waitFor();
  await click("关闭");
  await click("返回配置");
  await click("场次售控");
  await page.getByText("已售 2", { exact: true }).waitFor();
  await page
    .locator(".listing button")
    .filter({ hasText: "可选" })
    .first()
    .click();
  await click("预留 1 座");
  await page.getByText("已预留 1 座").waitFor();
  await click("打印座位图");
  assert.equal(await page.locator(".printView article").count(), 3);
  await page.locator(".el-checkbox", { hasText: "已售观众附录" }).click();
  assert.equal(await page.locator(".appendix p").count(), 3);
  await shot("print-report");
  await page.getByTestId("print-content-select").click();
  await page.getByRole("option", { name: "场馆图" }).click();
  assert.equal(await page.locator(".printView article").count(), 2);
  await page.locator(".el-checkbox", { hasText: "省墨" }).click();
  const pdf = await page.pdf({ format: "A4", landscape: true });
  assert.equal(
    (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length,
    2,
  );
  await click("返回售控");
  await click("返回配置");
  await page.getByText("现场售票设置", { exact: true }).click();
  await page.locator(".office .el-collapse-item__header").click();
  await setEpCheckbox(page, "启用模拟售票处", true);
  await click("保存场次票务");
  await page.getByText("场次票务配置已保存到本机").waitFor();
  await click("现场售票");
  for (const method of ["现金", "赠票"]) {
    await click("查找连座");
    await click("核对模拟订单");
    await selectEp(page, "counter-method-select", method);
    if (method === "现金") {
      await label("优惠比例 %").fill("10");
      assert.equal(await page.locator(".bottom strong").innerText(), "¥1,584");
    } else assert.equal(await page.locator(".bottom strong").innerText(), "¥0");
    await click("提交模拟订单");
    await page.getByText(new RegExp("现场" + method)).waitFor();
    await click("关闭");
  }
  await click("返回配置");
  await click("场次售控");
  await page.getByText("已售 6", { exact: true }).waitFor();
  await click("返回配置");
  await click("返回编辑器");
  assert.equal(await label("座位图名称").inputValue(), "首场特设");
  assert.deepEqual(errors, []);
  console.log(
    "Show copy, accessible pairing, orders, relocation, empty holds and print verified",
  );
} finally {
  await shot("parity-last");
  await browser.close();
  server?.httpServer.close();
}
