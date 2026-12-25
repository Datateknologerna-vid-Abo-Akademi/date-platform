import { describe, expect, it } from "vitest";
import { getAgentAccessCopy } from "@/features/agentaccess/copy";
import {
  DYNAMIC_OAUTH_CLIENT_ID_PREFIX,
  describeOauthRedirectUri,
  isDynamicOauthClientId,
  isLookalikeClientName,
  isSafeOauthRedirectUri,
} from "@/features/agentaccess/policy";
import { TEST_ASSOCIATIONS } from "../fixtures/associations";

describe("OAuth consent transparency helpers", () => {
  it("identifies dynamically registered client IDs by the reserved dcr_ prefix", () => {
    expect(DYNAMIC_OAUTH_CLIENT_ID_PREFIX).toBe("dcr_");
    expect(isDynamicOauthClientId("dcr_0123456789abcdef01234567")).toBe(true);
    expect(isDynamicOauthClientId("DCR_uppercase_variant")).toBe(true);
    expect(isDynamicOauthClientId("  dcr_trimmed  ")).toBe(true);

    expect(isDynamicOauthClientId("client_0123456789abcdef")).toBe(false);
    expect(isDynamicOauthClientId("claude-desktop")).toBe(false);
    expect(isDynamicOauthClientId("my_dcr_client")).toBe(false);
    expect(isDynamicOauthClientId("dcr")).toBe(false);
    expect(isDynamicOauthClientId("")).toBe(false);
  });

  it("extracts redirect URI host and origin safely and rejects adversarial inputs", () => {
    expect(describeOauthRedirectUri("https://client.example.org/oauth/callback?mode=pkce")).toEqual(
      {
        uri: "https://client.example.org/oauth/callback?mode=pkce",
        origin: "https://client.example.org",
        host: "client.example.org",
      },
    );

    expect(describeOauthRedirectUri("https://client.example.org:8443/cb")).toEqual({
      uri: "https://client.example.org:8443/cb",
      origin: "https://client.example.org:8443",
      host: "client.example.org:8443",
    });

    expect(describeOauthRedirectUri("http://localhost:8788/callback")).toEqual({
      uri: "http://localhost:8788/callback",
      origin: "http://localhost:8788",
      host: "localhost:8788",
    });

    expect(describeOauthRedirectUri("http://127.0.0.1:4321/cb")).toEqual({
      uri: "http://127.0.0.1:4321/cb",
      origin: "http://127.0.0.1:4321",
      host: "127.0.0.1:4321",
    });

    expect(describeOauthRedirectUri("http://[::1]:8788/cb")).toEqual({
      uri: "http://[::1]:8788/cb",
      origin: "http://[::1]:8788",
      host: "[::1]:8788",
    });

    const adversarialUris = [
      "",
      "   ",
      "not-a-url",
      "http://evil.example.org/callback",
      "http://localhost.evil.example/callback",
      "javascript:alert(1)",
      "https://client.example.org/callback#fragment",
      "https://tech.example.org@evil.example/callback",
      "https://user:pass@evil.example/callback",
      "https://client.example.org/callback\r\nX-Injected: 1",
    ];
    for (const bad of adversarialUris) {
      expect(isSafeOauthRedirectUri(bad), `isSafeOauthRedirectUri(${JSON.stringify(bad)})`).toBe(
        false,
      );
      expect(
        describeOauthRedirectUri(bad),
        `describeOauthRedirectUri(${JSON.stringify(bad)})`,
      ).toBeNull();
    }
  });

  it("detects look-alike client names across case, diacritics, and punctuation without short-word false positives", () => {
    const assoc = {
      name: "Datateknologerna",
      shortName: "DaTe",
      fullName: "Datateknologerna vid Åbo Akademi rf",
      fullNameByLocale: {
        fi: "Datateknologerna vid Åbo Akademi ry",
      },
    };

    // Positive look-alike matches
    expect(isLookalikeClientName("DaTe", assoc)).toBe(true);
    expect(isLookalikeClientName("date", assoc)).toBe(true);
    expect(isLookalikeClientName("DåTe Official MCP", assoc)).toBe(true);
    expect(isLookalikeClientName("D.a.T.e.", assoc)).toBe(true);
    expect(isLookalikeClientName("D.a.T.e. Official", assoc)).toBe(true);
    expect(isLookalikeClientName("D a T e", assoc)).toBe(true);
    expect(isLookalikeClientName("DaTe-MCP", assoc)).toBe(true);
    expect(isLookalikeClientName("Da\u200bTe Assistant", assoc)).toBe(true);
    expect(isLookalikeClientName("Datateknologerna Admin", assoc)).toBe(true);
    expect(isLookalikeClientName("DatateknologernaMCP", assoc)).toBe(true);
    expect(isLookalikeClientName("Datateknologerna vid Abo Akademi ry", assoc)).toBe(true);

    // Non-matching names (including words that contain "date" as a substring)
    expect(isLookalikeClientName("Claude Desktop", assoc)).toBe(false);
    expect(isLookalikeClientName("Update Assistant", assoc)).toBe(false);
    expect(isLookalikeClientName("Candidate Tracker", assoc)).toBe(false);
    expect(isLookalikeClientName("Calendar Sync", assoc)).toBe(false);
    expect(isLookalikeClientName("", assoc)).toBe(false);
    expect(isLookalikeClientName("   ", assoc)).toBe(false);

    // Works with standard AssociationConfig fixtures as well
    expect(isLookalikeClientName("Tech Association Bot", TEST_ASSOCIATIONS.date)).toBe(true);
    expect(isLookalikeClientName("Tëch MCP", TEST_ASSOCIATIONS.date)).toBe(true);
    expect(isLookalikeClientName("Biotech Helper", TEST_ASSOCIATIONS.date)).toBe(false);
  });

  it("exposes localized OAuth consent transparency copy across sv, en, and fi", () => {
    for (const locale of ["sv", "en", "fi"] as const) {
      const copy = getAgentAccessCopy(locale);
      expect(copy.dynamicClientBadge.length).toBeGreaterThan(0);
      expect(copy.adminConfiguredBadge.length).toBeGreaterThan(0);
      expect(copy.dynamicClientWarningTitle.length).toBeGreaterThan(0);
      expect(copy.dynamicClientWarningBody.length).toBeGreaterThan(0);
      expect(copy.lookalikeWarningTitle.length).toBeGreaterThan(0);
      expect(copy.lookalikeWarningBody("Tech Association")).toContain("Tech Association");
      expect(copy.redirectDestinationLabel.length).toBeGreaterThan(0);
      expect(copy.clientIdLabel.length).toBeGreaterThan(0);
    }
  });
});
