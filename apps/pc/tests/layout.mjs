import { selectEp } from "./ep.mjs";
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
  await button("自由单排");
  await page.keyboard.down("Shift");
  await drag(350, 340, 690, 535);
  await page.keyboard.up("Shift");
  const [line] = await saved();
  assert.equal(line.rotation, 30);
  assert.equal(line.rows, 1);
  assert.ok(line.cols > 7);
  await button("编辑过道");
  const point = (n) =>
    page.getByLabel("过道 · 第 " + n + " 列后", { exact: true });
  await point(3).click();
  assert.equal(await page.getByLabel("过道位置").inputValue(), "3");
  const a = await point(3).boundingBox(),
    b = await point(5).boundingBox();
  await drag(
    a.x + a.width / 2,
    a.y + a.height / 2,
    b.x + b.width / 2,
    b.y + b.height / 2,
  );
  assert.equal(await page.getByLabel("过道位置").inputValue(), "5");
  await shot("edit-aisle");
  await button("拆分排块");
  await page.getByLabel("拆分 · 第 5 列后").click();
  await button("合并排块");
  await title("撤销");
  assert.equal((await saved()).length, 2);
  await title("重做");
  const [merged] = await saved();
  assert.equal(merged.aisles, "5");
  assert.equal(merged.cols, line.cols);
  await button("绘制分区边界");
  for (const [x, y] of [
    [230, 250],
    [860, 250],
    [860, 680],
    [230, 680],
  ])
    await page.mouse.click(x, y);
  await page.keyboard.press("Enter");
  await shot("layout-boundary");
  await button("选中区内 " + line.cols + " 座");
  await page.locator(".bands button").first().click();
  const blocks = await saved();
  assert.equal(blocks[0].kind, "boundary");
  assert.equal(blocks[0].polygon.length, 4);
  assert.equal(Object.keys(blocks[1].overrides).length, line.cols);
  await title("返回座位图库");
  await button("新建空白座位图");
  await title("创建环形看台");
  await button("生成看台");
  await button("选中同圈看台");
  await selectEp(page, "bn-mode", "扇形看台 · 跨区接续");
  await selectEp(page, "bn-ring", "逆时针");
  await page.getByLabel("统一分区名称").fill("主看台");
  await page
    .getByRole("button", { name: "应用连续编号" })
    .scrollIntoViewIfNeeded();
  const table = page.locator(".fan-preview");
  assert.equal(await table.locator("tbody tr").count(), 12);
  assert.ok(await table.evaluate((el) => el.scrollWidth === el.clientWidth));
  await shot("layout-numbering");
  await button("应用连续编号");
  const sectors = await saved();
  assert.equal(sectors.length, 12);
  assert.ok(sectors.some((b) => b.rowOffsets.at(-1) > 0));
  await page.reload();
  await page.waitForSelector("canvas");
  assert.equal(await page.locator(".navcount strong").innerText(), "1296");
  assert.deepEqual(errors, []);
  console.log(
    "Free row, aisle drag, split and merge, polygon zone and radial numbering passed",
  );
} finally {
  await shot("layout-last");
  console.log(errors);
  await browser.close();
  server.httpServer.close();
}
