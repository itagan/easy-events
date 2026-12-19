import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const server = process.env.PC_URL
  ? null
  : await preview({ root, preview: { host: "127.0.0.1", port: 0 } });
const url = process.env.PC_URL || server.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
});
context.setDefaultTimeout(5000);
const errors = [];
const first = await context.newPage(),
  second = await context.newPage();
for (const page of [first, second])
  page.on("pageerror", (e) => {
    errors.push(e);
    console.error(e.message);
  });
const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
const rename = async (p, name) => {
  const field = p.getByLabel("座位图名称");
  await field.fill(name);
  await field.blur();
};
const saved = (p) =>
  p.getByText("已保存到本机浏览器", { exact: true }).waitFor();
const names = (p) =>
  p.evaluate(() =>
    JSON.parse(localStorage.getItem("ep.plans.v1")).map((plan) => plan.name),
  );
try {
  await first.goto(url);
  await first.evaluate(() => localStorage.setItem("ep.plans.v1", "{broken"));
  await first.reload();
  await first.getByText(/本机数据无法解析/).waitFor();
  await first.evaluate(() => localStorage.removeItem("ep.plans.v1"));
  await click(first, "重新加载");
  await rename(first, "初始布局");
  await click(first, "保存");
  await saved(first);
  await second.goto(url);
  await rename(second, "另一窗口的草稿");
  await rename(first, "主场最新版");
  await click(first, "保存");
  await first.waitForFunction(
    () =>
      JSON.parse(localStorage.getItem("ep.plans.v1"))[0].name === "主场最新版",
  );
  await click(second, "保存");
  await second
    .locator(".hint")
    .filter({ hasText: /已更新|已保存/ })
    .waitFor();
  assert.deepEqual(await names(first), ["主场最新版"]);
  assert.equal(
    await second.getByLabel("座位图名称").inputValue(),
    "另一窗口的草稿",
  );
  await click(second, "关联票务");
  await click(second, "保存图与票务");
  await second.locator(".status").filter({ hasText: "已更新" }).waitFor();
  assert.equal(
    await first.evaluate(() =>
      Object.keys(localStorage).some((k) => k.startsWith("ep.shows.")),
    ),
    false,
  );
  await click(second, "返回编辑器");
  await click(second, "另存为新图");
  await saved(second);
  assert.deepEqual(await names(first), ["另一窗口的草稿", "主场最新版"]);
  // Exercise consecutive handoffs between the two browser storage caches.
  for (let round = 1; round <= 12; round++) {
    const expected = ["新主场" + round, "新副场" + round].sort();
    await rename(first, "新主场" + round);
    await rename(second, "新副场" + round);
    await Promise.all([first, second].map((p) => click(p, "保存")));
    await Promise.all(
      [first, second].map(async (p) => {
        await p.waitForFunction(
          (names) =>
            JSON.stringify(
              JSON.parse(localStorage.getItem("ep.plans.v1"))
                .map((t) => t.name)
                .sort(),
            ) === JSON.stringify(names),
          expected,
        );
        assert.deepEqual((await names(p)).sort(), expected);
      }),
    );
  }
  // Simulate a delayed snapshot for the OTHER plan. Checking only the
  // current draft's baseline would let this window overwrite that update.
  const savedGallery = await second.evaluate(() => {
    const raw = localStorage.getItem("ep.plans.v1");
    const entries = JSON.parse(raw);
    entries.find(p => p.name === "新主场12").name = "过期主场";
    localStorage.setItem("ep.plans.v1", JSON.stringify(entries));
    return raw;
  });
  await rename(second, "保留此草稿");
  await click(second, "保存");
  await second.getByRole("status").filter({ hasText: "图库同步未完成" }).waitFor();
  assert.equal(await second.getByLabel("座位图名称").inputValue(), "保留此草稿");
  assert.ok(!(await names(second)).includes("保留此草稿"));
  await second.evaluate(raw => localStorage.setItem("ep.plans.v1", raw), savedGallery);
  await click(second, "保存");
  await saved(second);
  await first.waitForFunction(() => localStorage.getItem("ep.plans.v1").includes("保留此草稿"));
  assert.deepEqual((await names(first)).sort(), ["新主场12", "保留此草稿"].sort());
  await click(first, "关联票务");
  await click(first, "保存图与票务");
  await first.getByText("座位图与场次配置已保存到本机").waitFor();
  const stockKey = await first.evaluate(() => {
    const key = Object.keys(localStorage).find((k) =>
      k.startsWith("ep.shows.v1."),
    );
    const id = JSON.parse(localStorage.getItem(key))[0].show.id;
    const name = "ep.stock.v1." + id;
    localStorage.setItem(name, "{broken");
    return name;
  });
  await click(first, "观众试选");
  await first.locator(".stockNotice").filter({ hasText: "无法解析" }).waitFor();
  await first.evaluate((key) => localStorage.removeItem(key), stockKey);
  await click(first, "重试");
  await click(first, "查找连座");
  assert.equal(await first.locator(".chosenSeat").count(), 2);
  assert.deepEqual(errors, []);
  console.log(
    "Concurrent gallery edits, stale ticket save and draft recovery verified",
  );
} finally {
  await browser.close();
  server?.httpServer.close();
}
