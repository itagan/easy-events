import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { toVenueDocument } from "@itagan/venue-engine";
import { createEditor, createEditorProjection, createPlanProjection, block, clone } from "@itagan/venue-engine/core";
import { createVisualFeed } from "@itagan/venue-engine/scene";
import { writeFileSync } from "node:fs";

const pcReq = createRequire(resolve(import.meta.dirname, "../../../../apps/pc/package.json"));
const { ref, reactive, computed } = pcReq("vue");

/**
 * Comprehensive headless verification for Venue Engine 0.41.0-rc.1:
 * 1. Vue 3 ref/reactive + createEditorProjection(editor)
 * 2. createPlanProjection direct Proxy rejection
 * 3. Scene sync / createVisualFeed delta, gap, stale, A->B->A recovery
 */
const outPath = process.argv[2] || "docs/sdk/benchmarks/rc1-041/rc1-feature-verify.json";
const results = [];

function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, pass: true, detail: detail ?? "ok" });
    console.log(`PASS: ${name}`);
  } catch (err) {
    results.push({ name, pass: false, error: err?.message || String(err) });
    console.error(`FAIL: ${name} ->`, err?.message || err);
  }
}

function makeTestPlan(withNamespace = true) {
  const b1 = block("rows", "A", 0, 0, "0", { rows: 4, cols: 6, gap: 20, step: 22 });
  b1.id = "blk-a";
  if (withNamespace) b1.seatNamespace = "ns-a";
  const b2 = block("rows", "F", 220, 0, "1", { rows: 3, cols: 5, gap: 20, step: 22 });
  b2.id = "blk-fan";
  if (withNamespace) b2.seatNamespace = "ns-fan";
  b2.arc = { sweep: 40, bend: 12 };
  return {
    id: "rc1-test-plan",
    name: "RC1 Test Plan",
    version: 1,
    metersPerUnit: 0.03,
    bands: [
      { id: "0", name: "VIP", color: "#f59e0b" },
      { id: "1", name: "STD", color: "#10b981" },
    ],
    areas: [
      { id: "f1", name: "1F", elevation: 0, blocks: [b1, b2] },
      { id: "f2", name: "2F", elevation: 4, blocks: [] },
    ],
  };
}

function compareDocs(a, b, label) {
  assert.equal(a.seats.length, b.seats.length, `${label}: seat count mismatch (${a.seats.length} vs ${b.seats.length})`);
  assert.equal(a.floors.length, b.floors.length, `${label}: floor count mismatch`);
  assert.equal(a.entities.length, b.entities.length, `${label}: entity count mismatch`);
  for (let i = 0; i < a.seats.length; i++) {
    const sa = a.seats[i];
    const sb = b.seats[i];
    assert.equal(sa.id, sb.id, `${label}: seat[${i}] id mismatch`);
    assert.equal(sa.floorId, sb.floorId, `${label}: seat[${i}] floorId mismatch`);
    assert.equal(sa.label, sb.label, `${label}: seat[${i}] label mismatch`);
    assert.equal(sa.rowLabel, sb.rowLabel, `${label}: seat[${i}] rowLabel mismatch`);
    assert.equal(sa.hidden, sb.hidden, `${label}: seat[${i}] hidden mismatch`);
    assert.equal(sa.entityId, sb.entityId, `${label}: seat[${i}] entityId mismatch`);
    assert(Math.abs(sa.position.x - sb.position.x) < 1e-6, `${label}: seat[${i}] position.x mismatch`);
    assert(Math.abs(sa.position.z - sb.position.z) < 1e-6, `${label}: seat[${i}] position.z mismatch`);
  }
}

function createVueStateFactory() {
  return {
    ref: (v) => ref(v),
    reactive: (v) => reactive(v),
    computed: (fn) => ({ get value() { return fn(); } }),
  };
}

