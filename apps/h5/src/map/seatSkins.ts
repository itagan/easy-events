import type { ViewerRenderHooks } from "@itagan/venue-engine/profiles";
import type { Graphics } from "pixi.js";
import { SEAT_RESERVED_COLOR, SEAT_SOLD_COLOR } from "./seatStatusColors";

/**
 * H5 选座端内置的四种座位绘制风格：
 * - `solid`: SDK 原生实心圆角矩形（默认及超大规模场馆性能快路径）
 * - `circle`: SDK 原生实心圆形（话剧/剧场默认，走最高性能快路径）
 * - `hollow`: 猫眼影院风格白底彩边圆角正方形（影院模式默认）
 * - `armchair`: 大麦演出风格扶手靠背沙发椅（中小规模演唱会默认）
 */
export type SeatSkinId = "solid" | "hollow" | "armchair" | "circle";

/** 演唱会模式默认启用 `armchair` 扶手椅皮肤的最大席位阈值，超出后自动回退 SDK 原生 `solid` 快路径 */
export const CONCERT_ARMCHAIR_MAX_SEATS = 15_000;

const DEFAULT_SEAT_SIZE = 14.8;
const CORNER_ARC_SEGMENTS = 4;

/**
 * 解析当前场次应使用的座位皮肤。
 * 优先级：URL `?skin=solid|hollow|armchair|circle` > 影院 `hollow` > 话剧 `circle` > 中小规模演唱会 `armchair` > 默认 `solid`。
 *
 * @param sceneMode 场次场景模式
 * @param search 当前 URL 查询串或 hash 查询部分
 * @param seatCount 当前场馆总席位数（用于超大演唱会自动回退快路径）
 * @returns 规范化后的座位皮肤 ID
 */
export function resolveSeatSkin(
  sceneMode?: string,
  search?: string,
  seatCount?: number,
): SeatSkinId {
  const raw =
    search ??
    (typeof window !== "undefined"
      ? window.location.search || window.location.hash.split("?")[1] || ""
      : "");
  const query = raw.startsWith("?") ? raw : raw ? `?${raw}` : "";
  const param = new URLSearchParams(query).get("skin");
  if (
    param === "solid" ||
    param === "hollow" ||
    param === "armchair" ||
    param === "circle"
  ) {
    return param;
  }
  if (sceneMode === "cinema") return "hollow";
  if (sceneMode === "theater") return "circle";
  if (
    sceneMode === "concert" &&
    (seatCount === undefined || seatCount <= CONCERT_ARMCHAIR_MAX_SEATS)
  ) {
    return "armchair";
  }
  return "solid";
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
 * 生成旋转后的真圆角矩形采样多边形顶点（四季 1/4 圆弧采样，避免斜切八边形）。
 *
 * @param cx 中心点 X
 * @param cy 中心点 Y
 * @param angleDeg 旋转角度（度）
 * @param w 宽度
 * @param h 高度
 * @param r 圆角半径
 * @param segments 每个圆角的弧线分段数（默认 4）
 * @returns 扁平顶点坐标数组 `[x0, y0, x1, y1, ...]`
 */
export function rotatedRoundedRect(
  cx: number,
  cy: number,
  angleDeg: number,
  w: number,
  h: number,
  r: number,
  segments = CORNER_ARC_SEGMENTS,
): number[] {
  const hw = w / 2;
  const hh = h / 2;
  const cr = Math.min(r, hw, hh);
  const seg = Math.max(2, segments);
  const corners: Array<[number, number, number]> = [
    [hw - cr, -hh + cr, -Math.PI / 2],
    [hw - cr, hh - cr, 0],
    [-hw + cr, hh - cr, Math.PI / 2],
    [-hw + cr, -hh + cr, Math.PI],
  ];
  const out: number[] = [];
  for (const [ox, oy, startAngle] of corners) {
    for (let i = 0; i <= seg; i++) {
      const theta = startAngle + (Math.PI / 2) * (i / seg);
      const lx = ox + Math.cos(theta) * cr;
      const ly = oy + Math.sin(theta) * cr;
      const [px, py] = toWorld(cx, cy, angleDeg, lx, ly);
      out.push(px, py);
    }
  }
  return out;
}

/**
 * 在 Pixi Graphics 上绘制单个圆角矩形（未旋转时优先复用原生 `roundRect`，旋转时使用圆弧采样多边形）。
 */
function drawRoundedRectPixi(
  g: Graphics,
  cx: number,
  cy: number,
  angleDeg: number,
  w: number,
  h: number,
  r: number,
  fillColor: string,
  strokeColor: string,
  strokeWidth: number,
  alpha: number,
) {
  if (!angleDeg) {
    g.roundRect(cx - w / 2, cy - h / 2, w, h, Math.min(r, w / 2, h / 2))
      .fill({ color: fillColor, alpha })
      .stroke({ color: strokeColor, width: strokeWidth, alpha });
    return;
  }
  g.poly(rotatedRoundedRect(cx, cy, angleDeg, w, h, r))
    .fill({ color: fillColor, alpha })
    .stroke({ color: strokeColor, width: strokeWidth, alpha });
}

/**
 * 在 Pixi Graphics 上绘制扶手靠背椅轮廓（局部坐标系，未旋转走原生圆角，旋转走圆弧采样）。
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
  const [backX, backY] = toWorld(cx, cy, angleDeg, 0, -1.2);
  drawRoundedRectPixi(g, backX, backY, angleDeg, 11.4, 11.0, 3.2, fillColor, strokeColor, 1.05, alpha);

  const armShiftX = 5.4;
  const [lx, ly] = toWorld(cx, cy, angleDeg, -armShiftX, 1.3);
  const [rx, ry] = toWorld(cx, cy, angleDeg, armShiftX, 1.3);
  drawRoundedRectPixi(g, lx, ly, angleDeg, 3.2, 8.6, 1.4, fillColor, strokeColor, 1.0, alpha);
  drawRoundedRectPixi(g, rx, ry, angleDeg, 3.2, 8.6, 1.4, fillColor, strokeColor, 1.0, alpha);

  const [bx, by] = toWorld(cx, cy, angleDeg, 0, 3.9);
  drawRoundedRectPixi(g, bx, by, angleDeg, 9.6, 3.4, 1.2, fillColor, strokeColor, 0.9, alpha);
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
 * 判断颜色是否为已售、锁定、筛选弱化等低饱和灰态颜色。
 * 在 `armchair` 皮肤下将这类席位渲染为大麦风格的白底浅灰描边椅。
 */
function isMutedSeatColor(hex: string): boolean {
  const clean = hex.trim().toLowerCase().replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/.test(clean)) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  return spread <= 24 && max >= 150;
}

