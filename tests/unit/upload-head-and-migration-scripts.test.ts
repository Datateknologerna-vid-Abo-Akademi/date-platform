import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  EMPTY_SUBSCRIPTION_DRAFT,
  subscriptionDraftPayload,
} from "@/features/members/SubscriptionFields";
import {
  emptySubscriptionPaymentDraft,
  subscriptionPaymentDraftPayload,
  toPaymentDateInput,
} from "@/features/members/subscription-payment-draft";
import {
  type B2StorageConfig,
  createPresignedUploadUrl,
  headMediaObject,
} from "@/platform/storage";
import { normalizeMimeType, verifyUploadedObjectMetadata } from "@/platform/storage/uploads";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";

const baseConfig: B2StorageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-media-public",
  B2_PRIVATE_BUCKET: "date-media-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_ACCESS_KEY_ID: "003testkeyid000000000001",
  B2_SECRET_ACCESS_KEY: "K003testsecretkeyvalueforunitests000000",
};

function runTsx(args: string[]) {
  const root = path.resolve(import.meta.dirname, "../..");
  return spawnSync(process.execPath, [path.join(root, "node_modules/tsx/dist/cli.mjs"), ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
  });
}

describe("upload finalize B2 HEAD verification", () => {
  it("normalizes MIME types by dropping parameters and case", () => {
    expect(normalizeMimeType(" Image/JPEG ; charset=binary")).toBe("image/jpeg");
    expect(normalizeMimeType("application/pdf")).toBe("application/pdf");
  });

  it("rejects missing objects, size mismatches, and incompatible content types", () => {
    expect(
      verifyUploadedObjectMetadata({ contentType: "application/pdf", sizeBytes: 100 }, null),
    ).toEqual({ ok: false, code: "object_not_found" });

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "image/jpeg; charset=binary", sizeBytes: 100 },
        { contentType: "Image/JPEG", contentLength: 100 },
      ),
    ).toEqual({ ok: true });

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", sizeBytes: 100 },
        { contentType: "text/html", contentLength: 100 },
      ),
    ).toEqual({ ok: false, code: "content_type_mismatch" });

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", sizeBytes: 100 },
        { contentType: null, contentLength: 100 },
      ),
    ).toEqual({ ok: false, code: "content_type_mismatch" });

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", sizeBytes: 100 },
        { contentType: "application/pdf", contentLength: 99 },
      ),
    ).toEqual({ ok: false, code: "size_mismatch" });

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", sizeBytes: 100 },
        { contentType: "application/pdf", contentLength: null },
      ),
    ).toEqual({ ok: false, code: "size_mismatch" });

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf" },
        { contentType: "application/pdf", contentLength: null },
      ),
    ).toEqual({ ok: true });
  });

  it("signs Content-Length and Content-Type on presigned uploads when sizeBytes is supplied", async () => {
    const withSize = await createPresignedUploadUrl(
      baseConfig,
      "private",
      "expenses/receipts/2026/receipt.pdf",
      { contentType: "application/pdf", contentLength: 4321 },
    );
    const signedHeaders = new URL(withSize.url).searchParams.get("X-Amz-SignedHeaders")?.split(";");
    expect(signedHeaders).toContain("content-length");
    expect(signedHeaders).toContain("content-type");
    expect(signedHeaders).toContain("host");

    const withoutSize = await createPresignedUploadUrl(
      baseConfig,
      "private",
      "expenses/receipts/2026/receipt.pdf",
      { contentType: "application/pdf" },
    );
    expect(
      new URL(withoutSize.url).searchParams.get("X-Amz-SignedHeaders")?.split(";"),
    ).not.toContain("content-length");
  });

  it("reads HEAD metadata, returns null on 404, and throws on other failures", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response(null, { status: 404 })) as typeof fetch;
      expect(await headMediaObject(baseConfig, "private", "expenses/receipts/a.pdf")).toBeNull();

      globalThis.fetch = (async () =>
        new Response(null, {
          status: 200,
          headers: {
            "Content-Type": "image/jpeg; charset=binary",
            "Content-Length": "123",
            ETag: '"etag-1"',
          },
        })) as typeof fetch;
      expect(await headMediaObject(baseConfig, "public", "gallery/photo.jpg")).toEqual({
        bucket: "date-media-public",
        key: "date/public/gallery/photo.jpg",
        etag: '"etag-1"',
        contentType: "image/jpeg; charset=binary",
        contentLength: 123,
      });

      globalThis.fetch = (async () => new Response(null, { status: 200 })) as typeof fetch;
      expect(await headMediaObject(baseConfig, "private", "expenses/receipts/b.pdf")).toEqual({
        bucket: "date-media-private",
        key: "date/media/expenses/receipts/b.pdf",
        etag: null,
        contentType: null,
        contentLength: null,
      });

      globalThis.fetch = (async () => new Response(null, { status: 403 })) as typeof fetch;
      await expect(
        headMediaObject(baseConfig, "private", "expenses/receipts/c.pdf"),
      ).rejects.toThrow("Backblaze B2 HEAD failed (403)");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Django migration mapper membership types and profile upserts", () => {
  it("does not reference skipped membership types from member profiles or publication allowlists", () => {
    const fixture: DjangoDumpObject[] = [
      {
        model: "members.membershiptype",
        pk: 6,
        fields: { name: "Broken Type", permission_profile: 99 },
      },
      {
        model: "members.member",
        pk: 1,
        fields: {
          username: "broken-member",
          email: "broken-member@example.test",
          first_name: "Broken",
          last_name: "Member",
          phone: "+358401234567",
          address: "Street 1",
          zip_code: "20500",
          city: "Åbo",
          country: "Finland",
          year_of_admission: 2024,
          is_active: true,
          membership_type: 6,
          date_joined: "2024-09-01T10:00:00Z",
        },
      },
      {
        model: "publications.publicationcollection",
        pk: 2,
        fields: {
          slug: "members-only",
          title: "Members only",
          visibility: "membership",
          allowed_membership_types: [6, ["Broken Type", "members", "membershiptype"]],
          is_active: true,
        },
      },
    ];

    const report = mapDjangoDumpToD1Sql(fixture, "date", 1_760_000_000_000);
    expect(report.counts.membershipTypes).toBe(0);
    expect(report.counts.skipped).toBe(1);
    expect(report.counts.publicationCollectionAllowedTypes).toBe(0);

    const membershipTypeSql = report.statements
      .filter((entry) => entry.table === "membership_types")
      .map((entry) => entry.sql)
      .join("\n");
    expect(membershipTypeSql).not.toContain("legacy_mt_6");

    const profileSql = report.statements.find((entry) => entry.table === "member_profiles")?.sql;
    expect(profileSql).toBeDefined();
    expect(profileSql).not.toContain("legacy_mt_6");
    expect(profileSql).toContain("2024, NULL, 0,");
    expect(
      report.warnings.some((warning) => warning.includes("references membership_type 6")),
    ).toBe(true);
    expect(
      report.warnings.some((warning) =>
        warning.includes("unrecognized or skipped allowed_membership_types"),
      ),
    ).toBe(true);
  });

  it("upserts every member profile column on conflict", () => {
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "members.member",
          pk: 7,
          fields: {
            username: "profile-member",
            email: "profile-member@example.test",
            first_name: "Profile",
            last_name: "Member",
            phone: "+358401234567",
            address: "Street 1",
            zip_code: "20500",
            city: "Åbo",
            country: "Finland",
            year_of_admission: 2023,
            is_active: true,
            date_joined: "2023-09-01T10:00:00Z",
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );
    const profileSql =
      report.statements.find((entry) => entry.table === "member_profiles")?.sql ?? "";
    for (const column of [
      "first_name",
      "last_name",
      "phone",
      "address",
      "postal_code",
      "city",
      "country",
      "year_of_admission",
      "membership_type_id",
      "archive_access_eligible",
      "updated_at",
    ]) {
      expect(profileSql).toContain(`${column} = excluded.${column}`);
    }
  });
});

