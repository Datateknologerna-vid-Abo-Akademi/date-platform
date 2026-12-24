import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminAnyHandler, adminHandler } from "@/platform/auth/admin-server-fn";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { getCurrentActor, UnauthorizedError } from "@/platform/auth/session";
import { AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { hasPermission } from "@/platform/permissions";
import {
  addCtfFlag,
  CtfDuplicateSlugError,
  createCtfEvent,
  deleteCtfEvent,
  deleteCtfFlag,
  deleteCtfPostMortem,
  getCtfEventAdmin,
  getPublishedCtfBySlug,
  getPublishedCtfFlag,
  getVisiblePostMortem,
  listCtfEventsAdminPage,
  listCtfGuessesAdminPage,
  listPublishedCtfEvents,
  listVisiblePostMortems,
  submitCtfFlagGuess,
  updateCtfEvent,
  updateCtfFlag,
  upsertCtfPostMortem,
} from "./service";
import {
  AddCtfFlagInputSchema,
  CreateCtfEventInputSchema,
  UpdateCtfEventInputSchema,
  UpdateCtfFlagInputSchema,
  UpsertCtfPostMortemInputSchema,
} from "./validation";

async function requireActor() {
  const env = getEnv();
  const current = await getCurrentActor(env, getRequestHeaders());
  if (!current) {
    throw new UnauthorizedError();
  }
  return { env, actor: current.actor };
}

export const listCtfEventsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "ctf");
  const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
  if (!current) {
    return { authenticated: false as const, events: [] };
  }
  return { authenticated: true as const, events: await listPublishedCtfEvents(env) };
});

export const getCtfFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "ctf");
    const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
    if (!current) {
      return { status: "login_required" as const };
    }
    const detail = await getPublishedCtfBySlug(env, slug);
    if (!detail) {
      return { status: "not_found" as const };
    }
    return { status: "ok" as const, ...detail };
  });

export const getCtfFlagFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z.object({ ctfSlug: z.string().min(1), flagSlug: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "ctf");
    const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
    if (!current) {
      return { status: "login_required" as const };
    }
    const detail = await getPublishedCtfFlag(env, data.ctfSlug, data.flagSlug);
    if (!detail) {
      return { status: "not_found" as const };
    }
    return { status: "ok" as const, ...detail };
  });

export const submitFlagGuessFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        ctfSlug: z.string().min(1).max(100),
        flagSlug: z.string().min(1).max(100),
        guess: z.string().trim().min(1).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { env, actor } = await requireActor();
    if (!getAssociationConfig(env).features.ctf) {
      return { ok: false as const, code: "ctf_disabled" as const };
    }
    const rateLimit = await consumeD1RateLimit(env, {
      key: `ctf-guess:${actor.id}:${data.ctfSlug}`,
      limit: 20,
      windowSeconds: 300,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    return submitCtfFlagGuess(env, {
      ctfSlug: data.ctfSlug,
      flagSlug: data.flagSlug,
      userId: actor.id,
      guess: data.guess,
    });
  });

export const listPostMortemsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "ctf");
  const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
  if (!current) {
    return { status: "login_required" as const, postMortems: [] };
  }
  return { status: "ok" as const, postMortems: await listVisiblePostMortems(env) };
});

export const getPostMortemFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "ctf");
    const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
    if (!current) {
      return { status: "login_required" as const };
    }
    const detail = await getVisiblePostMortem(env, slug, true);
    if (!detail) {
      return { status: "not_found" as const };
    }
    return { status: "ok" as const, ...detail };
  });

const CtfAdminListSchema = AdminListPageSchema.extend({
  status: z.enum(["all", "published", "scheduled", "draft"]).optional(),
});

export const listCtfEventsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => CtfAdminListSchema.parse(input ?? {}))
  .handler(
    adminAnyHandler(["ctf.event.view", "ctf.post_mortem.view"], ({ env, data }) =>
      listCtfEventsAdminPage(env, data),
    ),
  );

const CtfGuessesAdminListSchema = AdminListPageSchema.extend({
  ctfId: z.string().min(1),
  correct: z.enum(["all", "yes", "no"]).optional(),
});

export const listCtfGuessesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => CtfGuessesAdminListSchema.parse(input))
  .handler(
    adminHandler("ctf.event.view", async ({ env, actor, data }) => {
      const { ctfId, ...params } = data;
      const canViewFlags = hasPermission(actor, "ctf.flag.view");
      const page = await listCtfGuessesAdminPage(env, ctfId, {
        ...params,
        includeCorrectGuesses: canViewFlags,
      });
      if (canViewFlags) {
        return page;
      }
      return {
        ...page,
        items: page.items.map((item) => (item.correct ? { ...item, guess: "[REDACTED]" } : item)),
      };
    }),
  );

