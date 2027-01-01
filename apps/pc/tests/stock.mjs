import { selectEp } from "./ep.mjs";
import { chromium } from "playwright";
import { preview } from "vite";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { mkdirSync } from "node:fs";
const root = fileURLToPath(new URL("../", import.meta.url));
const out = root + "test-results/";
mkdirSync(out, { recursive: true });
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
const open = async (p) => {
  await p.goto(url);
  await click(p, "关联票务");
};
const text = (p, s) => p.getByText(s, { exact: true }).first().waitFor();
const shot = (p, s) => p.screenshot({ path: out + s + ".png" });
const select = (p, i) => selectEp(p, "studio-show-select", { index: i });
try {
  await open(first);
  await selectEp(first, "show-prevent-singles-mode", "强拦截（阻断孤座下单）");
  await click(first, "保存场次票务");
  await text(first, "场次票务配置已保存到本机");
  await click(first, "场次售控");
  await first.waitForSelector(".stageHost canvas");
  const map = await first.locator(".stageHost canvas").boundingBox();
  await first.mouse.move(map.x + map.width * 0.43, map.y + map.height * 0.29);
  await first.mouse.down();
  await first.mouse.move(map.x + map.width * 0.57, map.y + map.height * 0.41, {
    steps: 5,
  });
  await first.mouse.up();
  assert.ok((await first.locator(".listing button").count()) > 1);
  assert.ok((await first.locator(".listing button").count()) < 50);
  await click(first, "清空");
  const lines = first.locator(".listing button");
  await lines.first().click();
  await first.getByPlaceholder(/预留原因/).fill("摄影机位");
  await click(first, "预留 1 座");
  await text(first, "已预留 1 座");
  await shot(first, "control");
  await select(first, 1);
  await text(first, "预留 0");
  await select(first, 0);
  await text(first, "预留 1");
  await open(second);
  await click(second, "观众试选");
  await click(second, "列表选座");
  const list = second.locator(".listSeats button");
  assert.equal(await list.first().isDisabled(), true);
  await click(first, "预留 1");
  await lines.first().click();
  await click(first, "释放 1 座");
  await text(first, "已释放 1 座");
  await list.nth(1).click();
  await second.getByText(/请勿留下单个空座位：/).waitFor();
  assert.ok(
    await second.getByRole("button", { name: "核对模拟订单" }).isDisabled(),
  );
  await list.nth(1).click();
  await click(first, "返回配置");
  await click(first, "观众试选");
  await click(second, "地图选座");
  for (const p of [first, second]) await click(p, "查找连座");
  const seats = async (p) => p.locator(".chosenSeat strong").allTextContents();
  assert.equal((await seats(first)).length, 2);
  assert.deepEqual(await seats(first), await seats(second));
  // Submit both intents before either window can process a storage event.
  await Promise.all(
    [first, second].map((p) =>
      p
        .getByRole("button", { name: "核对模拟订单" })
        .evaluate((el) => el.click()),
    ),
  );
  await Promise.all(
    [first, second].map((p) =>
      p.locator(".locktime,.bottom [role=alert]").first().waitFor(),
    ),
  );
  const winner = (await first.locator(".locktime").count()) ? first : second;
  const loser = winner === first ? second : first;
  await loser
    .getByRole("alert")
    .filter({ hasText: /已被占用/ })
    .waitFor();
  assert.equal(await loser.locator(".locktime").count(), 0);
  await shot(loser, "seat-conflict");
  await click(loser, "重新推荐 2 座");
  assert.notDeepEqual(await seats(winner), await seats(loser));
  await click(loser, "列表选座");
  assert.equal(await loser.locator(".listSeats button:disabled").count(), 2);
  await click(winner, "返回选座");
  await loser.waitForFunction(
    () => !document.querySelector(".listSeats button:disabled"),
  );
  await click(winner, "核对模拟订单");
  await winner.locator(".locktime").waitFor();
  await shot(winner, "checkout");
  await winner.clock.install();
  await winner.clock.fastForward(16 * 60 * 1000);
  await winner.getByText(/锁座已到期/).waitFor();
  assert.equal(await winner.locator(".locktime").count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    "Operator hold/release, isolation, orphan rule, concurrent seat claims, replacement, cancel and expiry passed",
  );
} finally {
  await shot(first, "stock-first");
  await shot(second, "stock-second");
  await browser.close();
  server?.httpServer.close();
}
