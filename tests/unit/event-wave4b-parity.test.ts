import { describe, expect, it } from "vitest";
import { detectSeasonalTheme } from "@/components/events/SeasonalEventShell";
import {
  isReservedRegistrationFieldName,
  mergeDynamicRegistrationPreferences,
  validateRegistrationFieldDefinition,
} from "@/features/events/validation";

describe("Event Wave 4B parity helpers", () => {
  describe("reserved field names and field definition validation", () => {
    it("rejects all reserved registration field names and avec_ prefixes", () => {
      const reserved = [
        "user",
        "email",
        "first_name",
        "last_name",
        "anonymous",
        "avec",
        "avec_diet",
        "AVEC_EMAIL",
        "captcha",
        "csrfmiddlewaretoken",
      ];
      for (const name of reserved) {
        expect(isReservedRegistrationFieldName(name)).toBe(true);
        expect(
          validateRegistrationFieldDefinition({ name, fieldType: "text", choiceList: "" }, []),
        ).toEqual({ ok: false, code: "reserved_field_name" });
      }
      expect(isReservedRegistrationFieldName("dietary")).toBe(false);
    });

    it("rejects duplicate field names and duplicate or empty choices", () => {
      expect(
        validateRegistrationFieldDefinition({ name: "Diet", fieldType: "text", choiceList: "" }, [
          "diet",
        ]),
      ).toEqual({ ok: false, code: "duplicate_field_name" });

      expect(
        validateRegistrationFieldDefinition(
          { name: "menu", fieldType: "choice", choiceList: " , " },
          [],
        ),
      ).toEqual({ ok: false, code: "empty_choices" });

      expect(
        validateRegistrationFieldDefinition(
          { name: "menu", fieldType: "choice", choiceList: "Fish, Meat, fish" },
          [],
        ),
      ).toEqual({ ok: false, code: "duplicate_choice" });

      expect(
        validateRegistrationFieldDefinition(
          { name: "menu", fieldType: "choice", choiceList: " Fish , Meat , Vegan " },
          ["diet"],
        ),
      ).toEqual({
        ok: true,
        normalizedName: "menu",
        normalizedChoiceList: "Fish,Meat,Vegan",
      });
    });
  });

  describe("mergeDynamicRegistrationPreferences", () => {
    const fields = [
      { name: "diet", fieldType: "text", required: false },
      { name: "menu", fieldType: "choice", required: true, choices: ["Fish", "Meat"] },
    ];

    it("preserves answers to previously removed fields while applying updates", () => {
      const stored = JSON.stringify({
        legacy_question: "Old answer",
        diet: "Vegan",
        menu: "Fish",
      });
      const merged = mergeDynamicRegistrationPreferences(fields, stored, {
        diet: "",
        menu: "Meat",
        injected: "ignored",
      });
      expect(merged).toEqual({
        ok: true,
        cleaned: {
          legacy_question: "Old answer",
          menu: "Meat",
        },
      });
    });

    it("returns structured validation errors for invalid dynamic answers", () => {
      const stored = JSON.stringify({ menu: "Fish" });
      expect(
        mergeDynamicRegistrationPreferences(fields, stored, { menu: "InvalidOption" }),
      ).toEqual({
        ok: false,
        code: "invalid_choice",
        field: "menu",
      });
    });
  });

  describe("detectSeasonalTheme", () => {
    it("distinguishes baal and kk100 templates and rejects false positive titles/slugs", () => {
      expect(detectSeasonalTheme("kk-event", undefined, "events/kk100_detail.html", "Event")).toBe(
        "kk100",
      );
      expect(detectSeasonalTheme("kk-event", undefined, "events/baal_detail.html", "Event")).toBe(
        "baal",
      );
      expect(detectSeasonalTheme("kk100", undefined, null, "100 Kemistbaal")).toBe("kk100");
      expect(detectSeasonalTheme("kemistbaal-2026", undefined, null, "Kemistbaal 2026")).toBe(
        "baal",
      );
      expect(detectSeasonalTheme("tomtejakt-2026", undefined, null, "Tomtejakt 2026")).toBe(
        "tomtejakt",
      );
      expect(detectSeasonalTheme("wappmiddag-2026", undefined, null, "Wappmiddag 2026")).toBe(
        "wappmiddag",
      );

      // False positives must stay default
      expect(detectSeasonalTheme("infor-arsfesten", undefined, null, "Inför årsfesten")).toBe(
        "default",
      );
      expect(
        detectSeasonalTheme("sitz-infor-arsfest", undefined, null, "Sitz inför årsfesten 2026"),
      ).toBe("default");
      expect(detectSeasonalTheme("fotbaal-cup", undefined, null, "Fotbaal turnering")).toBe(
        "default",
      );
      expect(detectSeasonalTheme("tomtegrot", undefined, null, "Tomtegröt och glögg")).toBe(
        "default",
      );
      expect(detectSeasonalTheme("wappsitz", undefined, null, "Wappsitz")).toBe("default");
    });
  });
});
