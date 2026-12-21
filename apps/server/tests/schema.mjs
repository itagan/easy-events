import assert from "node:assert/strict";
import { schemaStatements } from "../src/db.ts";

const tables = schemaStatements().map(sql =>
  /^CREATE TABLE IF NOT EXISTS (\w+)/i.exec(sql)?.[1]
);
assert.deepEqual(tables, [
  "workspaces",
  "venue_places",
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
  "idempotency_keys",
]);
console.log("All schema tables included, including the first after the header");
