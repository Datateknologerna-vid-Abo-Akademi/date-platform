import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const MIGRATIONS_DIR = path.join(ROOT, "migrations");
const MEMBERS_GDPR_ERASURE_PATH = path.join(ROOT, "src/features/members/services/gdpr-erasure.ts");

type GdprDisposition =
  | { kind: "erased"; schemaVar: string; helperName?: string; note: string }
  | { kind: "retained"; note: string }
  | { kind: "config"; note: string };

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
    kind: "erased",
    schemaVar: "passkeyCredentials",
    note: "Legacy passkeys deleted",
  },
  auth_backup_codes: {
    kind: "erased",
    schemaVar: "authBackupCodes",
    note: "Backup codes deleted",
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
    note: "Tokens revoked on erasure",
  },
  agent_handle_mappings: {
    kind: "erased",
    schemaVar: "agentHandleMappings",
    note: "Pseudonymous handle mappings deleted",
  },
  alumni_submissions: {
    kind: "erased",
    schemaVar: "alumniSubmissions",
    note: "Alumni submission PII redacted",
  },
  alumni_update_tokens: {
    kind: "erased",
    schemaVar: "alumniUpdateTokens",
    note: "Alumni update tokens deleted",
  },
  ctf_guesses: { kind: "erased", schemaVar: "ctfGuesses", note: "Member guess history deleted" },
  event_attendees: {
    kind: "erased",
    schemaVar: "eventAttendees",
    note: "Attendee PII anonymized while preserving seat count",
  },
  feedback_submissions: {
    kind: "erased",
    schemaVar: "feedbackSubmissions",
    note: "Submitter email cleared while preserving feedback message",
  },
  functionary_assignments: {
    kind: "erased",
    schemaVar: "functionaryAssignments",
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

  it("verifies every erased table is actually mutated inside anonymizeGdprDataByEmail", () => {
    const source = fs.readFileSync(MEMBERS_GDPR_ERASURE_PATH, "utf8");
    const fnStart = source.indexOf("export async function anonymizeGdprDataByEmail");
    expect(fnStart).toBeGreaterThan(-1);
    const nextExport = source.indexOf("\nexport ", fnStart + 1);
    const fnBody = nextExport === -1 ? source.slice(fnStart) : source.slice(fnStart, nextExport);

    const unreferenced: string[] = [];
    for (const [tableName, entry] of Object.entries(GDPR_TABLE_MANIFEST)) {
      if (entry.kind !== "erased") continue;
      if (entry.helperName) {
        const helperPattern = new RegExp(`\\b${entry.helperName}\\s*\\(`);
        if (!helperPattern.test(fnBody)) {
          unreferenced.push(`${tableName} (${entry.helperName})`);
        }
        continue;
      }
      const mutationPattern = new RegExp(`\\.(?:update|delete)\\(\\s*${entry.schemaVar}\\s*\\)`);
      if (!mutationPattern.test(fnBody)) {
        unreferenced.push(`${tableName} (${entry.schemaVar})`);
      }
    }

    expect(unreferenced).toEqual([]);
  });
});
