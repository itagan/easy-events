import { Hono } from "hono";
import { requireAuthAllowQuery } from "../auth";
import { ApiError } from "../errors";
import {
  canAcceptSubscriber,
  registerSseCloser,
  subscribeInventory,
  type InventoryPatchEvent,
} from "../events";

export const eventsRoute = new Hono();

const HEARTBEAT_MS = 25_000;

/**
 * SSE 实时库存变更推送端点。
 * - 鉴权：支持 `Authorization: Bearer <token>` 或浏览器 `EventSource` 使用的 `?token=<token>`；
 * - 限流：超出单场次或全局连接数上限时返回 `503 SERVICE_BUSY`；
 * - 客户端断连或收到 `stockVersion` 跳号时，应回退/补充 `GET /shows/:showId/inventory` 对齐全量快照。
 */
eventsRoute.get("/shows/:showId/events", (c) => {
  requireAuthAllowQuery(c);
  const showId = c.req.param("showId");
  if (!canAcceptSubscriber(showId)) {
    throw new ApiError(503, "SERVICE_BUSY", "实时推送连接已满，请稍后自动降级为轮询", {
      retryable: true,
    });
  }

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unregisterCloser = () => {};
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          cleanup();
        }
      };

      const off = subscribeInventory(showId, (event: InventoryPatchEvent) => {
        send(`event: inventory\ndata: ${JSON.stringify(event)}\n\n`);
      });

      const heartbeat = setInterval(() => {
        send(`: ping ${Date.now()}\n\n`);
      }, HEARTBEAT_MS);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unregisterCloser();
        off();
        try {
          controller.close();
        } catch {
          /** 流已由客户端或运行时提前关闭 */
        }
      };

      unregisterCloser = registerSseCloser(cleanup);
      send(`event: connected\ndata: ${JSON.stringify({ showId, at: new Date().toISOString() })}\n\n`);
      c.req.raw.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
});
