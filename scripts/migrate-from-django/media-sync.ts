import fs from "node:fs";
import path from "node:path";
import { putMediaObject } from "../../src/platform/storage";
import { parseArgs } from "../lib/parse-args.mjs";

function contentTypeFor(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const types: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
  };
  return types[ext] ?? "application/octet-stream";
}

function walk(root: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = typeof args.source === "string" ? args.source : "";
  const visibility = args.visibility === "public" ? "public" : "private";
  const dryRun = Boolean(args["dry-run"]);
  if (!source) {
    console.error(
      "Usage: pnpm tsx scripts/migrate-from-django/media-sync.ts --source <media-dir> [--visibility public|private] [--dry-run]",
    );
    process.exit(1);
  }

  const env = {
    B2_ENDPOINT_URL: process.env.B2_ENDPOINT_URL ?? "",
    B2_REGION: process.env.B2_REGION ?? "",
    B2_PUBLIC_BUCKET: process.env.B2_PUBLIC_BUCKET ?? "",
    B2_PRIVATE_BUCKET: process.env.B2_PRIVATE_BUCKET ?? "",
    B2_PUBLIC_PREFIX: process.env.B2_PUBLIC_PREFIX ?? "",
    B2_PRIVATE_PREFIX: process.env.B2_PRIVATE_PREFIX ?? "",
    B2_ACCESS_KEY_ID: process.env.B2_ACCESS_KEY_ID,
    B2_SECRET_ACCESS_KEY: process.env.B2_SECRET_ACCESS_KEY,
  };
  if (!dryRun && (!env.B2_ACCESS_KEY_ID || !env.B2_SECRET_ACCESS_KEY)) {
    console.error(
      "B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY are required unless --dry-run is set.",
    );
    process.exit(1);
  }

  const root = path.resolve(source);
  const files = walk(root);
  console.log(`Found ${files.length} media files under ${root} (${visibility}).`);
  let copied = 0;
  for (const file of files) {
    const relativeKey = path.relative(root, file).split(path.sep).join("/");
    if (dryRun) {
      console.log(`dry-run ${visibility} ${relativeKey}`);
      continue;
    }
    const body = fs.readFileSync(file);
    await putMediaObject(env, visibility, relativeKey, body, contentTypeFor(file));
    copied++;
    if (copied % 100 === 0) console.log(`copied ${copied}/${files.length}`);
  }
  console.log(dryRun ? "Dry run complete." : `Copied ${copied} files.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
