import { describe, expect, it } from "vitest";
import { getAdminPageGuide, translateAdminPhrase } from "@/features/admin/copy";

describe("admin copy", () => {
  it("translates shared labels and statuses in Swedish and Finnish", () => {
    expect(translateAdminPhrase("Status", "sv")).toBe("Status");
    expect(translateAdminPhrase("Title", "sv")).toBe("Titel");
    expect(translateAdminPhrase("Delete", "fi")).toBe("Poista");
    expect(translateAdminPhrase("Active", "fi")).toBe("Käytössä");
    expect(translateAdminPhrase("Save details", "sv")).toBe("Spara detaljer");
    expect(translateAdminPhrase("UnkOnown phrase", "sv")).toBe("UnkOnown phrase");
  });

  it("keeps the English source strings unchanged", () => {
    expect(translateAdminPhrase("Published", "en")).toBe("Published");
    expect(translateAdminPhrase("All events", "en")).toBe("All events");
  });

  it("returns route-specific guidance for nested admin routes", () => {
    const guide = getAdminPageGuide("/admin/ctf/abc", "sv");
    expect(guide?.label).toBe("CTF");
    expect(guide?.sections.join(" ")).toContain("Skapa utmaningar");
    expect(getAdminPageGuide("/admin/settings/groups/123", "en")?.label).toBe("Groups");
  });
});
