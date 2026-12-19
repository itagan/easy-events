import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { createMockBuyerApi } from "../src/data/mock";

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return +sorted[idx].toFixed(2);
}

async function runScenario(label, contenders, task) {
  const latencies = [];
  let ok = 0;
  let conflict = 0;
  let other = 0;
  let orphan = 0;
  const t0 = performance.now();

  const results = await Promise.all(
    Array.from({ length: contenders }, async (_, i) => {
      const s = performance.now();
      try {
        const res = await task(i);
        latencies.push(performance.now() - s);
        ok++;
        return { ok: true, res };
      } catch (err) {
        latencies.push(performance.now() - s);
        if (err && (err.status === 409 || err.code === "SEAT_CONFLICT" || err.code === "INSUFFICIENT_STOCK")) {
          conflict++;
          return { ok: false, status: err.status, code: err.code };
        }
        if (err?.status === 422 && err.code === "ORPHAN_SEAT") {
          orphan++;
          return { ok: false, status: err.status, code: err.code };
        }
        other++;
        return { ok: false, status: err?.status, code: err?.code, message: err?.message };
      }
    }),
  );

  const totalMs = +(performance.now() - t0).toFixed(2);
  const rps = Math.round((contenders / Math.max(totalMs, 0.01)) * 1000);
  return {
    summary: {
      scenario: label,
      contenders,
      ok,
      conflict,
      other,
      orphan,
      totalMs,
      rps,
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      p99Ms: percentile(latencies, 99),
    },
    results,
  };
}

const api = createMockBuyerApi();
const showId = "demo-a";
const catalog = await api.getCatalog(showId);
const invBefore = await api.getInventory(showId);
const availSeats = invBefore.places.filter((p) => p.status === "AVAILABLE" && p.remaining === undefined);
assert.ok(availSeats.length >= 20, "Need at least 20 available seats");

const rows = [];

// 1. Hot single seat: 200 concurrent contenders racing for 1 seat
{
  const targetSeat = availSeats[0].placeId;
  const { summary } = await runScenario("单座热点抢购 (1座/200人)", 200, (i) =>
    api.createLock(showId, {
      revision: catalog.revision,
      items: [{ placeId: targetSeat, ticketId: "adult", qty: 1 }],
      idempotencyKey: `hot-seat-${i}`,
    }),
  );
  assert.equal(summary.ok, 1, "Single seat MUST have exactly 1 winner");
  assert.equal(summary.conflict, 199, "Remaining 199 contenders MUST receive conflict");
  assert.equal(summary.other, 0);
  rows.push(summary);
}

// 2. Idempotency replay storm: 50 identical concurrent requests with same key
{
  const targetSeat = availSeats[1].placeId;
  const { summary, results } = await runScenario("幂等重放风暴 (50并发同Key)", 50, () =>
    api.createLock(showId, {
      revision: catalog.revision,
      items: [{ placeId: targetSeat, ticketId: "adult", qty: 1 }],
      idempotencyKey: "same-idem-key-storm",
    }),
  );
  assert.equal(summary.ok, 50, "All idempotent replays must succeed with same lock");
  const lockIds = new Set(results.map((r) => r.res.lockId));
  assert.equal(lockIds.size, 1, "All 50 replays MUST return the exact same lockId");
  rows.push(summary);
}

// 3. Overlapping seat pairs: 200 concurrent buyers picking from 10 adjacent seats
{
  const pool = availSeats.slice(2, 12).map((s) => s.placeId);
  const { summary, results } = await runScenario("重叠连座抢购 (10座/200人)", 200, (i) => {
    const a = pool[i % (pool.length - 1)];
    const b = pool[(i % (pool.length - 1)) + 1];
    return api.createLock(showId, {
      revision: catalog.revision,
      items: [
        { placeId: a, ticketId: "adult", qty: 1 },
        { placeId: b, ticketId: "adult", qty: 1 },
      ],
      idempotencyKey: `pair-rush-${i}`,
    });
  });
  assert.ok(summary.ok >= 1 && summary.ok <= 5, "Disjoint winning pairs cannot exceed 5 for 10 seats");
  assert.equal(summary.ok + summary.conflict + summary.orphan, 200);
  assert.ok(summary.orphan > 0, "Fixture includes newly isolated seats");
  const won = results.filter(r=>r.ok).flatMap(r=>r.res.items.map(i=>i.placeId));
  assert.equal(new Set(won).size, summary.ok * 2, "No overlapping winning pairs");
  assert.equal(summary.other, 0);
  rows.push(summary);
}

// 4. Standing zone rush (demo-live pit): 500 capacity vs 600 concurrent buyers
{
  const liveCat = await api.getCatalog("demo-live");
  const liveInv = await api.getInventory("demo-live");
  const pit = liveInv.places.find((p) => p.placeId === "live-pit-a");
  assert.ok(pit && pit.remaining !== undefined, "Standing pit must exist");
  const initialRem = pit.remaining;
  const contenders = initialRem + 100;
  const { summary } = await runScenario(`站区并发抢购 (${initialRem}余票/${contenders}人)`, contenders, (i) =>
    api.createLock("demo-live", {
      revision: liveCat.revision,
      items: [{ placeId: "live-pit-a", ticketId: "adult", qty: 1 }],
      idempotencyKey: `pit-rush-${i}`,
    }),
  );
  const afterInv = await api.getInventory("demo-live");
  const pitAfter = afterInv.places.find((p) => p.placeId === "live-pit-a");
  assert.equal(summary.ok, initialRem, "Standing zone winners must equal exact remaining stock");
  assert.equal(summary.conflict, 100, "Overflow 100 contenders must be rejected");
  assert.equal(pitAfter?.remaining, 0, "Remaining stock MUST be exactly 0 (zero overselling)");
  rows.push(summary);
}

console.log("High-Concurrency Ticket Rush Benchmark (Mock logic & invariants):");
console.table(rows);
console.log("All concurrency invariants verified: 0 overselling, 0 double-locks, 100% idempotency.");
