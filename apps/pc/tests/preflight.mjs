import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";
import { fileURLToPath } from "node:url";
import { sample } from "@ep/scenarios/fixtures";
import { toVenueDocument } from "@itagan/venue-engine";
import { newShow } from "../src/tickets/sales.ts";

const plan = sample();
const ids = toVenueDocument(plan)
  .seats.filter((s) => s.floorId === plan.areas[1].id)
  .slice(0, 3)
  .map((s) => s.id);
const group = {
  name: "二层包厢",
  mode: "whole",
  members: [...ids, "removed-id"],
};
const invalid = { ...newShow(plan, 0), saleGroups: [group] };
const valid = newShow(plan, 1);
const root = fileURLToPath(new URL("../", import.meta.url));
const server = await preview({ root, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  page.setDefaultTimeout(6000);
  await page.addInitScript(
    ({ plan, invalid, valid }) => {
      localStorage.setItem("ep_pc_h5_origin", "http://127.0.0.1:5176");
      localStorage.setItem("ep.plans.v1", JSON.stringify([plan]));
      localStorage.setItem(
        "ep.shows.v1." + plan.id,
        JSON.stringify([invalid, valid].map((show) => ({ map: plan, show }))),
      );
    },
    { plan, invalid, valid },
  );
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator("canvas").first().waitFor();
  await page.getByTestId("btn-export-h5").click();
  const list = page.getByRole("region", { name: "导出前检查" });
  await list.getByText(/二层包厢.*可定位 3 座/).waitFor();
  const url = page.getByTestId("h5-export-url");
  assert.equal(await url.count(), 0);
  const picker = page.getByTestId("h5-show-select");
  await picker.click();
  await page.getByRole("option", { name: new RegExp(valid.name) }).click();
  await url.waitFor();
  const open = page.getByRole("link", { name: "在 H5 打开" });
  assert.equal(new URL(await open.getAttribute("href")).origin, "http://127.0.0.1:5181");
  assert.equal(await page.evaluate(() => localStorage.getItem("ep_pc_h5_origin")), null);
  const origin = page.getByPlaceholder("http://127.0.0.1:5181");
  await origin.fill("http://127.0.0.1:54181");
  await origin.press("Tab");
  await page.waitForSelector('a.open-link[href^="http://127.0.0.1:54181/"]');
  await origin.fill("");
  await origin.press("Tab");
  await page.waitForSelector('a.open-link[href^="http://127.0.0.1:5181/"]');
  await picker.click();
  await page.getByRole("option", { name: new RegExp(invalid.name) }).click();
  await list.getByRole("button", { name: "定位", exact: true }).first().click();
  await page.getByText("已选 3 个座位", { exact: true }).waitFor();
  assert.equal(await url.count(), 0);
  console.log(
    "Invalid group blocks export, valid show exports, surviving seats located on upper floor",
  );
} finally {
  await browser.close();
  server.httpServer.close();
}
