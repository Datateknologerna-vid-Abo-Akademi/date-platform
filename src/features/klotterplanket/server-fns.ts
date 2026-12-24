import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { verifyTurnstile } from "@/platform/security/turnstile";
import {
  createKlotterPostValidated,
  deleteKlotterPost,
  getKlotterPostAdmin,
  KlotterPostInputSchema,
  listKlotterPosts,
  listKlotterPostsAdminPage,
  updateKlotterPost,
} from "./service";

function getClientIp(headers: { get(name: string): string | null }): string {
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

export const listKlotterPostsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const posts = await listKlotterPosts(env);
  if (posts === null) {
    return { enabled: false as const, posts: [] };
  }
  return { enabled: true as const, posts };
});

export const createKlotterPostFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.klotterplanket) {
      return { ok: false as const, code: "klotterplanket_disabled" as const };
    }
    const parsed = KlotterPostInputSchema.safeParse(data);
    if (!parsed.success) {
      return { ok: false as const, code: "validation_failed" as const };
    }
    const headers = getRequestHeaders();
    const clientIp = getClientIp(headers);
    const rateLimit = await consumeD1RateLimit(env, {
      key: `klotter-post:${clientIp}`,
      limit: 5,
      windowSeconds: 300,
    });
    if (!rateLimit.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    const captcha = await verifyTurnstile(
      env,
      parsed.data.turnstileToken,
      headers.get("cf-connecting-ip"),
    );
    if (!captcha.ok) {
      return { ok: false as const, code: "captcha_failed" as const };
    }
    return createKlotterPostValidated(env, parsed.data);
  });

export const listKlotterPostsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdminListPageSchema.parse(input ?? {}))
  .handler(
    adminHandler(
      "klotterplanket.post.view",
      { feature: "klotterplanket", disabledResult: { enabled: false as const } },
      async ({ env, data }) => ({
        enabled: true as const,
        directory: await listKlotterPostsAdminPage(env, data),
      }),
    ),
  );

export const getKlotterPostAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler(
      "klotterplanket.post.view",
      { feature: "klotterplanket", disabledResult: { enabled: false as const } },
      async ({ env, data }) => ({
        enabled: true as const,
        post: await getKlotterPostAdmin(env, data.id),
      }),
    ),
  );

export const updateKlotterPostFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        pseudonym: z.string().trim().min(1).max(50),
        content: z.string().trim().min(1).max(1000),
      })
      .parse(input),
  )
  .handler(
    adminHandler("klotterplanket.post.change", async ({ env, data }) => ({
      ok: await updateKlotterPost(env, data.id, {
        pseudonym: data.pseudonym,
        content: data.content,
      }),
    })),
  );

export const deleteKlotterPostFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("klotterplanket.post.delete", async ({ env, data }) => ({
      ok: await deleteKlotterPost(env, data.id),
    })),
  );
