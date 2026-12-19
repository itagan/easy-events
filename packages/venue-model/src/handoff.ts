import { toVenueDocument } from "./document";
import { findStandingOverlaps, summarizeVenueEntities } from "./spatial";
import type { Plan } from "./index";

export interface VenueHandoffBundle<TShow = unknown> {
  schema: "ep-pc-h5-v1";
  plan: Plan;
  show?: TShow;
}

export interface VenueHandoffStats {
  floors: number;
  seatCount: number;
  standingZones: number;
  standingCapacity: number;
  bandCount: number;
  recommendedMode: "direct" | "zone-first";
  warnings: string[];
}

/**
 * 评估场馆源图导出到只读选座端的规模与潜在几何/空场告警。
 * 供 PC 导出弹窗、H5 导入校验及第三方接入端共用。
 */
export function analyzeVenueForHandoff(
  plan: Plan,
  options?: { hasTickets?: boolean },
): VenueHandoffStats {
  const doc = toVenueDocument(plan);
  const summaries = summarizeVenueEntities(doc);
  let standingZones = 0;
  let standingCapacity = 0;
  for (const s of summaries) {
    if (s.kind === "standing") {
      standingZones++;
      standingCapacity += s.totalCount;
    }
  }
  const seatCount = doc.seats.length;
  const warnings = findStandingOverlaps(doc).map(
    (issue) => `${issue.message}，建议移开后再导出`,
  );
  if (seatCount === 0 && standingCapacity === 0) {
    warnings.push("当前设计暂无可选座位或站立区，导入 H5 后观众无法下单");
  }
  if (options?.hasTickets === false) {
    warnings.push("所选场次尚未配置票种，H5 将使用默认演示票种规则");
  }
  return {
    floors: doc.floors.length,
    seatCount,
    standingZones,
    standingCapacity,
    bandCount: plan.bands.length,
    recommendedMode: seatCount >= 1000 ? "zone-first" : "direct",
    warnings,
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64url: string): Uint8Array {
  const padLen = (4 - (b64url.length % 4)) % 4;
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * 将 `Plan + Show` 快照编码为 URL 安全的字符串（优先 gzip，降级 raw base64url）。
 */
export async function encodeVenueBundle<TShow = unknown>(
  bundle: VenueHandoffBundle<TShow>,
): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(bundle));
  if (typeof CompressionStream !== "undefined") {
    const stream = new Blob([raw])
      .stream()
      .pipeThrough(new CompressionStream("gzip"));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    return "gz_" + toBase64Url(compressed);
  }
  return "raw_" + toBase64Url(raw);
}

/**
 * 解码由 `encodeVenueBundle` 生成的 `gz_` / `raw_` 快照参数，返回原始 JSON 字符串。
 */
export async function decodeVenueBundle(encoded: string): Promise<string> {
  if (encoded.startsWith("gz_")) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("当前运行环境不支持解压快照链接，请使用 JSON 文本或文件导入");
    }
    const bytes = fromBase64Url(encoded.slice(3));
    const stream = new Blob([bytes as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  if (encoded.startsWith("raw_")) {
    const bytes = fromBase64Url(encoded.slice(4));
    return new TextDecoder().decode(bytes);
  }
  return encoded;
}
