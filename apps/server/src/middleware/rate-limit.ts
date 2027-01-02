import crypto from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { ApiError, jsonError } from "../errors";

/** 限流窗口默认时长（毫秒） */
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
/** 限流桶最大键数（防恶意伪造 Key 导致内存泄漏） */
const MAX_RATE_LIMIT_KEYS = 20_000;

/** 接口限流分层类别 */
export type RateLimitTier = "read" | "write" | "sse";

/** 单次限流判定结果 */
export interface RateLimitCheckResult {
  allowed: boolean;
  tier: RateLimitTier;
  limit: number;
  remaining: number;
  resetAtMs: number;
  retryAfterSec: number;
}

interface BucketEntry {
  count: number;
  resetAtMs: number;
}

const buckets = new Map<string, BucketEntry>();

/**
 * 解析正整数环境变量，缺失或非法时回退默认值。
 */
function readPositiveInt(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isInteger(raw) && raw > 0 ? raw : fallback;
}

/**
 * 按分层读取当前窗口最大请求数配置。
 */
export function resolveTierLimit(tier: RateLimitTier): number {
  if (tier === "sse") return readPositiveInt("RATE_LIMIT_SSE_MAX", 30);
  if (tier === "write") return readPositiveInt("RATE_LIMIT_WRITE_MAX", 120);
  return readPositiveInt("RATE_LIMIT_READ_MAX", 600);
}

/**
 * 根据请求方法与路径归类限流分层。
 */
export function classifyRateLimitTier(method: string, path: string): RateLimitTier {
  if (method === "GET" && /^\/api\/v1\/shows\/[^/]+\/events\/?$/.test(path)) {
    return "sse";
  }
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return "read";
  }
  return "write";
}

/**
 * 提取脱敏限流身份标识（优先对令牌做短 SHA-256 摘要，其次取 `X-Forwarded-For` 首个 IP）。
 */
function resolveRateLimitSubject(c: Context): string {
  const authHeader = c.req.header("Authorization") || "";
  const queryToken = c.req.query("token") || "";
  const rawToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : queryToken.trim();
  if (rawToken) {
    const hash = crypto.createHash("sha256").update(rawToken).digest("hex").slice(0, 16);
    return `tok:${hash}`;
  }
  const xff = c.req.header("X-Forwarded-For") || "";
  const firstIp = xff.split(",")[0]?.trim();
  if (firstIp) return `ip:${firstIp}`;
  return "anonymous";
}

/**
 * 清理已过期窗口桶并在超出上限时按插入顺序淘汰最旧键。
 */
function pruneBuckets(nowMs: number): void {
  if (buckets.size < MAX_RATE_LIMIT_KEYS) return;
  for (const [key, entry] of buckets) {
    if (entry.resetAtMs <= nowMs) {
      buckets.delete(key);
    }
  }
  while (buckets.size >= MAX_RATE_LIMIT_KEYS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

/**
 * 执行一次固定窗口限流计数判定（纯内存操作，便于单测直接调用）。
 *
 * @param key 完整限流桶键
 * @param tier 分层类别
 * @param limit 当前窗口上限
 * @param windowMs 窗口毫秒数
 * @param nowMs 当前时间戳（毫秒）
 * @returns 限流判定结果与响应头建议值
 */
export function checkRateLimit(
  key: string,
  tier: RateLimitTier,
  limit = resolveTierLimit(tier),
  windowMs = readPositiveInt("RATE_LIMIT_WINDOW_MS", DEFAULT_RATE_LIMIT_WINDOW_MS),
  nowMs = Date.now(),
): RateLimitCheckResult {
  let entry = buckets.get(key);
  if (!entry || entry.resetAtMs <= nowMs) {
    if (!entry) pruneBuckets(nowMs);
    entry = { count: 0, resetAtMs: nowMs + windowMs };
    buckets.set(key, entry);
  }

  if (entry.count >= limit) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAtMs - nowMs) / 1000));
    return {
      allowed: false,
      tier,
      limit,
      remaining: 0,
      resetAtMs: entry.resetAtMs,
      retryAfterSec,
    };
  }

  entry.count += 1;
  return {
    allowed: true,
    tier,
    limit,
    remaining: Math.max(0, limit - entry.count),
    resetAtMs: entry.resetAtMs,
    retryAfterSec: 0,
  };
}

/**
 * 清空全部限流桶（仅供自动化测试隔离使用）。
 */
export function resetRateLimiter(): void {
  buckets.clear();
}

/**
 * 创建 Hono API 分层限流中间件。
 * 设置 `RATE_LIMIT_DISABLED=1` 时直接放行。
 */
export function createRateLimitMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    if (process.env.RATE_LIMIT_DISABLED === "1" || c.req.method === "OPTIONS") {
      await next();
      return;
    }
    const tier = classifyRateLimitTier(c.req.method, c.req.path);
    const subject = resolveRateLimitSubject(c);
    const result = checkRateLimit(`${tier}:${subject}`, tier);

    c.header("X-RateLimit-Limit", String(result.limit));
    c.header("X-RateLimit-Remaining", String(result.remaining));
    c.header("X-RateLimit-Reset", String(Math.ceil(result.resetAtMs / 1000)));

    if (!result.allowed) {
      c.header("Retry-After", String(result.retryAfterSec));
      return jsonError(
        c,
        new ApiError(429, "RATE_LIMITED", "请求过于频繁，请稍后重试", {
          retryable: true,
        }),
      );
    }

    await next();
  };
}
