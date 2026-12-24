import { apiApp } from "@/api/app";
import { resolveEventLiveSocketAccess } from "@/features/events/service";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";

export { EventRegistrationRoom } from "@/features/events/room.do";

/**
 * Lightweight Worker entrypoint for `@cloudflare/vitest-plugin` runtime tests
 * exercising real D1, Durable Objects, Queues, and HTTP APIs without Vite SSR virtual entries.
 */
export default {
  async fetch(request: Request, env: PlatformEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api")) {
      return apiApp.fetch(request, env, ctx);
    }
    if (url.pathname.startsWith("/ws/events/")) {
      const key = decodeURIComponent(url.pathname.replace("/ws/events/", ""));
      const access = await resolveEventLiveSocketAccess(env, key, request.headers.get("cookie"));
      if (!access.allowed) {
        return new Response("Forbidden", { status: 403 });
      }
      const taggedUrl = new URL(request.url);
      taggedUrl.searchParams.set("eventSlug", access.eventSlug);
      const wsHeaders = new Headers(request.headers);
      wsHeaders.set("x-ws-event-id", access.eventId);
      wsHeaders.set("x-ws-storage-event-id", access.storageEventId);
      if (access.eventId !== access.storageEventId) wsHeaders.set("x-ws-is-child", "1");
      if (access.requiresAuth) wsHeaders.set("x-ws-requires-auth", "1");
      if (access.userId) wsHeaders.set("x-ws-actor-id", access.userId);
      if (access.sessionId) wsHeaders.set("x-ws-session-id", access.sessionId);
      if (access.passcodeHash) wsHeaders.set("x-ws-passcode-hash", access.passcodeHash);
      return env.EVENT_ROOM.getByName(access.storageEventId).fetch(
        new Request(taggedUrl.toString(), { method: request.method, headers: wsHeaders }),
      );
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
