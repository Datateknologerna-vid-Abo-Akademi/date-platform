import { describe, expect, it } from "vitest";
import {
  formatPublicPreference,
  parsePublicPreferences,
  selectPublicAttendeeFields,
} from "@/features/events/public-preferences";

describe("parsePublicPreferences", () => {
  it("keeps only the fields marked public", () => {
    const result = parsePublicPreferences(
      JSON.stringify({ Förening: "DaTe", Allergies: "nuts", Diet: "" }),
      new Set(["Förening"]),
    );
    expect(result).toEqual({ Förening: "DaTe" });
  });

  it("keeps boolean answers and stringifies numbers", () => {
    expect(
      parsePublicPreferences(JSON.stringify({ Avec: false, Year: 2 }), new Set(["Avec", "Year"])),
    ).toEqual({ Avec: false, Year: "2" });
  });

  it("returns an empty object for malformed JSON or no public fields", () => {
    expect(parsePublicPreferences("{broken", new Set(["A"]))).toEqual({});
    expect(parsePublicPreferences(JSON.stringify({ A: "x" }), new Set())).toEqual({});
  });
});

describe("public attendee list columns", () => {
  const fields = [
    {
      id: "f1",
      name: "diet",
      labelSv: "Specialkost",
      labelEn: "Diet",
      labelFi: "Ruokavalio",
      publicInfo: true,
    },
    {
      id: "f2",
      name: "private",
      labelSv: "Privat",
      labelEn: null,
      labelFi: null,
      publicInfo: false,
    },
    {
      id: "f3",
      name: "table",
      labelSv: "Bordssällskap",
      labelEn: "Table",
      labelFi: "Pöytäseura",
      publicInfo: true,
    },
  ];

  it("keeps only public fields in legacy reversed choice order", () => {
    expect(selectPublicAttendeeFields(fields).map((field) => field.name)).toEqual([
      "table",
      "diet",
    ]);
  });

  it("formats answers the way Django templates rendered them", () => {
    expect(formatPublicPreference("Vegansk")).toBe("Vegansk");
    expect(formatPublicPreference(true)).toBe("True");
    expect(formatPublicPreference(false)).toBe("False");
    expect(formatPublicPreference(2)).toBe("2");
    expect(formatPublicPreference(undefined)).toBe("");
  });
});
