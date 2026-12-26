import { Hono } from "hono";
import { buildEventsIcs } from "@/features/events/feed";
import {
  eventPasscodeCookieName,
  getPublishedEventBySlug,
  listPublishedEventsForFeed,
} from "@/features/events/service";
import { resolveEventPublicCachePolicy } from "@/features/events/validation";
import { getCurrentActor } from "@/platform/auth/session";
import { buildEdgeCacheControl } from "@/platform/cache";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { readCookieValue } from "@/platform/security/cookies";
import { verifyAccessGrantToken } from "@/platform/security/grants";

export const eventsApiRoutes = new Hono<{ Bindings: PlatformEnv }>()
  .use("*", async (c, next) => {
    if (!getAssociationConfig(c.env).features.events) {
      return c.json({ error: "Not found" }, 404);
    }
    await next();
  })
  .get("/", async (c) => {
    const items = await listPublishedEventsForFeed(c.env);
    return c.json({ events: items });
  })
  .get("/feed.ics", async (c) => {
    const association = getAssociationConfig(c.env);
    const items = await listPublishedEventsForFeed(c.env);
    const ics = buildEventsIcs({
      siteUrl: association.siteUrl,
      associationName: association.name,
      events: items.map((event) => ({
        id: event.id,
        slug: event.slug,
        title: event.titleSv,
        content: event.contentSv,
        startsAt: event.eventDateStart,
        endsAt: event.eventDateEnd,
        createdAt: event.createdAt,
        updatedAt: event.updatedAt,
      })),
    });
    c.header("Content-Type", "text/calendar; charset=utf-8");
    return c.body(ics);
  })
  .get("/:slug", async (c) => {
    const slug = c.req.param("slug");
    const cookieToken = readCookieValue(
      c.req.header("cookie") ?? null,
      eventPasscodeCookieName(slug),
    );
    const [sessionPasscodeHash, current] = await Promise.all([
      verifyAccessGrantToken(c.env, cookieToken, {
        scope: "event_passcode",
        resource: slug,
      }),
      getCurrentActor(c.env, c.req.raw.headers).catch(() => null),
    ]);
    const isAuthenticated = Boolean(current);

    const detail = await getPublishedEventBySlug(c.env, slug, {
      sessionPasscodeHash,
      isMember: current?.actor.hasActiveSubscription ?? false,
      isLoggedIn: isAuthenticated,
      isAuthenticated,
      actorGroups: current?.actor.staffGroups ?? [],
    });
    if (!detail) {
      return c.json({ error: "Event not found" }, 404);
    }
    if (detail.status === "requires_auth") {
      return c.json(
        { error: "Authentication required", requiresAuth: true, slug: detail.slug },
        { status: 401, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (detail.status === "passcode_required") {
      return c.json(
        { error: "Passcode required", requiresPasscode: true, event: detail.event },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    if (isAuthenticated || detail.event.requiresPasscode || detail.event.signUpMembersOnly) {
      c.header("Cache-Control", "private, no-store");
    } else {
      const cachePolicy = resolveEventPublicCachePolicy(
        detail.event,
        detail.registrationState.nowMs,
      );
      if (!cachePolicy) {
        c.header("Cache-Control", "private, no-store");
      } else {
        c.header("Cloudflare-CDN-Cache-Control", buildEdgeCacheControl(cachePolicy));
      }
    }
    return c.json(detail);
  });
