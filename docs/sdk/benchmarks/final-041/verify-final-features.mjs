import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { toVenueDocument } from "@itagan/venue-engine";
import {
  createEditor,
  createEditorProjection,
  createPlanProjection,
  block,
} from "@itagan/venue-engine/core";
import { createSeatStateSync, createVisualFeed } from "@itagan/venue-engine/scene";

const root = resolve(import.meta.dirname, "../../../..");
const req = createRequire(resolve(root, "apps/pc/package.json"));
const { ref, reactive, computed } = req("vue");
const sdkPkg = JSON.parse(
  readFileSync(resolve(root, "node_modules/@itagan/venue-engine/package.json"), "utf8"),
);
const outPath =
  process.argv[2] ||
  resolve(import.meta.dirname, "final-feature-verify.json");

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

function makePlan(id, withNamespace = true, variant = "theater") {
  const b1 = block("rows", "A", 0, 0, "0", {
    rows: variant === "cinema" ? 6 : 4,
    cols: variant === "cinema" ? 10 : 6,
    gap: 20,
    step: 22,
  });
  b1.id = `${id}-blk-a`;
  if (withNamespace) b1.seatNamespace = `${id}-ns-a`;
  const b2 = block("rows", "F", 240, 0, "1", {
    rows: 3,
    cols: variant === "concert" ? 8 : 5,
    gap: 20,
    step: 22,
  });
  b2.id = `${id}-blk-fan`;
  if (withNamespace) b2.seatNamespace = `${id}-ns-fan`;
  if (variant === "theater" || variant === "concert") {
    b2.arc = { sweep: variant === "concert" ? 60 : 40, bend: 12 };
  }
  return {
    id,
    name: `Plan ${id}`,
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
  assert.equal(a.seats.length, b.seats.length, `${label}: seat count mismatch`);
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
    assert(Math.abs(sa.position.x - sb.position.x) < 1e-6, `${label}: seat[${i}] x mismatch`);
    assert(Math.abs(sa.position.z - sb.position.z) < 1e-6, `${label}: seat[${i}] z mismatch`);
  }
}

check("Installed @itagan/venue-engine is exact 0.41.0", () => {
  assert.equal(sdkPkg.version, "0.41.0");
  return { version: sdkPkg.version };
});

check("createPlanProjection rejects Vue reactive Proxy directly", () => {
  const proxied = reactive(makePlan("proxy-check", true));
  let threw = false;
  let message = "";
  try {
    createPlanProjection(proxied);
  } catch (e) {
    threw = true;
    message = e?.message || String(e);
  }
  assert.equal(threw, true);
  return { threw, message };
});

for (const variant of ["theater", "cinema", "concert"]) {
  check(`createEditorProjection parity (${variant}, with namespace & legacy no-namespace)`, () => {
    const ed = createEditor(makePlan(`${variant}-no-ns`, false, variant), {
      state: { ref, computed },
    });
    const bridge = createEditorProjection(ed);
    try {
      compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), `${variant}-init`);

      ed.edit(() => {
        ed.plan.value.areas[0].blocks[0].x += 40;
      });
      compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), `${variant}-move`);

      ed.edit(() => {
        const moved = ed.plan.value.areas[0].blocks.shift();
        ed.plan.value.areas[1].blocks.push(moved);
      });
      compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), `${variant}-cross-floor`);

      ed.undo();
      compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), `${variant}-undo`);
      ed.redo();
      compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), `${variant}-redo`);

      // Edit during save -> stale save receipt
      const saveToken = ed.captureSavePoint();
      assert.equal(ed.dirty.value, true);
      ed.edit(() => {
        ed.plan.value.areas[1].blocks[0].y += 12;
      });
      const staleOk = ed.markSaved(saveToken);
      assert.equal(ed.dirty.value, true, "dirty must stay true after stale save receipt");
      const freshToken = ed.captureSavePoint();
      assert.equal(ed.markSaved(freshToken), true);
      assert.equal(ed.dirty.value, false);

      // Reopen with namespaced plan
      const prevBase = ed.editBase;
      ed.open(makePlan(`${variant}-with-ns`, true, variant), true);
      compareDocs(bridge.document, toVenueDocument(ed.exportPlan()), `${variant}-reopen-ns`);

      return {
        seatCount: bridge.document.seats.length,
        staleSaveMarked: staleOk,
        editBaseChanged: prevBase !== ed.editBase,
      };
    } finally {
      bridge.dispose();
      bridge.dispose();
    }
  });
}

