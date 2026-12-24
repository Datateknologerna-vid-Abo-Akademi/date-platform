import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const MIGRATIONS_DIR = path.join(ROOT, "migrations");
const MEMBERS_GDPR_EXPORT_REL = "src/features/members/services/gdpr-export.ts";
const MEMBERS_GDPR_ERASURE_REL = "src/features/members/services/gdpr-erasure.ts";
const MEMBERS_GDPR_ERASURE_PATH = path.join(ROOT, MEMBERS_GDPR_ERASURE_REL);

type GdprDisposition =
  | {
      kind: "erased";
      schemaVar: string;
      modulePath?: string;
      calledFromOrchestrator?: string;
      helperName?: string;
      note: string;
    }
  | { kind: "retained"; note: string }
  | { kind: "config"; note: string }
  | { kind: "deprecated"; note: string };

/**
 * Every table with a foreign key to `user.id` or an `*email*` column must be
 * classified here so adding a new feature table cannot silently omit PII from
 * GDPR export/erasure.
 */
const GDPR_TABLE_MANIFEST: Record<string, GdprDisposition> = {
  user: { kind: "erased", schemaVar: "user", note: "Core user row anonymized in place" },
  member_profiles: {
    kind: "erased",
    schemaVar: "memberProfiles",
    note: "Member profile fields anonymized and gdprAnonymizedAt recorded",
  },
  session: { kind: "erased", schemaVar: "session", note: "Sessions deleted on erasure" },
  account: { kind: "erased", schemaVar: "account", note: "Credentials/OAuth links deleted" },
  two_factor: { kind: "erased", schemaVar: "twoFactor", note: "TOTP secrets deleted" },
  passkey: { kind: "erased", schemaVar: "passkey", note: "Browser passkeys deleted" },
  passkey_credentials: {
    kind: "deprecated",
    note: "Unused legacy passkey table (no longer read or written by app code); scheduled for follow-up drop migration after rollout",
  },
  auth_backup_codes: {
    kind: "deprecated",
    note: "Unused legacy backup-code table (no longer read or written by app code); scheduled for follow-up drop migration after rollout",
  },
  staff_group_members: {
    kind: "erased",
    schemaVar: "staffGroupMembers",
    note: "Group memberships deleted (assigned_by is audit metadata)",
  },
  member_permissions: {
    kind: "erased",
    schemaVar: "memberPermissions",
    note: "Direct permissions deleted (granted_by is audit metadata)",
  },
  agent_access_tokens: {
    kind: "erased",
    schemaVar: "agentAccessTokens",
    modulePath: "src/features/agentaccess/gdpr.ts",
    calledFromOrchestrator: "eraseAgentAccessGdprData",
    note: "Tokens revoked on erasure",
  },
  agent_handle_mappings: {
    kind: "erased",
    schemaVar: "agentHandleMappings",
    modulePath: "src/features/agentaccess/gdpr.ts",
    calledFromOrchestrator: "eraseAgentAccessGdprData",
    note: "Pseudonymous handle mappings deleted",
  },
  alumni_submissions: {
    kind: "erased",
    schemaVar: "alumniSubmissions",
    modulePath: "src/features/alumni/gdpr.ts",
    calledFromOrchestrator: "anonymizeAlumniGdprData",
    note: "Alumni submission PII redacted",
  },
  alumni_update_tokens: {
    kind: "erased",
    schemaVar: "alumniUpdateTokens",
    modulePath: "src/features/alumni/gdpr.ts",
    calledFromOrchestrator: "anonymizeAlumniGdprData",
    note: "Alumni update tokens deleted",
  },
  ctf_guesses: {
    kind: "erased",
    schemaVar: "ctfGuesses",
    modulePath: "src/features/ctf/gdpr.ts",
    calledFromOrchestrator: "eraseCtfGdprData",
    note: "Member guess history deleted",
  },
  event_attendees: {
    kind: "erased",
    schemaVar: "eventAttendees",
    modulePath: "src/features/events/gdpr.ts",
    calledFromOrchestrator: "anonymizeEventGdprData",
    note: "Attendee PII anonymized while preserving seat count",
  },
  feedback_submissions: {
    kind: "erased",
    schemaVar: "feedbackSubmissions",
    modulePath: "src/features/feedback/gdpr.ts",
    calledFromOrchestrator: "anonymizeFeedbackGdprData",
    note: "Submitter email cleared while preserving feedback message",
  },
  functionary_assignments: {
    kind: "erased",
    schemaVar: "functionaryAssignments",
    modulePath: "src/features/functionaries/gdpr.ts",
    calledFromOrchestrator: "anonymizeFunctionariesGdprData",
    note: "Public display name anonymized",
  },
  job_outbox: {
    kind: "erased",
    schemaVar: "jobOutbox",
    helperName: "purgeOutboxEntriesForEmail",
    note: "Pending/failed outbox entries matching recipient_email or subject_email deleted",
  },
  room_bookings: {
    kind: "erased",
    schemaVar: "roomBookings",
    modulePath: "src/features/booking/gdpr.ts",
    calledFromOrchestrator: "anonymizeBookingGdprData",
    note: "Booker name/email/title/purpose/cancelCodeHash anonymized",
  },
  admin_audit_log: {
    kind: "retained",
    note: "Security/admin audit trail (actor_user_id ON DELETE SET NULL; user row anonymized)",
  },
  attendance_changes: {
    kind: "retained",
    note: "Meeting quorum record linked only to anonymized user_id",
  },
  ctf_flags: {
    kind: "retained",
    note: "First-blood solver_id links to anonymized user_id (no raw PII column)",
  },
  events: {
    kind: "retained",
    note: "Published event author_id links to anonymized user_id",
  },
  expense_claims: {
    kind: "retained",
    note: "Accounting vouchers retained per Finnish Accounting Act (submitted_by/reviewed_by/signed_by link to anonymized user_id)",
  },
  expense_signatures: {
    kind: "retained",
    note: "Treasurer signature image config retained for accounting vouchers (created_by_id ON DELETE SET NULL)",
  },
  harassment_reports: {
    kind: "retained",
    note: "Confidential incident reports retained separately from routine member erasure",
  },
  news_posts: {
    kind: "retained",
    note: "Published news author_id links to anonymized user_id",
  },
  poll_votes: {
    kind: "retained",
    note: "Ballot uniqueness record linked only to anonymized user_id",
  },
  subscription_payments: {
    kind: "retained",
    note: "Membership accounting ledger linked only to anonymized user_id",
  },
  alumni_email_recipients: {
    kind: "config",
    note: "Association notification recipient config, not member PII",
  },
  feedback_recipients: {
    kind: "config",
    note: "Association notification recipient config, not member PII",
  },
  harassment_recipients: {
    kind: "config",
    note: "Association notification recipient config, not member PII",
  },
};

