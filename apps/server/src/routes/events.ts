import { Hono } from "hono";
import { subscribeInventory, type InventoryPatchEvent } from "../events";

export const eventsRoute = new Hono();

const HEARTBEAT_MS = 25_000;

/**
 * SSE 实时库存变更推送端点。
 * 客户端断连或收到 stockVersion 跳号时，应回退/补充 GET /shows/:showId/inventory 对齐全量快照。
 */
eventsRoute.get("/shows/:showId/events", (c) => {
  const showId = c.req.param("showId");
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
          cleanup();
        }
      };

      send(`event: connected\ndata: ${JSON.stringify({ showId, at: new Date().toISOString() })}\n\n`);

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
        off();
        try {
          controller.close();
        } catch {
          // Stream already closed
        }
      };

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