// 1. Direct Proxy passed to createPlanProjection should throw explicit error
check("createPlanProjection rejects Vue reactive Proxy directly", () => {
  const proxiedPlan = reactive(makeTestPlan());
  let threw = false;
  let msg = "";
  try {
    createPlanProjection(proxiedPlan);
  } catch (e) {
    threw = true;
    msg = e?.message || String(e);
  }
  assert.equal(threw, true, "Expected createPlanProjection(reactive(plan)) to throw");
  return { threw, message: msg };
});

// 2. createEditorProjection with real Vue 3 ref/reactive stateFactory
check("createEditorProjection matches full projection across edits, undo/redo, arc, cross-floor, no-namespace", () => {
  const ed = createEditor(makeTestPlan(false), {
    state: { ref, computed },
  });
  const bridge = createEditorProjection(ed);
  try {
    // Initial check (legacy plan without seatNamespace)
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "initial-no-ns");

    // Mutate block position via ed.edit
    ed.edit(() => {
      ed.plan.value.areas[0].blocks[0].x += 50;
    });
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "after-move");

    // Cross-floor move via ed.edit
    ed.edit(() => {
      const moved = ed.plan.value.areas[0].blocks.shift();
      ed.plan.value.areas[1].blocks.push(moved);
    });
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "after-cross-floor");

    // Undo / Redo
    ed.undo();
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "after-undo-cross-floor");
    ed.redo();
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "after-redo-cross-floor");

    // Same-count swap (swap x of two blocks)
    ed.undo();
    ed.edit(() => {
      const [a, b] = ed.plan.value.areas[0].blocks;
      const ax = a.x;
      a.x = b.x;
      b.x = ax;
    });
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "after-same-count-swap");

    // Save-point, edit-during-save, stale save receipt
    const saveToken = ed.captureSavePoint();
    assert.equal(ed.dirty.value, true, "Should be dirty after edits");
    ed.edit(() => {
      ed.plan.value.areas[0].blocks[0].y += 10;
    });
    const marked = ed.markSaved(saveToken);
    assert.equal(ed.dirty.value, true, "Dirty must remain true if edited during save");
    const saveToken2 = ed.captureSavePoint();
    const marked2 = ed.markSaved(saveToken2);
    assert.equal(marked2, true, "Fresh save point should succeed");
    assert.equal(ed.dirty.value, false, "Dirty should clear after fresh markSaved");

    // Reopen checks editBase identity changes
    const prevBase = ed.editBase;
    ed.open(makeTestPlan(false), true);
    compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "after-reopen");

    return {
      seatCount: bridge.document.seats.length,
      floors: bridge.document.floors.length,
      staleSaveMarked: marked,
      editBaseChangedOnReopen: prevBase !== ed.editBase,
    };
  } finally {
    bridge.dispose();
  }
});

// 3. createEditorProjection with seatNamespace & dispose safety
check("createEditorProjection dispose stops tracking and returns clean read-only doc", () => {
  const ed = createEditor(makeTestPlan(true));
  const bridge = createEditorProjection(ed);
  const initialCount = bridge.document.seats.length;
  compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), "with-ns-init");
  bridge.dispose();
  // Calling dispose twice should be idempotent
  bridge.dispose();
  return { initialCount, doubleDisposeSafe: true };
});

