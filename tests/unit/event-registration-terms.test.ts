import { describe, expect, it } from "vitest";
import { registrationTermsMissing } from "@/features/events/validation";

describe("registrationTermsMissing", () => {
  it("requires acceptance only when the event and association both enable terms", () => {
    expect(registrationTermsMissing(true, true, false)).toBe(true);
    expect(registrationTermsMissing(true, true, undefined)).toBe(true);
    expect(registrationTermsMissing(true, true, true)).toBe(false);
  });

  it("ignores terms when either the event or association disables them", () => {
    expect(registrationTermsMissing(false, true, false)).toBe(false);
    expect(registrationTermsMissing(true, false, false)).toBe(false);
  });
});
