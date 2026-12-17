import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector("canvas");
  await click("管理价位区");
  const dialog = page.getByRole("dialog", { name: "管理价位区" });
  await dialog.waitFor();
  const picker = dialog.getByRole("button", { name: "价位区颜色" }).first();
  await picker.click();
  const confirm = page.getByRole("button", { name: "确定", exact: true });
  await confirm.waitFor();
  const swatch = page.locator(".el-color-predefine__color-selector").nth(3);
  assert.ok(await swatch.locator("div").evaluate((el) => el.offsetWidth >= 16));
  await page.screenshot({
    path: "test-results/color-panel.png",
    animations: "disabled",
  });
  await swatch.click();
  await confirm.click();
  await click("完成");
  await click("保存");
  await page.getByText("已保存到本机浏览器", { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].bands[0].color,
    ),
    "#b45c93",
  );
  await page.getByTitle("快捷键", { exact: true }).click();
  const shortcuts = page.getByRole("dialog", { name: "编辑器快捷键" });
  await shortcuts.waitFor();
  await page.keyboard.press("Escape");
  await shortcuts.waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  console.log(
    "Element Plus dialogs, localized color picker, persisted swatch and Escape verified",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
