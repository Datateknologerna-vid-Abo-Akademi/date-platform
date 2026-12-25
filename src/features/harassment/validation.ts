import { z } from "zod";
import { HARASSMENT_MAX_LENGTH } from "./display";

export { HARASSMENT_MAX_LENGTH };

export const HarassmentReportInputSchema = z
  .object({
    email: z.string().trim().max(320).email().optional().or(z.literal("")),
    message: z.string().trim().min(1, "Report details are required.").max(HARASSMENT_MAX_LENGTH),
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

export type HarassmentReportInput = z.infer<typeof HarassmentReportInputSchema>;

/**
 * Content-free audit label matching Django's `harassment/redaction.py::report_label`.
 * Never returns the report message so sensitive details never enter audit logs.
 */
export function buildHarassmentRedactedLabel(id: string): string {
  return `Trakasserianmälan #${id}`;
}
