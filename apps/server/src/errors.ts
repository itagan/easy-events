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