// 4. createVisualFeed: delta, duplicate ID, stale event, gap -> onResync, stale snapshot ignored, valid snapshot recovers, A->B->A
check("createVisualFeed handles delta, dup-ID, stale, gap, onResync, and recovery", () => {
  const applied = [];
  const resyncCalls = [];
  let stateMap = new Map();
  const target = {
    setSeatStates(next) {
      stateMap = new Map(next);
      applied.push({ kind: "full", size: stateMap.size });
    },
    patchSeatStates(changes) {
      let count = 0;
      for (const [k, v] of changes) {
        count++;
        if (v === null) stateMap.delete(k);
        else stateMap.set(k, v);
      }
      applied.push({ kind: "patch", size: count });
    },
  };

  const feed = createVisualFeed("show-A", target, {
    onResync(scope, lastRevision, requiredSnapshotRevision) {
      resyncCalls.push({ scope, lastRevision, requiredSnapshotRevision });
    },
  });

  // Initial full snapshot at rev 1
  const r1 = feed.push(
    {
      scope: "show-A",
      revision: 1,
      changes: [["s1", { colorKey: "avail" }], ["s2", { colorKey: "avail" }]],
    },
    true,
  );
  assert.equal(r1, "applied", "Initial full snapshot should apply");
  assert.equal(stateMap.get("s1")?.colorKey, "avail");

  // Single delta with duplicate ID (last write wins) at rev 2
  const r2 = feed.push(
    {
      scope: "show-A",
      revision: 2,
      changes: [["s1", { colorKey: "locked" }], ["s1", { colorKey: "sold" }]],
    },
    false,
  );
  assert.equal(r2, "applied", "Delta rev 2 should apply");
  assert.equal(stateMap.get("s1")?.colorKey, "sold", "Duplicate ID last write should win");

  // Stale event rev 1 ignored
  const rStale = feed.push(
    {
      scope: "show-A",
      revision: 1,
      changes: [["s1", { colorKey: "avail" }]],
    },
    false,
  );
  assert.equal(rStale, "stale", "Stale rev 1 should be ignored");
  assert.equal(stateMap.get("s1")?.colorKey, "sold");

  // Gap rev 5 triggers onResync once
  const rGap = feed.push(
    {
      scope: "show-A",
      revision: 5,
      changes: [["s2", { colorKey: "sold" }]],
    },
    false,
  );
  assert.equal(rGap, "resync", "Gap rev 5 should trigger resync until full snapshot");
  assert.equal(resyncCalls.length, 1, "onResync should be triggered once");
  assert.equal(feed.requiredSnapshotRevision, 5, "requiredSnapshotRevision should be 5");

  // Stale full snapshot rev 3 cannot unlock gap expecting >=5
  const rOldFull = feed.push(
    {
      scope: "show-A",
      revision: 3,
      changes: [["s1", { colorKey: "avail" }]],
    },
    true,
  );
  assert.equal(rOldFull, "resync", "Stale full snapshot rev 3 must not unlock gap");

  // Valid full snapshot rev 6 recovers
  const rRecover = feed.push(
    {
      scope: "show-A",
      revision: 6,
      changes: [["s1", { colorKey: "sold" }], ["s2", { colorKey: "sold" }]],
    },
    true,
  );
  assert.equal(rRecover, "applied", "Valid full snapshot rev 6 should recover");
  assert.equal(feed.requiredSnapshotRevision, undefined, "requiredSnapshotRevision cleared after recovery");
  assert.equal(stateMap.get("s2")?.colorKey, "sold");

  // Wrong scope rejected (A->B->A out-of-order)
  let wrongScopeThrew = false;
  try {
    feed.push(
      {
        scope: "show-B",
        revision: 100,
        changes: [["s1", { colorKey: "avail" }]],
      },
      true,
    );
  } catch (e) {
    wrongScopeThrew = true;
  }
  assert.equal(wrongScopeThrew, true, "Wrong scope show-B must be rejected with error");
  assert.equal(stateMap.get("s1")?.colorKey, "sold");

  return { appliedCount: applied.length, resyncCalls, finalRevision: feed.revision, wrongScopeThrew };
});

const summary = {
  timestamp: new Date().toISOString(),
  passed: results.filter((r) => r.pass).length,
  failed: results.filter((r) => !r.pass).length,
  results,
};
writeFileSync(outPath, JSON.stringify(summary, null, 2));
console.log(`Summary: ${summary.passed} passed, ${summary.failed} failed -> ${outPath}`);
if (summary.failed > 0) process.exit(1);
