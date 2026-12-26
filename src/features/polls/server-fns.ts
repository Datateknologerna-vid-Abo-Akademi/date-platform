import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { ForbiddenError } from "@/platform/auth/session";
import { PUBLIC_CACHE_TAGS, pollCacheTag } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { AdminListPageSchema } from "@/platform/database/pagination";
import { getEnv, getRequestWaitUntil } from "@/platform/env";
import {
  castPollVote,
  createPollQuestion,
  deletePollQuestion,
  deletePollVoteAdmin,
  getPollAdmin,
  getPollDetailForRequest,
  listPollsAdminPage,
  listPublishedPolls,
  updatePollQuestion,
  updatePollStatus,
} from "./service";
import { preloadPollVoteContext, resolvePreloadedPollRateLimits } from "./services/voting-preload";
import { PollQuestionUpdateSchema } from "./validation";

export const listPublishedPollsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const polls = await listPublishedPolls(env, 20);
  cachePublicServerFnResponse({
    ttlSeconds: 30,
    staleWhileRevalidateSeconds: 120,
    tags: [PUBLIC_CACHE_TAGS.polls],
  });
  return polls;
});

export const getPollDetailFn = createServerFn({ method: "GET" })
  .validator((pollId: string) => z.string().trim().min(1).max(200).parse(pollId))
  .handler(async ({ data: pollId }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const poll = await getPollDetailForRequest(env, headers, pollId);
    const tags = new Set<string>([pollCacheTag(pollId)]);
    if (poll?.question.id) {
      tags.add(pollCacheTag(poll.question.id));
    }
    if (poll?.question.legacyId !== null && poll?.question.legacyId !== undefined) {
      tags.add(pollCacheTag(String(poll.question.legacyId)));
    }
    cachePublicServerFnResponse({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
      tags: [...tags],
    });
    return poll;
  });

const CastVoteInputSchema = z.object({
  pollId: z.string().min(1),
  choiceIds: z.array(z.string().min(1)),
});

function getClientRateLimitKey(headers: { get(name: string): string | null }): string {
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

export const castPollVoteFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => CastVoteInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const clientKey = getClientRateLimitKey(headers);
    const preloaded = await preloadPollVoteContext(env, headers, data.pollId, {
      clientKey,
    });
    const { rules, alreadyRateLimited } = resolvePreloadedPollRateLimits(
      data.pollId,
      preloaded,
      clientKey,
    );
    return castPollVote(env, data.pollId, data.choiceIds, preloaded.actor, {
      clientKey,
      prefetchedContext: preloaded.prefetched,
      atomicRateLimitRules: rules,
      alreadyRateLimited,
      now: new Date(preloaded.evaluatedAtMs),
      waitUntil: getRequestWaitUntil(),
    });
  });

const PollAdminListSchema = AdminListPageSchema.extend({
  status: z.enum(["all", "draft", "scheduled", "open", "ended"]).optional(),
  restriction: z
    .enum(["all", "anyone", "members", "ordinary_members", "voting_members"])
    .optional(),
});

export const listPollsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => PollAdminListSchema.parse(input ?? {}))
  .handler(adminHandler("polls.poll.view", ({ env, data }) => listPollsAdminPage(env, data)));

export const getPollAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ questionId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("polls.poll.view", async ({ env, actor, data }) => {
      const entry = await getPollAdmin(env, data.questionId);
      return entry ? { ...entry, canDeleteVotes: actor.isSuperuser } : null;
    }),
  );

export const createPollQuestionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(adminHandler("polls.poll.add", ({ env, data }) => createPollQuestion(env, data)));

export const updatePollQuestionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => PollQuestionUpdateSchema.parse(input))
  .handler(adminHandler("polls.poll.change", ({ env, data }) => updatePollQuestion(env, data)));

export const updatePollStatusFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        questionId: z.string().min(1),
        ended: z.boolean().optional(),
        showResults: z.boolean().optional(),
        publish: z.boolean().optional(),
      })
      .parse(input),
  )
  .handler(
    adminHandler("polls.poll.change", async ({ env, data }) => ({
      ok: await updatePollStatus(env, data.questionId, {
        ended: data.ended,
        showResults: data.showResults,
        publish: data.publish,
      }),
    })),
  );

export const deletePollVoteAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ questionId: z.string().min(1), voteId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminHandler("polls.poll.delete", ({ env, actor, data }) => {
      if (!actor.isSuperuser) {
        throw new ForbiddenError("Only superusers can delete recorded poll votes.");
      }
      return deletePollVoteAdmin(env, data);
    }),
  );

export const deletePollQuestionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ questionId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("polls.poll.delete", async ({ env, data }) => ({
      ok: await deletePollQuestion(env, data.questionId),
    })),
  );
