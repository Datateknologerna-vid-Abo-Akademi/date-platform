import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Initial schema migration SQL and import fixes", () => {
  it("includes the news_posts FK and snapshot-named unique indexes in 0000_init.sql", () => {
    const sql = fs.readFileSync(path.join(ROOT, "migrations/0000_init.sql"), "utf8");
    expect(sql).toContain(
      "FOREIGN KEY (`category_id`) REFERENCES `news_categories`(`id`) ON UPDATE no action ON DELETE set null",
    );
    expect(sql).toContain("CREATE UNIQUE INDEX `passkey_credentials_credential_id_unique`");
    expect(sql).toContain("CREATE UNIQUE INDEX `agent_oauth_clients_client_id_unique`");
    expect(sql).toContain("CREATE UNIQUE INDEX `agent_access_tokens_token_hash_unique`");
    expect(sql).not.toContain("`staff_groups_json`");
  });

  it("hashes legacy alumni update tokens during Django import", () => {
    const rawToken = "11111111-2222-3333-4444-555555555555";
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "alumni.alumniupdatetoken",
          pk: 3,
          fields: {
            token: rawToken,
            email: "Alum@Example.Test",
            created_at: "2026-12-10T10:00:00Z",
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );
    const tokenSql =
      report.statements.find((statement) => statement.table === "alumni_update_tokens")?.sql ?? "";
    const expectedHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    expect(tokenSql).not.toContain(rawToken);
    expect(tokenSql).toContain(expectedHash);
    expect(tokenSql).toContain("alum@example.test");
  });
});