interface SnapshotTable {
  columns: Record<string, { name: string }>;
  foreignKeys?: Record<string, { tableTo: string; columnsFrom: string[] }>;
}

function extractExportedFunctionBody(source: string, functionName: string): string | null {
  const fnStart = source.indexOf(`export async function ${functionName}`);
  if (fnStart === -1) return null;
  const nextExport = source.indexOf("\nexport ", fnStart + 1);
  return nextExport === -1 ? source.slice(fnStart) : source.slice(fnStart, nextExport);
}

describe("GDPR table coverage manifest", () => {
  const journal = JSON.parse(
    fs.readFileSync(path.join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
  ) as { entries: Array<{ idx: number; tag: string }> };
  const latest = journal.entries.at(-1);
  const snapshot = JSON.parse(
    fs.readFileSync(
      path.join(
        MIGRATIONS_DIR,
        "meta",
        `${String(latest?.idx ?? 0).padStart(4, "0")}_snapshot.json`,
      ),
      "utf8",
    ),
  ) as { tables: Record<string, SnapshotTable> };

  it("accounts for every table with a user FK or email column in GDPR_TABLE_MANIFEST", () => {
    const discovered = new Set<string>();
    for (const [tableName, table] of Object.entries(snapshot.tables)) {
      const hasUserFk = Object.values(table.foreignKeys ?? {}).some((fk) => fk.tableTo === "user");
      const hasEmailCol = Object.values(table.columns).some((col) => col.name.includes("email"));
      if (tableName === "user" || hasUserFk || hasEmailCol) {
        discovered.add(tableName);
      }
    }

    const missing = [...discovered].filter((name) => !(name in GDPR_TABLE_MANIFEST)).sort();
    const stale = Object.keys(GDPR_TABLE_MANIFEST)
      .filter((name) => !discovered.has(name))
      .sort();

    expect(missing).toEqual([]);
    expect(stale).toEqual([]);
  });

  it("verifies every erased table is actually mutated inside anonymizeGdprDataByEmail or its delegated feature module", () => {
    const orchestratorSource = fs.readFileSync(MEMBERS_GDPR_ERASURE_PATH, "utf8");
    const orchestratorBody = extractExportedFunctionBody(
      orchestratorSource,
      "anonymizeGdprDataByEmail",
    );
    expect(orchestratorBody).not.toBeNull();
    if (!orchestratorBody) return;

    const moduleCache = new Map<string, string>();
    const readModule = (relPath: string): string => {
      const cached = moduleCache.get(relPath);
      if (cached !== undefined) return cached;
      const content = fs.readFileSync(path.join(ROOT, relPath), "utf8");
      moduleCache.set(relPath, content);
      return content;
    };

    const unreferenced: string[] = [];
    for (const [tableName, entry] of Object.entries(GDPR_TABLE_MANIFEST)) {
      if (entry.kind !== "erased") continue;
      if (entry.helperName) {
        const helperPattern = new RegExp(`\\b${entry.helperName}\\s*\\(`);
        if (!helperPattern.test(orchestratorBody)) {
          unreferenced.push(`${tableName} (${entry.helperName})`);
        }
        continue;
      }

      const targetModuleRel = entry.modulePath ?? MEMBERS_GDPR_ERASURE_REL;
      const mutationPattern = new RegExp(`\\.(?:update|delete)\\(\\s*${entry.schemaVar}\\s*\\)`);

      if (entry.calledFromOrchestrator) {
        const orchestratorCallPattern = new RegExp(`\\b${entry.calledFromOrchestrator}\\s*\\(`);
        if (!orchestratorCallPattern.test(orchestratorBody)) {
          unreferenced.push(
            `${tableName} (orchestrator does not call ${entry.calledFromOrchestrator})`,
          );
          continue;
        }
        const featureSource = readModule(targetModuleRel);
        const featureFnBody = extractExportedFunctionBody(
          featureSource,
          entry.calledFromOrchestrator,
        );
        if (!featureFnBody || !mutationPattern.test(featureFnBody)) {
          unreferenced.push(
            `${tableName} (${targetModuleRel}::${entry.calledFromOrchestrator} does not mutate ${entry.schemaVar})`,
          );
        }
        continue;
      }

      const targetBody =
        targetModuleRel === MEMBERS_GDPR_ERASURE_REL
          ? orchestratorBody
          : readModule(targetModuleRel);
      if (!mutationPattern.test(targetBody)) {
        unreferenced.push(`${tableName} (${entry.schemaVar} in ${targetModuleRel})`);
      }
    }

    expect(unreferenced).toEqual([]);
  });

  it("keeps gdpr-export.ts and gdpr-erasure.ts decoupled from other features' schema modules", () => {
    const crossFeatureSchemaImport =
      /from\s+["'](?:@\/features\/(?!members\/)|\.\.\/\.\.\/(?!members\/))[^"']+\/schema["']/g;
    const violations: string[] = [];

    for (const relPath of [MEMBERS_GDPR_EXPORT_REL, MEMBERS_GDPR_ERASURE_REL]) {
      const source = fs.readFileSync(path.join(ROOT, relPath), "utf8");
      const matches = source.match(crossFeatureSchemaImport);
      if (matches) {
        violations.push(`${relPath}: ${matches.join(", ")}`);
      }
    }

    expect(violations).toEqual([]);
  });
});
