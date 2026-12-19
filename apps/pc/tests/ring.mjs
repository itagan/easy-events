import { selectEp } from "./ep.mjs";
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
  const total = async (n) =>
    assert.equal(await page.locator(".navcount strong").innerText(), String(n));
  const has = async (text) =>
    assert.ok((await page.locator("body").innerText()).includes(text), text);
  await button("返回座位图库");
  await click("新建空白座位图");
  await page.waitForTimeout(250);
  await button("创建环形看台");
  await page.locator(".ringBuilderDialog").waitFor();
  await page.screenshot({ path: output + "ring-preview.png" });
  await click("生成看台");
  await page.waitForTimeout(500);
  await page.screenshot({ path: output + "ring.png" });
  const save = async () => {
    await click("保存");
    await page.locator(".editor:not([inert])").waitFor();
    await page.getByText("已保存到本机浏览器", { exact: true }).waitFor();
  };
  await save();
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas[0].blocks,
    );
  const ring = await saved();
  assert.equal(ring.length, 12);
  const field = page.getByLabel("扇形角度数值");
  await field.fill("26.75");
  await field.blur();
  assert.equal(await field.inputValue(), "26.75");
  await field.fill("27");
  await field.blur();
  await click("选中同圈看台");
  await has("已选 12 个物体");
  await page.mouse.move(676, 188);
  await page.waitForTimeout(100);
  assert.match(await page.locator("canvas").getAttribute("title"), /调整排数/);
  await drag(676, 188, 684, 158);
  await save();
  const resized = await saved();
  assert.ok(
    resized[0].rows > 8 && resized.every((b) => b.rows === resized[0].rows),
  );
  await button("撤销");
  await total(1296);
  await button("撤销");
  await button("撤销");
  await button("撤销");
  await total(0);
  await button("创建环形看台");
  await click("半环");
  await page.getByLabel("区间通道 (°)").fill("0");
  await click("生成看台");
  await page.getByText("顺时针拼接").click();
  await page.getByText("顺时针拼接").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: output + "stitched.png" });
  await save();
  assert.equal((await saved()).length, 8);
  await button("撤销");
  await save();
  assert.equal((await saved()).length, 7);
  await button("撤销");
  await button("撤销");
  await total(0);
  await button("创建环形看台");
  await click("椭圆形");
  await page.getByLabel("楼座层数").fill("3");
  await click("2 层");
  await page.screenshot({ path: output + "stadium-preview.png" });
  await click("生成看台");
  await page.waitForTimeout(350);
  await page.screenshot({ path: output + "ellipse.png" });
  await save();
  const areas = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem("ep.plans.v1"))[0].areas,
    );
  const floors = await areas();
  assert.deepEqual(
    floors.map((a) => a.elevation),
    [0, 6, 12],
  );
  assert.equal(floors[2].blocks.length, 12);
  await click("选中本层整圈");
  await selectEp(page, "tier-level-select", { index: 2 });
  await page.getByLabel("整层排数").fill("10");
  await page.getByLabel("整层排数").press("Enter");
  await save();
  const changed = await areas();
  assert.ok(changed[2].blocks.every((b) => b.rows === 10));
  assert.ok(changed[0].blocks.every((b) => b.rows === 8));
  await page.waitForTimeout(300);
  await page.screenshot({ path: output + "tier.png" });
  await button("撤销");
  await total(6192);
  await button("撤销");
  await total(0);
  await button("创建环形看台");
  await click("跑道式");
  await click("生成看台");
  await page.waitForTimeout(350);
  await page.screenshot({ path: output + "track.png" });
  await save();
  assert.equal((await saved()).length, 14);
  await page.reload();
  await page.waitForSelector("canvas");
  assert.equal(await page.locator(".tabs button").count(), 1);
  await page.waitForTimeout(400);
  await page.mouse.move(593, 766);
  await page.mouse.down();
  await page.mouse.move(576, 766, { steps: 6 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: output + "auto-join.png" });
  await has("已吸附");
  await page.keyboard.down("Alt");
  await page.waitForTimeout(80);
  assert.ok(!(await page.locator("body").innerText()).includes("已吸附"));
  await page.keyboard.up("Alt");
  await page.waitForTimeout(80);
  await has("已吸附");
  await page.mouse.up();
  await save();
  const joined = await saved();
  assert.ok(joined[1].x < 0);
  await button("撤销");
  await save();
  assert.ok(Math.abs((await saved())[1].x - joined[1].x) > 30);
  assert.deepEqual(errors, []);
  console.log("Stadium ring and continuous fan assembly verified");
} finally {
  await page.screenshot({ path: output + "ring-last.png" });
  await browser.close();
  server?.httpServer.close();
}
