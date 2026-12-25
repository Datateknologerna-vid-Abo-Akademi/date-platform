export type PermissionAction =
  | "view"
  | "add"
  | "change"
  | "delete"
  | "publish"
  | "review"
  | "sign"
  | "manage"
  | "manage_lifetime"
  | "manage_groups"
  | "disable_2fa"
  | "gdpr_export"
  | "gdpr_erase"
  | "revoke";

export type PermissionKind = "action" | "scope";

type PermissionSpec = readonly [string, string] | readonly [string, string, PermissionKind];

const PERMISSION_MAP = {
  "events.event.view": ["View events", "View events in the admin workbench."],
  "events.event.add": ["Add events", "Create new events."],
  "events.event.change": ["Edit events", "Edit existing events and their settings."],
  "events.event.publish": ["Publish events", "Publish and unpublish events."],
  "events.event.delete": ["Delete events", "Permanently delete events and their registrations."],
  "events.registration.view": [
    "View event registrations",
    "View event registration fields and attendee lists.",
  ],
  "events.registration.add": [
    "Add event registration fields",
    "Add registration fields and attendees to events.",
  ],
  "events.registration.delete": [
    "Delete event registration fields",
    "Delete registration fields and attendees from events.",
  ],
  "booking.room.view": ["View bookable rooms", "View bookable rooms in the admin workbench."],
  "booking.room.add": ["Add bookable rooms", "Create new bookable rooms."],
  "booking.room.change": ["Edit bookable rooms", "Edit bookable room configuration."],
  "booking.closure.view": ["View room closures", "View scheduled room closures."],
  "booking.closure.add": ["Add room closures", "Create room closure windows."],
  "booking.closure.delete": ["Delete room closures", "Remove scheduled room closures."],
  "booking.booking.view": ["View room bookings", "View all room bookings in the admin workbench."],
  "booking.booking.change": [
    "Manage room bookings",
    "Cancel or restore room bookings from the admin workbench.",
  ],
  "booking.settings.view": [
    "View booking settings",
    "View public instructions for obtaining the room booking code.",
  ],
  "booking.settings.change": [
    "Change booking settings",
    "Edit public instructions for obtaining the room booking code.",
  ],
  "pages.page.view": ["View static pages", "View static pages in the admin workbench."],
  "pages.page.add": ["Add static pages", "Create static pages."],
  "pages.page.change": ["Edit static pages", "Edit and publish static pages."],
  "pages.page.delete": ["Delete static pages", "Permanently delete static pages."],
  "pages.navigation.view": ["View navigation", "View site navigation items."],
  "pages.navigation.add": ["Add navigation items", "Create site navigation items."],
  "pages.navigation.change": ["Edit navigation items", "Edit and reorder site navigation items."],
  "pages.navigation.delete": ["Delete navigation items", "Delete site navigation items."],
  "news.post.view": ["View news posts", "View news posts in the admin workbench."],
  "news.post.add": ["Add news posts", "Create news posts."],
  "news.post.change": ["Edit news posts", "Edit news posts."],
  "news.post.publish": ["Publish news posts", "Publish and unpublish news posts."],
  "news.post.delete": ["Delete news posts", "Permanently delete news posts."],
  "news.category.view": ["View news categories", "View news categories."],
  "news.category.add": ["Add news categories", "Create news categories."],
  "news.category.change": ["Edit news categories", "Edit news categories."],
  "news.category.delete": ["Delete news categories", "Delete news categories."],
  "ads.banner.view": ["View sponsor banners", "View sponsor banners in the admin workbench."],
  "ads.banner.change": [
    "Manage sponsor banners",
    "Create, edit, reorder, and delete sponsor banners.",
  ],
  "instagram.embed.view": [
    "View Instagram embeds",
    "View Instagram post embeds in the admin workbench.",
  ],
  "instagram.embed.change": [
    "Manage Instagram embeds",
    "Create, edit, and delete Instagram post embeds.",
  ],
  "gallery.album.view": ["View gallery albums", "View gallery albums in the admin workbench."],
  "gallery.album.add": ["Add gallery albums", "Create new gallery albums."],
  "gallery.album.change": ["Edit gallery albums", "Edit gallery album details and cover photos."],
  "gallery.album.delete": [
    "Delete gallery albums",
    "Delete gallery albums and their photo records.",
  ],
  "gallery.photo.view": ["View gallery photos", "View gallery photos in the admin workbench."],
  "gallery.photo.add": ["Add gallery photos", "Upload and add photos to gallery albums."],
  "gallery.photo.change": ["Edit gallery photos", "Edit gallery photo captions and ordering."],
  "gallery.photo.delete": ["Delete gallery photos", "Delete photos from gallery albums."],
  "archive.collection.view": [
    "View archive collections",
    "View archive collections in the admin workbench.",
  ],
  "archive.collection.add": ["Add archive collections", "Create archive collections."],
  "archive.collection.change": [
    "Edit archive collections",
    "Edit archive collection titles, type, visibility, and publish state.",
  ],
  "archive.collection.delete": ["Delete archive collections", "Delete archive collections."],
  "archive.document.view": [
    "View archive documents",
    "View archive documents in the admin workbench.",
  ],
  "archive.document.add": [
    "Add archive documents",
    "Upload and attach documents to archive collections.",
  ],
  "archive.document.delete": [
    "Delete archive documents",
    "Delete documents from archive collections.",
  ],
  "exambank.archive.view": ["View exam archives", "View exam bank course archives."],
  "exambank.archive.add": ["Add exam archives", "Create exam bank course archives."],
  "exambank.archive.change": ["Edit exam archives", "Edit exam bank course archives."],
  "exambank.archive.delete": ["Delete exam archives", "Delete exam bank course archives."],
  "exambank.file.view": ["View exam files", "View files inside exam bank archives."],
  "exambank.file.add": ["Add exam files", "Upload and attach exam files."],
  "exambank.file.delete": ["Delete exam files", "Delete exam files from archives."],
  "exambank.settings.view": [
    "View exam bank settings",
    "View exam bank sign-in and password policy.",
  ],
  "exambank.settings.change": [
    "Edit exam bank settings",
    "Change exam bank sign-in and password policy.",
  ],
  "publications.collection.view": [
    "View publication collections",
    "View publication collections in the admin workbench.",
  ],
  "publications.collection.add": [
    "Add publication collections",
    "Create new publication collections.",
  ],
  "publications.collection.change": [
    "Edit publication collections",
    "Edit publication collections, access modes, and passwords.",
  ],
  "publications.collection.delete": [
    "Delete publication collections",
    "Delete publication collections.",
  ],
  "publications.file.view": [
    "View publication issues",
    "View publication issues inside collections.",
  ],
  "publications.file.add": [
    "Add publication issues",
    "Add PDF issues or links to publication collections.",
  ],
  "publications.file.change": [
    "Change publication issues",
    "Edit publication issues inside collections.",
  ],
  "publications.file.delete": [
    "Delete publication issues",
    "Delete publication issues from collections.",
  ],
  "polls.poll.view": ["View polls", "View polls and results in the admin workbench."],
  "polls.poll.add": ["Add polls", "Create new polls."],
  "polls.poll.change": ["Edit polls", "Publish, close, and update polls."],
  "polls.poll.delete": ["Delete polls", "Delete polls."],
  "members.member.view": ["View members", "View the member registry and member profiles."],
  "members.member.add": ["Add members", "Create member accounts in the admin."],
  "members.member.change": [
    "Edit members",
    "Edit member profiles, status, and membership details.",
  ],
  "members.member.manage_groups": [
    "Manage member groups",
    "Assign members to and remove members from staff groups.",
  ],
  "members.member.disable_2fa": [
    "Disable member 2FA",
    "Remove a member's 2FA TOTP device and backup codes for account recovery.",
  ],
  "members.member.gdpr_export": [
    "Export member GDPR data",
    "Download a GDPR data portability export for a member.",
  ],
  "members.member.gdpr_erase": [
    "Erase member GDPR data",
    "Anonymize and erase personal data for a member under GDPR.",
  ],
  "members.member.manage_lifetime": [
    "Scope: lifetime members only",
    "Narrows member viewing and editing to the association's configured lifetime membership type and blocks adding members or changing membership type.",
    "scope",
  ],
  "members.membership_type.view": [
    "View membership types",
    "View membership types and their permission profiles.",
  ],
  "members.membership_type.add": ["Add membership types", "Create new membership types."],
  "members.membership_type.change": [
    "Edit membership types",
    "Rename membership types and change their permission profiles.",
  ],
  "members.membership_type.delete": ["Delete membership types", "Delete unused membership types."],
  "members.subscription.view": ["View subscriptions", "View membership subscription plans."],
  "members.subscription.add": ["Add subscriptions", "Create membership subscription plans."],
  "members.subscription.change": [
    "Edit subscriptions",
    "Edit membership subscription plans and pricing.",
  ],
  "members.subscription.delete": [
    "Delete subscriptions",
    "Delete unused membership subscription plans.",
  ],
  "members.payment.view": [
    "View subscription payments",
    "View recorded member subscription payments.",
  ],
  "members.payment.add": ["Add subscription payments", "Record subscription payments for members."],
  "members.payment.change": [
    "Edit subscription payments",
    "Edit recorded member subscription payment dates.",
  ],
  "members.payment.delete": [
    "Delete subscription payments",
    "Delete recorded member subscription payments.",
  ],
  "alumni.submission.view": ["View alumni submissions", "View alumni registry submissions."],
  "alumni.submission.change": ["Edit alumni submissions", "Edit alumni registry submissions."],
  "alumni.recipient.view": ["View alumni recipients", "View alumni notification email recipients."],
  "alumni.recipient.add": ["Add alumni recipients", "Add alumni notification email recipients."],
  "alumni.recipient.delete": [
    "Delete alumni recipients",
    "Delete alumni notification email recipients.",
  ],
  "ctf.event.view": ["View CTF events", "View CTF events in the admin workbench."],
  "ctf.event.add": ["Add CTF events", "Create new CTF events."],
  "ctf.event.change": ["Edit CTF events", "Edit CTF events."],
  "ctf.flag.view": ["View CTF flags", "View CTF flags."],
  "ctf.flag.add": ["Add CTF flags", "Create CTF flags."],
  "ctf.flag.change": ["Edit CTF flags", "Edit CTF flags, clues, and solutions."],
  "ctf.flag.delete": ["Delete CTF flags", "Delete CTF flags."],
  "ctf.post_mortem.view": ["View CTF post-mortems", "View CTF post-mortem writeups."],
  "ctf.post_mortem.change": [
    "Edit CTF post-mortems",
    "Create and update CTF post-mortem writeups.",
  ],
  "ctf.post_mortem.delete": ["Delete CTF post-mortems", "Delete CTF post-mortem writeups."],
  "expenses.claim.view": ["View expense claims", "View submitted expense claims."],
  "expenses.claim.change": ["Edit expense claims", "Edit expense claim records."],
  "expenses.claim.review": ["Review expense claims", "Approve or reject expense claims."],
  "expenses.claim.sign": [
    "Sign expense claims",
    "Sign approved expense claims for reimbursement and mark them paid.",
  ],
  "expenses.claim.delete": [
    "Delete expense claims",
    "Delete expense claims and their stored receipt files.",
  ],
  "expenses.signature.view": [
    "View treasurer signatures",
    "View uploaded treasurer signature images used on expense claim PDFs.",
  ],
  "expenses.signature.change": [
    "Manage treasurer signatures",
    "Upload, resize, preview, activate, and delete unused treasurer signatures.",
  ],
  "feedback.submission.view": [
    "View feedback submissions",
    "View feedback submissions in the admin workbench.",
  ],
  "feedback.settings.change": [
    "Manage feedback settings and recipients",
    "Edit feedback intro copy and recipient addresses.",
  ],
  "harassment.report.view": ["View harassment reports", "View confidential harassment reports."],
  "harassment.report.change": [
    "Update harassment reports",
    "Update the status or handling notes of harassment reports.",
  ],
  "harassment.recipient.change": [
    "Manage harassment contact recipients",
    "Add, toggle, and remove confidential harassment notification recipients.",
  ],
  "klotterplanket.post.view": [
    "View Klotterplanket moderation",
    "View Klotterplanket posts in the admin moderation workbench.",
  ],
  "klotterplanket.post.change": [
    "Edit Klotterplanket posts",
    "Edit Klotterplanket posts in moderation.",
  ],
  "klotterplanket.post.delete": ["Delete Klotterplanket posts", "Delete Klotterplanket posts."],
  "lucia.candidate.view": ["View Lucia candidates", "View Lucia candidates in admin."],
  "lucia.candidate.change": [
    "Manage Lucia candidates",
    "Create, edit, publish, and delete Lucia candidates.",
  ],
  "attendance.event.view": [
    "View attendance overview",
    "View live attendance overviews and export attendance CSV reports.",
  ],
  "attendance.event.add": ["Add attendance events", "Create new attendance check-in events."],
  "attendance.event.change": [
    "Edit attendance events",
    "Edit attendance event configuration and guest settings.",
  ],
  "attendance.event.delete": ["Delete attendance events", "Delete attendance check-in events."],
  "attendance.non_member.view": [
    "View attendance non-members",
    "View guest non-member records used for meeting check-in.",
  ],
  "attendance.non_member.delete": [
    "Delete attendance non-members",
    "Remove guest non-member attendance records.",
  ],
  "attendance.change.change": [
    "Correct attendance entries",
    "Correct member check-in and check-out timestamps and states.",
  ],
  "attendance.change.delete": [
    "Delete attendance entries",
    "Delete erroneous attendance log entries.",
  ],
  "attendance.poll.view": ["View attendance polls", "View polls linked to attendance events."],
  "attendance.poll.add": ["Add attendance polls", "Create polls linked to attendance events."],
  "attendance.poll.change": ["Edit attendance polls", "Edit polls linked to attendance events."],
  "attendance.poll.delete": [
    "Delete attendance polls",
    "Delete polls linked to attendance events.",
  ],
  "functionaries.role.view": [
    "View functionary roles",
    "View board, tutor, and committee functionary roles.",
  ],
  "functionaries.role.add": ["Add functionary roles", "Create new functionary roles."],
  "functionaries.role.change": [
    "Edit functionary roles",
    "Edit functionary role titles, board/tutor flags, and sort order.",
  ],
  "functionaries.role.delete": ["Delete functionary roles", "Delete functionary roles."],
  "functionaries.assignment.view": [
    "View functionary assignments",
    "View yearly functionary assignments and member history.",
  ],
  "functionaries.assignment.add": [
    "Add functionary assignments",
    "Assign members or officers to functionary roles for a year.",
  ],
  "functionaries.assignment.delete": [
    "Delete functionary assignments",
    "Remove functionary assignments.",
  ],
  "billing.config.view": [
    "View event billing configs",
    "View event billing configurations and pricing.",
  ],
  "billing.config.add": [
    "Add event billing configs",
    "Create new event billing configurations and pricing tiers.",
  ],
  "billing.config.change": [
    "Change event billing configs",
    "Update existing event billing configurations and pricing tiers.",
  ],
  "billing.config.delete": [
    "Delete event billing configs",
    "Remove billing configuration from an event.",
  ],
  "billing.invoice.view": ["View event invoices", "View and export event billing invoices."],
  "agentaccess.client.view": [
    "View OAuth clients",
    "View registered OAuth 2.1 clients and dynamic client registration settings.",
  ],
  "agentaccess.client.add": [
    "Add OAuth clients",
    "Register new OAuth 2.1 clients for MCP / agent integrations.",
  ],
  "agentaccess.client.change": [
    "Edit OAuth clients",
    "Edit OAuth clients, redirect URIs, scopes, and dynamic client registration settings.",
  ],
  "agentaccess.client.delete": [
    "Delete OAuth clients",
    "Delete registered OAuth clients and revoke their issued tokens.",
  ],
  "agentaccess.token.view": [
    "View agent tokens",
    "View personal and OAuth agent access tokens issued across members.",
  ],
  "agentaccess.token.revoke": [
    "Revoke agent tokens",
    "Revoke active agent access tokens from the admin workbench.",
  ],
  "agentaccess.audit.view": [
    "View agent audit log",
    "Inspect MCP tool calls and agent token revocation logs.",
  ],
  "system.group.view": ["View staff groups", "View staff groups and their permission assignments."],
  "system.group.manage": [
    "Manage staff groups",
    "Create, edit, and delete staff groups and update group permissions.",
  ],
  "system.permission.view": [
    "View permission catalogue",
    "View the read-only permission catalogue.",
  ],
  "system.audit.view": [
    "View admin audit log",
    "View audit log entries for group, permission, and member changes.",
  ],
} as const satisfies Record<`${string}.${string}.${PermissionAction}`, PermissionSpec>;

