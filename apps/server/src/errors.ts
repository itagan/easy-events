import crypto from "node:crypto";
import type { Context } from "hono";

/**
 * 统一的业务 HTTP API 异常类。
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra?: {
      placeIds?: string[];
      currentRevision?: number;
      retryable?: boolean;
      sdkErrorCode?: string;
      context?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/**
 * 从请求上下文中读取 `X-Request-Id` 中间件注入的请求追踪 ID（缺失时自动生成）。
 */
function resolveRequestId(c: Context): string {
  const existing = c.get("requestId" as never) as unknown;
  if (typeof existing === "string" && existing.length > 0) return existing;
  const header = c.req.header("X-Request-Id")?.trim();
  return header || crypto.randomUUID();
}

/**
 * 将 `ApiError` 序列化为符合 OpenAPI 契约的标准 JSON 错误响应（复用请求级 `requestId`）。
 *
 * @param c Hono 请求上下文
 * @param err 业务 API 错误实例
 * @returns HTTP JSON 错误响应
 */
export function jsonError(c: Context, err: ApiError) {
  const requestId = resolveRequestId(c);
  c.header("X-Request-Id", requestId);
  return c.json(
    {
      code: err.code,
      message: err.message,
      requestId,
      ...(err.extra ?? {}),
    },
    err.status as 400 | 401 | 403 | 404 | 409 | 410 | 413 | 422 | 429 | 500 | 503,
  );
}
