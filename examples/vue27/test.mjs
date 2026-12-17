import { chromium } from "playwright";
import { preview } from "vite";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const server = await preview({
  root: fileURLToPath(new URL(".", import.meta.url)),
  preview: { host: "127.0.0.1", port: 0 },
});
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => {
    errors.push(e);
    console.error(e);
  });
  await page.goto(server.resolvedUrls.local[0]);
  const has = (text) => page.getByText(text, { exact: true }).waitFor();
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await has("Vue 2.7.16 · 场馆编辑器");
  await click("添加扇形看台");
  await has("全场 66 座");
  await has("已选 1");
  await click("整排刷贵宾席");
  const canvas = page.locator("canvas");
  async function center() {
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  }
  await center();
  await has("贵宾席 11 座");
  await click("撤销");
  await has("贵宾席 0 座");
  await click("重做");
  await has("贵宾席 11 座");
  await click("保存并重挂");
  await click("选择");
  assert.equal(await canvas.count(), 1);
  await has("贵宾席 11 座");
  await center();
  await has("已选 1");
  assert.deepEqual(errors, []);
  console.log(
    "Vue 2.7 SDK: mount, fan, pointer brush, history, export/remount and selection passed",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
