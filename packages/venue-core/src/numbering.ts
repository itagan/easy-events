import { sameRing } from "./stands";
import { type Block, rowText, rowMode, rowCount } from "@ep/venue-model";
export type BatchOrder = "从上到下" | "从下到上" | "从左到右" | "从右到左";
export type NumberingOptions = {
  order: BatchOrder;
  mode: "数字" | "字母" | "跳过 I 和 O";
  start: number;
  first: number;
  reverse: boolean;
  acrossAisle?: boolean;
  ring?: "顺时针" | "逆时针";
  anchor?: string;
  section?: string;
};
// Operate on block centers, never the render stack. IDs and seat-level overrides stay intact.
export function numberingPreview(blocks: Block[], options: NumberingOptions) {
  const { order, mode, first, reverse } = options;
  const axis = order === "从上到下" || order === "从下到上" ? "y" : "x";
  const other = axis === "x" ? "y" : "x";
  const sign = order === "从下到上" || order === "从右到左" ? -1 : 1;
  const sorted = blocks
    .filter((b) => b.kind === "rows")
    .sort((a, b) => sign * (a[axis] - b[axis]) || a[other] - b[other]);
  let start = options.start;
  let nextSeat = first;
  const ring = options.ring;
  const across = options.acrossAisle || !!ring;
  if (ring) {
    const anchor = sorted.find((b) => b.id === options.anchor) ?? sorted[0];
    if (
      !anchor ||
      sorted.some((b) => !sameRing(anchor, b) || b.step !== anchor.step)
    )
      return [];
    const turn = (b: Block) =>
      ((((b.rotation - anchor.rotation) * (ring === "顺时针" ? 1 : -1)) % 360) +
        360) %
      360;
    sorted.sort((a, b) => turn(a) - turn(b));
  }
  const starts = Array.from({ length: sorted[0]?.rows ?? 0 }, () => first);
  if (
    across &&
    (sorted.some(
      (b) =>
        b.rows !== sorted[0].rows ||
        (!ring && rowCount(b, b.rows - 1) !== b.cols),
    ) ||
      starts.some(
        (_, r) =>
          first + sorted.reduce((n, b) => n + rowCount(b, r), 0) - 1 > 9999,
      ))
  )
    return [];
  const totalRows = across
    ? (sorted[0]?.rows ?? 0)
    : sorted.reduce((sum, b) => sum + b.rows, 0);
  const section = options.section?.trim();
  if (
    !Number.isInteger(first) ||
    first < 1 ||
    first > 9999 ||
    !Number.isInteger(start) ||
    start < 1 ||
    start + totalRows - 1 > 9999
  )
    return [];
  return sorted.map((b) => {
    const backward = ring ? (ring === "顺时针") !== !!b.mirrored : reverse;
    const patch = {
      start,
      rowMode: mode,
      letters: mode !== "数字",
      first: nextSeat,
      reverse: backward,
      rowOffsets: ring ? starts.map((n) => n - nextSeat) : undefined,
      ...(across ? { numbering: "连续" } : {}),
      ...(section ? { section } : {}),
    };
    let range = [rowText(mode, start), rowText(mode, start + b.rows - 1)].join(
      " – ",
    );
    let firstRange = "",
      lastRange = "";
    function interval(lo: number, hi: number) {
      return backward ? hi + " → " + lo : lo + " → " + hi;
    }
    if (across) {
      const end = nextSeat + b.cols - 1;
      firstRange = interval(nextSeat, end);
      range += " 排 · " + firstRange + " 座";
      if (ring) {
        const r = b.rows - 1,
          lo = starts[r],
          hi = lo + rowCount(b, r) - 1;
        lastRange = interval(lo, hi);
        for (let i = 0; i < b.rows; i++) starts[i] += rowCount(b, i);
      }
      nextSeat = end + 1;
    } else start += b.rows;
    const modeBefore = rowMode(b);
    const oldRange =
      modeBefore === "无"
        ? "未编号"
        : [
            rowText(modeBefore, b.start),
            rowText(modeBefore, b.start + b.rows - 1),
          ].join("–");
    return {
      id: b.id,
      name: b.name,
      oldRange,
      range,
      firstRange,
      lastRange,
      patch,
    };
  });
}
