import { selectEp, openCollapse } from "./ep.mjs";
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
  const field = (name) => page.getByLabel(name, { exact: true });
  const fill = async (name, n) => {
    await field(name).fill(String(n));
    await field(name).blur();
  };
  const rule = field("编号规则"),
    direction = field("编号起始方向"),
    cuts = field("过道位置");
  await button("绘制座位排");
  await drag(300, 300, 396, 346);
  await fill("逐排增座", 1);
  await fill("起始座号", 4);
  await selectEp(page, "row-direction-select", "右侧");
  await selectEp(page, "row-numbering-select", "跨排连续");
  await fill("过道位置", "6");
  await openCollapse(page, ".number-list .el-collapse-item__header");
  const rows = page.locator(".number-list p");
  const sequence = async (i) =>
    (await rows.nth(i).innerText()).replace(/\s+/g, " ");
  assert.match(await sequence(0), /7 6 │ 5 4/);
  await selectEp(page, "row-numbering-select", "仅偶数");
  assert.equal(await cuts.inputValue(), "8");
  await selectEp(page, "row-numbering-select", "中心奇偶分列");
  assert.equal(await cuts.inputValue(), "1");
  assert.ok(await field("起始座号").isDisabled());
  assert.match(await sequence(0), /3 1 │ 2 4/);
  assert.match(await sequence(1), /5 3 │ 1 2 4/);
  await selectEp(page, "row-direction-select", "左侧");
  assert.match(await sequence(0), /4 2 │ 1 3/);
  await selectEp(page, "row-direction-select", "右侧");
  await selectEp(page, "row-numbering-select", "跨排连续");
  assert.equal(await field("起始座号").inputValue(), "4");
  await button("编辑单个座位");
  await page.mouse.click(314, 300);
  await button("移除座位");
  await button("选择并移动");
  await page.mouse.click(286, 300);
  await openCollapse(page, ".number-list .el-collapse-item__header");
  assert.match(await sequence(0), /7 \[6\] │ 5 4/);
  assert.match(await sequence(1), /12 11 │ 10 9 8/);
  assert.equal(await cuts.inputValue(), "6");
  await button("恢复第 1 行 6 座");
  assert.match(await sequence(0), /7 6 │ 5 4/);
  await title("撤销");
  await button("绘制座位排");
  await drag(600, 300, 667, 345);
  await page.keyboard.press("Control+a");
  await selectEp(page, "bn-mode", "并排排块 · 同排座号接续");
  await openCollapse(page, ".inspect .el-collapse-item__header");
  await fill("核对第几排", 2);
  const slices = page.locator(".sequences");
  assert.match(await slices.innerText(), /6 7 8/);
  await selectEp(page, "bn-mode", "跨分区 · 逐区流水编号");
  await fill("批量起始座号", 9999);
  assert.ok(
    await page.getByRole("button", { name: "应用连续编号" }).isDisabled(),
  );
  await fill("批量起始座号", 4);
  await selectEp(page, "bn-order", "从右到左");
  assert.match(await slices.innerText(), /6 5 4/);
  await shot("serial-zones");
  await button("应用连续编号");
  const [west, east] = await saved();
  assert.equal(east.first, 4);
  assert.equal(west.first, 10);
  assert.ok(west.reverse && east.reverse && west.overrides["0-1"].removed);
  assert.equal(west.numbering, "serial");
  await page.reload();
  await page.waitForSelector("canvas");
  assert.equal(await page.locator(".navcount strong").innerText(), "14");
  assert.deepEqual(errors, []);
  console.log(
    "Right-first, center, gap restore, aisle remapping and cross-section sequence passed",
  );
} finally {
  await shot("numbering-last");
  await browser.close();
  server.httpServer.close();
}
