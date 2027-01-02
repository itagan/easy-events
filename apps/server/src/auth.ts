import crypto from "node:crypto";
import type { Context } from "hono";
import { ApiError } from "./errors";

/** 会话用户角色与身份标识 */
export interface SessionUser {
  id: string;
  role: "admin" | "buyer";
}

interface ConfiguredTokenEntry {
  digest: Buffer;
  user: SessionUser;
}

/**
 * 计算令牌字符串的 SHA-256 摘要字节（定长 32 字节，供 `timingSafeEqual` 使用）。
 */
function tokenDigest(token: string): Buffer {
  return crypto.createHash("sha256").update(token, "utf8").digest();
}

// Development-only static tokens for local PC/H5 integration testing.
// Automatically disabled when NODE_ENV=production and EP_API_TOKENS is configured
// (unless ALLOW_DEV_TOKENS=1 is explicitly set).
const DEV_TOKENS: Record<string, SessionUser> = {
  "dev-pc": { id: "operator-1", role: "admin" },
  "dev-buyer-1": { id: "buyer-1", role: "buyer" },
  "dev-buyer-2": { id: "buyer-2", role: "buyer" },
};

/**
 * 解析 `EP_API_TOKENS` 环境变量配置。
 * 支持两种格式：
 * 1. JSON 数组：`[{"token":"...","id":"ops-1","role":"admin"}]`
 * 2. 逗号分隔：`token1:userId1:admin,token2:userId2:buyer`
 */
function parseConfiguredTokens(raw: string | undefined): ConfiguredTokenEntry[] {
  const text = raw?.trim();
  if (!text) return [];
  const entries: ConfiguredTokenEntry[] = [];

  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          const tok = typeof rec.token === "string" ? rec.token.trim() : "";
          const id = typeof rec.id === "string" ? rec.id.trim() : "";
          const role = rec.role === "admin" || rec.role === "buyer" ? rec.role : null;
          if (tok && id && role) {
            entries.push({ digest: tokenDigest(tok), user: { id, role } });
          }
        }
      }
    } catch {
      return [];
    }
    return entries;
  }

  for (const part of text.split(",")) {
    const seg = part.trim();
    if (!seg) continue;
    const [tok, id, role] = seg.split(":").map((s) => s.trim());
    if (tok && id && (role === "admin" || role === "buyer")) {
      entries.push({ digest: tokenDigest(tok), user: { id, role } });
    }
  }
  return entries;
}

/**
 * 判断当前运行时是否允许回退静态开发令牌。
 */
function areDevTokensEnabled(hasConfiguredTokens: boolean): boolean {
  if (process.env.ALLOW_DEV_TOKENS === "1") return true;
  if (process.env.NODE_ENV === "production" && hasConfiguredTokens) return false;
  return true;
}

/**
 * 校验并解析纯令牌字符串为会话用户对象（使用 SHA-256 + `timingSafeEqual` 常量时间比对）；
 * 无效时抛出 `401 UNAUTHENTICATED`。
 *
 * @param token 原始令牌字符串
 * @returns 当前会话用户信息
 */
export function resolveToken(token: string): SessionUser {
  const cleaned = token.trim();
  if (!cleaned) {
    throw new ApiError(401, "UNAUTHENTICATED", "缺少有效的 Bearer 身份令牌");
  }
  const candidate = tokenDigest(cleaned);
  const configured = parseConfiguredTokens(process.env.EP_API_TOKENS);

  let matched: SessionUser | null = null;
  for (const entry of configured) {
    if (crypto.timingSafeEqual(candidate, entry.digest)) {
      matched = entry.user;
    }
  }
  if (matched) return matched;

  if (areDevTokensEnabled(configured.length > 0)) {
    for (const [devTok, user] of Object.entries(DEV_TOKENS)) {
      if (crypto.timingSafeEqual(candidate, tokenDigest(devTok))) {
        matched = user;
      }
    }
    if (matched) return matched;
    if (process.env.ALLOW_ANY_DEV_TOKEN === "1" && cleaned.length >= 3) {
      return { id: cleaned, role: "buyer" };
    }
  }

  throw new ApiError(401, "UNAUTHENTICATED", "身份令牌无效");
}

/**
 * 从请求 `Authorization: Bearer ...` 头解析并校验当前登录用户；失败抛出 401。
 *
 * @param c Hono 请求上下文
 * @returns 当前会话用户信息
 */
export function requireAuth(c: Context): SessionUser {
  const header = c.req.header("Authorization") || "";
  if (!header.startsWith("Bearer ")) {
    throw new ApiError(401, "UNAUTHENTICATED", "缺少有效的 Bearer 身份令牌");
  }
  return resolveToken(header.slice(7));
}

/**
 * 鉴权解析（优先 `Authorization: Bearer`，回退查询参数 `?token=`），
 * 专用于浏览器原生 `EventSource` 无法自定义请求头的 SSE 订阅端点。
 *
 * @param c Hono 请求上下文
 * @returns 当前会话用户信息
 */
export function requireAuthAllowQuery(c: Context): SessionUser {
  const header = c.req.header("Authorization") || "";
  if (header.startsWith("Bearer ")) {
    return resolveToken(header.slice(7));
  }
  const queryToken = c.req.query("token") || "";
  if (!queryToken.trim()) {
    throw new ApiError(401, "UNAUTHENTICATED", "缺少有效的身份令牌");
  }
  return resolveToken(queryToken);
}

/**
 * 校验当前请求具备管理员/场馆运营权限；否则抛出 401 或 403。
 *
 * @param c Hono 请求上下文
 * @returns 当前管理员用户信息
 */
export function requireAdmin(c: Context): SessionUser {
  const user = requireAuth(c);
  if (user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "需要运营管理权限");
  }
  return user;
}
