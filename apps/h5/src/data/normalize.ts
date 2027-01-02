import { toVenueDocument, type Plan, type VenueDocument } from "@itagan/venue-engine";
import type { PlaceInventory, PlaceStatus } from "../domain/cart";
import type { ShowConfig } from "../domain/pricing";
import type { CatalogSnapshot, InventorySnapshot } from "./buyer-api";

/** 以 `${showId}@${revision}` 为键缓存已转换的 `VenueDocument` 实例 */
const docCache = new Map<string, VenueDocument>();

/**
 * 判断未知值是否为非空普通对象（排除数组与 `null`）。
 *
 * @param v 待检查值
 * @returns 是否为普通键值对象
 */
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 清空场馆文档缓存（用于切换数据源或测试隔离）。
 */
export function clearDocumentCache(): void {
  docCache.clear();
}

/**
 * 校验并标准化场次快照响应，将原始 Plan 转为并缓存 `VenueDocument`，同时补齐价位区名称映射。
 *
 * @param raw 原始接口/Mock 返回的场次快照对象
 * @param showId 场次唯一 ID
 * @returns 标准化后的场次快照
 */
export function normalizeCatalog(
  raw: unknown,
  showId: string,
): CatalogSnapshot {
  if (!isObject(raw)) {
    throw new Error("场次快照格式无效");
  }
  const revision = Number(raw.revision);
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error("场次 revision 无效");
  }
  if (!isObject(raw.map) || !isObject(raw.show)) {
    throw new Error("场次缺少地图或票务配置");
  }

  const cacheKey = `${showId}@${revision}`;
  let document = docCache.get(cacheKey);
  if (!document) {
    document = toVenueDocument(raw.map as unknown as Plan);
    docCache.set(cacheKey, document);
  }

  const showRaw = raw.show as unknown as ShowConfig;
  if (
    !showRaw.id ||
    !Array.isArray(showRaw.tickets) ||
    !isObject(showRaw.linksCents)
  ) {
    throw new Error("票务规则格式无效");
  }

  const planObj = raw.map as unknown as Plan;
  const bandNames: Record<string, string> = { ...(showRaw.bandNames ?? {}) };
  if (Array.isArray(planObj.bands)) {
    for (const b of planObj.bands) {
      if (b && typeof b.id === "string" && typeof b.name === "string") {
        bandNames[b.id] = b.name;
      }
    }
  }

  const disabledSeatColor =
    typeof (planObj as Plan & { disabledSeatColor?: unknown }).disabledSeatColor === "string"
      ? (planObj as Plan & { disabledSeatColor?: string }).disabledSeatColor
      : undefined;

  return {
    showId,
    revision,
    document,
    show: { ...showRaw, bandNames },
    ...(disabledSeatColor ? { disabledSeatColor } : {}),
  };
}

/** 合法的席位/站立区库存状态集合 */
const VALID_STATUSES = new Set<PlaceStatus>([
  "AVAILABLE",
  "LOCKED",
  "RESERVED",
  "SOLD",
  "UNAVAILABLE",
]);

/**
 * 校验并标准化库存快照响应（同时兼容 Mock 标准状态格式与 OpenAPI/MySQL 计数字段格式）。
 *
 * @param raw 原始库存响应对象
 * @param showId 场次唯一 ID
 * @returns 标准化后的库存快照
 */
export function normalizeInventory(
  raw: unknown,
  showId: string,
): InventorySnapshot {
  if (!isObject(raw) || !Array.isArray(raw.places)) {
    throw new Error("库存响应格式无效");
  }
  const revision = Number(raw.revision);
  const stockVersion = Number(raw.stockVersion);
  if (!Number.isInteger(revision) || !Number.isInteger(stockVersion)) {
    throw new Error("库存版本号无效");
  }

  const quotaEntries = isObject(raw.ticketRemaining)
    ? Object.entries(raw.ticketRemaining).filter(([, value]) => value != null)
    : [];
  if (
    quotaEntries.some(
      ([, value]) => !Number.isSafeInteger(value) || Number(value) < 0,
    )
  )
    throw new Error("票种余量无效");
  const globalQuota: Record<string, number> | undefined = quotaEntries.length
    ? (Object.fromEntries(quotaEntries) as Record<string, number>)
    : undefined;
  const places: PlaceInventory[] = raw.places.map((p) => {
    if (!isObject(p) || typeof p.placeId !== "string") {
      throw new Error("库存位置项无效");
    }
    let status: PlaceStatus;
    if (VALID_STATUSES.has(p.status as PlaceStatus)) {
      status = p.status as PlaceStatus;
    } else if (
      typeof p.sold === "number" ||
      typeof p.locked === "number" ||
      typeof p.held === "number"
    ) {
      // OpenAPI / MySQL backend native format: { placeId, held, locked, sold, remaining }
      const rem = typeof p.remaining === "number" ? p.remaining : 0;
      if (rem > 0) status = "AVAILABLE";
      else if (Number(p.sold) > 0) status = "SOLD";
      else if (Number(p.locked) > 0) status = "LOCKED";
      else if (Number(p.held) > 0) status = "RESERVED";
      else status = "UNAVAILABLE";
    } else {
      status = "UNAVAILABLE";
    }
    return {
      placeId: p.placeId,
      status,
      remaining: typeof p.remaining === "number" ? p.remaining : undefined,
      ticketRemaining:
        globalQuota ??
        (isObject(p.ticketRemaining)
          ? (p.ticketRemaining as Record<string, number>)
          : undefined),
    };
  });

  return {
    showId,
    revision,
    stockVersion,
    ticketRemaining: globalQuota,
    places,
  };
}

/**
 * 将全量或增量库存快照合并至现有位置库存映射表（全量票种余量在整场间共享）。
 *
 * @param previous 上一版本的库存映射表
 * @param snapshot 最新拉取的全量或增量快照
 * @returns 合并后的新库存映射表
 */
export function mergeInventory(
  previous: ReadonlyMap<string, PlaceInventory>,
  snapshot: InventorySnapshot,
) {
  if (!snapshot.incremental)
    return new Map(snapshot.places.map((p) => [p.placeId, p]));
  const next = new Map(previous);
  const quotas = snapshot.ticketRemaining;
  if (quotas) {
    const old = previous.values().next().value?.ticketRemaining;
    if (
      !old ||
      Object.keys(old).length !== Object.keys(quotas).length ||
      Object.keys(quotas).some((id) => quotas[id] !== old[id])
    ) {
      for (const [id, place] of previous)
        next.set(id, { ...place, ticketRemaining: quotas });
    }
  }
  for (const place of snapshot.places) next.set(place.placeId, place);
  return next;
}
