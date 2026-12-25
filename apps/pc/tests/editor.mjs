import { selectEp, setEpCheckbox } from "./ep.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { preview } from "vite";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
const root = fileURLToPath(new URL("../", import.meta.url));
const output = root + "test-results/";
mkdirSync(output, { recursive: true });
const server = process.env.PC_URL
  ? null
  : await preview({
      root,
      preview: { port: 0, strictPort: false, host: "127.0.0.1" },
    });
const browser = await chromium.launch({
  channel: "chrome",
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => {
  errors.push(e);
  console.log(e.message.slice(0, 220));
});
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning")
    console.log(m.text().slice(0, 180));
});
page.setDefaultTimeout(4500);
const url = process.env.PC_URL || server.resolvedUrls.local[0];
try {
  await page.goto(url);
  await page.waitForSelector("canvas");
  assert.equal(
    await page.locator("#app[data-v-app]").count(),
    1,
    "Vue 3 app did not mount",
  );
  await page.waitForFunction(
    () => document.querySelector("canvas")?.width > 500,
  );
  const button = (title) => page.getByTitle(title, { exact: true }).click();
  const click = (name) => page.getByText(name, { exact: true }).first().click();
  const drag = async (x, y, u, v) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(u, v, { steps: 6 });
    await page.mouse.up();
  };
  const input = async (name, n) => {
    const f = page.getByLabel(name, { exact: true }).first();
    await f.fill(String(n));
    await f.press("Enter");
  };
  const total = async (n) =>
    assert.equal(await page.locator(".navcount strong").innerText(), String(n));
  const has = async (text) =>
    assert.ok((await page.locator("body").innerText()).includes(text), text);
  const zoom = async () =>
    parseInt(await page.locator(".zoom span").innerText());
  await total(470);
  await page.screenshot({ path: output + "pc.png" });
  await button("返回座位图库");
  await page.screenshot({ path: output + "templates.png" });
  await page.getByRole("button", { name: "新建会议厅" }).click();
  await total(160);
  await page.keyboard.press("Control+a");
  await selectEp(page, "bn-mode", "并排排块 · 同排座号接续");
  await page.getByLabel("统一分区名称").fill("池座");
  await page.getByLabel("批量起始座号").fill("11");
  await has("19 → 26 座");
  await page.screenshot({ path: output + "across-aisle.png" });
  await click("应用连续编号");
  const save = async () => {
    await click("保存");
    await page.locator(".editor:not([inert])").waitFor();
    await page.getByText("已保存到本机浏览器", { exact: true }).waitFor();
  };
  await save();
  const conferenceBlocks = await page.evaluate(
    () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[0].blocks,
  );
  assert.deepEqual(
    conferenceBlocks.slice(1).map((b) => [b.section, b.first]),
    [
      ["池座", 11],
      ["池座", 19],
    ],
  );
  await button("绘制座位排");
  await page.locator('canvas[data-venue-tool="rows"]').waitFor();
  await page.getByLabel("精确绘制排数").fill("4");
  await page.getByLabel("精确绘制首排座数").fill("11");
  await page.screenshot({ path: output + "precise-rows.png" });
  await click("居中绘制 · 44 座");
  await total(204);
  await button("撤销");
  await total(160);
  await button("返回座位图库");
  await click("星河剧院 · 演出厅");
  await page.waitForTimeout(200);
  await button("编辑单个座位");
  await page.mouse.click(585, 501);
  await click("选中本排");
  await has("已选 12 个座位");
  await click("选中本块");
  await has("已选 84 个座位");
  await click("选中同分区");
  await has("已选 124 个座位");
  await page.screenshot({ path: output + "section-selection.png" });
  await page.keyboard.press("Meta+a");
  await has("已选 380 个座位");
  await button("选择并移动");
  await button("编辑单个座位");
  await drag(535, 490, 652, 552);

  await has("已选 18 个座位");
  await button("聚焦选区 (F)");
  assert.ok((await zoom()) > 100);
  await has("已选 18 个座位");
  await button("适应屏幕");
  await page.locator(".bands button").first().click();
  await has("122");
  await page.screenshot({ path: output + "selection.png" });
  await button("撤销");
  await has("104");
  await button("重做");
  await has("122");
  await button("编辑单个座位");
  await page.mouse.click(585, 501);
  await has("已选 1 个座位");
  await selectEp(page, "seat-access-select", "轮椅位");
  await click("移除座位");
  await total(469);
  await button("撤销");
  await total(470);
  await page.mouse.click(585, 501);
  await has("84 个座位");
  await input("每排座位数", 10);
  await total(456);
  await input("每排座位数", 12);
  await total(470);
  await input("过道位置", "3,6");
  await page.screenshot({ path: output + "edit.png" });
  await click("预览");
  assert.equal(await page.locator("aside").count(), 0);
  await click("退出预览");
  await page.waitForFunction(
    () =>
      document.querySelector("canvas").clientWidth ===
      document.querySelector(".board").clientWidth,
  );
  await button("放大");
  assert.equal(await zoom(), 120);
  await button("适应屏幕");
  assert.equal(await zoom(), 100);
  await page.mouse.move(500, 420);
  await page.mouse.wheel(0, -140);
  await page.waitForFunction(
    () => parseInt(document.querySelector(".zoom span").textContent) > 100,
  );
  console.log("zoom", await zoom());
  assert.ok((await zoom()) > 100);
  await button("适应屏幕");
  console.log("Sample & camera verified");
  await button("返回座位图库");
  await page.locator(".el-message-box__btns button", { hasText: "确定" }).click();
  await click("新建空白座位图");
  await button("显示或隐藏标尺");
  const ticks = page.locator(".axes g");
  assert.ok((await ticks.count()) > 5);
  await button("两点测距 (M)");
  await page.locator('canvas[data-venue-tool="measure"]').waitFor();
  await page.mouse.click(340, 385);
  await page.mouse.click(490, 385);
  const result = page.locator(".measure-panel strong");
  assert.equal(await result.innerText(), "3.000 m");
  // 逻辑画布横向压缩一半后，75 个视口像素仍应量出相同距离。
  const surface = page.locator('canvas[data-venue-tool="measure"]');
  const rect = await surface.boundingBox();
  await surface.evaluate((el) => { el.style.transform = "scale(0.5, 0.75)"; });
  try {
    const x = Math.round(rect.x + rect.width / 2);
    const y = Math.round(rect.y + rect.height / 2);
    await page.mouse.click(x, y);
    await page.mouse.click(x + 75, y);
    assert.equal(await result.innerText(), "3.000 m");
  } finally {
    await surface.evaluate((el) => { el.style.transform = ""; });
  }
  const beforeTicks = await ticks.first().getAttribute("transform");
  await button("放大");
  assert.equal(await result.innerText(), "3.000 m");
  assert.notEqual(await ticks.first().getAttribute("transform"), beforeTicks);
  await button("适应屏幕");
  await page.keyboard.down("Shift");
  await drag(340, 385, 540, 424);
  await page.keyboard.up("Shift");
  assert.equal(await result.innerText(), "4.000 m");
  assert.ok(await page.getByTitle("撤销", { exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  await button("显示或隐藏标尺");
  await input("座位图名称", "演出测试");
  await total(0);
  await button("绘制座位排");
  await drag(400, 300, 668, 442);
  await total(50);
  await drag(679, 454, 708, 487);
  await total(66);
  await button("撤销");
  await total(50);
  // 拖动中撤销只取消预览，不能删除刚绘制的座位组或在松手时补交。
  await page.mouse.move(534, 369);
  await page.mouse.down();
  await page.mouse.move(720, 439, { steps: 5 });
  await page.keyboard.press("Control+z");
  await page.mouse.up();
  await total(50);
  await page.mouse.click(534, 369);
  await page.keyboard.down("Shift");
  await drag(534, 257, 649, 369);
  await page.keyboard.up("Shift");
  assert.equal(await page.getByLabel("旋转角度").inputValue(), "90");
  await button("撤销");
  await page.mouse.click(534, 369);
  await button("向右镜像复制");
  await total(100);
  // SDK 0.20 neutralized make("rows") default name from "座位排 1" to "Rows 1".
  await input("物体名称", "Rows 1");
  const storedPlans = await page.evaluate(() => localStorage.getItem("ep.plans.v1"));
  await click("保存");
  await page.getByRole("status").filter({ hasText: "座号重复" }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("ep.plans.v1")), storedPlans);
  await page.keyboard.press("Delete");
  await total(50);
  await page.mouse.click(534, 369);
  await button("平移");
  await drag(400, 280, 475, 355);
  await button("选择并移动");
  await page.mouse.click(714, 443);
  await has("50 个座位");
  await button("平移");
  await drag(475, 355, 400, 280);
  await button("选择并移动");
  await page.mouse.click(534, 369);

  await input("排数", 6);
  await total(60);
  await input("逐排增座", 1);
  await total(75);
  await input("弧度（深度）", 8);
  await selectEp(page, "row-numbering-select", "中心奇偶分列");
  await page.locator(".bands button").last().click();
  await page.keyboard.press("Control+d");
  await total(150);
  await page.keyboard.press("Delete");
  await total(75);
  await page.keyboard.press("Control+z");
  await total(150);
  await page.keyboard.press("Control+Shift+z");
  await total(75);
  await button("选择并移动");
  await drag(534, 369, 680, 430);
  await has("75 个座位");
  await page.keyboard.press("ArrowRight");
  await button("放置桌子");
  await page.mouse.click(350, 650);
  await total(83);
  await button("绘制站立区");
  await drag(750, 600, 923, 755);
  await input("容量（人）", 175);
  await has("站区 175 人");
  await button("舞台或其他物体");
  await drag(500, 185, 800, 262);
  await input("物体名称", "主舞台");
  await button("文本标签");
  await page.mouse.click(600, 770);
  await input("物体名称", "出口");
  await button("选择并移动");
  await click("管理价位区");
  await click("添加价位区");
  const last = page.locator(".entry .field").last();
  await last.fill("看台");
  await last.press("Enter");
  await click("完成");
  await button("区域选项");
  await click("复制当前区域");
  await total(166);
  await input("区域名称", "二楼");
  await button("区域选项");
  await click("添加区域");
  await input("区域名称", "三楼");
  await button("区域选项");
  await click("删除当前区域");
  await page.locator(".el-message-box__btns button", { hasText: "确定" }).click();
  await save();
  await page.reload();
  await page.waitForSelector("canvas");
  await total(166);
  await has("二楼");
  assert.equal(
    await page.getByLabel("看台名称", { exact: true }).inputValue(),
    "看台",
  );
  const model = await page.evaluate(
    () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0],
  );
  assert.equal(model.name, "演出测试");
  const rows = model.areas[0].blocks[0];
  assert.equal(rows.band, "2");
  assert.equal(rows.numbering, "center-parity");
  // The start seat is anchored at x=400. Subtract half the unused drag distance at 1.5x zoom.
  assert.ok(Math.abs(rows.x - (59 - (268 - 9 * 19 * 1.5) / 3)) < 1e-6);
  assert.equal(model.areas[0].blocks[2].capacity, 175);
  assert.equal(model.areas[0].blocks[4].name, "出口");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: output + "small-pc.png" });
  await page.getByTitle("返回座位图库").click();
  await click("星河剧院 · 演出厅");
  await total(470);
  await page.locator(".tabs button").nth(1).click();
  await button("编辑单个座位");
  await drag(330, 320, 745, 501);
  await has("已选 90 个座位");
  await page.locator(".bands button").first().click();
  await click("完成");
  await has("194");
  await page.screenshot({ path: output + "balcony.png" });
  await page.getByTitle("撤销").click();
  await has("104");
  // Use a new map so the second suite is independent of the theatre coordinates.
  await button("返回座位图库");
  await click("新建空白座位图");
  const select = async (label, text) =>
    selectEp(page, page.locator(".el-select").filter({ has: page.locator(`input[aria-label="${label}"]`) }).first(), text);
  await button("绘制站立区");
  const points = [
    [125, 235],
    [330, 210],
    [363, 314],
    [237, 389],
    [120, 340],
  ];
  for (const [x, y] of points) await page.mouse.click(x, y);
  await has("5 个角点");
  await page.keyboard.press("Enter");
  await input("容量（人）", 260);
  await drag(125, 235, 155, 187);
  await page.screenshot({ path: output + "vertex.png" });
  await has("站区 260 人");
  await button("绘制站立区");
  for (const [x, y] of [
    [700, 205],
    [880, 240],
    [815, 323],
    [700, 205],
  ])
    await page.mouse.click(x, y);
  await has("站区 360 人");
  await button("绘制站立区");
  for (const [x, y] of [
    [170, 500],
    [300, 580],
    [300, 500],
    [170, 580],
  ])
    await page.mouse.click(x, y);
  await page.keyboard.press("Enter");
  await has("边线不能交叉");
  await page.keyboard.press("Escape");
  await button("绘制座位排");
  await drag(395, 305, 551, 431);
  await input("分区名称", "内场 A");
  await select("排号类型", "跳过 I 和 O");
  await input("起始排号", "H");
  await select("编号规则", "仅奇数");
  await has("1  3  5  7");
  await select("编号起始方向", "右侧");
  await has("11  9  7");
  await select("编号起始方向", "左侧");
  await select("编号规则", "仅偶数");
  await button("编辑单个座位");
  await page.mouse.click(402, 351);
  await has("已选 1 个座位");
  await has("J 排 2 座");
  await input("单座行标签", "特");
  await input("座位说明", "侧面视角");
  await select("座位类型", "陪同座位");
  await page.screenshot({ path: output + "companion.png" });
  await has("特 排 2 座");
  await button("放置桌子");
  await page.mouse.click(230, 535);
  await select("桌子形状", "矩形");
  await input("宽度", 105);
  await button("舞台或其他物体");
  await drag(420, 160, 650, 220);
  await select("物体类型", "吧台");
  await button("文本标签");
  await setEpCheckbox(page, "连续绘制", true);
  await page.mouse.click(490, 545);
  await input("字号", 22);
  await page.mouse.click(715, 546);
  await setEpCheckbox(page, "连续绘制", false);
  await button("选择并移动");
  await page.screenshot({ path: output + "objects.png" });
  await button("区域选项");
  await click("添加区域");
  await page.locator(".tabs button").first().click();
  await button("适应屏幕");
  await page.keyboard.press("v");
  await drag(95, 135, 973, 650);
  await select("移至区域", "区域 1");
  await has("已移至");
  assert.equal(await page.locator(".tabs small").first().innerText(), "0");
  await button("撤销");
  await button("重做");
  await save();
  await page.reload();
  await page.waitForSelector("canvas");
  const moved = await page.evaluate(
    () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[1].blocks,
  );
  assert.equal(moved.length, 7);
  assert.equal(moved[0].polygon.length, 5);
  assert.equal(Math.round(moved[0].h * 1.5), 202);
  assert.equal(moved[1].polygon.length, 3);
  assert.equal(moved[2].overrides["1-0"].note, "侧面视角");
  assert.equal(moved[2].overrides["1-0"].companion, true);
  assert.equal(moved[3].tableShape, "rect");
  assert.equal(moved[4].objectType, "吧台");
  assert.equal(moved[5].fontSize, 22);
  console.log(
    "Polygon, numbering, seat metadata, table, fixture, repeated drawing and cross-area moves verified",
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("返回座位图库");
  await click("新建空白座位图");
  await page.waitForTimeout(200);
  await button("绘制座位排");
  await drag(406, 305, 668, 442);
  await total(50);
  await drag(705, 305, 705, 269);
  assert.equal(
    await page.getByLabel("弧度（深度）", { exact: true }).inputValue(),
    "24",
  );
  await page.waitForTimeout(100);
  await page.screenshot({ path: output + "arc.png" });
  await click("扇形");
  await total(66);
  const fanValue = page.getByLabel("扇形角度数值");
  await fanValue.fill("135");
  const sliderVal = async (name) => {
    const el = page.getByLabel(name, { exact: true });
    const roleEl =
      (await el.getAttribute("role")) === "slider"
        ? el
        : el.locator("[role='slider']");
    return roleEl.getAttribute("aria-valuenow");
  };
  assert.equal(await sliderVal("展开角度"), "135");
  await fanValue.press("Escape");
  await total(66);
  await page.waitForTimeout(100);
  await page.screenshot({ path: output + "fan.png" });
  await drag(776, 365, 776, 305);
  assert.ok(Number(await sliderVal("展开角度")) > 90);
  const cols = page.getByLabel("首排座位数", { exact: true });
  const expandedCols = await cols.inputValue();
  assert.ok(Number(expandedCols) > 10);
  await cols.fill("12");
  await cols.fill("15");
  await has("首排 15 座");
  await cols.press("Enter");
  await button("撤销");
  await page.mouse.click(534, 371);
  assert.equal(await cols.inputValue(), expandedCols);
  await button("撤销");
  await page.mouse.click(534, 371);
  assert.equal(await cols.inputValue(), "10");
  await click("直排");
  await total(50);
  await button("连续刷区");
  const vip = page.getByRole("button", { name: "刷区 贵宾席", exact: true });
  await vip.click();
  await drag(405, 305, 662, 305);
  const count = async (n) =>
    assert.equal((await vip.innerText()).trim(), String(n));
  await count(10);
  await button("撤销");
  await count(0);
  await button("重做");
  await count(10);
  await click("整排");
  await page.mouse.click(405, 338);
  await count(20);
  await page.screenshot({ path: output + "brush.png" });
  await page.mouse.move(405, 371);
  assert.match(await page.locator(".ink").innerText(), /10 座/);
  await page.keyboard.down("Alt");
  await page.mouse.click(405, 371);
  await page.keyboard.up("Alt");
  assert.match(await page.locator(".ink").innerText(), /标准席/);
  await vip.click();
  await page.keyboard.press("v");
  await page.mouse.click(534, 371);
  await click("扇形");
  await fanValue.fill("90");
  await fanValue.blur();
  await page.keyboard.press("b");
  await count(21);
  await page.mouse.move(100, 800);
  await page.waitForTimeout(100);
  await page.screenshot({ path: output + "fan-zones.png" });
  await page.keyboard.press("v");
  await page.mouse.click(534, 371);
  await click("直排");
  await button("连续刷区");
  await click("整块");
  await page.mouse.click(405, 371);
  await count(50);
  await button("撤销");
  await count(20);
  await button("重做");
  await count(50);
  await input("贵宾席名称", "内场");
  await has("内场");
  await button("舞台或其他物体");
  await drag(200, 180, 380, 255);
  await button("舞台或其他物体");
  await drag(550, 170, 730, 245);
  await page.mouse.move(640, 207);
  await page.mouse.down();
  await page.mouse.move(645, 220, { steps: 4 });
  await page.waitForSelector(".distance");
  await page.screenshot({ path: output + "guides.png" });
  await page.mouse.up();
  await save();
  const blocks = await page.evaluate(
    () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[0].blocks,
  );
  assert.equal(blocks[1].y, blocks[2].y);
  await button("绘制座位排");
  await click("扇形");
  await page.mouse.click(700, 650);
  await has("首排 12 座");
  await input("过道位置", "4,8");
  await save();
  await page.reload();
  await page.waitForSelector("canvas");
  await button("连续刷区");
  const savedFan = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[0].blocks.at(-1),
  );
  assert.equal(savedFan.layout, "fan");
  assert.equal(savedFan.aisles, "4,8");
  assert.ok(
    await page.getByRole("button", { name: "刷区 内场", exact: true }).count(),
  );
  await page.keyboard.press("m");
  await button("显示或隐藏标尺");
  await drag(350, 465, 620, 510);
  await page.waitForTimeout(150);
  await page.screenshot({ path: output + "measure.png" });
  console.log("Rulers, measurement, axis lock and focus verified");
  console.log("Arc, fan, live inputs, brush strokes and alignment verified");
  assert.deepEqual(errors, []);
  console.log("Drawing, changes, zones and persistence verified");
} finally {
  await page.screenshot({ path: output + "last.png" });
  await browser.close();
  server?.httpServer.close();
}
