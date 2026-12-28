import { readFileSync, writeFileSync } from "node:fs";

/**
 * Compare EasyEvents 0.40.0 baseline JSON vs 0.41.0-rc.1 JSON.
 *
 * Usage:
 *   node compare-results.mjs <baseline.json> <rc.json> [out.json]
 */
const [basePath, rcPath, outPath] = process.argv.slice(2);
if (!basePath || !rcPath) {
  console.error("Usage: node compare-results.mjs <baseline.json> <rc.json> [out.json]");
  process.exit(1);
}

const base = JSON.parse(readFileSync(basePath, "utf8"));
const rc = JSON.parse(readFileSync(rcPath, "utf8"));

function pct(b, r) {
  if (b === 0) return r === 0 ? 0 : null;
  return +(((r / b) - 1) * 100).toFixed(1);
}

const metrics = ["mountToFirstHitMs", "dragZoomP95MaxMs", "centerDigitReadyMs", "fullRestoreMs"];
const scaleComparisons = [];

for (const br of base.scaleRows) {
  const rr = rc.scaleRows.find((x) => x.seats === br.seats && x.targetScale === br.targetScale);
  if (!rr) continue;
  const row = { seats: br.seats, targetScale: br.targetScale };
  for (const m of metrics) {
    const bv = br.allMed[m];
    const rv = rr.allMed[m];
    const deltaPct = pct(bv, rv);
    row[m] = { base: bv, rc: rv, deltaPct, regressedOver10Pct: deltaPct !== null && deltaPct > 10 };
  }
  scaleComparisons.push(row);
}

const thresholdComparisons = [];
for (const bt of base.thresholdRows || []) {
  const rt = (rc.thresholdRows || []).find(
    (x) => x.seats === bt.seats && x.direction === bt.direction && x.targetScale === bt.targetScale,
  );
  if (!rt) continue;
  const row = { seats: bt.seats, direction: bt.direction, targetScale: bt.targetScale };
  for (const m of ["dragZoomP95MaxMs", "centerDigitReadyMs", "fullRestoreMs"]) {
    const bv = bt.allMed[m];
    const rv = rt.allMed[m];
    const deltaPct = pct(bv, rv);
    row[m] = { base: bv, rc: rv, deltaPct, regressedOver10Pct: deltaPct !== null && deltaPct > 10 };
  }
  thresholdComparisons.push(row);
}

const summary = {
  baselineVersion: base.version,
  rcVersion: rc.version,
  timestamp: new Date().toISOString(),
  scaleComparisons,
  thresholdComparisons,
};

if (outPath) writeFileSync(outPath, JSON.stringify(summary, null, 2));

console.log(`=== Comparison: ${base.version} -> ${rc.version} ===`);
console.table(
  scaleComparisons.map((r) => ({
    seats: r.seats,
    hitDelta: `${r.mountToFirstHitMs.base}->${r.mountToFirstHitMs.rc} (${r.mountToFirstHitMs.deltaPct}%)`,
    dzP95Delta: `${r.dragZoomP95MaxMs.base}->${r.dragZoomP95MaxMs.rc} (${r.dragZoomP95MaxMs.deltaPct}%)`,
    ctrDelta: `${r.centerDigitReadyMs.base}->${r.centerDigitReadyMs.rc} (${r.centerDigitReadyMs.deltaPct}%)`,
    rstDelta: `${r.fullRestoreMs.base}->${r.fullRestoreMs.rc} (${r.fullRestoreMs.deltaPct}%)`,
    flag: metrics.some((m) => r[m].regressedOver10Pct) ? "RETEST>10%" : "ok",
  })),
);
if (thresholdComparisons.length) {
  console.log("Thresholds:");
  console.table(
    thresholdComparisons.map((r) => ({
      seats: r.seats,
      z: r.targetScale,
      dzP95Delta: `${r.dragZoomP95MaxMs.base}->${r.dragZoomP95MaxMs.rc} (${r.dragZoomP95MaxMs.deltaPct}%)`,
      ctrDelta: `${r.centerDigitReadyMs.base}->${r.centerDigitReadyMs.rc} (${r.centerDigitReadyMs.deltaPct}%)`,
      rstDelta: `${r.fullRestoreMs.base}->${r.fullRestoreMs.rc} (${r.fullRestoreMs.deltaPct}%)`,
      flag: ["dragZoomP95MaxMs", "centerDigitReadyMs", "fullRestoreMs"].some((m) => r[m].regressedOver10Pct) ? "RETEST>10%" : "ok",
    })),
  );
}
