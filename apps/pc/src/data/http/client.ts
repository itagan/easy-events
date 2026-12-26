import createClient from "openapi-fetch";
import type { paths, components } from "../../../../../docs/api/generated";
import { uid } from "@itagan/venue-engine/layout";
import { DataError } from "../types";

export type Schema = components["schemas"];
export type HttpOptions = {
  baseUrl?: string;
  token: () => string | undefined | Promise<string | undefined>;
  timeoutMs?: number;
};
export class HttpError extends DataError {
  constructor(
    public status: number,
    public detail: Schema["Error"],
  ) {
    super(detail.code, detail.message);
  }
}
/**
 * 抛出标准的 `INVALID_RESPONSE` 数据错误。
 */
export function invalid(): never {
  throw new DataError(
    "INVALID_RESPONSE",
    "接口响应格式无效，请检查 API 地址与接口版本",
  );
}
type Page<T> = { items: T[]; nextCursor: string | null };
/**
 * 自动跟随游标拉取分页列表直至 `nextCursor === null`，并检测重复游标防止死循环。
 *
 * @param read 拉取单页数据的回调
 * @returns 合并后的全部记录
 */
async function pages<T>(read: (cursor?: string) => Promise<Page<T>>) {
  const rows: T[] = [],
    seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await read(cursor);
    if (!Array.isArray(page?.items)) invalid();
    rows.push(...page.items);
    if (page.nextCursor === null) break;
    cursor = page.nextCursor;
    if (!cursor || typeof cursor !== "string" || seen.has(cursor)) invalid();
    seen.add(cursor);
  } while (cursor);
  return rows;
}
/**
 * 基于 `openapi-fetch` 创建带 Bearer 鉴权、超时控制与 502/503/504 单次重试的 API 端点封装。
 *
 * @param options 基址、鉴权 Token 与超时配置
 * @returns 顶层与场次维度 HTTP 方法集合
 */
export function createEndpoints({
  baseUrl = "/api/v1",
  token,
  timeoutMs = 15000,
}: HttpOptions) {
  const client = createClient<paths>({
    baseUrl: baseUrl.replace(/\/+$/, ""),
    async fetch(request) {
      const access = await token();
      if (!access?.trim())
        throw new DataError("UNAUTHORIZED", "未取得登录凭据，请登录后重试");
      request.headers.set("Authorization", "Bearer " + access);
      // Reuse the original request (including the idempotency key) across attempts.
      for (let attempt = 0; ; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetch(request.clone(), {
            signal: controller.signal,
            redirect: "error",
          });
          if (res.status === 204 && request.method === "DELETE") return res;
          const text = await res.text();
          if (!attempt && [502, 503, 504].includes(res.status)) continue;
          let value;
          try {
            value = JSON.parse(text);
          } catch {
            if (res.ok) invalid();
          }
          if (!res.ok)
            throw new HttpError(
              res.status,
              value?.code && value?.message
                ? value
                : {
                    code: "HTTP_" + res.status,
                    message: "接口请求失败 (" + res.status + ")",
                    requestId: "",
                  },
            );
          if (!value || typeof value !== "object" || Array.isArray(value))
            invalid();
          return new Response(text, {
            status: res.status,
            headers: { "Content-Type": "application/json" },
          });
        } catch (e) {
          if (e instanceof DataError) throw e;
          if (attempt)
            throw new DataError(
              controller.signal.aborted ? "TIMEOUT" : "NETWORK",
              "请求超时或网络异常，请刷新核对操作结果",
            );
        } finally {
          clearTimeout(timer);
        }
      }
    },
  });
  const key = () => ({ "Idempotency-Key": uid() });
  /**
   * 解包 `openapi-fetch` 响应中的 `data` 字段；缺失则抛出 `INVALID_RESPONSE`。
   *
   * @param request 发起的请求 Promise
   * @returns 响应体数据
   */
  async function read<T>(request: Promise<{ data?: T }>): Promise<T> {
    return (await request).data ?? invalid();
  }
  return {
    listPlans: () =>
      pages<Schema["PlanSummary"]>((cursor) =>
        read(
          client.GET("/plans", { params: { query: { cursor, limit: 100 } } }),
        ),
      ),
    getWorkspace: (planId: string) =>
      read(client.GET("/plans/{planId}", { params: { path: { planId } } })),
    saveWorkspace: (body: Schema["Workspace"]) =>
      read(
        client.PUT("/plans/{planId}", {
          params: { path: { planId: body.plan.id }, header: key() },
          body,
        }),
      ),
    listShows: (planId: string) =>
      pages<Schema["ShowSummary"]>((cursor) =>
        read(
          client.GET("/plans/{planId}/shows", {
            params: { path: { planId }, query: { cursor, limit: 100 } },
          }),
        ),
      ),
    show(showId: string) {
      const path = { showId };
      return {
        getCatalog: () =>
          read(client.GET("/shows/{showId}/catalog", { params: { path } })),
        getInventory: () =>
          read(client.GET("/shows/{showId}/inventory", { params: { path } })),
        getControl: () =>
          read(client.GET("/shows/{showId}/control", { params: { path } })),
        changeHolds: (body: Schema["HoldChange"]) =>
          read(
            client.POST("/shows/{showId}/holds", {
              params: { path, header: key() },
              body,
            }),
          ),
        createLock: (body: Schema["CreateLock"]) =>
          read(
            client.POST("/shows/{showId}/locks", {
              params: { path, header: key() },
              body,
            }),
          ),
        getLock: (lockId: string) =>
          read(
            client.GET("/shows/{showId}/locks/{lockId}", {
              params: { path: { showId, lockId } },
            }),
          ),
        async releaseLock(lockId: string) {
          await client.DELETE("/shows/{showId}/locks/{lockId}", {
            params: { path: { showId, lockId }, header: key() },
          });
        },
        listOrders: (scope: "MINE" | "ALL") =>
          pages<Schema["Order"]>((cursor) =>
            read(
              client.GET("/shows/{showId}/orders", {
                params: { path, query: { scope, cursor, limit: 100 } },
              }),
            ),
          ),
        createOrder: (body: Schema["CreateOrder"]) =>
          read(
            client.POST("/shows/{showId}/orders", {
              params: { path, header: key() },
              body,
            }),
          ),
        getOrder: (orderId: string) =>
          read(
            client.GET("/shows/{showId}/orders/{orderId}", {
              params: { path: { showId, orderId } },
            }),
          ),
        moveSeat: (orderId: string, body: Schema["Move"]) =>
          read(
            client.POST("/shows/{showId}/orders/{orderId}/moves", {
              params: { path: { showId, orderId }, header: key() },
              body,
            }),
          ),
      };
    },
  };
}
export type ShowEndpoints = ReturnType<
  ReturnType<typeof createEndpoints>["show"]
>;
