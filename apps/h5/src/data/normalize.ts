import { toVenueDocument, type Plan, type VenueDocument } from "@ep/venue-sdk";
import type { PlaceInventory, PlaceStatus } from "../domain/cart";
import type { ShowConfig } from "../domain/pricing";
import type { CatalogSnapshot, InventorySnapshot } from "./buyer-api";

const docCache = new Map<string, VenueDocument>();

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function clearDocumentCache(): void {
  docCache.clear();
}

export function normalizeCatalog(raw: unknown, showId: string): CatalogSnapshot {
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
  if (!showRaw.id || !Array.isArray(showRaw.tickets) || !isObject(showRaw.linksCents)) {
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

  return {
    showId,
    revision,
    document,
    show: { ...showRaw, bandNames },
  };
}

const VALID_STATUSES = new Set<PlaceStatus>([
  "AVAILABLE",
  "LOCKED",
  "RESERVED",
  "SOLD",
  "UNAVAILABLE",
]);

export function normalizeInventory(raw: unknown, showId: string): InventorySnapshot {
  if (!isObject(raw) || !Array.isArray(raw.places)) {
    throw new Error("库存响应格式无效");
  }
  const revision = Number(raw.revision);
  const stockVersion = Number(raw.stockVersion);
  if (!Number.isInteger(revision) || !Number.isInteger(stockVersion)) {
    throw new Error("库存版本号无效");
  }

  const places: PlaceInventory[] = raw.places.map((p) => {
    if (!isObject(p) || typeof p.placeId !== "string") {
      throw new Error("库存位置项无效");
    }
    let status: PlaceStatus;
    if (VALID_STATUSES.has(p.status as PlaceStatus)) {
      status = p.status as PlaceStatus;
    } else if (typeof p.sold === "number" || typeof p.locked === "number" || typeof p.held === "number") {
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
      ticketRemaining: isObject(p.ticketRemaining)
        ? (p.ticketRemaining as Record<string, number>)
        : undefined,
    };
  });

  return {
    showId,
    revision,
    stockVersion,
    places,
  };
}
