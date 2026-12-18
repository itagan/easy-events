import type { ShowSummary } from "../fixtures/demos";
import {
  BuyerApiError,
  type BuyerApi,
  type CatalogSnapshot,
  type InventorySnapshot,
  type LockReceipt,
  type OrderReceipt,
} from "./buyer-api";
import { normalizeCatalog, normalizeInventory } from "./normalize";

export interface HttpAdapterOptions {
  baseUrl: string;
  getToken?: () => string | null;
  maxRetries?: number;
  retryDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createHttpBuyerApi(options: HttpAdapterOptions): BuyerApi {
  const base = options.baseUrl.replace(/\/$/, "");
  const maxRetries = options.maxRetries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 150;

  async function request<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has("Content-Type") && init.body) {
      headers.set("Content-Type", "application/json");
    }
    const token = options.getToken?.();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    const method = (init.method || "GET").toUpperCase();
    const canRetry =
      method === "GET" ||
      method === "DELETE" ||
      headers.has("Idempotency-Key");

    let attempt = 0;
    while (true) {
      let res: Response;
      try {
        res = await fetch(`${base}${path}`, {
          ...init,
          headers,
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        if (canRetry && attempt < maxRetries) {
          attempt++;
          await sleep(retryDelayMs * 2 ** (attempt - 1));
          continue;
        }
        throw new BuyerApiError(0, "NETWORK_ERROR", "网络连接异常，请稍后重试", {
          retryable: true,
        });
      }

      if (res.status === 204) {
        return undefined as T;
      }

      let body: unknown;
      try {
        body = await res.json();
      } catch {
        body = null;
      }

      if (!res.ok) {
        if (res.status >= 500 && canRetry && attempt < maxRetries) {
          attempt++;
          await sleep(retryDelayMs * 2 ** (attempt - 1));
          continue;
        }
        const errObj =
          typeof body === "object" && body !== null
            ? (body as Record<string, unknown>)
            : {};
        throw new BuyerApiError(
          res.status,
          typeof errObj.code === "string" ? errObj.code : `HTTP_${res.status}`,
          typeof errObj.message === "string"
            ? errObj.message
            : `请求失败 (${res.status})`,
          {
            placeIds: Array.isArray(errObj.placeIds)
              ? (errObj.placeIds as string[])
              : undefined,
            currentRevision:
              typeof errObj.currentRevision === "number"
                ? errObj.currentRevision
                : undefined,
            retryable:
              typeof errObj.retryable === "boolean" ? errObj.retryable : undefined,
            requestId:
              typeof errObj.requestId === "string" ? errObj.requestId : undefined,
          },
        );
      }

      return body as T;
    }
  }

  return {
    mode: "http",
    async listShows(planId, signal) {
      const res = await request<{ items?: ShowSummary[] }>(
        `/plans/${encodeURIComponent(planId)}/shows`,
        { signal },
      );
      return Array.isArray(res.items) ? res.items : [];
    },
    async getCatalog(showId, signal): Promise<CatalogSnapshot> {
      const raw = await request<unknown>(
        `/shows/${encodeURIComponent(showId)}/catalog`,
        { signal },
      );
      return normalizeCatalog(raw, showId);
    },
    async getInventory(showId, signal): Promise<InventorySnapshot> {
      const raw = await request<unknown>(
        `/shows/${encodeURIComponent(showId)}/inventory`,
        { signal },
      );
      return normalizeInventory(raw, showId);
    },
    async createLock(showId, input, signal) {
      return request<LockReceipt>(
        `/shows/${encodeURIComponent(showId)}/locks`,
        {
          method: "POST",
          headers: { "Idempotency-Key": input.idempotencyKey },
          body: JSON.stringify({
            revision: input.revision,
            channel: "BUYER",
            items: input.items,
          }),
          signal,
        },
      );
    },
    async getLock(showId, lockId, signal) {
      return request<LockReceipt>(
        `/shows/${encodeURIComponent(showId)}/locks/${encodeURIComponent(lockId)}`,
        { signal },
      );
    },
    async releaseLock(showId, lockId) {
      await request<void>(
        `/shows/${encodeURIComponent(showId)}/locks/${encodeURIComponent(lockId)}`,
        { method: "DELETE" },
      );
    },
    async createOrder(showId, input, signal) {
      return request<OrderReceipt>(
        `/shows/${encodeURIComponent(showId)}/orders`,
        {
          method: "POST",
          headers: { "Idempotency-Key": input.idempotencyKey },
          body: JSON.stringify({
            lockId: input.lockId,
            extraQty: input.extraQty,
          }),
          signal,
        },
      );
    },
    async getOrder(showId, orderId, signal) {
      return request<OrderReceipt>(
        `/shows/${encodeURIComponent(showId)}/orders/${encodeURIComponent(orderId)}`,
        { signal },
      );
    },
  };
}
