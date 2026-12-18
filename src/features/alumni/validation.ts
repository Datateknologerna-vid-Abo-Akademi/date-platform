import { z } from "zod";

export const AlumniSignupInputSchema = z.object({
  consent: z.literal(true),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(320),
  phoneNumber: z.string().trim().max(20).optional().default(""),
  address: z.string().trim().max(200).optional().default(""),
  zip: z.string().trim().max(20).optional().default(""),
  city: z.string().trim().max(200).optional().default(""),
  country: z.string().trim().max(200).optional().default(""),
  yearOfAdmission: z.number().int().min(1900).max(3000).optional(),
  employer: z.string().trim().max(200).optional().default(""),
  workTitle: z.string().trim().max(200).optional().default(""),
  tfifMembership: z.enum(["ja", "nej", "vet inte"]).optional(),
  alumniNewsletterConsent: z.boolean().default(false),
  turnstileToken: z.string().optional(),
});

export type AlumniSignupInput = z.infer<typeof AlumniSignupInputSchema>;

export const AlumniUpdateRequestSchema = z.object({
  consent: z.literal(true),
  email: z.string().trim().email().max(320),
  turnstileToken: z.string().optional(),
});

// Blank fields leave the existing sheet cells untouched. An explicit false opts out.
export const AlumniUpdateInputSchema = z
  .object({
    token: z.string().min(1),
    consent: z.literal(true),
    firstName: z.string().trim().max(100).optional(),
    lastName: z.string().trim().max(100).optional(),
    phoneNumber: z.string().trim().max(20).optional(),
    address: z.string().trim().max(200).optional(),
    zip: z.string().trim().max(20).optional(),
    city: z.string().trim().max(200).optional(),
    country: z.string().trim().max(200).optional(),
    yearOfAdmission: AlumniSignupInputSchema.shape.yearOfAdmission,
    employer: z.string().trim().max(200).optional(),
    workTitle: z.string().trim().max(200).optional(),
    tfifMembership: AlumniSignupInputSchema.shape.tfifMembership,
    alumniNewsletterConsent: z.boolean().optional(),
  })
  .transform(({ token, consent: _consent, ...values }) => ({
    token,
    fullName: [values.firstName, values.lastName].filter(Boolean).join(" "),
    graduationYear: values.yearOfAdmission,
    payload: Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== undefined && value !== ""),
    ),
  }))
  .refine(({ payload }) => Object.keys(payload).length > 0);
