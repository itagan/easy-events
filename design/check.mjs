import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(3000);
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(new URL("./preview.html", import.meta.url).href);
  const click = (title) => page.locator('[title="' + title + '"]').click();
  const seat = (i) => page.locator(".seat").nth(i);
  await click("编辑单个座位");
  const a = await seat(116).boundingBox(),
    b = await seat(181).boundingBox();
  await page.mouse.move(a.x - 2, a.y - 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width + 2, b.y + b.height + 2, { steps: 6 });
  await page.mouse.up();
  console.log(await page.locator("aside strong").innerText());
  assert.equal(
    await page.locator("aside strong").innerText(),
    "已选 18 个座位",
  );
  await page.locator(".bands button").first().click();
  const count = async (n) =>
    assert.equal(await page.locator('.seat rect[fill="#e98549"]').count(), n);
  await count(122);
  await click("撤销");
  await count(104);
  await click("重做");
  await count(122);
  await page.getByText("完成", { exact: true }).click();
  assert.match(await page.locator(".bands").innerText(), /122/);
  await page.locator("nav button").nth(1).click();
  assert.equal(await page.locator(".seat").count(), 90);
  await click("编辑单个座位");
  await seat(0).click();
  await page.locator(".bands button").first().click();
  await count(1);
  await page.keyboard.press("1");
  assert.match(await page.locator(".bands").innerText(), /123/);
  console.log("Selection, assignment, history and area counts OK");
} finally {
  await browser.close();
}
