import { sql } from "drizzle-orm";
import type { GdprErasureContext, GdprExportContext } from "@/platform/gdpr/types";
import { alumniEmailRecipients, alumniSubmissions, alumniUpdateTokens } from "./schema";

export interface GdprAlumniSubmissionRow {
  id: string;
  email: string;
  fullName: string;
  graduationYear: number | null;
  operation: string;
  payloadJson: string;
  createdAt: Date;
}

export interface GdprAlumniEmailRecipientRow {
  id: string;
  email: string;
}

export interface AlumniGdprExportData {
  alumniSubmissions: GdprAlumniSubmissionRow[];
  alumniEmailRecipients: GdprAlumniEmailRecipientRow[];
}

export async function exportAlumniGdprData(ctx: GdprExportContext): Promise<AlumniGdprExportData> {
  const { db, subject } = ctx;
  const { normalizedEmail } = subject;

  const [submissionRows, recipientRows] = await Promise.all([
    db
      .select({
        id: alumniSubmissions.id,
        email: alumniSubmissions.email,
        fullName: alumniSubmissions.fullName,
        graduationYear: alumniSubmissions.graduationYear,
        operation: alumniSubmissions.operation,
        payloadJson: alumniSubmissions.payloadJson,
        createdAt: alumniSubmissions.createdAt,
      })
      .from(alumniSubmissions)
      .where(sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`),
    db
      .select({
        id: alumniEmailRecipients.id,
        email: alumniEmailRecipients.email,
      })
      .from(alumniEmailRecipients)
      .where(sql`LOWER(${alumniEmailRecipients.email}) = ${normalizedEmail}`),
  ]);

  return {
    alumniSubmissions: submissionRows,
    alumniEmailRecipients: recipientRows,
  };
}

export async function anonymizeAlumniGdprData(ctx: GdprErasureContext): Promise<void> {
  if (ctx.dryRun) return;
  const { db, normalizedEmail } = ctx;

  await db.batch([
    db
      .update(alumniSubmissions)
      .set({
        email: sql`'deleted-' || ${alumniSubmissions.id} || '@anonymized.invalid'`,
        fullName: "Deleted User",
        graduationYear: null,
        payloadJson: "{}",
      })
      .where(sql`LOWER(${alumniSubmissions.email}) = ${normalizedEmail}`),
    db
      .delete(alumniUpdateTokens)
      .where(sql`LOWER(${alumniUpdateTokens.email}) = ${normalizedEmail}`),
    db
      .delete(alumniEmailRecipients)
      .where(sql`LOWER(${alumniEmailRecipients.email}) = ${normalizedEmail}`),
  ]);
}
