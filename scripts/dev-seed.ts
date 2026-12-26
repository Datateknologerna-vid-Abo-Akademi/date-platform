#!/usr/bin/env tsx
/**
 * Idempotent local demo data seeder for `pnpm dev`.
 *
 * Strictly targets local D1 state (never remote) and uses `INSERT OR IGNORE`
 * with stable `dev_*` IDs so re-running `pnpm dev:seed` never clobbers edits.
 *
 * Creates:
 *   - Local superuser (`admin` / `admin123456`) and member (`member` / `member123456`)
 *   - Header navigation links so the public shell is immediately navigable
 *   - Sample multilingual news posts, upcoming events with open registration,
 *     static pages, a poll, and a bookable room
 *
 * Usage:
 *   pnpm dev:seed
 *   pnpm dev:seed --persist-to /tmp/custom-state
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "better-auth/crypto";
import { executeD1Sql, LOCAL_DEFAULT_D1_ID } from "./d1-exec.mjs";
import { ensureLocalD1Migrations } from "./dev-setup.mjs";
import { parseArgs } from "./lib/parse-args.mjs";
import { sqlLiteral } from "./lib/superuser-sql";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DEV_ADMIN_CREDENTIALS = {
  username: "admin",
  email: "admin@example.org",
  password: "admin123456",
} as const;

export const DEV_MEMBER_CREDENTIALS = {
  username: "member",
  email: "member@example.org",
  password: "member123456",
} as const;

export function buildDevSeedStatements(params: {
  adminPasswordHash: string;
  memberPasswordHash: string;
  nowMs?: number;
}): string[] {
  const nowMs = params.nowMs ?? Date.now();
  const dayMs = 86_400_000;
  const hourMs = 3_600_000;
  const upcomingStart1 = nowMs + 5 * dayMs;
  const upcomingEnd1 = upcomingStart1 + 3 * hourMs;
  const upcomingStart2 = nowMs + 14 * dayMs;
  const upcomingEnd2 = upcomingStart2 + 5 * hourMs;
  const signupOpen = nowMs - dayMs;
  const signupDeadline1 = nowMs + 4 * dayMs;
  const signupDeadline2 = nowMs + 12 * dayMs;

  return [
    // Local dev accounts (strictly local D1 only).
    `INSERT OR IGNORE INTO user (id, name, email, email_verified, username, display_username, two_factor_enabled, is_active, is_superuser, admin_help_seen_at, created_at, updated_at) VALUES ('dev_admin', 'Local Admin', ${sqlLiteral(DEV_ADMIN_CREDENTIALS.email)}, 1, ${sqlLiteral(DEV_ADMIN_CREDENTIALS.username)}, ${sqlLiteral(DEV_ADMIN_CREDENTIALS.username)}, 0, 1, 1, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)});`,
    `INSERT OR IGNORE INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ('dev_admin_account', 'dev_admin', 'credential', 'dev_admin', ${sqlLiteral(params.adminPasswordHash)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)});`,
    `INSERT OR IGNORE INTO member_profiles (user_id, first_name, last_name, phone, address, postal_code, city, country, archive_access_eligible, updated_at) VALUES ('dev_admin', 'Local', 'Admin', '', 'Student Union Building', '20500', 'Turku', 'Finland', 1, ${sqlLiteral(nowMs)});`,

    `INSERT OR IGNORE INTO user (id, name, email, email_verified, username, display_username, two_factor_enabled, is_active, is_superuser, created_at, updated_at) VALUES ('dev_member', 'Demo Member', ${sqlLiteral(DEV_MEMBER_CREDENTIALS.email)}, 1, ${sqlLiteral(DEV_MEMBER_CREDENTIALS.username)}, ${sqlLiteral(DEV_MEMBER_CREDENTIALS.username)}, 0, 1, 0, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)});`,
    `INSERT OR IGNORE INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at) VALUES ('dev_member_account', 'dev_member', 'credential', 'dev_member', ${sqlLiteral(params.memberPasswordHash)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)});`,
    `INSERT OR IGNORE INTO member_profiles (user_id, first_name, last_name, phone, address, postal_code, city, country, archive_access_eligible, updated_at) VALUES ('dev_member', 'Demo', 'Member', '', 'University Street 1', '20500', 'Turku', 'Finland', 1, ${sqlLiteral(nowMs)});`,

    // Navigation bar links.
    "INSERT OR IGNORE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES ('dev_nav_news', NULL, 'Nyheter', 'News', 'Uutiset', '/news', 10, 0);",
    "INSERT OR IGNORE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES ('dev_nav_events', NULL, 'Evenemang', 'Events', 'Tapahtumat', '/events', 20, 0);",
    "INSERT OR IGNORE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES ('dev_nav_gallery', NULL, 'Galleri', 'Gallery', 'Galleria', '/gallery', 30, 0);",
    "INSERT OR IGNORE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES ('dev_nav_archive', NULL, 'Arkiv', 'Archive', 'Arkisto', '/archive', 40, 0);",
    "INSERT OR IGNORE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES ('dev_nav_polls', NULL, 'Omröstningar', 'Polls', 'Äänestykset', '/polls', 50, 0);",
    "INSERT OR IGNORE INTO navigation_items (id, parent_key, label_sv, label_en, label_fi, href, sort_order, members_only) VALUES ('dev_nav_about', NULL, 'Om föreningen', 'About', 'Tietoa meistä', '/pages/about', 60, 0);",

    // Static pages.
    `INSERT OR IGNORE INTO static_pages (id, slug, title_sv, title_en, title_fi, body_sv, body_en, body_fi, members_only, published, updated_at) VALUES ('dev_page_about', 'about', 'Om föreningen', 'About the association', 'Tietoa järjestöstä', '<p>Detta är en lokal demoinstans av DaTe Platform. Du kan redigera sidan via adminpanelen.</p>', '<p>This is a local demo instance of DaTe Platform. You can edit this page from the admin dashboard.</p>', '<p>Tämä on DaTe Platformin paikallinen demo. Voit muokata tätä sivua hallintapaneelista.</p>', 0, 1, ${sqlLiteral(nowMs)});`,
    `INSERT OR IGNORE INTO static_pages (id, slug, title_sv, title_en, title_fi, body_sv, body_en, body_fi, members_only, published, updated_at) VALUES ('dev_page_partners', 'partners', 'Samarbetspartners', 'Partners', 'Yhteistyökumppanit', '<p>Information om samarbete och synlighet för företag.</p>', '<p>Information about corporate partnerships and collaboration.</p>', '<p>Tietoa yritysyhteistyöstä ja näkyvyydestä.</p>', 0, 1, ${sqlLiteral(nowMs)});`,

    // News categories & posts (uncategorized posts appear on the homepage and main /news feed).
    "INSERT OR IGNORE INTO news_categories (id, slug, name_sv, name_en, name_fi) VALUES ('dev_cat_general', 'general', 'Allmänt', 'General', 'Yleinen');",
    "INSERT OR IGNORE INTO news_categories (id, slug, name_sv, name_en, name_fi) VALUES ('dev_cat_board', 'board', 'Styrelsen', 'Board', 'Hallitus');",
    `INSERT OR IGNORE INTO news_posts (id, slug, category_id, title_sv, title_en, title_fi, body_sv, body_en, body_fi, title_shine, author_id, published_at, created_at, updated_at) VALUES ('dev_news_welcome', 'welcome-local-dev', NULL, 'Välkommen till den lokala utvecklingsmiljön', 'Welcome to the local dev environment', 'Tervetuloa paikalliseen kehitysympäristöön', '<p>Den här nyheten skapades med <code>pnpm dev:seed</code>. Prova gärna att logga in på <a href="/admin">/admin</a> och skapa egna inlägg eller evenemang.</p>', '<p>This post was created by <code>pnpm dev:seed</code>. Try signing in to <a href="/admin">/admin</a> to create your own posts or events.</p>', '<p>Tämä uutinen luotiin komennolla <code>pnpm dev:seed</code>. Kirjaudu sisään osoitteessa <a href="/admin">/admin</a> luodaksesi uusia julkaisuja tai tapahtumia.</p>', 0, 'dev_admin', ${sqlLiteral(nowMs - hourMs)}, ${sqlLiteral(nowMs - hourMs)}, ${sqlLiteral(nowMs - hourMs)});`,
    `INSERT OR IGNORE INTO news_posts (id, slug, category_id, title_sv, title_en, title_fi, body_sv, body_en, body_fi, title_shine, author_id, published_at, created_at, updated_at) VALUES ('dev_news_semester', 'semester-kickoff', NULL, 'Terminsstart och kommande evenemang', 'Semester kickoff and upcoming events', 'Lukukauden aloitus ja tulevat tapahtumat', '<p>Anmälan till terminens första evenemang är nu öppen under Evenemang.</p>', '<p>Registration for the first events of the semester is now open under Events.</p>', '<p>Ilmoittautuminen lukukauden ensimmäisiin tapahtumiin on nyt auki Tapahtumat-osiossa.</p>', 0, 'dev_admin', ${sqlLiteral(nowMs - dayMs)}, ${sqlLiteral(nowMs - dayMs)}, ${sqlLiteral(nowMs - dayMs)});`,

    // Upcoming events with open registration & custom questions.
    `INSERT OR IGNORE INTO events (id, slug, title_sv, title_en, title_fi, content_sv, content_en, content_fi, event_date_start, event_date_end, sign_up_enabled, require_registration_terms, sign_up_members_only, sign_up_open_members, sign_up_open_others, sign_up_deadline, sign_up_cancelling, sign_up_cancelling_deadline, sign_up_max_participants, attendee_nr_counter, avec_allowed, author_id, published_at, created_at, updated_at) VALUES ('dev_event_tech_talk', 'demo-tech-talk', 'Kvällsföreläsning & kaffe', 'Evening Tech Talk & Coffee', 'Iltaluennon kahvit', '<p>Kom med på en avslappnad kvällsföreläsning i kårhuset. Öppen anmälan för alla.</p>', '<p>Join us for a relaxed evening tech talk at the student union. Open registration for everyone.</p>', '<p>Tule mukaan rennon iltaluennon pariin. Avoin ilmoittautuminen kaikille.</p>', ${sqlLiteral(upcomingStart1)}, ${sqlLiteral(upcomingEnd1)}, 1, 0, 0, ${sqlLiteral(signupOpen)}, ${sqlLiteral(signupOpen)}, ${sqlLiteral(signupDeadline1)}, 1, ${sqlLiteral(signupDeadline1)}, 40, 0, 0, 'dev_admin', ${sqlLiteral(nowMs - 2 * dayMs)}, ${sqlLiteral(nowMs - 2 * dayMs)}, ${sqlLiteral(nowMs - 2 * dayMs)});`,
    "INSERT OR IGNORE INTO event_registration_fields (id, event_id, name, label_sv, label_en, label_fi, field_type, required, public_info, hide_for_avec, choice_list, choice_number) VALUES ('dev_field_diet', 'dev_event_tech_talk', 'diet', 'Specialkost', 'Dietary preferences', 'Erityisruokavalio', 'text', 0, 0, 0, NULL, 10);",
    "INSERT OR IGNORE INTO event_registration_fields (id, event_id, name, label_sv, label_en, label_fi, field_type, required, public_info, hide_for_avec, choice_list, choice_number) VALUES ('dev_field_drink', 'dev_event_tech_talk', 'drink', 'Dryckesval', 'Drink choice', 'Juomavalinta', 'choice', 1, 1, 0, 'Kaffe,Te,Saft', 20);",

    `INSERT OR IGNORE INTO events (id, slug, title_sv, title_en, title_fi, content_sv, content_en, content_fi, event_date_start, event_date_end, sign_up_enabled, require_registration_terms, sign_up_members_only, sign_up_open_members, sign_up_open_others, sign_up_deadline, sign_up_cancelling, sign_up_cancelling_deadline, sign_up_max_participants, attendee_nr_counter, avec_allowed, author_id, published_at, created_at, updated_at) VALUES ('dev_event_sitz', 'demo-autumn-sitz', 'Höstsitz (Demo)', 'Autumn Sitz (Demo)', 'Syys-sitsit (Demo)', '<p>Traditionell sitz med trerätters middag och sång. Avec tillåten.</p>', '<p>Traditional academic dinner party with three courses and songs. Avec allowed.</p>', '<p>Perinteiset sitsit kolmen ruokalajin illallisella. Avec sallittu.</p>', ${sqlLiteral(upcomingStart2)}, ${sqlLiteral(upcomingEnd2)}, 1, 1, 0, ${sqlLiteral(signupOpen)}, ${sqlLiteral(signupOpen)}, ${sqlLiteral(signupDeadline2)}, 1, ${sqlLiteral(signupDeadline2)}, 80, 0, 1, 'dev_admin', ${sqlLiteral(nowMs - dayMs)}, ${sqlLiteral(nowMs - dayMs)}, ${sqlLiteral(nowMs - dayMs)});`,

    // Sample open poll.
    `INSERT OR IGNORE INTO poll_questions (id, question_sv, question_en, question_fi, restriction, allow_multiple, show_results, ended, published_at, closes_at, created_at) VALUES ('dev_poll_theme', 'Vilket tema vill du ha på nästa evenemang?', 'Which theme should our next event have?', 'Mikä teema seuraavaan tapahtumaan?', 'anyone', 0, 1, 0, ${sqlLiteral(nowMs - hourMs)}, ${sqlLiteral(nowMs + 30 * dayMs)}, ${sqlLiteral(nowMs - hourMs)});`,
    "INSERT OR IGNORE INTO poll_choices (id, question_id, label_sv, label_en, label_fi, votes, sort_order) VALUES ('dev_poll_c1', 'dev_poll_theme', 'Retro 90-tal', 'Retro 90s', 'Retro 90-luku', 4, 10);",
    "INSERT OR IGNORE INTO poll_choices (id, question_id, label_sv, label_en, label_fi, votes, sort_order) VALUES ('dev_poll_c2', 'dev_poll_theme', 'Brädspelskväll', 'Board game night', 'Lautapeli-ilta', 7, 20);",
    "INSERT OR IGNORE INTO poll_choices (id, question_id, label_sv, label_en, label_fi, votes, sort_order) VALUES ('dev_poll_c3', 'dev_poll_theme', 'Bastukväll', 'Sauna evening', 'Saunailta', 5, 30);",

    // Sample bookable room.
    `INSERT OR IGNORE INTO bookable_rooms (id, slug, name_sv, name_en, name_fi, description_sv, description_en, description_fi, code_generation, is_active, created_at) VALUES ('dev_room_clubroom', 'clubroom', 'Klubblokalen', 'Club Room', 'Kerhohuone', 'Mötes- och föreningslokal med projektor och kaffebryggare.', 'Meeting and club space with a projector and coffee maker.', 'Kokous- ja kerhotila projektorilla ja kahvinkeittimellä.', 1, 1, ${sqlLiteral(nowMs)});`,
  ];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.remote === true) {
    throw new Error("Refusing to seed demo data against a remote D1 database. Local D1 only.");
  }
  const persistTo =
    typeof args["persist-to"] === "string"
      ? args["persist-to"]
      : process.env.CLOUDFLARE_PERSIST_STATE;

  ensureLocalD1Migrations({ rootDir: ROOT, persistTo });

  const [adminPasswordHash, memberPasswordHash] = await Promise.all([
    hashPassword(DEV_ADMIN_CREDENTIALS.password),
    hashPassword(DEV_MEMBER_CREDENTIALS.password),
  ]);

  const statements = buildDevSeedStatements({
    adminPasswordHash,
    memberPasswordHash,
  });

  executeD1Sql({
    sql: ["PRAGMA foreign_keys = ON;", ...statements, ""].join("\n"),
    databaseId: LOCAL_DEFAULT_D1_ID,
    remote: false,
    persistTo,
  });

  console.log(
    [
      "[dev:seed] Local demo data is ready (idempotent, local D1 only).",
      `  Admin login:  ${DEV_ADMIN_CREDENTIALS.username} / ${DEV_ADMIN_CREDENTIALS.password}  (http://localhost:5173/admin)`,
      `  Member login: ${DEV_MEMBER_CREDENTIALS.username} / ${DEV_MEMBER_CREDENTIALS.password}  (http://localhost:5173/login)`,
    ].join("\n"),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
