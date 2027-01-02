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
    headers: { Authorization: "Bearer dev-buyer-1", "X-Request-Id": "req-smoke-403" },
  });
  assert.equal(forbiddenRes.status, 403);
  assert.equal(forbiddenRes.headers.get("X-Request-Id"), "req-smoke-403");
  const forbiddenBody = await forbiddenRes.json();
  assert.equal(forbiddenBody.requestId, "req-smoke-403");

  // 4. SSE auth: missing token -> 401; valid query token -> 200 text/event-stream
  const sseUnauth = await app.request("/api/v1/shows/show-1/events");
  assert.equal(sseUnauth.status, 401);
  const sseController = new AbortController();
  const sseOk = await app.request("/api/v1/shows/show-1/events?token=dev-buyer-1", {
    signal: sseController.signal,
  });
  assert.equal(sseOk.status, 200);
  assert.match(sseOk.headers.get("Content-Type") || "", /text\/event-stream/);
  sseController.abort();
  await sseOk.body?.cancel();

  // 5. Request body limit -> 413 PAYLOAD_TOO_LARGE
  const prevMax = process.env.MAX_BODY_BYTES;
  process.env.MAX_BODY_BYTES = "64";
  try {
    const limitedApp = createApp();
    const tooLargeRes = await limitedApp.request("/api/v1/shows", {
      method: "POST",
      headers: {
        Authorization: "Bearer dev-pc",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ padding: "x".repeat(200) }),
    });
    assert.equal(tooLargeRes.status, 413);
    const tooLargeBody = await tooLargeRes.json();
    assert.equal(tooLargeBody.code, "PAYLOAD_TOO_LARGE");
  } finally {
    if (prevMax === undefined) delete process.env.MAX_BODY_BYTES;
    else process.env.MAX_BODY_BYTES = prevMax;
  }

  // 6. H5 normalizeInventory compatibility with MySQL/OpenAPI native format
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
