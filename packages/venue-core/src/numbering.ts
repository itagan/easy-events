import { type Block, rowText, rowMode } from "@ep/venue-model";
export type BatchOrder = "从上到下" | "从下到上" | "从左到右" | "从右到左";
export type NumberingOptions = {
  order: BatchOrder;
  mode: "数字" | "字母" | "跳过 I 和 O";
  start: number;
  first: number;
  reverse: boolean;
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
  if (
    !Number.isInteger(first) ||
    first < 1 ||
    first > 9999 ||
    !Number.isInteger(start) ||
    start < 1 ||
    start + sorted.reduce((sum, b) => sum + b.rows, 0) - 1 > 9999
  )
    return [];
  return sorted.map((b) => {
    const patch = {
      start,
      rowMode: mode,
      letters: mode !== "数字",
      first,
      reverse,
    };
    const range = [
      rowText(mode, start),
      rowText(mode, start + b.rows - 1),
    ].join(" – ");
    start += b.rows;
    const modeBefore = rowMode(b);
    const oldRange =
      modeBefore === "无"
        ? "未编号"
        : [
            rowText(modeBefore, b.start),
            rowText(modeBefore, b.start + b.rows - 1),
          ].join("–");
    return { id: b.id, name: b.name, oldRange, range, patch };
  });
}
