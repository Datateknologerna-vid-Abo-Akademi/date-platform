import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSION_KEYS, isPermissionKey } from "@/platform/permissions";

const SRC_DIR = path.resolve(import.meta.dirname, "../../src");

interface ServerFnBlock {
  name: string;
  method: "GET" | "POST";
  file: string;
  body: string;
}

const SERVER_FN_START_PATTERN =
  /^export const (\w+) = createServerFn\(\{\s*method:\s*"(GET|POST)"\s*,?\s*\}\)/gm;
const SERVER_FN_AUTH_PATTERN =
  /\b(requirePermission|requireAnyPermission|adminHandler|adminAnyHandler|UnauthorizedError|ForbiddenError|hasPermission|hasAnyPermission|canAccessAdmin)\b/;
const SERVER_FN_PERMISSION_PATTERN =
  /\b(requirePermission|requireAnyPermission|adminHandler|adminAnyHandler|hasPermission|hasAnyPermission)\b/;

// Every unauthenticated or optional-auth POST server function must be listed here after
// review of its feature flag, rate limiting/Turnstile, validation, and ownership checks.
const PUBLIC_POST_SERVER_FNS = new Set([
  "submitAlumniSignupFn",
  "requestAlumniUpdateFn",
  "submitAlumniUpdateFn",
  "recordAttendanceChangeFn",
  "unlockRoomFn",
  "createRoomBookingFn",
  "lookupBookingByCancelCodeFn",
  "updateBookingByCancelCodeFn",
  "cancelBookingByCancelCodeFn",
  "submitFlagGuessFn",
  "unlockEventPasscodeFn",
  "registerForEventFn",
  "requestManagementLinkFn",
  "updateManagedRegistrationFn",
  "cancelManagedRegistrationFn",
  "unlockExamBankFn",
  "createPublicExamArchiveFn",
  "addPublicExamFileFn",
  "submitFeedbackFn",
  "addOwnFunctionaryFn",
  "deleteOwnFunctionaryFn",
  "uploadPublicGalleryAlbumFn",
  "submitHarassmentReportFn",
  "createKlotterPostFn",
  "signupMemberFn",
  "confirmOwnEmailChangeFn",
  "castPollVoteFn",
  "unlockPublicationCollectionFn",
]);

// Route access status and own-user admin help hint dismissal are intentionally auth-only;
// both enforce `canAccessAdmin` / caller identity and only read or update the caller's own state.
const ADMIN_AUTH_ONLY_SERVER_FNS = new Set(["getAdminAccessFn", "markAdminHelpSeenFn"]);

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "paraglide") continue;
      results.push(...walkTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}

function findTopLevelDeclarationEnd(content: string, start: number, limit: number): number {
  const rest = content.slice(start, limit);
  const nextTopLevel = rest
    .slice(1)
    .search(/\n(?:export |async function |function |const |class |interface |type )/);
  if (nextTopLevel === -1) return limit;
  return start + 1 + nextTopLevel;
}

function extractServerFnBlocks(
  fileContents: Array<{ file: string; content: string }>,
): ServerFnBlock[] {
  const blocks: ServerFnBlock[] = [];
  for (const { file, content } of fileContents) {
    if (!file.endsWith("server-fns.ts")) continue;
    const matches = [...content.matchAll(SERVER_FN_START_PATTERN)];
    matches.forEach((match, index) => {
      const name = match[1];
      const method = match[2];
      if (!name || (method !== "GET" && method !== "POST")) return;
      const start = match.index ?? 0;
      const nextStart = matches[index + 1]?.index ?? content.length;
      const end = findTopLevelDeclarationEnd(content, start, nextStart);
      blocks.push({ name, method, file, body: content.slice(start, end) });
    });
  }
  return blocks;
}

function collectAdminImportedServerFnNames(
  fileContents: Array<{ file: string; content: string }>,
): Set<string> {
  const names = new Set<string>();
  for (const { file, content } of fileContents) {
    const isAdminUiFile =
      file.startsWith("routes/admin/") ||
      file.startsWith("components/admin/") ||
      file.includes("/admin/");
    if (!isAdminUiFile) continue;
    for (const match of content.matchAll(
      /import\s*\{([^}]*)\}\s*from\s*["'][^"']*server-fns["']/gs,
    )) {
      for (const part of (match[1] ?? "").split(",")) {
        const imported = part
          .trim()
          .split(/\s+as\s+/)[0]
          ?.trim();
        if (imported) names.add(imported);
      }
    }
  }
  return names;
}

