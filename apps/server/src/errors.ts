import crypto from "node:crypto";
import type { Context } from "hono";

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
 * 将 `ApiError` 序列化为符合 OpenAPI 契约的标准 JSON 错误响应（含 `requestId`）。
 *
 * @param c Hono 请求上下文
 * @param err 业务 API 错误实例
 * @returns HTTP JSON 错误响应
 */
export function jsonError(c: Context, err: ApiError) {
  return c.json(
    {
      code: err.code,
      message: err.message,
      requestId: crypto.randomUUID(),
      ...(err.extra ?? {}),
    },
    err.status as 400 | 401 | 403 | 404 | 409 | 410 | 422 | 500,
  );
}