export type PermissionKey = keyof typeof PERMISSION_MAP;

export interface PermissionDefinition {
  readonly key: PermissionKey;
  readonly area: string;
  readonly resource: string;
  readonly action: PermissionAction;
  readonly label: string;
  readonly description: string;
  readonly kind: PermissionKind;
}

export const PERMISSION_CATALOGUE: readonly PermissionDefinition[] = (
  Object.entries(PERMISSION_MAP) as Array<[PermissionKey, PermissionSpec]>
).map(([key, [label, description, kind]]) => {
  const [area, resource, action] = key.split(".") as [string, string, PermissionAction];
  return { key, area, resource, action, label, description, kind: kind ?? "action" };
});

export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_CATALOGUE.map(
  (entry) => entry.key,
);

export const PERMISSION_BY_KEY: ReadonlyMap<PermissionKey, PermissionDefinition> = new Map(
  PERMISSION_CATALOGUE.map((entry) => [entry.key, entry]),
);

const PERMISSION_KEY_SET: ReadonlySet<string> = new Set(ALL_PERMISSION_KEYS);

export function isPermissionKey(key: string): key is PermissionKey {
  return PERMISSION_KEY_SET.has(key);
}

export const ACTION_PERMISSION_KEYS: ReadonlySet<PermissionKey> = new Set(
  PERMISSION_CATALOGUE.filter((entry) => entry.kind === "action").map((entry) => entry.key),
);

/**
 * Returns true when `permissions` contains at least one action permission
 * (excluding pure narrowing scopes such as `members.member.manage_lifetime`).
 */
export function hasAnyActionPermission(
  permissions: Iterable<PermissionKey> | null | undefined,
): boolean {
  if (!permissions) return false;
  for (const key of permissions) {
    if (ACTION_PERMISSION_KEYS.has(key)) return true;
  }
  return false;
}

export function getAllStandardPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && entry.area !== "system",
  ).map((entry) => entry.key);
}

export function getAllExceptMembersPermissionKeys(): PermissionKey[] {
  return getAllStandardPermissionKeys().filter((key) => !key.startsWith("members."));
}

export function getGallerySeedPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && entry.area === "gallery",
  ).map((entry) => entry.key);
}

export function getVoteCounterSeedPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && (entry.area === "polls" || entry.area === "attendance"),
  ).map((entry) => entry.key);
}
