import assert from "node:assert/strict";
import { createApp } from "../src/index.ts";
import { normalizeInventory } from "../../h5/src/data/normalize.ts";

async function run() {
  const app = createApp();

  // 1. Health check
  const healthRes = await app.request("/health");
  assert.equal(healthRes.status, 200);
  const healthBody = await healthRes.json();
  assert.equal(healthBody.ok, true);

  // 2. Unauthenticated request returns 401 with unified error shape
  const unauthRes = await app.request("/api/v1/plans");
  assert.equal(unauthRes.status, 401);
  const errBody = await unauthRes.json();
  assert.equal(errBody.code, "UNAUTHENTICATED");
  assert.ok(typeof errBody.requestId === "string");

  // 3. Buyer token rejected on admin route (403)
  const forbiddenRes = await app.request("/api/v1/plans", {
    headers: { Authorization: "Bearer dev-buyer-1" },
  });
  assert.equal(forbiddenRes.status, 403);

  // 4. H5 normalizeInventory compatibility with MySQL/OpenAPI native format
  const norm = normalizeInventory(
    {
      revision: 3,
      stockVersion: 12,
      places: [
        { placeId: "s1", held: 0, locked: 0, sold: 0, remaining: 1 },
        { placeId: "s2", held: 0, locked: 0, sold: 1, remaining: 0 },
        { placeId: "s3", held: 0, locked: 1, sold: 0, remaining: 0 },
        { placeId: "s4", held: 1, locked: 0, sold: 0, remaining: 0 },
        { placeId: "pit", held: 0, locked: 2, sold: 3, remaining: 95 },
      ],
    },
    "show-1",
  );
  assert.equal(norm.places[0].status, "AVAILABLE");
  assert.equal(norm.places[1].status, "SOLD");
  assert.equal(norm.places[2].status, "LOCKED");
  assert.equal(norm.places[3].status, "RESERVED");
  assert.equal(norm.places[4].status, "AVAILABLE");
  assert.equal(norm.places[4].remaining, 95);

  console.log("@ep/server smoke, auth & H5 OpenAPI inventory normalization tests passed");
}

await run();
