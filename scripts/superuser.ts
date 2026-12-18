#!/usr/bin/env tsx
/**
 * Django-style CLI for creating, granting, revoking, and listing superusers in D1.
 * Superuser status cannot be granted or revoked from the web admin UI; all changes
 * go through this CLI with explicit confirmation and are recorded in `admin_audit_log`.
 *
 * Usage:
 *   pnpm createsuperuser [--remote -c .cloudflare/output/v1/workers/default/worker.config.json]
 *   pnpm superuser create [--username <u>] [--email <e>] [--name <n>] [--remote -c <cfg>]
 *   pnpm superuser grant <username-or-email> [--remote -c <cfg>] [--yes]
 *   pnpm superuser revoke <username-or-email> [--remote -c <cfg>] [--yes]
 *   pnpm superuser list [--remote -c <cfg>]
 */
import readline from "node:readline";
import { parseArgs as parseCliArgs } from "node:util";
import { hashPassword } from "better-auth/crypto";
import { type D1ExecResult, executeD1Sql, resolveD1DatabaseId } from "./d1-exec.mjs";
import {
  buildCheckConflictsSql,
  buildCreateSuperuserSql,
  buildGrantSuperuserSql,
  buildListSuperusersSql,
  buildLookupUserSql,
  buildRevokeSuperuserSql,
  type SuperuserUserRecord,
  validateSuperuserEmail,
  validateSuperuserPassword,
  validateSuperuserUsername,
} from "./lib/superuser-sql";

interface D1TargetOptions {
  databaseId: string;
  remote: boolean;
  configPath?: string;
  persistTo?: string;
}

function printUsage(): void {
  console.error(
    [
      "Usage:",
      "  pnpm createsuperuser [options]",
      "  pnpm superuser create [--username <u>] [--email <e>] [--name <n>] [target options]",
      "  pnpm superuser grant <username-or-email> [target options] [--yes]",
      "  pnpm superuser revoke <username-or-email> [target options] [--yes]",
      "  pnpm superuser list [target options]",
      "",
      "Target options:",
      "  --local                 Target local D1 state (.cloudflare/state, default)",
      "  --remote                Target remote Cloudflare D1",
      "  --config <path>         Worker config or target JSON (e.g. .cloudflare/output/v1/workers/default/worker.config.json)",
      "  --database <uuid>       D1 database ID (optional when --config or --local is used)",
      "  --persist-to <dir>      Local D1 persistence directory",
      "  --dry-run               Print planned action without modifying D1",
      "  --yes                   Skip interactive confirmation for grant/revoke",
    ].join("\n"),
  );
}

function runD1Command<T = Record<string, unknown>>(
  target: D1TargetOptions,
  sql: string,
): D1ExecResult<T>[] {
  return executeD1Sql<T>({
    sql,
    databaseId: target.databaseId,
    remote: target.remote,
    persistTo: target.persistTo,
  });
}

function runD1File(target: D1TargetOptions, statements: readonly string[]): void {
  const content = ["PRAGMA foreign_keys = ON;", ...statements, ""].join("\n");
  executeD1Sql({
    sql: content,
    databaseId: target.databaseId,
    remote: target.remote,
    persistTo: target.persistTo,
  });
}

