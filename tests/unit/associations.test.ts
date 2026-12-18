import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultAssociationConfig, resolveAssociationConfig } from "@associations/index";
import { loadAssociationConfigFile, loadAssociationsDirectory } from "@associations/loader";
import { describe, expect, it } from "vitest";
import { buildAssociationCssVarStyle } from "@/components/layout/site-chrome";
import { resolveAssociationLocale } from "@/platform/i18n";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

function linearizeChannel(hexPair: string): number {
  const srgb = Number.parseInt(hexPair, 16) / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

function hexToRelativeLuminance(hex: string): number {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new Error(`Expected 6-digit hex color, received: ${hex}`);
  }
  const r = linearizeChannel(match[1]);
  const g = linearizeChannel(match[2]);
  const b = linearizeChannel(match[3]);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: string, b: string): number {
  const lumA = hexToRelativeLuminance(a);
  const lumB = hexToRelativeLuminance(b);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

describe("Association configuration and external loader", () => {
  it("ships a clean built-in default association config and accepts inline JSON overrides", () => {
    expect(resolveAssociationConfig().id).toBe("default");
    expect(resolveAssociationConfig("default")).toEqual(defaultAssociationConfig);

    const inlineOverride = resolveAssociationConfig(
      "custom-org",
      JSON.stringify({
        ...defaultAssociationConfig,
        id: "custom-org",
        name: "Custom Org",
      }),
    );
    expect(inlineOverride.id).toBe("custom-org");
    expect(inlineOverride.name).toBe("Custom Org");
  });

  it("loads external config.json files and embeds hero.svgFile and expensesPdf.formLogoFile", () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-assoc-loader-"));
    try {
      const assocDir = path.join(tempDir, "acme");
      const assetsDir = path.join(assocDir, "assets");
      fs.mkdirSync(assetsDir, { recursive: true });
      fs.writeFileSync(
        path.join(assetsDir, "hero.svg"),
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
        "utf8",
      );
      const tinyPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      fs.writeFileSync(path.join(assetsDir, "form-logo.png"), tinyPng);
      fs.writeFileSync(
        path.join(assocDir, "config.json"),
        JSON.stringify({
          ...defaultAssociationConfig,
          id: "acme",
          name: "Acme Student Guild",
          hero: {
            title: "Acme",
            variant: "crest",
            svgFile: "hero.svg",
          },
          expensesPdf: {
            formLogoUrl: "/branding/form-logo.png",
            formLogoFile: "form-logo.png",
          },
        }),
        "utf8",
      );

      const loaded = loadAssociationConfigFile(path.join(assocDir, "config.json"));
      expect(loaded.config.id).toBe("acme");
      expect(loaded.config.hero?.svgMarkup).toContain("<svg");
      expect(loaded.config.expensesPdf?.formLogoBase64).toBe(tinyPng.toString("base64"));
      expect(loaded.config.expensesPdf?.formLogoMimeType).toBe("image/png");
      expect(loaded.assetsDir).toBe(assetsDir);

      const dirLoaded = loadAssociationsDirectory(tempDir);
      expect(Object.keys(dirLoaded.configs)).toEqual(["acme"]);
      expect(dirLoaded.assetsDirs.acme).toBe(assetsDir);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("clamps unsupported cookie locales to each association's allowed locales", () => {
    const svOnly = resolveAssociationConfig("kk");
    const fiDefault = resolveAssociationConfig("pulterit");
    expect(resolveAssociationLocale(svOnly, true, "fi")).toBe(svOnly.defaultLocale);
    expect(resolveAssociationLocale(svOnly, true, "en")).toBe(svOnly.defaultLocale);
    expect(resolveAssociationLocale(fiDefault, true, "fi")).toBe("fi");
    expect(resolveAssociationLocale(fiDefault, false, "en")).toBe(fiDefault.defaultLocale);
  });

  it("throws on invalid or unregistered association IDs", () => {
    expect(() => resolveAssociationConfig("Invalid Uppercase")).toThrow(/Invalid ASSOCIATION_ID/);
    expect(() => resolveAssociationConfig("nonexistent")).toThrow(/Unknown ASSOCIATION_ID/);
  });

  it("defines WCAG AA admin accent tokens for the default and all test fixtures", () => {
    const sidebarBg = "#141413";
    for (const [id, config] of Object.entries(TEST_ASSOCIATIONS)) {
      const { adminAccent, adminAccentHover, adminAccentForeground } = config.palette;
      expect(adminAccent, `${id}.adminAccent`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(adminAccentHover, `${id}.adminAccentHover`).toMatch(/^#[0-9a-f]{6}$/i);
      expect(adminAccentForeground, `${id}.adminAccentForeground`).toMatch(/^#[0-9a-f]{6}$/i);

      expect(
        contrastRatio(adminAccent as string, adminAccentForeground as string),
        `${id} rest accent vs fg`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(adminAccentHover as string, adminAccentForeground as string),
        `${id} hover accent vs fg`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(adminAccent as string, sidebarBg),
        `${id} accent vs admin sidebar`,
      ).toBeGreaterThanOrEqual(3.0);

      const cssVars = buildAssociationCssVarStyle(config) as Record<string, string>;
      expect(cssVars["--assoc-admin-accent"]).toBe(adminAccent);
      expect(cssVars["--assoc-admin-accent-hover"]).toBe(adminAccentHover);
      expect(cssVars["--assoc-admin-accent-fg"]).toBe(adminAccentForeground);
      expect(cssVars["--assoc-event-card-border"]).toBe(
        config.palette.eventCardBorder ?? config.palette.link,
      );
      expect(cssVars["--assoc-event-card-link"]).toBe(
        config.palette.eventCardLink ?? config.palette.link,
      );
    }
  });
});
