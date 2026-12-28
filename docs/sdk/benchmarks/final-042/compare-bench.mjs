/**
 * Compare baseline-041.json vs candidate-042.json using medians across all rounds.
 * Flags any key metric regression > +10% for independent re-sampling.
 */
import fs from "node:fs";
import path from "node:path";

const dir = import.meta.dirname;
const baseFile = process.argv[2] || path.join(dir, "baseline-041.json");
const candFile = process.argv[3] || path.join(dir, "candidate-042.json");
const outFile = process.argv[4] || path.join(dir, "comparison.json");

const base = JSON.parse(fs.readFileSync(baseFile, "utf8"));
const cand = JSON.parse(fs.readFileSync(candFile, "utf8"));

const pct = (a, b) => (a > 0 ? +(((b - a) / a) * 100).toFixed(1) : 0);

const scales = [];
for (const b of base.rows || []) {
  const c = (cand.rows || []).find((x) => x.seats === b.seats);
  if (!c) continue;
  const row = {
    seats: b.seats,
    firstHitMs: { v041: b.firstCorrectHitMs?.median ?? b.firstHitMs?.median, v042: c.firstCorrectHitMs?.median ?? c.firstHitMs?.median },
    dzP95Ms: { v041: b.dragZoomP95Ms?.median, v042: c.dragZoomP95Ms?.median },
    centerFirstPaintMs: { v041: b.centerFirstPaintMs?.median, v042: c.centerFirstPaintMs?.median },
    fullRestoreMs: { v041: b.fullRestoreMs?.median, v042: c.fullRestoreMs?.median },
    rowBytesKB: { v041: Math.round((b.rowBytes?.median ?? 0) / 1024), v042: Math.round((c.rowBytes?.median ?? 0) / 1024) },
  };
  for (const k of ["firstHitMs", "dzP95Ms", "centerFirstPaintMs", "fullRestoreMs"]) {
    row[k].deltaPct = pct(row[k].v041, row[k].v042);
  }
  const flagged = ["firstHitMs", "dzP95Ms", "centerFirstPaintMs", "fullRestoreMs"].filter(
    (k) => row[k].v041 != null && row[k].v042 != null && row[k].deltaPct > 10,
  );
  row.status = flagged.length ? `RETEST>10%:${flagged.join(",")}` : "ok";
  scales.push(row);
}

const out = {
  timestamp: new Date().toISOString(),
  baseVersion: base.sdkVersion || base.tag,
  candVersion: cand.sdkVersion || cand.tag,
  scales,
  baseKeys: Object.keys(base),
  candKeys: Object.keys(cand),
};

// Also include threshold/extras comparison if present
if (base.threshold && cand.threshold) {
  out.threshold = base.threshold.map((bt) => {
    const ct = cand.threshold.find((x) => x.seats === bt.seats && x.scale === bt.scale);
    if (!ct) return null;
    return {
      seats: bt.seats,
      scale: bt.scale,
      dzP95Ms: { v041: bt.dzP95Ms, v042: ct.dzP95Ms, deltaPct: pct(bt.dzP95Ms, ct.dzP95Ms) },
      centerMs: { v041: bt.centerMs, v042: ct.centerMs, deltaPct: pct(bt.centerMs, ct.centerMs) },
      fullMs: { v041: bt.fullMs, v042: ct.fullMs, deltaPct: pct(bt.fullMs, ct.fullMs) },
      frames: { v041: bt.frames, v042: ct.frames },
    };
  }).filter(Boolean);
}

fs.writeFileSync(outFile, JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
