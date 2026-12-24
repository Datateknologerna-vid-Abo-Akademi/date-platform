import { buildEventsIcs } from "@/features/events/feed";
import {
  eventPasscodeCookieName,
  getPublishedEventBySlug,
  listPublishedEventsForFeed,
} from "@/features/events/service";
import { getCurrentActor } from "@/platform/auth/session";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { readCookieValue } from "@/platform/security/cookies";
import { verifyAccessGrantToken } from "@/platform/security/grants";

function eventsDisabledResponse(env: PlatformEnv): Response | null {
  if (!getAssociationConfig(env).features.events) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return null;
}

export async function handleEventsListRequest(
  _request: Request,
  env: PlatformEnv,
): Promise<Response> {
  const disabled = eventsDisabledResponse(env);
  if (disabled) return disabled;

  const items = await listPublishedEventsForFeed(env);
  return Response.json({ events: items });
}

export async function handleEventsIcsFeedRequest(
  _request: Request,
  env: PlatformEnv,
): Promise<Response> {
  const disabled = eventsDisabledResponse(env);
  if (disabled) return disabled;

  const association = getAssociationConfig(env);
  const items = await listPublishedEventsForFeed(env);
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
  return new Response(ics, {
    status: 200,
    headers: { "Content-Type": "text/calendar; charset=utf-8" },
  });
}

export async function handleEventDetailRequest(
  request: Request,
  env: PlatformEnv,
  slug: string,
): Promise<Response> {
  const disabled = eventsDisabledResponse(env);
  if (disabled) return disabled;

  const cookieToken = readCookieValue(request.headers.get("cookie"), eventPasscodeCookieName(slug));
  const [sessionPasscodeHash, current] = await Promise.all([
    verifyAccessGrantToken(env, cookieToken, {
      scope: "event_passcode",
      resource: slug,
    }),
    getCurrentActor(env, request.headers).catch(() => null),
  ]);
  const isAuthenticated = Boolean(current);

  const detail = await getPublishedEventBySlug(env, slug, {
    sessionPasscodeHash,
    isMember: current?.actor.hasActiveSubscription ?? false,
    isLoggedIn: isAuthenticated,
    isAuthenticated,
    actorGroups: current?.actor.staffGroups ?? [],
  });
  if (!detail) {
    return Response.json({ error: "Event not found" }, { status: 404 });
  }
  if (detail.status === "requires_auth") {
    return Response.json(
      { error: "Authentication required", requiresAuth: true, slug: detail.slug },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (detail.status === "passcode_required") {
    return Response.json(
      { error: "Passcode required", requiresPasscode: true, event: detail.event },
      { status: 403, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (isAuthenticated || detail.event.requiresPasscode || detail.event.signUpMembersOnly) {
    return Response.json(detail, {
      status: 200,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  return Response.json(detail);
}
