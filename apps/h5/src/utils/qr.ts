/**
 * 模拟电子票二维码矩阵中的单个黑色像素格坐标。
 */
export interface QrCell {
  /** 像素格左上角 X 坐标（SVG viewBox 单位） */
  x: number;
  /** 像素格左上角 Y 坐标（SVG viewBox 单位） */
  y: number;
}

/**
 * 基于 FNV-1a 哈希算法生成稳定的演示用电子票核销短码。
 *
 * @param seed 输入标识字符串（例如订单 ID 或订单与座位组合键）
 * @returns 形如 `SIM-XXXX-XXXX` 的核销短码
 */
export function makeMockTicketCode(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `SIM-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

/**
 * 根据核销短码生成确定性的 9×9 演示用二维码 SVG 网格坐标。
 * 三个角保留标准定位回字框样式，其余区域由短码哈希种子填充。
 *
 * @param code 电子票核销短码或订单号
 * @returns 需要绘制的矩形网格坐标数组
 */
export function buildMockQrCells(code: string): QrCell[] {
  let seed = 0;
  for (let i = 0; i < code.length; i++) {
    seed = (seed * 31 + code.charCodeAt(i)) >>> 0;
  }
  const cells: QrCell[] = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const isCorner = (r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3);
      if (isCorner) {
        const isEdge =
          r === 0 ||
          r === 2 ||
          r === 6 ||
          r === 8 ||
          c === 0 ||
          c === 2 ||
          c === 6 ||
          c === 8;
        const isCenter =
          (r === 1 && c === 1) || (r === 1 && c === 7) || (r === 7 && c === 1);
        if (isEdge || isCenter) {
          cells.push({ x: c * 10, y: r * 10 });
        }
      } else if (((seed >> ((r * 9 + c) % 24)) ^ (r * 7 + c * 13)) & 1) {
        cells.push({ x: c * 10, y: r * 10 });
      }
    }
  }
  return cells;
}