export const getCtfEventAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminAnyHandler(["ctf.event.view", "ctf.post_mortem.view"], ({ env, actor, data }) =>
      getCtfEventAdmin(env, data.eventId, {
        includeEvent: hasPermission(actor, "ctf.event.view"),
        includeFlags: hasPermission(actor, "ctf.flag.view"),
        includePostMortem: hasPermission(actor, "ctf.post_mortem.view"),
      }),
    ),
  );

export const createCtfEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => CreateCtfEventInputSchema.parse(input))
  .handler(
    adminHandler("ctf.event.add", async ({ env, data }) => {
      try {
        const created = await createCtfEvent(env, {
          slug: data.slug,
          titleSv: data.titleSv,
          ...(data.titleEn !== undefined ? { titleEn: data.titleEn } : {}),
          ...(data.titleFi !== undefined ? { titleFi: data.titleFi } : {}),
          contentSv: data.contentSv,
          ...(data.contentEn !== undefined ? { contentEn: data.contentEn } : {}),
          ...(data.contentFi !== undefined ? { contentFi: data.contentFi } : {}),
          startDate: new Date(data.startDate),
          endDate: new Date(data.endDate),
          publishImmediately: data.publishImmediately,
          ...(data.publishedAt !== undefined
            ? { publishedAt: data.publishedAt ? new Date(data.publishedAt) : null }
            : {}),
        });
        return { ok: true as const, ...created };
      } catch (error) {
        if (error instanceof CtfDuplicateSlugError) {
          return { ok: false as const, code: "duplicate_slug" as const };
        }
        throw error;
      }
    }),
  );

export const updateCtfEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => UpdateCtfEventInputSchema.parse(input))
  .handler(
    adminHandler("ctf.event.change", async ({ env, data }) => ({
      ok: await updateCtfEvent(env, data.eventId, {
        ...(data.published !== undefined ? { published: data.published } : {}),
        ...(data.publishedAt !== undefined
          ? { publishedAt: data.publishedAt ? new Date(data.publishedAt) : null }
          : {}),
        ...(data.titleSv !== undefined ? { titleSv: data.titleSv } : {}),
        ...(data.titleEn !== undefined ? { titleEn: data.titleEn } : {}),
        ...(data.titleFi !== undefined ? { titleFi: data.titleFi } : {}),
        ...(data.contentSv !== undefined ? { contentSv: data.contentSv } : {}),
        ...(data.contentEn !== undefined ? { contentEn: data.contentEn } : {}),
        ...(data.contentFi !== undefined ? { contentFi: data.contentFi } : {}),
        ...(data.startDate !== undefined ? { startDate: new Date(data.startDate) } : {}),
        ...(data.endDate !== undefined ? { endDate: new Date(data.endDate) } : {}),
      }),
    })),
  );

export const deleteCtfEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    // The permission catalogue has no `ctf.event.delete` key, so deleting an event is
    // gated on `ctf.event.change`, the same key that governs editing it.
    adminHandler("ctf.event.change", async ({ env, data }) => ({
      ok: await deleteCtfEvent(env, data.eventId),
    })),
  );

export const addCtfFlagFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AddCtfFlagInputSchema.parse(input))
  .handler(adminHandler("ctf.flag.add", ({ env, data }) => addCtfFlag(env, data)));

export const updateCtfFlagFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => UpdateCtfFlagInputSchema.parse(input))
  .handler(
    adminHandler("ctf.flag.change", ({ env, actor, data }) =>
      updateCtfFlag(env, data.flagId, {
        slug: data.slug,
        title: data.title,
        flagValue: data.flagValue,
        clues: data.clues,
        solution: data.solution,
        allowEmailLookup: hasPermission(actor, "members.member.view"),
        ...(data.solverIdentifier !== undefined ? { solverIdentifier: data.solverIdentifier } : {}),
        ...(data.solvedAt !== undefined
          ? { solvedAt: data.solvedAt ? new Date(data.solvedAt) : null }
          : {}),
      }),
    ),
  );

export const deleteCtfFlagFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ flagId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("ctf.flag.delete", async ({ env, data }) => ({
      ok: await deleteCtfFlag(env, data.flagId),
    })),
  );

export const upsertCtfPostMortemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => UpsertCtfPostMortemInputSchema.parse(input))
  .handler(
    adminHandler("ctf.post_mortem.change", ({ env, data }) =>
      upsertCtfPostMortem(env, data.ctfId, {
        overview: data.overview,
        ...(data.published !== undefined ? { published: data.published } : {}),
        ...(data.publishedAt !== undefined
          ? { publishedAt: data.publishedAt ? new Date(data.publishedAt) : null }
          : {}),
      }),
    ),
  );

export const deleteCtfPostMortemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ ctfId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("ctf.post_mortem.delete", async ({ env, data }) => ({
      ok: await deleteCtfPostMortem(env, data.ctfId),
    })),
  );
