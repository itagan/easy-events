import assert from "node:assert/strict";
import { schemaStatements } from "../src/db.ts";

const tables = schemaStatements().map(
  (sql) => /^CREATE TABLE IF NOT EXISTS (\w+)/i.exec(sql)?.[1],
);
assert.deepEqual(tables, [
  "venue_plans",
  "venue_plan_versions",
  "venue_plan_places",
  "series",
  "shows",
  "show_places",
  "show_price_bands",
  "show_place_bands",
  "show_tickets",
  "show_band_ticket_links",
  "inventory_places",
  "locks",
  "orders",
  "order_items",
  "idempotency_keys",
]);
console.log("All 15 decoupled schema tables verified");
