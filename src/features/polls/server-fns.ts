import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { ForbiddenError, getCurrentActor, requirePermission } from "@/platform/auth/session";
import { PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { getEnv } from "@/platform/env";
import {
  castPollVote,
  createPollQuestion,
  deletePollQuestion,
  deletePollVoteAdmin,
  getPollAdmin,
  getPollDetail,
  listPollsAdminPage,
  listPublishedPolls,
  updatePollQuestion,
  updatePollStatus,
} from "./service";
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
    const current = await getCurrentActor(env, headers).catch(() => null);
    const poll = await getPollDetail(env, pollId, current?.actor ?? null);
    cachePublicServerFnResponse({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
      tags: [PUBLIC_CACHE_TAGS.polls],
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
    const current = await getCurrentActor(env, headers).catch(() => null);
    return castPollVote(env, data.pollId, data.choiceIds, current?.actor ?? null, {
      clientKey: getClientRateLimitKey(headers),
    });
  });

const PollAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "draft", "scheduled", "open", "ended"]).optional(),
  restriction: z
    .enum(["all", "anyone", "members", "ordinary_members", "voting_members"])
    .optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listPollsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => PollAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "polls.poll.view");
    return listPollsAdminPage(env, data);
  });

export const getPollAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ questionId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "polls.poll.view");
    const entry = await getPollAdmin(env, data.questionId);
    return entry ? { ...entry, canDeleteVotes: actor.isSuperuser } : null;
  });

export const createPollQuestionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "polls.poll.add");
    return createPollQuestion(env, data);
  });

export const updatePollQuestionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => PollQuestionUpdateSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "polls.poll.change");
    return updatePollQuestion(env, data);
  });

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
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "polls.poll.change");
    const updated = await updatePollStatus(env, data.questionId, {
      ended: data.ended,
      showResults: data.showResults,
      publish: data.publish,
    });
    return updated ? { ok: true as const } : { ok: false as const };
  });

export const deletePollVoteAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ questionId: z.string().min(1), voteId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "polls.poll.delete");
    if (!actor.isSuperuser) {
      throw new ForbiddenError("Only superusers can delete recorded poll votes.");
    }
    return deletePollVoteAdmin(env, data);
  });

export const deletePollQuestionFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ questionId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "polls.poll.delete");
    const deleted = await deletePollQuestion(env, data.questionId);
    return deleted ? { ok: true as const } : { ok: false as const };
  });
