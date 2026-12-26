import { findStandingOverlaps as detectStandingOverlaps, summarizeVenueEntities, toVenueDocument, type Plan } from "@itagan/venue-engine";
import { DEFAULT_H5_ORIGIN } from "../../../../config/h5-preview";
import type { Show } from "./sales";

/**
 * PC 导出至 H5 的场馆与场次快照数据包结构。
 */
export interface PcH5Bundle {
  /** 协议版本标识 */
  schema: "ep-pc-h5-v1";
  /** 场馆座位图方案 */
  plan: Plan;
  /** 可选绑定的演出场次配置 */
  show?: Show;
  /** 售控区预留座位（seatId -> 预留原因），供 H5 同步不可售状态 */
  holds?: Record<string, { reason?: string }>;
}

/**
 * 面向 H5 导出的场馆规模统计与预检警告摘要。
 */
export interface BundleStats {
  /** 楼层数量 */
  floors: number;
  /** 指定座位总数 */
  seatCount: number;
  /** 站立区数量 */
  standingZones: number;
  /** 站立区总容量 */
  standingCapacity: number;
  /** 价位区数量 */
  bandCount: number;
  /** 推荐的 H5 选座入口模式（千座以上建议先看台后选座） */
  recommendedMode: "direct" | "zone-first";
  /** 导出前发现的非阻断警告列表 */
  warnings: string[];
}

/**
 * 分析场馆方案在 H5 端的规模指标并生成导出建议与警告。
 *
 * @param plan 场馆座位图方案
 * @param show 可选关联场次
 * @returns 统计与警告摘要
 */
export function analyzePlanForH5(plan: Plan, show?: Show): BundleStats {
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
  const warnings = detectStandingOverlaps(doc).map(
    (issue) => `${issue.message}，建议移开后再导出`,
  );
  if (seatCount === 0 && standingCapacity === 0) {
    warnings.push("当前设计暂无可选座位或站立区，导入 H5 后观众无法下单");
  }
  if (show && (!show.tickets || show.tickets.length === 0)) {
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

/**
 * 检测场馆方案中站立区之间的几何重叠，返回面向用户的中文警告列表。
 *
 * @param plan 场馆座位图方案
 * @returns 重叠警告文案列表
 */
export function findStandingOverlaps(plan: Plan): string[] {
  return detectStandingOverlaps(toVenueDocument(plan)).map(
    (issue) => `${issue.message}，建议移开后再导出`,
  );
}

/**
 * 将字节数组编码为 URL 安全的 Base64 字符串（去除末尾 `=` 填充）。
 *
 * @param bytes 原始字节数组
 * @returns Base64URL 字符串
 */
function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * 将 PC-H5 导出数据包序列化为可放入 URL 参数的压缩字符串。
 * 优先使用浏览器原生 gzip `CompressionStream`（`gz_` 前缀），不支持时回退为 `raw_` 前缀。
 *
 * @param bundle 导出数据包
 * @returns 编码后的快照字符串
 */
export async function encodeH5Bundle(bundle: PcH5Bundle): Promise<string> {
  const json = JSON.stringify(bundle);
  const raw = new TextEncoder().encode(json);

  if (typeof CompressionStream !== "undefined") {
    const stream = new Blob([raw])
      .stream()
      .pipeThrough(new CompressionStream("gzip"));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    return "gz_" + toBase64Url(compressed);
  }
  return "raw_" + toBase64Url(raw);
}

export { DEFAULT_H5_ORIGIN };

/**
 * 构建带 `bundle` 查询参数的 H5 预览完整 URL。
 *
 * @param bundle 导出数据包
 * @param h5Origin H5 服务来源地址
 * @param target 预览目标页面（选座页或演出详情页）
 * @returns 可直接打开或生成二维码的预览链接
 */
export async function buildH5PreviewUrl(
  bundle: PcH5Bundle,
  h5Origin = DEFAULT_H5_ORIGIN,
  target: "seats" | "detail" = "seats",
): Promise<string> {
  const encoded = await encodeH5Bundle(bundle);
  const route = target === "detail" ? "/#/shows/pc-custom" : "/#/shows/pc-custom/seats";
  return `${h5Origin.replace(/\/$/, "")}${route}?bundle=${encodeURIComponent(encoded)}`;
}
