import type { ViewerRenderHooks } from "@itagan/venue-engine/profiles";
import type { Graphics } from "pixi.js";

/**
 * H5 选座端内置的三种座位绘制皮肤：
 * - `solid`: SDK 原生实心圆角矩形（默认，大场馆走最高性能栅格化快路径）
 * - `hollow`: 猫眼影院风格白底彩边线框座（影院模式默认）
 * - `armchair`: 大麦演出风格扶手靠背沙发椅
 */
export type SeatSkinId = "solid" | "hollow" | "armchair";

const DEFAULT_SEAT_SIZE = 14.8;

/**
 * 解析当前场次应使用的座位皮肤。
 * 优先级：URL `?skin=solid|hollow|armchair` > 影院模式自动 `hollow` > 默认 `solid`。
 *
 * @param sceneMode 场次场景模式
 * @param search 当前 URL 查询串或 hash 查询部分
 * @returns 规范化后的座位皮肤 ID
 */
export function resolveSeatSkin(
  sceneMode?: string,
  search?: string,
): SeatSkinId {
  const raw =
    search ??
    (typeof window !== "undefined"
      ? window.location.search || window.location.hash.split("?")[1] || ""
      : "");
  const query = raw.startsWith("?") ? raw : raw ? `?${raw}` : "";
  const param = new URLSearchParams(query).get("skin");
  if (param === "solid" || param === "hollow" || param === "armchair") {
    return param;
  }
  return sceneMode === "cinema" ? "hollow" : "solid";
}

/**
 * 将十六进制颜色按比例压暗，用于扶手椅皮肤的描边层次。
 *
 * @param hex 十六进制颜色字符串
 * @param factor 亮度系数（0~1，越小越暗）
 * @returns 压暗后的六位十六进制颜色
 */
function darkenHex(hex: string, factor = 0.72): string {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#475569";
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor));
  return (
    "#" +
    r.toString(16).padStart(2, "0") +
    g.toString(16).padStart(2, "0") +
    b.toString(16).padStart(2, "0")
  );
}

/**
 * 将局部点按座位角度（度）旋转并平移至区块坐标系。
 */
function toWorld(
  cx: number,
  cy: number,
  angleDeg: number,
  lx: number,
  ly: number,
): [number, number] {
  if (!angleDeg) return [cx + lx, cy + ly];
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [cx + lx * cos - ly * sin, cy + lx * sin + ly * cos];
}

/**
 * 生成旋转后的圆角矩形近似多边形顶点（用于 Pixi Graphics 旋转绘制）。
 */
function rotatedRoundedRect(
  cx: number,
  cy: number,
  angleDeg: number,
  w: number,
  h: number,
  r: number,
): number[] {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw, hh);
  const pts: Array<[number, number]> = [
    [-hw + cr, -hh],
    [hw - cr, -hh],
    [hw, -hh + cr],
    [hw, hh - cr],
    [hw - cr, hh],
    [-hw + cr, hh],
    [-hw, hh - cr],
    [-hw, -hh + cr],
  ];
  const out: number[] = [];
  for (const [lx, ly] of pts) {
    const [px, py] = toWorld(cx, cy, angleDeg, lx, ly);
    out.push(px, py);
  }
  return out;
}

/**
 * 在 Pixi Graphics 上绘制扶手靠背椅轮廓（局部坐标系）。
 */
function drawArmchairPixi(
  g: Graphics,
  cx: number,
  cy: number,
  angleDeg: number,
  fillColor: string,
  strokeColor: string,
  alpha: number,
) {
  const backPoly = rotatedRoundedRect(cx, cy - 1.2, angleDeg, 11.4, 11.0, 3.2);
  g.poly(backPoly)
    .fill({ color: fillColor, alpha })
    .stroke({ color: strokeColor, width: 1.05, alpha });

  const armShiftX = 5.4;
  const [lx, ly] = toWorld(cx, cy, angleDeg, -armShiftX, 1.3);
  const [rx, ry] = toWorld(cx, cy, angleDeg, armShiftX, 1.3);
  g.poly(rotatedRoundedRect(lx, ly, angleDeg, 3.2, 8.6, 1.4))
    .fill({ color: fillColor, alpha })
    .stroke({ color: strokeColor, width: 1.0, alpha });
  g.poly(rotatedRoundedRect(rx, ry, angleDeg, 3.2, 8.6, 1.4))
    .fill({ color: fillColor, alpha })
    .stroke({ color: strokeColor, width: 1.0, alpha });

  const [bx, by] = toWorld(cx, cy, angleDeg, 0, 3.9);
  g.poly(rotatedRoundedRect(bx, by, angleDeg, 9.6, 3.4, 1.2))
    .fill({ color: fillColor, alpha })
    .stroke({ color: strokeColor, width: 0.9, alpha });
}

