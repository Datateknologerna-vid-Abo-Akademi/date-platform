import { describe, expect, it } from "vitest";
import { MemberSignupSchema, RealEmailSchema } from "@/features/members/validation";
import {
  generatePlaceholderEmail,
  getDisplayEmail,
  getValidAccountEmail,
  isPlaceholderEmail,
  NO_EMAIL_PLACEHOLDER_DOMAIN,
} from "@/platform/email/placeholder";

describe("Placeholder email helpers", () => {
  it("identifies RFC 2606 .invalid and empty addresses as placeholders", () => {
    expect(isPlaceholderEmail("")).toBe(true);
    expect(isPlaceholderEmail("   ")).toBe(true);
    expect(isPlaceholderEmail(null)).toBe(true);
    expect(isPlaceholderEmail(undefined)).toBe(true);
    expect(isPlaceholderEmail("not-an-email")).toBe(true);
    expect(isPlaceholderEmail("missing-email-42@legacy.invalid")).toBe(true);
    expect(isPlaceholderEmail("no-email-abc@no-email.invalid")).toBe(true);
    expect(isPlaceholderEmail("deleted-123@anonymized.invalid")).toBe(true);
    expect(isPlaceholderEmail("USER@LEGACY.INVALID.")).toBe(true);
    expect(isPlaceholderEmail("user@invalid")).toBe(true);
  });

  it("treats real domains as non-placeholder addresses", () => {
    expect(isPlaceholderEmail("ada@abo.fi")).toBe(false);
    expect(isPlaceholderEmail("member@example.org")).toBe(false);
    expect(isPlaceholderEmail("someone@invalid-domain.org")).toBe(false);
  });

  it("generates unique non-routable @no-email.invalid placeholder emails", () => {
    const generated = generatePlaceholderEmail();
    expect(generated.endsWith(`@${NO_EMAIL_PLACEHOLDER_DOMAIN}`)).toBe(true);
    expect(isPlaceholderEmail(generated)).toBe(true);

    const seeded = generatePlaceholderEmail("User_42");
    expect(seeded).toBe("no-email-user-42@no-email.invalid");
    expect(generatePlaceholderEmail()).not.toBe(generatePlaceholderEmail());
  });

  it("hides placeholder addresses in getDisplayEmail", () => {
    expect(getDisplayEmail("missing-email-1@legacy.invalid")).toBeNull();
    expect(getDisplayEmail("no-email-1@no-email.invalid")).toBeNull();
    expect(getDisplayEmail("ada@abo.fi")).toBe("ada@abo.fi");
  });

  it("validates and normalizes routable account emails in getValidAccountEmail", () => {
    expect(getValidAccountEmail("  Ada.Lovelace+tag@Abo.FI  ")).toBe("ada.lovelace+tag@abo.fi");
    expect(getValidAccountEmail("member@example.org")).toBe("member@example.org");
    expect(getValidAccountEmail(null)).toBeNull();
    expect(getValidAccountEmail(undefined)).toBeNull();
    expect(getValidAccountEmail("")).toBeNull();
    expect(getValidAccountEmail("   ")).toBeNull();
    expect(getValidAccountEmail("no-email-1@no-email.invalid")).toBeNull();
    expect(getValidAccountEmail("missing-email-1@legacy.invalid")).toBeNull();
    expect(getValidAccountEmail("deleted-1@anonymized.invalid")).toBeNull();
    expect(getValidAccountEmail("not-an-email")).toBeNull();
    expect(getValidAccountEmail("alice@localhost")).toBeNull();
    expect(getValidAccountEmail("alice..bob@example.org")).toBeNull();
    expect(getValidAccountEmail("alice @example.org")).toBeNull();
  });

  it("blocks .invalid placeholder emails in RealEmailSchema and MemberSignupSchema", () => {
    expect(RealEmailSchema.safeParse("ada@abo.fi").success).toBe(true);
    expect(RealEmailSchema.safeParse("missing-email-1@legacy.invalid").success).toBe(false);
    expect(RealEmailSchema.safeParse("no-email-1@no-email.invalid").success).toBe(false);

    const signup = MemberSignupSchema.safeParse({
      consent: true,
      username: "ada",
      email: "no-email-1@no-email.invalid",
      firstName: "Ada",
      lastName: "Lovelace",
      password: "password-1234",
    });
    expect(signup.success).toBe(false);
  });
});
