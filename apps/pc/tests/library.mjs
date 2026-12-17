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
  await rename(first, "新主场");
  await rename(second, "新副场");
  await Promise.all([first, second].map((p) => click(p, "保存")));
  await first.waitForFunction(() =>
    JSON.parse(localStorage.getItem("ep.plans.v1")).every((p) =>
      p.name.startsWith("新"),
    ),
  );
  assert.deepEqual((await names(first)).sort(), ["新主场", "新副场"].sort());
  assert.deepEqual(errors, []);
  console.log(
    "Concurrent gallery edits, stale ticket save and draft recovery verified",
  );
} finally {
  await browser.close();
  server?.httpServer.close();
}