function promptLine(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer);
    });
    rl.on("error", reject);
  });
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      let data = "";
      process.stdin.setEncoding("utf8");
      process.stdin.on("data", (chunk) => {
        data += chunk;
      });
      process.stdin.on("end", () => resolve(data.replace(/\r?\n$/, "")));
      process.stdin.on("error", reject);
      return;
    }

    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let value = "";
    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        stdin.setRawMode(Boolean(wasRaw));
        stdin.pause();
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        stdin.setRawMode(Boolean(wasRaw));
        stdin.pause();
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
        reject(new Error("Aborted by user."));
      } else if (ch === "\u007f" || ch === "\b") {
        if (value.length > 0) {
          value = value.slice(0, -1);
        }
      } else {
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

function formatTargetLabel(target: D1TargetOptions): string {
  const mode = target.remote ? "REMOTE" : "LOCAL";
  const cfg = target.configPath ? ` (${target.configPath})` : "";
  return `${mode} D1 "${target.databaseId}"${cfg}`;
}

async function handleList(target: D1TargetOptions): Promise<void> {
  const results = runD1Command<SuperuserUserRecord>(target, buildListSuperusersSql());
  const rows = results[0]?.results ?? [];
  console.log(`Superusers on ${formatTargetLabel(target)}: ${rows.length}`);
  if (rows.length === 0) return;
  for (const row of rows) {
    const status = Number(row.is_active) === 1 ? "active" : "inactive";
    const mfa = Number(row.two_factor_enabled) === 1 ? "2FA" : "no-2FA";
    console.log(
      `  - ${row.username ?? "(no username)"} <${row.email}> [${status}, ${mfa}] (${row.name})`,
    );
  }
}

async function handleCreate(
  target: D1TargetOptions,
  args: { username?: string; email?: string; name?: string },
  dryRun: boolean,
): Promise<void> {
  console.log(`Creating superuser on ${formatTargetLabel(target)}`);
  const rawUsername =
    typeof args.username === "string" ? args.username : await promptLine("Username: ");
  const username = validateSuperuserUsername(rawUsername);

  const rawEmail = typeof args.email === "string" ? args.email : await promptLine("Email: ");
  const email = validateSuperuserEmail(rawEmail);

  const rawName =
    typeof args.name === "string" ? args.name : await promptLine(`Display name [${username}]: `);
  const name = rawName.trim() || username;

  const conflictRes = runD1Command<{ id: string; username: string | null; email: string }>(
    target,
    buildCheckConflictsSql(username, email),
  );
  const existing = conflictRes[0]?.results ?? [];
  if (existing.length > 0) {
    const match = existing[0];
    throw new Error(
      `A user with that username or email already exists (${match?.username ?? "-"} / ${match?.email}). Use \`pnpm superuser grant ${username}\` to promote them instead.`,
    );
  }

  let password: string;
  if (process.stdin.isTTY) {
    const first = validateSuperuserPassword(await promptHidden("Password (min 8 chars): "));
    const second = await promptHidden("Password (again): ");
    if (first !== second) {
      throw new Error("Passwords did not match.");
    }
    password = first;
  } else {
    password = validateSuperuserPassword(await promptHidden(""));
  }

  const passwordHash = await hashPassword(password);
  const { userId, statements } = buildCreateSuperuserSql({
    username,
    email,
    name,
    passwordHash,
  });

  if (dryRun) {
    console.log(
      `[dry-run] Would create superuser "${username}" <${email}> (id=${userId}) on ${formatTargetLabel(target)} (${statements.length} SQL statements).`,
    );
    return;
  }

  runD1File(target, statements);
  console.log(`Superuser "${username}" <${email}> created on ${formatTargetLabel(target)}.`);
}

async function handleGrantOrRevoke(
  mode: "grant" | "revoke",
  identifier: string,
  target: D1TargetOptions,
  options: { dryRun: boolean; yes: boolean },
): Promise<void> {
  const lookup = runD1Command<SuperuserUserRecord>(target, buildLookupUserSql(identifier));
  const matches = lookup[0]?.results ?? [];
  if (matches.length === 0) {
    throw new Error(`No user found matching "${identifier}" on ${formatTargetLabel(target)}.`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple users matched "${identifier}". Specify the exact email address instead.`,
    );
  }
  const record = matches[0];
  if (!record) {
    throw new Error(`No user found matching "${identifier}".`);
  }

  const isCurrentlySuperuser = Number(record.is_superuser) === 1;
  const label = record.username || record.email;
  console.log(
    `Target on ${formatTargetLabel(target)}: ${record.username ?? "(no username)"} <${record.email}> (${record.name}, active=${Number(record.is_active) === 1}, superuser=${isCurrentlySuperuser})`,
  );

  if (mode === "grant" && isCurrentlySuperuser) {
    console.log(`"${label}" is already a superuser. Nothing to change.`);
    return;
  }
  if (mode === "revoke" && !isCurrentlySuperuser) {
    console.log(`"${label}" is not a superuser. Nothing to change.`);
    return;
  }

  if (options.dryRun) {
    console.log(
      `[dry-run] Would ${mode} superuser status for "${label}" (${record.id}) on ${formatTargetLabel(target)}.`,
    );
    return;
  }

  if (!options.yes) {
    const expected = record.username || record.email;
    const prompt =
      mode === "grant"
        ? `Type "${expected}" to confirm GRANTING superuser status: `
        : `Type "${expected}" to confirm REVOKING superuser status: `;
    const answer = (await promptLine(prompt)).trim();
    if (answer !== expected) {
      throw new Error("Confirmation did not match. Aborted.");
    }
  }

  if (mode === "grant") {
    const statements = buildGrantSuperuserSql({
      userId: record.id,
      username: record.username,
      email: record.email,
    });
    runD1File(target, statements);
    console.log(`Granted superuser status to "${label}" on ${formatTargetLabel(target)}.`);
    return;
  }

  const { updateSql, auditSql } = buildRevokeSuperuserSql({
    userId: record.id,
    username: record.username,
    email: record.email,
  });
  const updateRes = runD1Command<{ id: string }>(target, updateSql);
  const updatedRows = updateRes[0]?.results ?? [];
  if (updatedRows.length === 0) {
    throw new Error("Refused: cannot revoke superuser status from the last active superuser.");
  }
  runD1File(target, [auditSql]);
  console.log(`Revoked superuser status from "${label}" on ${formatTargetLabel(target)}.`);
}

async function main(): Promise<void> {
  const { values, positionals } = parseCliArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h", default: false },
      local: { type: "boolean", default: false },
      remote: { type: "boolean", default: false },
      config: { type: "string", short: "c" },
      database: { type: "string", short: "d" },
      "persist-to": { type: "string" },
      "dry-run": { type: "boolean", default: false },
      yes: { type: "boolean", short: "y", default: false },
      username: { type: "string" },
      email: { type: "string" },
      name: { type: "string" },
    },
  });
  const subcommand = positionals[0] ?? "";

  if (!subcommand || values.help) {
    printUsage();
    process.exit(subcommand ? 0 : 1);
  }

  const remote = Boolean(values.remote);
  const databaseId = resolveD1DatabaseId({
    databaseId: values.database,
    configPath: values.config,
    remote,
  });
  const target: D1TargetOptions = {
    databaseId,
    remote,
    configPath: values.config,
    persistTo: values["persist-to"],
  };
  const dryRun = Boolean(values["dry-run"]);
  const yes = Boolean(values.yes);

  if (subcommand === "list") {
    await handleList(target);
  } else if (subcommand === "create") {
    await handleCreate(target, values, dryRun);
  } else if (subcommand === "grant" || subcommand === "revoke") {
    const identifier = positionals[1] ?? values.username ?? values.email ?? "";
    if (!identifier) {
      throw new Error(`Usage: pnpm superuser ${subcommand} <username-or-email>`);
    }
    await handleGrantOrRevoke(subcommand, identifier, target, { dryRun, yes });
  } else {
    printUsage();
    throw new Error(`Unknown subcommand "${subcommand}".`);
  }
}

void main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
