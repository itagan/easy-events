import {
  findStandingOverlaps as detectStandingOverlaps,
  toVenueDocument,
  type Plan,
} from "@itagan/venue-engine";

/**
 * 从 PC 导出数据包导入的单个票种输入结构。
 */
export interface PcShowTicketInput {
  /** 票种唯一 ID */
  id: string;
  /** 票种显示名称 */
  name: string;
  /** 票种原价（元） */
  price: number;
  /** 可选票种说明 */
  description?: string;
  /** 每单该票种购买上限 */
  perOrder?: number | null;
  /** 每单该票种最低起购张数 */
  minPerOrder?: number | null;
  /** 额外限量上限（`null` 表示不限） */
  quota: number | null;
  /** 可选开售时间 */
  saleStartAt?: string;
  /** 可选停售时间 */
  saleEndAt?: string;
}

/**
 * 从 PC 导出数据包导入的场次配置输入结构。
 */
export interface PcShowInput {
  /** 场次 ID */
  id?: string;
  /** 场次名称 */
  name?: string;
  /** 举办城市 */
  city?: string;
  /** 场馆名称 */
  venueName?: string;
  /** 每单总限购张数 */
  limit?: number | null;
  /** 开场时间字符串 */
  startsAt?: string;
  /** 是否允许开场前同区换座 */
  allowMove?: boolean;
  /** 推荐与引导场景模式 */
  sceneMode?: import("@ep/scenarios/performance").SceneMode;
  /** 放映制式或演出特色标签 */
  formatTag?: string;
  /** 片长或演出时长（分钟） */
  durationMinutes?: number | null;
  /** 是否开启一票一证实名制 */
  requireRealName?: boolean;
  /** 可选附加项（如演出节目单） */
  extra?: { name: string; price: number };
  /** 整组套票定义 */
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  /** 是否启用防孤座规则 */
  preventSingles?: boolean;
  /** 场次票种列表 */
  tickets: PcShowTicketInput[];
  /** 价位区与票种关联定价映射 */
  links: Record<string, Record<string, number | null>>;
}

/**
 * PC 导出给 H5 消费的场馆快照数据包。
 */
export interface PcH5Bundle {
  /** 快照协议版本标识 */
  schema: "ep-pc-h5-v1";
  /** 场馆座位图方案 */
  plan: Plan;
  /** 可选场次配置 */
  show?: PcShowInput;
  /** 售控区预留座位（seatId -> 预留原因） */
  holds?: Record<string, { reason?: string }>;
}

/**
 * 检测场馆方案中站立区之间的几何重叠，返回警告信息数组。
 *
 * @param plan 场馆座位图方案
 * @returns 重叠警告文案列表
 */
export function findStandingOverlaps(plan: Plan): string[] {
  return detectStandingOverlaps(toVenueDocument(plan)).map((i) => i.message);
}

/**
 * 将 URL 安全的 Base64 字符串解码为字节数组。
 *
 * @param b64url Base64URL 字符串
 * @returns 解码后的字节数组
 */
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
 * 解码 URL 中的 `bundle` 参数（支持 `gz_` gzip 压缩与 `raw_` Base64URL 格式）。
 *
 * @param encoded 编码后的快照参数字符串
 * @returns 解码后的 JSON 文本
 */
export async function decodeH5BundleParam(encoded: string): Promise<string> {
  if (encoded.startsWith("gz_")) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("当前浏览器不支持解压 H5 快照链接，请使用 JSON 文本导入");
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
