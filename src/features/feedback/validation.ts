import { z } from "zod";
import { FEEDBACK_MAX_LENGTH } from "./display";

export { FEEDBACK_MAX_LENGTH };

/**
 * Parity rule (`docs/dev/feedback.md`):
 * - Message alone needs no consent.
 * - Providing an email address requires `consent === true` because email is personal data.
 * - Consent is validated server-side and never persisted in the database.
 */
export const FeedbackSubmissionInputSchema = z
  .object({
    email: z.string().trim().max(320).email().optional().or(z.literal("")),
    message: z.string().trim().min(1, "Message is required.").max(FEEDBACK_MAX_LENGTH),
    consent: z.boolean().default(false),
    turnstileToken: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    const hasEmail = Boolean(data.email && data.email.trim().length > 0);
    if (hasEmail && !data.consent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["consent"],
        message: "Consent is required when providing an email address.",
      });
    }
  });

export type FeedbackSubmissionInput = z.infer<typeof FeedbackSubmissionInputSchema>;

/**
 * Content-free audit label matching Django's `FeedbackSubmission.__str__`
 * so sensitive submission text never leaks into generic admin logs.
 */
export function buildFeedbackAuditLabel(id: string): string {
  return `Inskickad feedback #${id}`;
}
