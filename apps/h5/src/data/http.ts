import type { SeriesSummary, ShowSummary } from "../fixtures/demos";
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
  /** 单次 HTTP 请求超时阈值（毫秒），默认 `15000` */
  timeoutMs?: number;
}

/**
 * 异步延迟指定毫秒数，用于请求指数退避重试。
 *
 * @param ms 等待毫秒数
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 创建面向真实后端 REST API 的 H5 观众购票 `BuyerApi` 适配器。
 *
 * @param options API 基址、鉴权 Token 获取器与重试参数
 * @returns `http` 模式的观众端 API 实例
 */
export function createHttpBuyerApi(options: HttpAdapterOptions): BuyerApi {
  const base = options.baseUrl.replace(/\/$/, "");
  const maxRetries = options.maxRetries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 150;
  const timeoutMs = options.timeoutMs ?? 15000;

  /**
   * 发起 JSON HTTP 请求并统一处理超时/5xx 指数退避重试、429/503 限流提示及错误映射。
   *
   * @param path 相对 API 路径
   * @param init 原生 `fetch` 请求参数
   * @returns 解析后的响应 JSON 数据
   */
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
      const controller = new AbortController();
      const upstream = init.signal;
      let timedOut = false;
      const forwardAbort = () => controller.abort(upstream?.reason);
      if (upstream) {
        if (upstream.aborted) {
          controller.abort(upstream.reason);
        } else {
          upstream.addEventListener("abort", forwardAbort, { once: true });
        }
      }
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
      let res: Response;
      try {
        res = await fetch(`${base}${path}`, {
          ...init,
          headers,
          signal: controller.signal,
        });
      } catch (err) {
        if (upstream?.aborted) {
          throw err;
        }
        if (canRetry && attempt < maxRetries) {
          attempt++;
          await sleep(retryDelayMs * 2 ** (attempt - 1));
          continue;
        }
        throw new BuyerApiError(
          0,
          timedOut ? "REQUEST_TIMEOUT" : "NETWORK_ERROR",
          timedOut ? "请求超时，请检查网络后重试" : "网络连接异常，请稍后重试",
          { retryable: true },
        );
      } finally {
        clearTimeout(timer);
        upstream?.removeEventListener("abort", forwardAbort);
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
        if (res.status === 429 || res.status === 503) {
          const retryAfter = res.headers.get("Retry-After");
          const waitHint = retryAfter ? `，建议 ${retryAfter} 秒后重试` : "，请稍后重试";
          throw new BuyerApiError(
            res.status,
            res.status === 429 ? "RATE_LIMITED" : "SERVICE_BUSY",
            `当前抢票人数较多${waitHint}`,
            { retryable: true },
          );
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
    subscribeInventory(showId, onEvent, onStatus) {
      if (typeof EventSource === "undefined") {
        onStatus?.(false);
        return () => {};
      }
      const token = options.getToken?.()?.trim();
      const qs = token ? `?token=${encodeURIComponent(token)}` : "";
      const url = `${base}/shows/${encodeURIComponent(showId)}/events${qs}`;
      const es = new EventSource(url);
      es.addEventListener("connected", () => onStatus?.(true));
      es.addEventListener("inventory", (raw) => {
        try {
          const payload = JSON.parse((raw as MessageEvent<string>).data);
          onEvent(payload);
        } catch {
          // Ignore malformed event frames
        }
      });
      es.onerror = () => {
        onStatus?.(false);
      };
      return () => {
        onStatus?.(false);
        es.close();
      };
    },
    async listShows(planId, signal) {
      const res = await request<{ items?: ShowSummary[] }>(
        `/plans/${encodeURIComponent(planId)}/shows`,
        { signal },
      );
      return Array.isArray(res.items) ? res.items : [];
    },
    async listSeriesShows(seriesId, signal, city) {
      const qs = city ? `?city=${encodeURIComponent(city)}` : "";
      return request<{ series: SeriesSummary; items: ShowSummary[] }>(
        `/series/${encodeURIComponent(seriesId)}/shows${qs}`,
        { signal },
      );
    },
    async getCatalog(showId, signal): Promise<CatalogSnapshot> {
      const raw = await request<unknown>(
        `/shows/${encodeURIComponent(showId)}/catalog`,
        { signal },
      );
      return normalizeCatalog(raw, showId);
    },
    async getInventory(showId, signal, sinceVersion): Promise<InventorySnapshot> {
      const qs =
        sinceVersion !== undefined && Number.isInteger(sinceVersion) && sinceVersion >= 0
          ? `?sinceVersion=${sinceVersion}`
          : "";
      const raw = await request<Record<string, unknown>>(
        `/shows/${encodeURIComponent(showId)}/inventory${qs}`,
        { signal },
      );
      const snap = normalizeInventory(raw, showId);
      if (typeof raw?.incremental === "boolean") {
        snap.incremental = raw.incremental;
      }
      return snap;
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
            ...(input.attendees?.length ? { attendees: input.attendees } : {}),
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
    async moveSeat(showId, orderId, input, signal) {
      return request<OrderReceipt>(
        `/shows/${encodeURIComponent(showId)}/orders/${encodeURIComponent(orderId)}/moves`,
        {
          method: "POST",
          headers: { "Idempotency-Key": input.idempotencyKey },
          body: JSON.stringify({
            orderVersion: input.orderVersion,
            fromPlaceId: input.fromPlaceId,
            toPlaceId: input.toPlaceId,
          }),
          signal,
        },
      );
    },
  };
}