describe("Permission guard coverage and catalogue alignment", () => {
  const srcFiles = walkTsFiles(SRC_DIR);
  const fileContents = srcFiles.map((file) => ({
    file: path.relative(SRC_DIR, file),
    content: fs.readFileSync(file, "utf8"),
  }));
  const serverFnBlocks = extractServerFnBlocks(fileContents);

  it("ensures legacy requireStaffActor, canManageResource, and isStaffActor are removed from src/", () => {
    const legacyPatterns = [/\brequireStaffActor\b/, /\bcanManageResource\b/, /\bisStaffActor\b/];
    const violations: string[] = [];

    for (const { file, content } of fileContents) {
      for (const pattern of legacyPatterns) {
        if (pattern.test(content)) {
          violations.push(`${file} matches ${pattern.source}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("ensures every permission key referenced in server guards exists in PERMISSION_CATALOGUE", () => {
    const guardCallPattern =
      /(?:requirePermission|hasPermission)\([^;]*?["']([a-z0-9_]+\.[a-z0-9_]+(?:\.[a-z0-9_]+)?)["']\s*,?\s*\)|\badminHandler\(\s*["']([a-z0-9_]+\.[a-z0-9_]+(?:\.[a-z0-9_]+)?)["']\s*,/g;
    const arrayGuardPattern =
      /(?:requireAnyPermission|hasAnyPermission)\([^;]*?\[([^\]]*)\]|\badminAnyHandler\(\s*\[([^\]]*)\]/g;
    const keyLiteralPattern = /["']([a-z0-9_]+\.[a-z0-9_]+(?:\.[a-z0-9_]+)?)["']/g;

    const unknownKeys: string[] = [];
    const referencedKeys = new Set<string>();

    for (const { file, content } of fileContents) {
      for (const match of content.matchAll(guardCallPattern)) {
        const key = match[1] ?? match[2];
        if (!key) continue;
        referencedKeys.add(key);
        if (!isPermissionKey(key)) {
          unknownKeys.push(`${file}: ${key}`);
        }
      }
      for (const match of content.matchAll(arrayGuardPattern)) {
        const body = match[1] ?? match[2] ?? "";
        for (const keyMatch of body.matchAll(keyLiteralPattern)) {
          const key = keyMatch[1];
          if (!key) continue;
          referencedKeys.add(key);
          if (!isPermissionKey(key)) {
            unknownKeys.push(`${file}: ${key}`);
          }
        }
      }
    }

    expect(unknownKeys).toEqual([]);

    // Every catalogue key must be referenced by a guard or scope predicate in src/
    const exemptKeys = new Set<string>(["members.member.manage_lifetime"]);
    const unreferencedCatalogueKeys = ALL_PERMISSION_KEYS.filter(
      (key) => !exemptKeys.has(key) && !referencedKeys.has(key),
    );
    expect(unreferencedCatalogueKeys).toEqual([]);
  });

  it("requires permission guards on admin server functions", () => {
    const adminBlocks = serverFnBlocks.filter((block) => /AdminFn$/.test(block.name));
    expect(adminBlocks.length).toBeGreaterThan(0);
    const violations = adminBlocks
      .filter((block) => !SERVER_FN_PERMISSION_PATTERN.test(block.body))
      .map((block) => `${block.file}: ${block.name}`);

    expect(violations).toEqual([]);
  });

  it("requires permission checks on server functions imported by admin routes", () => {
    const importedNames = collectAdminImportedServerFnNames(fileContents);
    expect(importedNames.size).toBeGreaterThan(0);
    const violations: string[] = [];

    for (const name of importedNames) {
      if (ADMIN_AUTH_ONLY_SERVER_FNS.has(name)) continue;
      const blocks = serverFnBlocks.filter((block) => block.name === name);
      for (const block of blocks) {
        if (!SERVER_FN_PERMISSION_PATTERN.test(block.body)) {
          violations.push(
            `${block.file}: ${block.name} is imported by an admin route without a permission check`,
          );
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("keeps unauthenticated POST server functions on the reviewed allowlist", () => {
    expect(serverFnBlocks.length).toBeGreaterThan(250);
    const publicPosts = Array.from(
      new Set(
        serverFnBlocks
          .filter((block) => block.method === "POST" && !SERVER_FN_AUTH_PATTERN.test(block.body))
          .map((block) => block.name),
      ),
    ).sort();

    const missingFromAllowlist = publicPosts.filter((name) => !PUBLIC_POST_SERVER_FNS.has(name));
    const staleAllowlistEntries = Array.from(PUBLIC_POST_SERVER_FNS).filter(
      (name) => !publicPosts.includes(name),
    );

    expect(missingFromAllowlist).toEqual([]);
    expect(staleAllowlistEntries).toEqual([]);
  });
});
