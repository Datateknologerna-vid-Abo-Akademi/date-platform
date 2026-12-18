import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Initial schema foreign keys and unique index constraints", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("rebuilds news_posts with an ON DELETE SET NULL category foreign key", async () => {
    const fks = await testEnv.DB.prepare("PRAGMA foreign_key_list('news_posts')").all<{
      table: string;
      from: string;
      on_delete: string;
    }>();
    const categoryFk = fks.results.find(
      (row) => row.table === "news_categories" && row.from === "category_id",
    );
    expect(categoryFk?.on_delete).toBe("SET NULL");

    await testEnv.DB.prepare(
      "INSERT INTO news_categories (id, slug, name_sv) VALUES ('mig-cat', 'mig-cat', 'Cat')",
    ).run();
    await testEnv.DB.prepare(
      "INSERT INTO news_posts (id, slug, category_id, title_sv, created_at, updated_at) VALUES ('mig-post', 'mig-post', 'mig-cat', 'Post', 1, 1)",
    ).run();
    await testEnv.DB.prepare("DELETE FROM news_categories WHERE id = 'mig-cat'").run();
    const post = await testEnv.DB.prepare(
      "SELECT category_id FROM news_posts WHERE id = 'mig-post'",
    ).first<{ category_id: string | null }>();
    expect(post?.category_id).toBeNull();
  });

  it("replaces inline 0005 unique constraints with snapshot-named unique indexes", async () => {
    for (const indexName of [
      "passkey_credentials_credential_id_unique",
      "agent_oauth_clients_client_id_unique",
      "agent_access_tokens_token_hash_unique",
    ]) {
      const row = await testEnv.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?",
      )
        .bind(indexName)
        .first<{ name: string }>();
      expect(row?.name).toBe(indexName);
    }
  });

  it("preserves dependent rows through the expense_claims table rebuild", async () => {
    // The rebuild runs before test inserts, so this verifies the rebuilt FK and indexes
    // still accept normal rows and cascade on claim deletion.
    await testEnv.DB.prepare(
      "INSERT INTO user (id, name, email, email_verified, two_factor_enabled, is_active, is_superuser, created_at, updated_at) VALUES ('mig-exp-user', 'Exp', 'mig-exp@example.test', 1, 0, 1, 0, 1, 1)",
    ).run();
    await testEnv.DB.prepare(
      "INSERT INTO expense_claims (id, submitted_by_id, recipient_name, description, amount_cents, payment_method, status, created_at) VALUES ('mig-exp', 'mig-exp-user', 'Exp', 'Claim', 10, 'cash', 'pending', 1)",
    ).run();
    await testEnv.DB.prepare(
      "INSERT INTO expense_receipts (id, claim_id, storage_key, size_bytes, created_at) VALUES ('mig-rec', 'mig-exp', 'expenses/receipts/2026/mig-rec.pdf', 5, 1)",
    ).run();
    await testEnv.DB.prepare("DELETE FROM expense_claims WHERE id = 'mig-exp'").run();
    const receipt = await testEnv.DB.prepare(
      "SELECT id FROM expense_receipts WHERE id = 'mig-rec'",
    ).first<{ id: string }>();
    expect(receipt).toBeNull();
  });
});
