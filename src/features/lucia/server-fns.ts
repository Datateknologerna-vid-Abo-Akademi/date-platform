import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { getCurrentActor, requirePermission } from "@/platform/auth/session";
import { getAssociationConfig, getEnv, resolvePreviewEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import {
  deleteLuciaCandidate,
  getLuciaCandidateAdmin,
  getPublishedLuciaCandidateBySlug,
  listLuciaCandidatesAdminPage,
  listPublishedLuciaCandidates,
  saveLuciaCandidate,
} from "./service";
import { isReservedLuciaSlug, isSafeLuciaUrl } from "./validation";

export const getLuciaIndexStateFn = createServerFn({ method: "GET" })
  .validator((input?: { previewAssoc?: string }) => input ?? {})
  .handler(async ({ data }) => {
    const headers = getRequestHeaders();
    const env = resolvePreviewEnv(getEnv(), headers, data?.previewAssoc);
    return { enabled: getAssociationConfig(env).features.lucia };
  });

export const listLuciaCandidatesFn = createServerFn({ method: "GET" })
  .validator((input?: { previewAssoc?: string }) => input ?? {})
  .handler(async ({ data }) => {
    const headers = getRequestHeaders();
    const env = resolvePreviewEnv(getEnv(), headers, data?.previewAssoc);
    if (!getAssociationConfig(env).features.lucia) {
      return { enabled: false as const, authenticated: false as const, candidates: [] };
    }
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!current) {
      return { enabled: true as const, authenticated: false as const, candidates: [] };
    }
    const candidates = await listPublishedLuciaCandidates(env);
    if (candidates === null) {
      return { enabled: false as const, authenticated: true as const, candidates: [] };
    }
    return { enabled: true as const, authenticated: true as const, candidates };
  });

export const getLuciaCandidateFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({
        slug: z.string().min(1),
        previewAssoc: z.string().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const headers = getRequestHeaders();
    const env = resolvePreviewEnv(getEnv(), headers, data.previewAssoc);
    if (!getAssociationConfig(env).features.lucia) {
      return { enabled: false as const, authenticated: false as const, candidate: null };
    }
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!current) {
      return { enabled: true as const, authenticated: false as const, candidate: null };
    }
    const candidate = await getPublishedLuciaCandidateBySlug(env, data.slug);
    return { enabled: true as const, authenticated: true as const, candidate };
  });

const LuciaCandidatesAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "published", "scheduled", "draft"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listLuciaCandidatesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => LuciaCandidatesAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.lucia) {
      return { enabled: false as const };
    }
    await requirePermission(env, getRequestHeaders(), "lucia.candidate.view");
    return { enabled: true as const, directory: await listLuciaCandidatesAdminPage(env, data) };
  });

export const getLuciaCandidateAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.lucia) {
      return { enabled: false as const };
    }
    await requirePermission(env, getRequestHeaders(), "lucia.candidate.view");
    return {
      enabled: true as const,
      candidate: await getLuciaCandidateAdmin(env, data.id),
    };
  });

export const saveLuciaCandidateFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1).optional(),
        slug: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .regex(/^[a-z0-9-]+$/i, "Slug may only contain letters, digits, and hyphens.")
          .refine((val) => !isReservedLuciaSlug(val), {
            message: 'Slug "candidates" is reserved.',
          }),
        title: z.string().trim().min(1).max(200),
        content: z.string().trim().max(50000).default(""),
        imgUrl: z
          .string()
          .trim()
          .max(500)
          .refine((val) => isSafeLuciaUrl(val), {
            message: "Image URL must be an http(s) URL or safe relative path.",
          })
          .default(""),
        pollUrl: z
          .string()
          .trim()
          .max(500)
          .refine((val) => isSafeLuciaUrl(val), {
            message: "Poll URL must be an http(s) URL or safe relative path.",
          })
          .default(""),
        published: z.boolean().default(false),
        publishedAt: z.string().datetime().nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "lucia");
    await requirePermission(env, getRequestHeaders(), "lucia.candidate.change");
    const { publishedAt, ...rest } = data;
    return saveLuciaCandidate(env, {
      ...rest,
      ...(publishedAt !== undefined
        ? { publishedAt: publishedAt ? new Date(publishedAt) : null }
        : {}),
    });
  });

export const deleteLuciaCandidateFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "lucia");
    await requirePermission(env, getRequestHeaders(), "lucia.candidate.change");
    const ok = await deleteLuciaCandidate(env, data.id);
    return { ok };
  });
