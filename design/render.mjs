import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  const screens = { overview: "区域", rows: "座位排", seats: "编辑座位" };
  for (const [state, heading] of Object.entries(screens)) {
    await page.goto(new URL("preview.html#" + state, import.meta.url).href);
    await page
      .locator("aside h3")
      .filter({ hasText: heading })
      .first()
      .waitFor({ timeout: 5000 });
    assert.equal(await page.locator(".seat").count(), 380);
    await page.screenshot({
      path: fileURLToPath(new URL(state + ".png", import.meta.url)),
    });
    console.log(state, heading);
  }
} finally {
  await browser.close();
}
