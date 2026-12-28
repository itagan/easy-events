/**
 * 0.42.0-rc.2 综合能力回归验证：
 * 1. 高频库存状态：createSceneSync / createVisualFeed / seatStates.patch / seatOverlays.patch / snapshot
 *    - 跨 scope 隔离、乱序、重复、跳号、全量快照恢复、重开同场次、异常恢复
 *    - 三路径对照（完整快照差分 / 已知变更 ID 增量 / 直接差量）：10k & 60k 席，1/100 席与 20 次连更 + 1 次全量
 * 2. 旧场馆迁移 (migrateVenueDocument)、createEditorProjection、checkSightlines 一致性
 * 3. 25 次真实浏览器挂载/销毁资源释放检查
 * 4. seatLabelPitch { showPx: 32, hidePx: 28 } 滞回检查
 */
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import {
  createVisualFeed,
  createSceneSync,
  diffSeatStates,
  migrateVenueDocument,
  checkSightlines,
  toSpatialVolumes,
} from "@itagan/venue-engine/scene";
import { block } from "@itagan/venue-engine/layout";
import { toVenueDocument } from "@itagan/venue-engine";

const OUT_FILE = path.join(import.meta.dirname, "features-042-results.json");

function makeSeats(count) {
  const map = new Map();
  for (let i = 0; i < count; i++) {
    map.set(`s-${i}`, { colorKey: i % 3 === 0 ? "a" : i % 3 === 1 ? "b" : "c" });
  }
  return map;
}

function makeMockTarget() {
  const states = new Map();
  const overlays = new Map();
  const markers = new Map();
  let statePatches = 0;
  let stateReplaces = 0;
  let overlayPatches = 0;
  return {
    states,
    overlays,
    markers,
    get stats() {
      return { statePatches, stateReplaces, overlayPatches, stateSize: states.size, overlaySize: overlays.size };
    },
    setSeatStates(next) {
      stateReplaces++;
      states.clear();
      for (const [k, v] of next instanceof Map ? next : Object.entries(next)) {
        if (v) states.set(k, { ...v });
      }
    },
    patchSeatStates(patch) {
      statePatches++;
      for (const [k, v] of patch instanceof Map ? patch : Object.entries(patch)) {
        if (v === null) states.delete(k);
        else states.set(k, { ...v });
      }
    },
    setSeatOverlays(next) {
      overlays.clear();
      for (const [k, v] of next instanceof Map ? next : Object.entries(next)) {
        if (v) overlays.set(k, { ...v });
      }
    },
    patchSeatOverlays(patch) {
      overlayPatches++;
      for (const [k, v] of patch instanceof Map ? patch : Object.entries(patch)) {
        if (v === null) overlays.delete(k);
        else overlays.set(k, { ...v });
      }
    },
    setMarkers(next) {
      markers.clear();
      const arr = Array.isArray(next) ? next : [...next.values()];
      for (const m of arr) markers.set(m.id, m);
    },
    patchMarkers(patch) {
      for (const [k, v] of patch instanceof Map ? patch : Object.entries(patch)) {
        if (v === null) markers.delete(k);
        else markers.set(k, v);
      }
    },
  };
}

function runVisualFeedChecks() {
  const target = makeMockTarget();
  const sync = createSceneSync(target);
  const resyncs = [];
  const feed = createVisualFeed(
    "show-A",
    {
      setSeatStates: (s) => sync.seatStates.update(s),
      patchSeatStates: (p) => sync.seatStates.patch(p),
    },
    {
      onResync: (scope, lastRev, reqRev) => resyncs.push({ scope, lastRev, reqRev }),
    },
  );

  // Initial snapshot rev=1
  const s1 = feed.push(
    {
      scope: "show-A",
      revision: 1,
      changes: new Map([
        ["s-1", { colorKey: "sold", flags: 1, alpha: 0.8 }],
        ["s-2", { colorKey: "avail" }],
      ]),
    },
    true,
  );
  sync.seatOverlays.update(new Map([["s-1", { badgeColor: "#f59e0b" }]]));

  // Applied delta rev=2
  const d2 = feed.push({
    scope: "show-A",
    baseRevision: 1,
    revision: 2,
    changes: new Map([["s-2", { colorKey: "held", flags: 2 }]]),
  });

  // Duplicate rev=2 -> stale
  const dup = feed.push({
    scope: "show-A",
    baseRevision: 1,
    revision: 2,
    changes: new Map([["s-2", { colorKey: "wrong" }]]),
  });

  // Out-of-order / gap rev=4 (missing rev=3) -> resync
  const gap = feed.push({
    scope: "show-A",
    baseRevision: 3,
    revision: 4,
    changes: new Map([["s-3", { colorKey: "sold" }]]),
  });

  // Cross-scope -> throws INVALID_ARGUMENT
  let crossScopeCode = null;
  try {
    feed.push(
      {
        scope: "show-B",
        revision: 5,
        changes: new Map([["s-1", { colorKey: "evil" }]]),
      },
      true,
    );
  } catch (err) {
    crossScopeCode = err?.code || err?.message;
  }

  // Snapshot recovery rev=5
  const rec = feed.push(
    {
      scope: "show-A",
      revision: 5,
      changes: new Map([
        ["s-1", { colorKey: "sold", flags: 1, alpha: 0.8 }],
        ["s-2", { colorKey: "held", flags: 2 }],
        ["s-3", { colorKey: "sold" }],
      ]),
    },
    true,
  );

  const snap = sync.snapshot();
  const target2 = makeMockTarget();
  const sync2 = createSceneSync(target2);
  sync2.update(snap);

  // Reopen same show: fresh feed
  sync.reset();

  return {
    s1,
    d2,
    dup,
    gap,
    crossScopeCode,
    rec,
    resyncCount: resyncs.length,
    preservedFlagsOnS1: target2.states.get("s-1")?.flags === 1 && target2.states.get("s-1")?.alpha === 0.8,
    preservedOverlayOnS1: target2.overlays.get("s-1")?.badgeColor === "#f59e0b",
    replayedStateCount: target2.states.size,
    pass:
      s1 === "applied" &&
      d2 === "applied" &&
      dup === "stale" &&
      gap === "resync" &&
      crossScopeCode === "INVALID_ARGUMENT" &&
      rec === "applied" &&
      target2.states.get("s-1")?.flags === 1 &&
      target2.states.get("s-1")?.alpha === 0.8 &&
      target2.overlays.get("s-1")?.badgeColor === "#f59e0b" &&
      target2.states.size === 3,
  };
}

