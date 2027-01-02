import crypto from "node:crypto";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { closePool, pingDatabase } from "./db";
import { ApiError, jsonError } from "./errors";
import { closeAllSubscribers, getTotalSubscriberCount } from "./events";
import { createRateLimitMiddleware } from "./middleware/rate-limit";
import { plansRoute } from "./routes/plans";
import { showsRoute } from "./routes/shows";
import { tradeRoute } from "./routes/trade";
import { controlRoute } from "./routes/control";
import { eventsRoute } from "./routes/events";
import {
  DEFAULT_LOCK_SWEEP_INTERVAL_MS,
  startExpiredLockSweeper,
} from "./services/lock-sweeper";

/** 默认单次请求体最大字节数（16 MiB，兼容大型场馆座位图 JSON 保存） */
const DEFAULT_MAX_BODY_BYTES = 16 * 1024 * 1024;
/** 服务进程启动时间戳 */
const STARTED_AT_MS = Date.now();

/**
 * 读取配置的请求体大小上限（字节）。
 */
function resolveMaxBodyBytes(): number {
  const raw = Number(process.env.MAX_BODY_BYTES);
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_MAX_BODY_BYTES;
}

/**
 * 读取后台过期锁巡检间隔（毫秒）；设置为 `0` 时禁用后台巡检。
 */
function resolveSweepIntervalMs(): number {
  const raw = process.env.LOCK_SWEEP_INTERVAL_MS;
  if (raw === undefined || raw.trim() === "") return DEFAULT_LOCK_SWEEP_INTERVAL_MS;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_LOCK_SWEEP_INTERVAL_MS;
}

/**
 * 创建并装配 EasyEvents 后端 Hono 应用实例（含 `X-Request-Id`、脱敏结构化日志、CORS、
 * 请求体限额、分层限流、健康探针、错误处理与全部路由模块）。
 *
 * @param options 可选运行时配置
 * @returns Hono 应用实例
 */
export function createApp(options?: { accessLog?: boolean }) {
  const app = new Hono<{ Variables: { requestId: string } }>();
  const enableAccessLog = options?.accessLog ?? process.env.ACCESS_LOG === "1";

  app.use("*", async (c, next) => {
    const startMs = Date.now();
    const raw = c.req.header("X-Request-Id")?.trim();
    const requestId =
      raw && raw.length <= 128 && /^[A-Za-z0-9._-]+$/.test(raw)
        ? raw
        : crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);
    await next();
    if (enableAccessLog) {
      /** 仅记录无查询参数的 path，绝不输出 Authorization 头或 SSE ?token= 参数 */
      console.log(
        JSON.stringify({
          level: "info",
          event: "http_request",
          requestId,
          method: c.req.method,
          path: c.req.path,
          status: c.res.status,
          durationMs: Date.now() - startMs,
        }),
      );
    }
  });

  app.use(
    "*",
    cors({
      origin: process.env.CORS_ORIGIN || "*",
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key", "X-Request-Id"],
      exposeHeaders: [
        "X-Request-Id",
        "Retry-After",
        "X-RateLimit-Limit",
        "X-RateLimit-Remaining",
        "X-RateLimit-Reset",
      ],
    }),
  );

  app.use("/api/*", createRateLimitMiddleware());

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: resolveMaxBodyBytes(),
      onError(c) {
        return jsonError(
          c,
          new ApiError(413, "PAYLOAD_TOO_LARGE", "请求体过大，请精简数据后重试"),
        );
      },
    }),
  );

  app.get("/health", (c) =>
    c.json({
      ok: true,
      service: "@ep/server",
      uptimeSec: Math.floor((Date.now() - STARTED_AT_MS) / 1000),
      sseSubscribers: getTotalSubscriberCount(),
    }),
  );

  app.get("/healthz", async (c) => {
    const requireDb = c.req.query("requireDb") === "1";
    const sseSubscribers = getTotalSubscriberCount();
    if (!process.env.DATABASE_URL) {
      return c.json(
        {
          ok: !requireDb,
          service: "@ep/server",
          db: "unconfigured",
          sseSubscribers,
        },
        requireDb ? 503 : 200,
      );
    }
    try {
      await pingDatabase();
      return c.json({
        ok: true,
        service: "@ep/server",
        db: "ok",
        sseSubscribers,
      });
    } catch {
      return c.json(
        {
          ok: false,
          service: "@ep/server",
          db: "error",
          sseSubscribers,
        },
        503,
      );
    }
  });

  const api = new Hono();
  api.route("/plans", plansRoute);
  api.route("/", showsRoute);
  api.route("/", tradeRoute);
  api.route("/", controlRoute);
  api.route("/", eventsRoute);

  app.route("/api/v1", api);

  app.onError((err, c) => {
    if (err instanceof ApiError) {
      return jsonError(c, err);
    }
    console.error(`[${c.get("requestId") || "no-req-id"}]`, err);
    return jsonError(
      c,
      new ApiError(500, "INTERNAL_ERROR", "服务端内部错误，请稍后重试", {
        retryable: true,
      }),
    );
  });

  app.notFound((c) =>
    jsonError(c, new ApiError(404, "NOT_FOUND", "接口不存在")),
  );

  return app;
}

const isMain = process.argv[1]?.endsWith("src/index.ts") || process.argv[1]?.endsWith("index.js");
if (isMain) {
  const port = Number(process.env.PORT || 3001);
  const app = createApp({ accessLog: process.env.ACCESS_LOG !== "0" });
  const server = serve({ fetch: app.fetch, port }, (info) => {
    console.log(`EasyEvents API server listening on http://127.0.0.1:${info.port}/api/v1`);
  });

  const stopSweeper = process.env.DATABASE_URL
    ? startExpiredLockSweeper({
        intervalMs: resolveSweepIntervalMs(),
        onError(err) {
          console.error("Background expired-lock sweep failed:", err);
        },
      })
    : () => {};

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down gracefully...`);
    stopSweeper();
    closeAllSubscribers();
    server.close(async () => {
      try {
        await closePool();
      } catch (err) {
        console.error("Failed to close MySQL pool cleanly:", err);
      }
      process.exit(0);
    });
    setTimeout(() => {
      console.error("Graceful shutdown timed out, forcing exit");
      process.exit(1);
    }, 10_000).unref();
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}
