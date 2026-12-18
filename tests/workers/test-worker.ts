import { apiApp } from "@/api/app";
import { canAccessEventLiveSocket } from "@/features/events/service";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";

export { EventRegistrationRoom } from "@/features/events/room.do";

/**
 * Lightweight Worker entrypoint for `@cloudflare/vitest-plugin` runtime tests
 * exercising real D1, Durable Objects, Queues, and Hono without Vite SSR virtual entries.
 */
export default {
  async fetch(request: Request, env: PlatformEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api")) {
      return apiApp.fetch(request, env, ctx);
    }
    if (url.pathname.startsWith("/ws/events/")) {
      const key = decodeURIComponent(url.pathname.replace("/ws/events/", ""));
      const allowed = await canAccessEventLiveSocket(env, key, request.headers.get("cookie"));
      if (!allowed) {
        return new Response("Forbidden", { status: 403 });
      }
      return env.EVENT_ROOM.getByName(key).fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
  async queue(
    batch: MessageBatch<unknown>,
    env: PlatformEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    await handleQueueBatch(batch, env, ctx);
  },
  async scheduled(
    controller: ScheduledController,
    env: PlatformEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    await handleScheduledEvent(controller, env, ctx);
  },
};