describe("migration and permission sync scripts keep stdout pure SQL", () => {
  it("writes only SQL to stdout and the JSON summary to stderr when no --out is given", () => {
    const permissionsResult = runTsx(["scripts/permissions/sync.ts", "--association", "date"]);
    expect(permissionsResult.status, permissionsResult.stderr).toBe(0);
    expect(
      permissionsResult.stdout.startsWith("-- Generated by date-platform permissions:sync"),
    ).toBe(true);
    expect(permissionsResult.stdout).not.toContain('"statementCount"');
    expect(permissionsResult.stderr).toContain('"statementCount"');

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-migrate-stdout-"));
    try {
      const inputPath = path.join(tempDir, "dump.json");
      fs.writeFileSync(inputPath, "[]", "utf8");
      const migrateResult = runTsx([
        "scripts/migrate-from-django/index.ts",
        "--input",
        inputPath,
        "--association",
        "date",
      ]);
      expect(migrateResult.status, migrateResult.stderr).toBe(0);
      expect(
        migrateResult.stdout.startsWith("-- Generated by date-platform migrate-from-django"),
      ).toBe(true);
      expect(migrateResult.stdout).not.toContain('"statementCount"');
      expect(migrateResult.stderr).toContain('"statementCount"');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("subscription form payload validation", () => {
  it("parses strict prices with dot or comma decimals and rejects trailing junk", () => {
    expect(
      subscriptionDraftPayload({ ...EMPTY_SUBSCRIPTION_DRAFT, name: "Plan", priceEur: "12,50" }),
    ).toEqual({
      ok: true,
      name: "Plan",
      priceCents: 1250,
      doesExpire: true,
      renewalScale: "year",
      renewalPeriod: 1,
    });

    const base = { ...EMPTY_SUBSCRIPTION_DRAFT, name: "Plan" };
    expect(subscriptionDraftPayload({ ...base, priceEur: "12.345" })).toMatchObject({
      ok: true,
      priceCents: 1235,
    });
    for (const bad of ["", "12abc", "1.2.3", "-5", "NaN", "1e3", "12,"]) {
      expect(subscriptionDraftPayload({ ...base, priceEur: bad })).toEqual({
        ok: false,
        error: "Enter a valid non-negative price.",
      });
    }
    for (const badPeriod of ["1abc", "1.5", "0", "101", "-1"]) {
      expect(subscriptionDraftPayload({ ...base, renewalPeriod: badPeriod })).toEqual({
        ok: false,
        error: "Renewal period must be a whole number between 1 and 100.",
      });
    }
  });

  it("validates payment decimals and dates before building ISO timestamps", () => {
    const draft = emptySubscriptionPaymentDraft(new Date("2026-12-17T10:00:00Z"));
    expect(draft.datePaid).toBe("2026-12-17");
    expect(draft.dateExpires).toBe("2027-12-17");

    expect(toPaymentDateInput("not-a-date")).toBe("");
    expect(toPaymentDateInput(null)).toBe("");
    expect(toPaymentDateInput(new Date("2026-09-01T12:00:00Z"))).toBe("2026-09-01");

    const base = {
      userId: "user-1",
      subscriptionId: "sub-1",
      datePaid: "2026-09-01",
      dateExpires: "2027-09-01",
      lifetime: false,
      amountPaidEur: "",
    };
    expect(
      subscriptionPaymentDraftPayload(
        { ...base, amountPaidEur: "11,75" },
        { requireAssignment: true },
      ),
    ).toEqual({
      ok: true,
      userId: "user-1",
      subscriptionId: "sub-1",
      datePaid: "2026-09-01T12:00:00.000Z",
      dateExpires: "2027-09-01T23:59:59.000Z",
      amountPaidCents: 1175,
    });
    expect(
      subscriptionPaymentDraftPayload(
        { ...base, datePaid: "2026-02-31" },
        { requireAssignment: true },
      ),
    ).toEqual({ ok: false, error: "Enter a valid payment date." });
    expect(
      subscriptionPaymentDraftPayload(
        { ...base, dateExpires: "2026-13-01" },
        { requireAssignment: true },
      ),
    ).toEqual({ ok: false, error: "Enter a valid expiry date." });
    expect(
      subscriptionPaymentDraftPayload(
        { ...base, dateExpires: "2025-09-01" },
        { requireAssignment: true },
      ),
    ).toEqual({ ok: false, error: "Expiry date cannot be before the payment date." });
    expect(
      subscriptionPaymentDraftPayload(
        { ...base, dateExpires: "2026-09-01" },
        { requireAssignment: true },
      ),
    ).toMatchObject({ ok: true, dateExpires: "2026-09-01T23:59:59.000Z" });
    for (const badAmount of ["12abc", "1.2.3", "-5", "NaN"]) {
      expect(
        subscriptionPaymentDraftPayload(
          { ...base, amountPaidEur: badAmount },
          { requireAssignment: true },
        ),
      ).toEqual({ ok: false, error: "Enter a valid non-negative amount." });
    }
  });
});
