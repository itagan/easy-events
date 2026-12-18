import type { Context } from "hono";
import { ApiError } from "./errors";

export interface SessionUser {
  id: string;
  role: "admin" | "buyer";
}

// Development-only static tokens for local PC/H5 integration testing.
// Replace with JWT/session verification before production deployment.
const DEV_TOKENS: Record<string, SessionUser> = {
  "dev-pc": { id: "operator-1", role: "admin" },
  "dev-buyer-1": { id: "buyer-1", role: "buyer" },
  "dev-buyer-2": { id: "buyer-2", role: "buyer" },
};

export function requireAuth(c: Context): SessionUser {
  const header = c.req.header("Authorization") || "";
  if (!header.startsWith("Bearer ")) {
    throw new ApiError(401, "UNAUTHENTICATED", "缺少有效的 Bearer 身份令牌");
  }
  const token = header.slice(7).trim();
  const devUser = DEV_TOKENS[token];
  if (devUser) return devUser;
  if (process.env.ALLOW_ANY_DEV_TOKEN === "1" && token.length >= 3) {
    return { id: token, role: "buyer" };
  }
  throw new ApiError(401, "UNAUTHENTICATED", "身份令牌无效");
}

export function requireAdmin(c: Context): SessionUser {
  const user = requireAuth(c);
  if (user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "需要运营管理权限");
  }
  return user;
}