check("EE-041-001: createVisualFeed cross-scope throws INVALID_ARGUMENT and keeps watermark", () => {
  const resyncCalls = [];
  let stateMap = new Map();
  const target = {
    setSeatStates(next) {
      stateMap = new Map(next);
    },
    patchSeatStates(changes) {
      for (const [k, v] of changes) {
        if (v === null) stateMap.delete(k);
        else stateMap.set(k, v);
      }
    },
  };
  const feed = createVisualFeed("show-A", target, {
    onResync(scope, lastRevision, requiredSnapshotRevision) {
      resyncCalls.push({ scope, lastRevision, requiredSnapshotRevision });
    },
  });

  // Initial full snapshot rev 1
  assert.equal(
    feed.push(
      { scope: "show-A", revision: 1, changes: [["s1", { colorKey: "avail" }], ["s2", { colorKey: "avail" }]] },
      true,
    ),
    "applied",
  );
  // Single seat delta rev 2
  assert.equal(
    feed.push(
      { scope: "show-A", revision: 2, changes: [["s1", { colorKey: "sold" }]] },
      false,
    ),
    "applied",
  );
  assert.equal(stateMap.get("s1")?.colorKey, "sold");

  // Batch delta with duplicate ID + deletion rev 3
  assert.equal(
    feed.push(
      {
        scope: "show-A",
        revision: 3,
        changes: [
          ["s2", { colorKey: "locked" }],
          ["s2", { colorKey: "sold" }],
          ["s1", null],
        ],
      },
      false,
    ),
    "applied",
  );
  assert.equal(stateMap.has("s1"), false, "null deletion removes seat state");
  assert.equal(stateMap.get("s2")?.colorKey, "sold", "duplicate ID last write wins");

  // Gap rev 7 -> triggers onResync once
  assert.equal(
    feed.push({ scope: "show-A", revision: 7, changes: [["s3", { colorKey: "sold" }]] }, false),
    "resync",
  );
  assert.equal(resyncCalls.length, 1);
  assert.equal(feed.requiredSnapshotRevision, 7);

  // Wrong scope during resync -> MUST throw INVALID_ARGUMENT and leave watermark unchanged
  let caughtCode = null;
  try {
    feed.push({ scope: "show-B", revision: 100, changes: [["s2", { colorKey: "avail" }]] }, true);
  } catch (e) {
    caughtCode = e?.code || null;
  }
  assert.equal(caughtCode, "INVALID_ARGUMENT");
  assert.equal(feed.revision, 3);
  assert.equal(feed.requiredSnapshotRevision, 7);
  assert.equal(resyncCalls.length, 1);

  // Another gap rev 9 must NOT spam onResync (or only notify once for gap state)
  assert.equal(
    feed.push({ scope: "show-A", revision: 9, changes: [["s3", { colorKey: "sold" }]] }, false),
    "resync",
  );
  assert.equal(resyncCalls.length, 1, "gap notification should fire only once until recovered");

  // Stale full snapshot rev 5 cannot unlock gap
  assert.equal(
    feed.push({ scope: "show-A", revision: 5, changes: [["s2", { colorKey: "avail" }]] }, true),
    "resync",
  );
  assert.equal(feed.requiredSnapshotRevision, 9);

  // Valid full snapshot rev 9 recovers
  assert.equal(
    feed.push({ scope: "show-A", revision: 9, changes: [["s2", { colorKey: "avail" }], ["s3", { colorKey: "sold" }]] }, true),
    "applied",
  );
  assert.equal(feed.requiredSnapshotRevision, undefined);
  assert.equal(stateMap.get("s3")?.colorKey, "sold");

  return { caughtCode, resyncCount: resyncCalls.length, finalRevision: feed.revision };
});

