import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { ApiError, jsonError } from "./errors";
import { plansRoute } from "./routes/plans";
import { showsRoute } from "./routes/shows";
import { tradeRoute } from "./routes/trade";
import { controlRoute } from "./routes/control";
import { eventsRoute } from "./routes/events";

/**
 * 创建并装配 EasyEvents 后端 Hono 应用实例（含 CORS、错误处理与全部路由模块）。
 *
 * @returns Hono 应用实例
 */
export function createApp() {
  const app = new Hono();

  app.use(
    "*",
    cors({
      origin: process.env.CORS_ORIGIN || "*",
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    }),
  );

  app.get("/health", (c) => c.json({ ok: true, service: "@ep/server" }));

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
    console.error(err);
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
  const app = createApp();
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(`EasyEvents API server listening on http://127.0.0.1:${info.port}/api/v1`);
  });
}