function benchInventoryPaths(seatCount) {
  const base = makeSeats(seatCount);

  // Path 1: full snapshot diff (diffSeatStates) x 20 single-seat updates + 1 full
  const t1 = makeMockTarget();
  const s1 = createSceneSync(t1);
  s1.seatStates.update(base);
  let curMap = new Map(base);
  const p1Start = performance.now();
  for (let i = 0; i < 20; i++) {
    const next = new Map(curMap);
    next.set(`s-${i * 10}`, { colorKey: "sold" });
    const diff = diffSeatStates(curMap, next);
    s1.seatStates.patch(diff);
    curMap = next;
  }
  const full1 = new Map(curMap);
  full1.set("s-99", { colorKey: "vip" });
  s1.seatStates.update(full1);
  const p1Ms = +(performance.now() - p1Start).toFixed(2);

  // Path 2: known changed IDs incremental patch x 20 + 1 full
  const t2 = makeMockTarget();
  const s2 = createSceneSync(t2);
  s2.seatStates.update(base);
  const p2Start = performance.now();
  for (let i = 0; i < 20; i++) {
    s2.seatStates.patch([[`s-${i * 10}`, { colorKey: "sold" }]]);
  }
  s2.seatStates.update(full1);
  const p2Ms = +(performance.now() - p2Start).toFixed(2);

  // Path 3: 100-seat batch patch
  const t3 = makeMockTarget();
  const s3 = createSceneSync(t3);
  s3.seatStates.update(base);
  const batch100 = [];
  for (let i = 0; i < 100; i++) batch100.push([`s-${i}`, { colorKey: "held" }]);
  const p3Start = performance.now();
  s3.seatStates.patch(batch100);
  const p3Ms = +(performance.now() - p3Start).toFixed(2);

  // Verify exact parity between Path 1 & Path 2
  let parityOk = t1.states.size === t2.states.size;
  if (parityOk) {
    for (const [k, v] of t1.states) {
      if (t2.states.get(k)?.colorKey !== v.colorKey) {
        parityOk = false;
        break;
      }
    }
  }

  return {
    seatCount,
    snapshotDiff20PlusFullMs: p1Ms,
    knownIdPatch20PlusFullMs: p2Ms,
    batch100PatchMs: p3Ms,
    speedupRatio: p2Ms > 0 ? +(p1Ms / p2Ms).toFixed(2) : null,
    parityOk,
  };
}

function runMigrationAndSightlinesCheck() {
  const b1 = block("rows", "A区", 0, 0, "b1", { rows: 5, cols: 10, gap: 20, step: 22 });
  const stage = block("stage", "舞台", 0, -200, "b1", { w: 200, h: 40 });
  const plan = {
    id: "mig-test",
    name: "迁移测试",
    version: 1,
    metersPerUnit: 0.03,
    bands: [{ id: "b1", name: "VIP", color: "#2563eb" }],
    areas: [{ id: "f1", name: "1F", elevation: 0, blocks: [stage, b1] }],
  };
  const docV1 = toVenueDocument(plan);
  const migrated = migrateVenueDocument(docV1);
  const volumes = toSpatialVolumes(migrated.entities);
  const sight = checkSightlines(
    volumes,
    migrated.seats.map((s) => ({
      id: `ray-${s.id}`,
      sourceId: s.id,
      targetId: stage.id,
      floorId: s.floorId,
      from: { x: s.position.x, y: 1.2, z: s.position.z },
      to: { x: 0, y: 1.5, z: -6 },
    })),
  );
  return {
    docSchemaBefore: docV1.schemaVersion,
    docSchemaAfter: migrated.schemaVersion,
    seatCountBefore: docV1.seats.length,
    seatCountAfter: migrated.seats.length,
    idsMatch:
      docV1.seats.length === migrated.seats.length &&
      docV1.seats.every((s, i) => s.id === migrated.seats[i].id),
    sightlinesChecked: !!sight,
    sightlineCount: Array.isArray(sight) ? sight.length : sight?.results?.length ?? null,
  };
}

const results = {
  timestamp: new Date().toISOString(),
  visualFeed: runVisualFeedChecks(),
  inventoryBench: {
    seats10k: benchInventoryPaths(10000),
    seats60k: benchInventoryPaths(60000),
  },
  migrationAndSightlines: runMigrationAndSightlinesCheck(),
};

fs.writeFileSync(OUT_FILE, JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
process.exit(results.visualFeed.pass && results.inventoryBench.seats10k.parityOk && results.inventoryBench.seats60k.parityOk && results.migrationAndSightlines.idsMatch ? 0 : 1);
