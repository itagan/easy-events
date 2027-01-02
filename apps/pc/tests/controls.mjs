import { selectEp, openCollapse } from "./ep.mjs";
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
  await page.getByRole("button", { name: "贵宾席颜色" }).waitFor();
  const fits = await page
    .locator(".ink-list")
    .evaluate((el) => el.scrollWidth <= el.clientWidth);
  assert.ok(fits, "价位区操作应完整显示在右栏");
  await click("管理价位区");
  const dialog = page.getByRole("dialog", { name: "管理价位区" });
  await dialog.waitFor();
  const dialogSurface = await page.evaluate(() => {
    const el = document.querySelector(".editor-dialog.el-dialog");
    const header = el?.querySelector(".el-dialog__header");
    const body = el?.querySelector(".el-dialog__body");
    const overlay = el?.closest(".el-overlay");
    const canvas = document.querySelector("canvas");
    const elCs = el ? getComputedStyle(el) : null;
    const headerCs = header ? getComputedStyle(header) : null;
    const bodyCs = body ? getComputedStyle(body) : null;
    const overlayCs = overlay ? getComputedStyle(overlay) : null;
    const canvasCs = canvas ? getComputedStyle(canvas) : null;
    return {
      dialogBg: elCs?.backgroundColor,
      dialogOpacity: elCs?.opacity,
      headerBg: headerCs?.backgroundColor,
      bodyBg: bodyCs?.backgroundColor,
      overlayZ: Number(overlayCs?.zIndex || 0),
      canvasZ: canvasCs?.zIndex === "auto" ? 0 : Number(canvasCs?.zIndex || 0),
      hasOverlayClass: overlay?.classList.contains("editor-dialog-overlay") ?? false,
    };
  });
  assert.equal(dialogSurface.dialogBg, "rgb(255, 255, 255)", "管理价位区弹窗底色应为不透明纯白");
  assert.equal(dialogSurface.dialogOpacity, "1", "管理价位区弹窗透明度应为 1");
  assert.equal(dialogSurface.headerBg, "rgb(255, 255, 255)", "弹窗头部应为不透明纯白");
  assert.equal(dialogSurface.bodyBg, "rgb(255, 255, 255)", "弹窗内容区应为不透明纯白");
  assert.ok(dialogSurface.hasOverlayClass, "弹窗遮罩应包含 editor-dialog-overlay 类");
  assert.ok(
    dialogSurface.overlayZ >= 2000 && dialogSurface.overlayZ > dialogSurface.canvasZ,
    `弹窗遮罩层级 (${dialogSurface.overlayZ}) 应 >= 2000 且高于画布 (${dialogSurface.canvasZ})`,
  );
  const picker = dialog.getByRole("button", { name: "价位区颜色" }).first();
  await picker.click();
  const confirm = page.getByRole("button", { name: "确定", exact: true });
  await confirm.waitFor();
  const swatch = page
    .locator(".editor-color-panel:visible .el-color-predefine__color-selector")
    .nth(3);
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
  const title = (name) => page.getByTitle(name, { exact: true }).click();
  const drag = async (x, y, u, v) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(u, v, { steps: 6 });
    await page.mouse.up();
  };
  assert.ok(
    await page.getByRole("button", { name: "删除价位区 标准席" }).isDisabled(),
  );
  await title("座位图库");
  await click("新建空白座位图");
  await click("添加价位区");
  const band = page.locator(".ink-name").last();
  await band.fill("池座");
  await band.blur();
  await click("默认价位 池座");
  await click("绘制座位排");
  await drag(300, 300, 451, 350);
  await openCollapse(page, ".number-list .el-collapse-item__header");
  assert.equal(await page.locator(".number-list p").count(), 2);
  await selectEp(page, "row-numbering-select", "跨排连续");
  assert.match(await page.locator(".number-list p").last().innerText(), /7  8/);
  await selectEp(page, "row-numbering-select", "仅奇数");
  await selectEp(page, "row-direction-select", "右侧");
  const changeAisle = page.locator(".fill-link .el-switch");
  const cuts = page.getByLabel("过道位置", { exact: true });
  await cuts.fill("9，5");
  await cuts.blur();
  assert.equal(await cuts.inputValue(), "9,5");
  await cuts.fill("1,4");
  await cuts.blur();
  assert.equal(await cuts.inputValue(), "9,5");
  await changeAisle.click();
  assert.equal(await cuts.inputValue(), "2,4");
  await cuts.fill("");
  await cuts.blur();
  await selectEp(page, "row-direction-select", "左侧");
  await selectEp(page, "row-numbering-select", "连续");
  await click("编辑单个座位");
  await drag(282, 272, 310, 360);
  const label = page.getByLabel("批量行标签");
  await label.fill("前区");
  await label.blur();
  await click("定位重复座位");
  assert.equal(await label.inputValue(), "前区");
  await click("恢复自动排号");
  assert.equal(await page.getByText("座号重复", { exact: true }).count(), 0);
  await title("撤销");
  await title("重做");
  await title("适应屏幕");
  await click("舞台或其他物体");
  await drag(530, 410, 650, 460);
  await page.keyboard.press("Control+a");
  await click("左对齐");
  await page.screenshot({ path: "test-results/six-align.png" });
  await click("保存");
  await page.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[0].blocks
        .length === 2,
  );
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0],
  );
  const [grid, stage] = saved.areas[0].blocks;
  assert.equal(grid.band, saved.bands.find((b) => b.name === "池座").id);
  assert.ok(
    Math.abs(
      grid.x - ((grid.cols - 1) * grid.gap + 23) / 2 - stage.x + stage.w / 2,
    ) < 1e-6,
  );
  assert.deepEqual(errors, []);
  console.log(
    "Element Plus dialogs, quick pricing zones, numbered aisles, row labels, duplicate focus and alignment verified",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