/**
 * 在 Pixi Graphics 上绘制居中白色对勾（用于选中态）。
 */
function drawCheckmarkPixi(
  g: Graphics,
  cx: number,
  cy: number,
  angleDeg: number,
) {
  const [x1, y1] = toWorld(cx, cy, angleDeg, -3.5, 0.2);
  const [x2, y2] = toWorld(cx, cy, angleDeg, -1.0, 2.7);
  const [x3, y3] = toWorld(cx, cy, angleDeg, 3.7, -2.5);
  g.moveTo(x1, y1)
    .lineTo(x2, y2)
    .lineTo(x3, y3)
    .stroke({ color: "#ffffff", width: 2.0, cap: "round", join: "round" });
}

/**
 * 在 Canvas2D 上绘制圆角矩形路径。
 */
function traceRoundedRectCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const cr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.lineTo(x + w - cr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
  ctx.lineTo(x + w, y + h - cr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
  ctx.lineTo(x + cr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
  ctx.lineTo(x, y + cr);
  ctx.quadraticCurveTo(x, y, x + cr, y);
  ctx.closePath();
}

/**
 * 在 Canvas2D 上绘制扶手靠背椅轮廓（与 Pixi 版保持几何一致）。
 */
function drawArmchairCanvas(
  ctx: CanvasRenderingContext2D,
  fillColor: string,
  strokeColor: string,
) {
  ctx.fillStyle = fillColor;
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.05;
  traceRoundedRectCanvas(ctx, -5.7, -6.7, 11.4, 11.0, 3.2);
  ctx.fill();
  ctx.stroke();

  ctx.lineWidth = 1.0;
  traceRoundedRectCanvas(ctx, -7.0, -3.0, 3.2, 8.6, 1.4);
  ctx.fill();
  ctx.stroke();
  traceRoundedRectCanvas(ctx, 3.8, -3.0, 3.2, 8.6, 1.4);
  ctx.fill();
  ctx.stroke();

  ctx.lineWidth = 0.9;
  traceRoundedRectCanvas(ctx, -4.8, 2.2, 9.6, 3.4, 1.2);
  ctx.fill();
  ctx.stroke();
}

/**
 * 根据皮肤 ID 生成 SDK 原生 `ViewerRenderHooks`。
 * `solid` 返回 `undefined`，直接复用 SDK 内置实心矩形与最高性能栅格化快路径。
 *
 * @param skin 目标座位皮肤 ID
 * @returns 可直接传给 `createSceneViewer({ renderHooks })` 的钩子集合
 */
export function createSeatSkinHooks(
  skin: SeatSkinId,
): Pick<ViewerRenderHooks, "drawSeat" | "drawSeatCanvas" | "drawSelection"> | undefined {
  if (skin === "solid") return undefined;

  if (skin === "hollow") {
    const size = DEFAULT_SEAT_SIZE - 0.6;
    const radius = 3.4;
    return {
      drawSeat({ seat, selected, color, alpha, graphics }) {
        if (selected) return true;
        const fill = seat.disabled ? "#f1f5f9" : "#ffffff";
        const stroke = seat.disabled ? "#cbd5e1" : color;
        if (!seat.angle) {
          graphics
            .roundRect(seat.x - size / 2, seat.y - size / 2, size, size, radius)
            .fill({ color: fill, alpha })
            .stroke({ color: stroke, width: 1.55, alpha });
        } else {
          graphics
            .poly(rotatedRoundedRect(seat.x, seat.y, seat.angle, size, size, radius))
            .fill({ color: fill, alpha })
            .stroke({ color: stroke, width: 1.55, alpha });
        }
        if (seat.disabled) {
          const [x1, y1] = toWorld(seat.x, seat.y, seat.angle, -4.5, 4.5);
          const [x2, y2] = toWorld(seat.x, seat.y, seat.angle, 4.5, -4.5);
          graphics
            .moveTo(x1, y1)
            .lineTo(x2, y2)
            .stroke({ color: "#94a3b8", width: 1.15, alpha });
        }
        return true;
      },
      drawSelection({ seat, alpha, graphics }) {
        const fill = "#10b981";
        if (!seat.angle) {
          graphics
            .roundRect(seat.x - size / 2, seat.y - size / 2, size, size, radius)
            .fill({ color: fill, alpha: Math.max(alpha, 0.98) });
        } else {
          graphics
            .poly(rotatedRoundedRect(seat.x, seat.y, seat.angle, size, size, radius))
            .fill({ color: fill, alpha: Math.max(alpha, 0.98) });
        }
        drawCheckmarkPixi(graphics, seat.x, seat.y, seat.angle);
        return true;
      },
      drawSeatCanvas({ seat, color, alpha, ctx }) {
        ctx.save();
        ctx.translate(seat.x, seat.y);
        if (seat.angle) ctx.rotate((seat.angle * Math.PI) / 180);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = seat.disabled ? "#f1f5f9" : "#ffffff";
        ctx.strokeStyle = seat.disabled ? "#cbd5e1" : color;
        ctx.lineWidth = 1.55;
        traceRoundedRectCanvas(ctx, -size / 2, -size / 2, size, size, radius);
        ctx.fill();
        ctx.stroke();
        if (seat.disabled) {
          ctx.beginPath();
          ctx.moveTo(-4.5, 4.5);
          ctx.lineTo(4.5, -4.5);
          ctx.strokeStyle = "#94a3b8";
          ctx.lineWidth = 1.15;
          ctx.stroke();
        }
        ctx.restore();
        return true;
      },
    };
  }

  // armchair（大麦演出扶手靠背椅风格）
  return {
    drawSeat({ seat, selected, color, alpha, graphics }) {
      if (selected) return true;
      const fill = seat.disabled ? "#f1f5f9" : color;
      const stroke = seat.disabled ? "#cbd5e1" : darkenHex(color, 0.72);
      drawArmchairPixi(graphics, seat.x, seat.y, seat.angle, fill, stroke, alpha);
      if (seat.disabled) {
        const [x1, y1] = toWorld(seat.x, seat.y, seat.angle, -4.2, 4.2);
        const [x2, y2] = toWorld(seat.x, seat.y, seat.angle, 4.2, -4.2);
        graphics
          .moveTo(x1, y1)
          .lineTo(x2, y2)
          .stroke({ color: "#94a3b8", width: 1.15, alpha });
      }
      return true;
    },
    drawSelection({ seat, alpha, graphics }) {
      drawArmchairPixi(
        graphics,
        seat.x,
        seat.y,
        seat.angle,
        "#3f3518",
        "#2a230f",
        Math.max(alpha, 0.98),
      );
      drawCheckmarkPixi(graphics, seat.x, seat.y, seat.angle);
      return true;
    },
    drawSeatCanvas({ seat, color, alpha, ctx }) {
      ctx.save();
      ctx.translate(seat.x, seat.y);
      if (seat.angle) ctx.rotate((seat.angle * Math.PI) / 180);
      ctx.globalAlpha = alpha;
      const fill = seat.disabled ? "#f1f5f9" : color;
      const stroke = seat.disabled ? "#cbd5e1" : darkenHex(color, 0.72);
      drawArmchairCanvas(ctx, fill, stroke);
      if (seat.disabled) {
        ctx.beginPath();
        ctx.moveTo(-4.2, 4.2);
        ctx.lineTo(4.2, -4.2);
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = 1.15;
        ctx.stroke();
      }
      ctx.restore();
      return true;
    },
  };
}
