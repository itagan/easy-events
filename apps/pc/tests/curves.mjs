import { chromium } from "playwright";
import assert from "node:assert/strict";
import { preview } from "vite";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(4000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const button = (name) =>
  page.getByRole("button", { name, exact: true }).click();
const title = (t) => page.getByTitle(t, { exact: true }).click();
const drag = async (x, y, X, Y) => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(X, Y, { steps: 8 });
  await page.mouse.up();
};
const shot = (n) => page.screenshot({ path: "test-results/" + n + ".png" });
const saved = async () => {
  await button("保存");
  await page.getByText("已保存到本机浏览器", { exact: true }).waitFor();
  return page.evaluate(
    () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[0].blocks,
  );
};
try {
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForFunction(
    () => document.querySelector("canvas")?.width > 500,
  );
  await title("返回座位图库");
  await button("新建空白座位图");
  await button("绘制座位排");
  const total = async () =>
    Number(await page.locator(".navcount strong").innerText());
  await button("曲线单排");
  await drag(300, 300, 727, 300);
  await page.mouse.move(510, 396);
  await page.keyboard.press("Escape");
  assert.equal(await total(), 0);
  await drag(300, 300, 727, 300);
  await page.mouse.move(510, 396);
  await page.waitForTimeout(100);
  await shot("curve-preview");
  await page.mouse.click(510, 396);
  const [arc] = await saved();
  assert.equal(arc.layout, "弧形");
  assert.equal(arc.cols, 16);
  assert.equal(arc.curve, 64);
  await button("拆分排块");
  await page.getByLabel("拆分 · 第 8 列后").click();
  assert.equal((await saved()).length, 2);
  await title("撤销");
  assert.equal(await total(), 16);
  await button("编辑单个座位");
  await button("拖动座位");
  await drag(300, 300, 300, 235);
  const [nudged] = await saved();
  assert.ok(nudged.overrides["0-0"].offset.y < 0);
  await button("恢复座位原位");
  const [restored] = await saved();
  assert.equal(restored.overrides["0-0"].offset, undefined);
  await button("绘制分区边界");
  for (const [x, y] of [
    [226, 229],
    [776, 229],
    [867, 594],
    [481, 682],
    [260, 554],
  ])
    await page.mouse.click(x, y);
  await page.keyboard.press("Enter");
  await page.getByLabel("边界颜色").selectOption("0");
  await button("区内统一价位");
  const colored = await saved();
  assert.equal(colored[1].overrides["0-0"].band, "0");
  await button("智能填充座位");
  await page.getByLabel("填充座距").fill("22");
  await page.waitForTimeout(100);
  await shot("smart-fill");
  const fill = page.getByRole("button", { name: /^填充 \d+ 座$/ });
  const qty = Number((await fill.innerText()).match(/\d+/)[0]);
  assert.ok(qty > 30);
  await fill.click();
  assert.equal(await total(), 16 + qty);
  await saved();
  await page.reload();
  await page.waitForSelector("canvas");
  assert.equal(await total(), 16 + qty);
  await title("返回座位图库");
  await button("新建空白座位图");
  await button("避让");
  await button("绘制座位排");
  await button("自由单排");
  await drag(300, 400, 680, 400);
  await button("绘制座位排");
  await drag(300, 400, 680, 400);
  const two = await saved();
  assert.ok(Math.abs(two[0].y - two[1].y) >= 16);
  await title("返回座位图库");
  await button("新建扇形看台");
  const count = await total();
  await page.mouse.click(590, 555);
  await button("拆分排块");
  await page.getByLabel("拆分 · 第 6 列后").click();
  assert.equal(await total(), count);
  const parts = (await saved()).filter((b) => b.layout === "扇形");
  assert.equal(parts.length, 2);
  await shot("fan-cut");
  await page.reload();
  await page.waitForSelector("canvas");
  assert.equal(await total(), count);
  assert.deepEqual(errors, []);
  console.log(
    "Arc preview, split, nudge, polygon fill, avoidance and fan split verified",
  );
} finally {
  await shot("curves-last");
  console.log(errors);
  await browser.close();
  server.httpServer.close();
}
