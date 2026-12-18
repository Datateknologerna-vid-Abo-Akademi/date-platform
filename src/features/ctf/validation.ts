import { z } from "zod";

export const CTF_SLUG_REGEX = /^[a-z0-9][a-z0-9-]*$/;
export const RESERVED_CTF_SLUGS = new Set(["post-mortem"]);

export const CTF_RICH_TEXT_MAX_LENGTH = 50_000;
export const CTF_FLAG_VALUE_MAX_LENGTH = 200;

export const CtfEventSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(CTF_SLUG_REGEX, "Slug must contain only lowercase letters, digits, and hyphens.")
  .refine((slug) => !RESERVED_CTF_SLUGS.has(slug), 'The slug "post-mortem" is reserved.');

export const CtfFlagSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(CTF_SLUG_REGEX, "Slug must contain only lowercase letters, digits, and hyphens.");

export const CreateCtfEventInputSchema = z
  .object({
    slug: CtfEventSlugSchema,
    titleSv: z.string().trim().min(1).max(200),
    titleEn: z.string().trim().max(200).optional(),
    titleFi: z.string().trim().max(200).optional(),
    contentSv: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).default(""),
    contentEn: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).optional(),
    contentFi: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).optional(),
    startDate: z.string().datetime(),
    endDate: z.string().datetime(),
    publishImmediately: z.boolean().default(true),
    publishedAt: z.string().datetime().nullable().optional(),
  })
  .refine((data) => new Date(data.endDate).getTime() > new Date(data.startDate).getTime(), {
    message: "End date must be after start date.",
    path: ["endDate"],
  });

export const UpdateCtfEventInputSchema = z
  .object({
    eventId: z.string().min(1),
    published: z.boolean().optional(),
    publishedAt: z.string().datetime().nullable().optional(),
    titleSv: z.string().trim().min(1).max(200).optional(),
    titleEn: z.string().trim().max(200).nullable().optional(),
    titleFi: z.string().trim().max(200).nullable().optional(),
    contentSv: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).optional(),
    contentEn: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).nullable().optional(),
    contentFi: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).nullable().optional(),
    startDate: z.string().datetime().optional(),
    endDate: z.string().datetime().optional(),
  })
  .refine(
    (data) =>
      !data.startDate ||
      !data.endDate ||
      new Date(data.endDate).getTime() > new Date(data.startDate).getTime(),
    {
      message: "End date must be after start date.",
      path: ["endDate"],
    },
  );

export const AddCtfFlagInputSchema = z.object({
  ctfId: z.string().min(1),
  slug: CtfFlagSlugSchema,
  title: z.string().trim().min(1).max(200),
  flagValue: z.string().trim().min(1).max(CTF_FLAG_VALUE_MAX_LENGTH),
  clues: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).default(""),
  solution: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).default(""),
});

export const UpdateCtfFlagInputSchema = z.object({
  flagId: z.string().min(1),
  slug: CtfFlagSlugSchema,
  title: z.string().trim().min(1).max(200),
  flagValue: z.string().trim().min(1).max(CTF_FLAG_VALUE_MAX_LENGTH),
  clues: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).default(""),
  solution: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).default(""),
  solverIdentifier: z.string().trim().max(255).nullable().optional(),
  solvedAt: z.string().datetime().nullable().optional(),
});

export const UpsertCtfPostMortemInputSchema = z.object({
  ctfId: z.string().min(1),
  overview: z.string().max(CTF_RICH_TEXT_MAX_LENGTH).default(""),
  published: z.boolean().optional(),
  publishedAt: z.string().datetime().nullable().optional(),
});

export function isCtfPublished(ctf: { publishedAt: Date | null }, now = new Date()): boolean {
  return ctf.publishedAt !== null && ctf.publishedAt.getTime() <= now.getTime();
}

export function isCtfOpen(
  ctf: { startDate: Date; publishedAt: Date | null },
  now = new Date(),
): boolean {
  return isCtfPublished(ctf, now) && now.getTime() >= ctf.startDate.getTime();
}

export function isCtfEnded(ctf: { endDate: Date }, now = new Date()): boolean {
  return now.getTime() > ctf.endDate.getTime();
}

/**
 * Parity rule (`docs/dev/ctf.md`):
 * Reading a post-mortem requires authenticated user + published CTF + CTF ended + post-mortem published.
 */
export function isPostMortemVisible(params: {
  isAuthenticated: boolean;
  ctf: { endDate: Date; publishedAt: Date | null };
  postMortem: { publishedAt: Date | null };
  now?: Date;
}): boolean {
  const now = params.now ?? new Date();
  return (
    params.isAuthenticated &&
    isCtfPublished(params.ctf, now) &&
    isCtfEnded(params.ctf, now) &&
    params.postMortem.publishedAt !== null &&
    params.postMortem.publishedAt.getTime() <= now.getTime()
  );
}