/**
 * 座位色调分类：
 * - `sold`：已售出（实心浅灰）
 * - `unsellable`：物理禁用或暂不可售（空心灰 + 斜杠）
 * - `muted`：筛选弱化等其他低饱和灰态（空心浅灰，无标记）
 * - `active`：可选或其他彩色状态
 */
export type SeatTone = "sold" | "unsellable" | "muted" | "active";

/**
 * 依据座位禁用标记与当前着色判定其色调分类，使"已售出"与"不可售"在画布上可一眼区分。
 *
 * @param color 当前解析后的座位颜色
 * @param disabled 座位是否为物理禁用席
 * @returns 色调分类
 */
export function classifySeatTone(color: string, disabled?: boolean): SeatTone {
  if (disabled) return "unsellable";
  const key = color.trim().toLowerCase();
  if (key === SEAT_SOLD_COLOR) return "sold";
  if (key === SEAT_RESERVED_COLOR) return "unsellable";
  return isMutedSeatColor(color) ? "muted" : "active";
}

/** 不可售斜杠标记颜色 */
const UNSELLABLE_MARK_COLOR = "#6b7280";
/** 不可售座位描边色 */
const UNSELLABLE_STROKE_COLOR = "#9ca3af";
/** 已售出座位填充色 */
const SOLD_FILL_COLOR = "#d1d5db";
/** 已售出座位描边色 */
const SOLD_STROKE_COLOR = "#b8bec9";

/**
 * 扶手椅皮肤按色调分类解析填充与描边色：已售为实心浅灰，不可售为白底灰描边（另加斜杠），弱化为白底浅灰描边。
 *
 * @param tone 座位色调分类
 * @param color 当前座位着色
 * @returns 填充色与描边色
 */
export function armchairColors(
  tone: SeatTone,
  color: string,
): { fill: string; stroke: string } {
  if (tone === "sold") return { fill: SOLD_FILL_COLOR, stroke: SOLD_STROKE_COLOR };
  if (tone === "unsellable") {
    return { fill: "#ffffff", stroke: UNSELLABLE_STROKE_COLOR };
  }
  if (tone === "muted") return { fill: "#ffffff", stroke: "#d1d5db" };
  return { fill: color, stroke: darkenHex(color, 0.72) };
}

/**
 * 返回指定皮肤对应的 SDK `0.51.0+` 原生 `theme.seat.selection` 配置。
 * - `circle` 与 `solid` 使用原生 `mode: "fill"`，保持选中后座位外径不变大且完整保留 `rowRaster` 快路径。
 * - `hollow` 与 `armchair` 由各自自定义 `drawSelection` 钩子接管，返回 `undefined`。
 *
 * @param skin 目标座位皮肤 ID
 * @returns 可直接传给 `theme.seat.selection` 的配置对象
 */