check("SS-041-001/002: createVisualFeed failure repair (full+patch vs patch-only)", () => {
  // Case A: Full+patch target — patch failure demands full snapshot >= failed rev
  let failNextPatch = true;
  let stateMap = new Map();
  let calls = [];
  const target = {
    setSeatStates(next) {
      calls.push({ kind: "full", size: next.size ?? [...next].length });
      stateMap = new Map(next);
    },
    patchSeatStates(changes) {
      const list = [...changes];
      calls.push({ kind: "patch", size: list.length });
      if (failNextPatch) {
        failNextPatch = false;
        throw new Error("simulated patch failure");
      }
      for (const [k, v] of list) {
        if (v === null) stateMap.delete(k);
        else stateMap.set(k, v);
      }
    },
  };
  const feed = createVisualFeed("show-repair", target);
  assert.equal(
    feed.push({ scope: "show-repair", revision: 1, changes: [["s1", { colorKey: "avail" }]] }, true),
    "applied",
  );
  let threw = false;
  try {
    feed.push({ scope: "show-repair", revision: 2, changes: [["s1", { colorKey: "sold" }]] }, false);
  } catch {
    threw = true;
  }
  assert.equal(threw, true);
  assert.equal(feed.requiredSnapshotRevision, 2);
  assert.equal(
    feed.push({ scope: "show-repair", revision: 3, changes: [["s2", { colorKey: "locked" }]] }, false),
    "resync",
  );
  assert.equal(
    feed.push(
      { scope: "show-repair", revision: 3, changes: [["s1", { colorKey: "sold" }], ["s2", { colorKey: "locked" }]] },
      true,
    ),
    "applied",
  );
  assert.equal(stateMap.get("s1")?.colorKey, "sold");
  assert.equal(stateMap.get("s2")?.colorKey, "locked");

  // Case B: Patch-only target (createSeatStateSync) — patch failure repairs known dirty ID on next delta
  let failPatchOnly = false;
  const patchOnlyMap = new Map();
  const patchOnlyCalls = [];
  const patchOnlyTarget = {
    patchSeatStates(changes) {
      const list = [...changes];
      patchOnlyCalls.push(list.map(([id]) => id));
      if (failPatchOnly) {
        failPatchOnly = false;
        throw new Error("simulated patch-only failure");
      }
      for (const [k, v] of list) {
        if (v === null) patchOnlyMap.delete(k);
        else patchOnlyMap.set(k, v);
      }
    },
  };
  const syncPO = createSeatStateSync(patchOnlyTarget);
  syncPO.update(new Map([["s1", { colorKey: "avail" }]]));
  failPatchOnly = true;
  let poThrew = false;
  try {
    syncPO.patch([["s1", { colorKey: "sold" }]]);
  } catch {
    poThrew = true;
  }
  assert.equal(poThrew, true);
  // Next delta omits s1 — patch-only sync must automatically repair dirty ID s1
  syncPO.patch([["s2", { colorKey: "locked" }]]);
  assert.equal(patchOnlyMap.get("s1")?.colorKey, "avail", "patch-only target must repair dirty ID s1 back to committed snapshot");
  assert.equal(patchOnlyMap.get("s2")?.colorKey, "locked");
  assert.deepEqual(patchOnlyCalls[2], ["s2", "s1"], "next patch must include failed dirty ID s1 for repair");

  // Case C: Full snapshot failure -> next delta returns resync until fresh full succeeds
  let failFull = true;
  let fullCalls = 0;
  const target2 = {
    setSeatStates(next) {
      fullCalls++;
      if (failFull) {
        failFull = false;
        throw new Error("simulated full failure");
      }
      stateMap = new Map(next);
    },
    patchSeatStates(changes) {
      for (const [k, v] of changes) {
        if (v === null) stateMap.delete(k);
        else stateMap.set(k, v);
      }
    },
  };
  const resyncs = [];
  const feed2 = createVisualFeed("show-full-fail", target2, {
    onResync: (s, l, r) => resyncs.push({ s, l, r }),
  });
  let fullThrew = false;
  try {
    feed2.push({ scope: "show-full-fail", revision: 1, changes: [["s1", { colorKey: "avail" }]] }, true);
  } catch {
    fullThrew = true;
  }
  assert.equal(fullThrew, true);
  assert.equal(
    feed2.push({ scope: "show-full-fail", revision: 2, changes: [["s2", { colorKey: "sold" }]] }, false),
    "resync",
  );
  assert.equal(
    feed2.push({ scope: "show-full-fail", revision: 2, changes: [["s1", { colorKey: "avail" }], ["s2", { colorKey: "sold" }]] }, true),
    "applied",
  );
  return {
    fullPlusPatchRepairCalls: calls,
    patchOnlyRepairCalls: patchOnlyCalls,
    fullThrew,
    fullCalls,
    resyncCountAfterFullFail: resyncs.length,
  };
});

const summary = {
  timestamp: new Date().toISOString(),
  sdkVersion: sdkPkg.version,
  passed: results.filter((r) => r.pass).length,
  failed: results.filter((r) => !r.pass).length,
  results,
};
writeFileSync(outPath, JSON.stringify(summary, null, 2));
console.log(`Summary: ${summary.passed} passed, ${summary.failed} failed -> ${outPath}`);
if (summary.failed > 0) process.exit(1);
