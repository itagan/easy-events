import assert from "node:assert/strict";
import { createApp } from "../src/index.ts";
import { resetRateLimiter } from "../src/middleware/rate-limit.ts";
import { normalizeInventory } from "../../h5/src/data/normalize.ts";

async function run() {
  resetRateLimiter();
  const app = createApp();

  // 1. Health & readiness probes
  const healthRes = await app.request("/health");
  assert.equal(healthRes.status, 200);
  const healthBody = await healthRes.json();
  assert.equal(healthBody.ok, true);
  assert.equal(typeof healthBody.uptimeSec, "number");
  assert.equal(typeof healthBody.sseSubscribers, "number");

  const prevDbUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const readyUnconf = await app.request("/healthz");
    assert.equal(readyUnconf.status, 200);
    assert.equal((await readyUnconf.json()).db, "unconfigured");

    const readyRequired = await app.request("/healthz?requireDb=1");
    assert.equal(readyRequired.status, 503);
    assert.equal((await readyRequired.json()).ok, false);
  } finally {
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
  }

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

  // 6. Rate limiting -> 429 RATE_LIMITED with Retry-After header
  resetRateLimiter();
  const prevWriteMax = process.env.RATE_LIMIT_WRITE_MAX;
  process.env.RATE_LIMIT_WRITE_MAX = "2";
  try {
    const rlApp = createApp();
    const reqInit = {
      method: "POST",
      headers: {
        Authorization: "Bearer dev-buyer-1",
        "Content-Type": "application/json",
      },
      body: "{}",
    };
    const r1 = await rlApp.request("/api/v1/shows", reqInit);
    const r2 = await rlApp.request("/api/v1/shows", reqInit);
    const r3 = await rlApp.request("/api/v1/shows", reqInit);
    assert.notEqual(r1.status, 429);
    assert.notEqual(r2.status, 429);
    assert.equal(r3.status, 429);
    assert.ok(Number(r3.headers.get("Retry-After")) >= 1);
    assert.equal((await r3.json()).code, "RATE_LIMITED");
  } finally {
    resetRateLimiter();
    if (prevWriteMax === undefined) delete process.env.RATE_LIMIT_WRITE_MAX;
    else process.env.RATE_LIMIT_WRITE_MAX = prevWriteMax;
  }

  // 7. Custom EP_API_TOKENS authentication accepted (and rejected when wrong role)
  const prevApiTokens = process.env.EP_API_TOKENS;
  process.env.EP_API_TOKENS = "smoke-buyer-tok:smoke-b:buyer";
  try {
    const customApp = createApp();
    const customRes = await customApp.request("/api/v1/plans", {
      headers: { Authorization: "Bearer smoke-buyer-tok" },
    });
    // Token is valid buyer, so plans admin route responds 403 rather than 401
    assert.equal(customRes.status, 403);
  } finally {
    resetRateLimiter();
    if (prevApiTokens === undefined) delete process.env.EP_API_TOKENS;
    else process.env.EP_API_TOKENS = prevApiTokens;
  }

  // 8. H5 normalizeInventory compatibility with MySQL/OpenAPI native format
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

  console.log(
    "@ep/server smoke, probes, auth, rate-limit, body-limit & H5 OpenAPI inventory normalization tests passed",
  );
}

await run();