export function getSeatSelectionTheme(skin: SeatSkinId):
  | {
      mode: "outline" | "fill" | "inset";
      fill?: string;
      stroke?: string;
      iconColor?: string;
      strokeWidth?: number;
    }
  | undefined {
  if (skin === "circle") {
    return {
      mode: "fill",
      fill: "#10b981",
      iconColor: "#ffffff",
    };
  }
  return undefined;
}

/**
 * 根据皮肤 ID 生成 SDK 原生 `ViewerRenderHooks`。
 * - `solid` 与 `circle` 返回 `undefined`，直接复用 SDK 内置实心形状与原生 `theme.seat.selection`（保留最高性能 `rowRaster` 栅格化快路径）。
 * - `hollow` 将未选描边内缩半个线宽，确保未选与选中态外框像素尺寸完全一致。
 * - `armchair` 同步白底浅灰细描边不可用态与深棕对勾选中态，消除尺寸跳变。
 *
 * @param skin 目标座位皮肤 ID
 * @returns 可直接传给 `createSceneViewer({ renderHooks })` 的钩子集合
 */
export function createSeatSkinHooks(
  skin: SeatSkinId,
): Pick<ViewerRenderHooks, "drawSeat" | "drawSeatCanvas" | "drawSelection"> | undefined {
  if (skin === "solid" || skin === "circle") return undefined;

  if (skin === "hollow") {
    const size = DEFAULT_SEAT_SIZE - 0.6;
    const strokeWidth = 1.55;
    const insetSize = size - strokeWidth;
    const radius = 3.4;
    const insetRadius = Math.max(1.8, radius - strokeWidth / 2);
    return {
      drawSeat({ seat, selected, color, alpha, graphics }) {
        if (selected) return true;
        const tone = classifySeatTone(color, seat.disabled);
        const fill =
          tone === "sold" ? SOLD_FILL_COLOR : "#ffffff";
        const stroke =
          tone === "sold"
            ? SOLD_STROKE_COLOR
            : tone === "unsellable"
              ? UNSELLABLE_STROKE_COLOR
              : color;
        drawRoundedRectPixi(
          graphics,
          seat.x,
          seat.y,
          seat.angle,
          insetSize,
          insetSize,
          insetRadius,
          fill,
          stroke,
          strokeWidth,
          alpha,
        );
        if (tone === "unsellable") {
          const [x1, y1] = toWorld(seat.x, seat.y, seat.angle, -4.5, 4.5);
          const [x2, y2] = toWorld(seat.x, seat.y, seat.angle, 4.5, -4.5);
          graphics
            .moveTo(x1, y1)
            .lineTo(x2, y2)
            .stroke({ color: UNSELLABLE_MARK_COLOR, width: 1.3, alpha });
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
        const tone = classifySeatTone(color, seat.disabled);
        ctx.fillStyle = tone === "sold" ? SOLD_FILL_COLOR : "#ffffff";
        ctx.strokeStyle =
          tone === "sold"
            ? SOLD_STROKE_COLOR
            : tone === "unsellable"
              ? UNSELLABLE_STROKE_COLOR
              : color;
        ctx.lineWidth = strokeWidth;
        traceRoundedRectCanvas(
          ctx,
          -insetSize / 2,
          -insetSize / 2,
          insetSize,
          insetSize,
          insetRadius,
        );
        ctx.fill();
        ctx.stroke();
        if (tone === "unsellable") {
          ctx.beginPath();
          ctx.moveTo(-4.5, 4.5);
          ctx.lineTo(4.5, -4.5);
          ctx.strokeStyle = UNSELLABLE_MARK_COLOR;
          ctx.lineWidth = 1.3;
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
      const tone = classifySeatTone(color, seat.disabled);
      const { fill, stroke } = armchairColors(tone, color);
      drawArmchairPixi(graphics, seat.x, seat.y, seat.angle, fill, stroke, alpha);
      if (tone === "unsellable") {
        const [x1, y1] = toWorld(seat.x, seat.y, seat.angle, -4.2, 4.2);
        const [x2, y2] = toWorld(seat.x, seat.y, seat.angle, 4.2, -4.2);
        graphics
          .moveTo(x1, y1)
          .lineTo(x2, y2)
          .stroke({ color: UNSELLABLE_MARK_COLOR, width: 1.4, alpha });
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
      const tone = classifySeatTone(color, seat.disabled);
      const { fill, stroke } = armchairColors(tone, color);
      drawArmchairCanvas(ctx, fill, stroke);
      if (tone === "unsellable") {
        ctx.beginPath();
        ctx.moveTo(-4.2, 4.2);
        ctx.lineTo(4.2, -4.2);
        ctx.strokeStyle = UNSELLABLE_MARK_COLOR;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
      return true;
    },
  };
}
