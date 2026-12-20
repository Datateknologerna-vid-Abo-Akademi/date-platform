import {
  definePermission,
  defineResourcePermissions,
  type PermissionAction,
  type PermissionKind,
} from "./builders";

export type { PermissionAction, PermissionKind } from "./builders";

export const PERMISSION_CATALOGUE = [
  // Events
  ...defineResourcePermissions({
    area: "events",
    resource: "event",
    plural: "events",
    legacyModels: ["events.event"],
    actions: {
      view: true,
      add: true,
      change: {
        description: "Edit existing events and their settings.",
        legacyCodenames: [
          "events.change_event",
          "events.change_eventregistrationform",
          "events.change_eventattendees",
        ],
      },
      publish: true,
      delete: { description: "Permanently delete events and their registrations." },
    },
  }),
  ...defineResourcePermissions({
    area: "events",
    resource: "registration",
    plural: "event registration fields",
    legacyModels: ["events.eventregistrationform", "events.eventattendees"],
    actions: {
      view: {
        label: "View event registrations",
        description: "View event registration fields and attendee lists.",
      },
      add: { description: "Add registration fields and attendees to events." },
      delete: { description: "Delete registration fields and attendees from events." },
    },
  }),

  // Booking
  ...defineResourcePermissions({
    area: "booking",
    resource: "room",
    plural: "bookable rooms",
    legacyModels: ["booking.room"],
    actions: {
      view: true,
      add: true,
      change: { description: "Edit bookable room configuration." },
    },
  }),
  ...defineResourcePermissions({
    area: "booking",
    resource: "closure",
    plural: "room closures",
    legacyModels: ["booking.closure"],
    actions: {
      view: { description: "View scheduled room closures." },
      add: {
        description: "Create room closure windows.",
        legacyCodenames: ["booking.add_closure", "booking.change_closure"],
      },
      delete: { description: "Remove scheduled room closures." },
    },
  }),
  ...defineResourcePermissions({
    area: "booking",
    resource: "booking",
    plural: "room bookings",
    legacyModels: ["booking.booking"],
    actions: {
      view: { description: "View all room bookings in the admin workbench." },
      change: {
        label: "Manage room bookings",
        description: "Cancel or restore room bookings from the admin workbench.",
        legacyCodenames: [
          "booking.add_booking",
          "booking.change_booking",
          "booking.delete_booking",
        ],
      },
    },
  }),
  ...defineResourcePermissions({
    area: "booking",
    resource: "settings",
    plural: "booking settings",
    legacyModels: ["booking.bookingsettings"],
    actions: {
      view: { description: "View public instructions for obtaining the room booking code." },
      change: {
        label: "Change booking settings",
        description: "Edit public instructions for obtaining the room booking code.",
      },
    },
  }),

  // Pages & Navigation
  ...defineResourcePermissions({
    area: "pages",
    resource: "page",
    plural: "static pages",
    legacyModels: ["staticpages.staticpage"],
    actions: {
      view: true,
      add: { description: "Create static pages." },
      change: { description: "Edit and publish static pages." },
      delete: { description: "Permanently delete static pages." },
    },
  }),
  ...defineResourcePermissions({
    area: "pages",
    resource: "navigation",
    plural: "navigation items",
    legacyModels: ["core.navigationitem", "staticpages.staticpagenav", "staticpages.staticurl"],
    actions: {
      view: { label: "View navigation", description: "View site navigation items." },
      add: { description: "Create site navigation items." },
      change: { description: "Edit and reorder site navigation items." },
      delete: { description: "Delete site navigation items." },
    },
  }),

  // News
  ...defineResourcePermissions({
    area: "news",
    resource: "post",
    plural: "news posts",
    legacyModels: ["news.post"],
    actions: {
      view: true,
      add: { description: "Create news posts." },
      change: true,
      publish: true,
      delete: { description: "Permanently delete news posts." },
    },
  }),
  ...defineResourcePermissions({
    area: "news",
    resource: "category",
    plural: "news categories",
    legacyModels: ["news.category"],
    actions: {
      view: { description: "View news categories." },
      add: { description: "Create news categories." },
      change: true,
      delete: true,
    },
  }),

  // Sponsors
  ...defineResourcePermissions({
    area: "ads",
    resource: "banner",
    plural: "sponsor banners",
    legacyModels: ["ads.adurl"],
    actions: {
      view: true,
      change: {
        label: "Manage sponsor banners",
        description: "Create, edit, reorder, and delete sponsor banners.",
        legacyCodenames: ["ads.add_adurl", "ads.change_adurl", "ads.delete_adurl"],
      },
    },
  }),

  // Instagram
  ...defineResourcePermissions({
    area: "instagram",
    resource: "embed",
    plural: "Instagram embeds",
    legacyModels: ["instagram.igurl"],
    actions: {
      view: { description: "View Instagram post embeds in the admin workbench." },
      change: {
        label: "Manage Instagram embeds",
        description: "Create, edit, and delete Instagram post embeds.",
        legacyCodenames: [
          "instagram.add_igurl",
          "instagram.change_igurl",
          "instagram.delete_igurl",
        ],
      },
    },
  }),

  // Gallery
  ...defineResourcePermissions({
    area: "gallery",
    resource: "album",
    plural: "gallery albums",
    legacyModels: ["gallery.album", "archive.picturecollection"],
    actions: {
      view: true,
      add: true,
      change: { description: "Edit gallery album details and cover photos." },
      delete: { description: "Delete gallery albums and their photo records." },
    },
  }),
  ...defineResourcePermissions({
    area: "gallery",
    resource: "photo",
    plural: "gallery photos",
    legacyModels: ["gallery.photo", "archive.picture"],
    actions: {
      view: true,
      add: { description: "Upload and add photos to gallery albums." },
      change: { description: "Edit gallery photo captions and ordering." },
      delete: { description: "Delete photos from gallery albums." },
    },
  }),

  // Archive
  ...defineResourcePermissions({
    area: "archive",
    resource: "collection",
    plural: "archive collections",
    legacyModels: ["archive.collection"],
    actions: {
      view: true,
      add: { description: "Create archive collections." },
      change: {
        description: "Edit archive collection titles, type, visibility, and publish state.",
      },
      delete: true,
    },
  }),
  ...defineResourcePermissions({
    area: "archive",
    resource: "document",
    plural: "archive documents",
    legacyModels: ["archive.document", "archive.publicfile"],
    actions: {
      view: true,
      add: {
        description: "Upload and attach documents to archive collections.",
        legacyCodenames: [
          "archive.add_document",
          "archive.change_document",
          "archive.add_publicfile",
          "archive.change_publicfile",
        ],
      },
      delete: { description: "Delete documents from archive collections." },
    },
  }),

  // Exam bank
  ...defineResourcePermissions({
    area: "exambank",
    resource: "archive",
    plural: "exam archives",
    legacyModels: ["exambank.examarchive"],
    actions: {
      view: { description: "View exam bank course archives." },
      add: { description: "Create exam bank course archives." },
      change: { description: "Edit exam bank course archives." },
      delete: { description: "Delete exam bank course archives." },
    },
  }),
  ...defineResourcePermissions({
    area: "exambank",
    resource: "file",
    plural: "exam files",
    legacyModels: ["exambank.examfile"],
    actions: {
      view: { description: "View files inside exam bank archives." },
      add: {
        description: "Upload and attach exam files.",
        legacyCodenames: ["exambank.add_examfile", "exambank.change_examfile"],
      },
      delete: { description: "Delete exam files from archives." },
    },
  }),
  ...defineResourcePermissions({
    area: "exambank",
    resource: "settings",
    plural: "exam bank settings",
    legacyModels: ["exambank.exambanksettings", "exambank.exambankaccesssettings"],
    actions: {
      view: { description: "View exam bank sign-in and password policy." },
      change: { description: "Change exam bank sign-in and password policy." },
    },
  }),

  // Publications
  ...defineResourcePermissions({
    area: "publications",
    resource: "collection",
    plural: "publication collections",
    legacyModels: ["publications.publicationcollection"],
    actions: {
      view: true,
      add: true,
      change: { description: "Edit publication collections, access modes, and passwords." },
      delete: true,
    },
  }),
  ...defineResourcePermissions({
    area: "publications",
    resource: "file",
    plural: "publication issues",
    legacyModels: ["publications.publication", "publications.pdffile"],
    actions: {
      view: { description: "View publication issues inside collections." },
      add: { description: "Add PDF issues or links to publication collections." },
      change: {
        label: "Change publication issues",
        description: "Edit publication issues inside collections.",
      },
      delete: { description: "Delete publication issues from collections." },
    },
  }),

  // Polls
  ...defineResourcePermissions({
    area: "polls",
    resource: "poll",
    plural: "polls",
    legacyModels: ["polls.question"],
    actions: {
      view: {
        description: "View polls and results in the admin workbench.",
        legacyCodenames: ["polls.view_question", "polls.view_choice", "polls.view_vote"],
      },
      add: true,
      change: {
        description: "Publish, close, and update polls.",
        legacyCodenames: [
          "polls.change_question",
          "polls.add_choice",
          "polls.change_choice",
          "polls.delete_choice",
        ],
      },
      delete: true,
    },
  }),

  // Members
  ...defineResourcePermissions({
    area: "members",
    resource: "member",
    plural: "members",
    legacyModels: ["members.member"],
    actions: {
      view: { description: "View the member registry and member profiles." },
      add: { description: "Create member accounts in the admin." },
      change: { description: "Edit member profiles, status, and membership details." },
      manage_groups: {
        label: "Manage member groups",
        description: "Assign members to and remove members from staff groups.",
      },
      disable_2fa: {
        label: "Disable member 2FA",
        description: "Remove a member's 2FA TOTP device and backup codes for account recovery.",
      },
      gdpr_export: {
        label: "Export member GDPR data",
        description: "Download a GDPR data portability export for a member.",
      },
      gdpr_erase: {
        label: "Erase member GDPR data",
        description: "Anonymize and erase personal data for a member under GDPR.",
      },
      manage_lifetime: {
        label: "Scope: lifetime members only",
        description:
          "Narrows member viewing and editing to lifetime members (Evig SF:are) and blocks adding members or changing membership type.",
        kind: "scope",
      },
    },
  }),
  ...defineResourcePermissions({
    area: "members",
    resource: "membership_type",
    plural: "membership types",
    legacyModels: ["members.membershiptype"],
    actions: {
      view: { description: "View membership types and their permission profiles." },
      add: true,
      change: { description: "Rename membership types and change their permission profiles." },
      delete: { description: "Delete unused membership types." },
    },
  }),
  ...defineResourcePermissions({
    area: "members",
    resource: "subscription",
    plural: "subscriptions",
    legacyModels: ["members.subscription"],
    actions: {
      view: { description: "View membership subscription plans." },
      add: { description: "Create membership subscription plans." },
      change: { description: "Edit membership subscription plans and pricing." },
      delete: { description: "Delete unused membership subscription plans." },
    },
  }),
  ...defineResourcePermissions({
    area: "members",
    resource: "payment",
    plural: "subscription payments",
    legacyModels: ["members.subscriptionpayment"],
    actions: {
      view: { description: "View recorded member subscription payments." },
      add: { description: "Record subscription payments for members." },
      change: { description: "Edit recorded member subscription payment dates." },
      delete: { description: "Delete recorded member subscription payments." },
    },
  }),

  // Alumni
  ...defineResourcePermissions({
    area: "alumni",
    resource: "submission",
    plural: "alumni submissions",
    legacyModels: ["alumni.alumnisignup", "members.alumnisignup"],
    actions: {
      view: { description: "View alumni registry submissions." },
      change: { description: "Edit alumni registry submissions." },
    },
  }),
  ...defineResourcePermissions({
    area: "alumni",
    resource: "recipient",
    plural: "alumni recipients",
    legacyModels: [
      "alumni.emailrecipient",
      "alumni.alumniemailrecipient",
      "members.alumniemailrecipient",
    ],
    actions: {
      view: { description: "View alumni notification email recipients." },
      add: {
        description: "Add alumni notification email recipients.",
        legacyCodenames: [
          "alumni.add_emailrecipient",
          "alumni.add_alumniemailrecipient",
          "alumni.change_alumniemailrecipient",
          "members.add_alumniemailrecipient",
          "members.change_alumniemailrecipient",
        ],
      },
      delete: { description: "Delete alumni notification email recipients." },
    },
  }),

  // CTF
  ...defineResourcePermissions({
    area: "ctf",
    resource: "event",
    plural: "CTF events",
    legacyModels: ["ctf.ctfevent", "ctf.ctf"],
    actions: ["view", "add", "change"],
  }),
  ...defineResourcePermissions({
    area: "ctf",
    resource: "flag",
    plural: "CTF flags",
    legacyModels: ["ctf.flag"],
    actions: {
      view: {
        description: "View CTF flags.",
        legacyCodenames: ["ctf.view_flag", "ctf.view_guess"],
      },
      add: { description: "Create CTF flags." },
      change: { description: "Edit CTF flags, clues, and solutions." },
      delete: true,
    },
  }),
  ...defineResourcePermissions({
    area: "ctf",
    resource: "post_mortem",
    plural: "CTF post-mortems",
    legacyModels: ["ctf.postmortem"],
    actions: {
      view: { description: "View CTF post-mortem writeups." },
      change: {
        description: "Create and update CTF post-mortem writeups.",
        legacyCodenames: ["ctf.change_postmortem", "ctf.add_postmortem"],
      },
      delete: { description: "Delete CTF post-mortem writeups." },
    },
  }),

  // Expenses
  ...defineResourcePermissions({
    area: "expenses",
    resource: "claim",
    plural: "expense claims",
    legacyModels: ["expenses.expenseclaim"],
    actions: {
      view: {
        description: "View submitted expense claims.",
        legacyCodenames: ["expenses.view_expenseclaim", "expenses.view_expensereceipt"],
      },
      change: {
        description: "Edit expense claim records.",
        legacyCodenames: [
          "expenses.change_expenseclaim",
          "expenses.add_expensereceipt",
          "expenses.change_expensereceipt",
          "expenses.delete_expensereceipt",
        ],
      },
      review: {
        label: "Review expense claims",
        description: "Approve or reject expense claims.",
      },
      sign: {
        label: "Sign expense claims",
        description: "Sign approved expense claims for reimbursement and mark them paid.",
      },
      delete: { description: "Delete expense claims and their stored receipt files." },
    },
  }),
  ...defineResourcePermissions({
    area: "expenses",
    resource: "signature",
    plural: "treasurer signatures",
    legacyModels: ["expenses.expensesignature"],
    actions: {
      view: {
        description: "View uploaded treasurer signature images used on expense claim PDFs.",
      },
      change: {
        label: "Manage treasurer signatures",
        description: "Upload, resize, preview, activate, and delete unused treasurer signatures.",
        legacyCodenames: [
          "expenses.add_expensesignature",
          "expenses.change_expensesignature",
          "expenses.delete_expensesignature",
        ],
      },
    },
  }),

  // Feedback
  definePermission({
    area: "feedback",
    resource: "submission",
    action: "view",
    label: "View feedback submissions",
    description: "View feedback submissions in the admin workbench.",
    legacyCodenames: ["feedback.view_feedback", "feedback.view_feedbacksubmission"],
  }),
  definePermission({
    area: "feedback",
    resource: "settings",
    action: "change",
    label: "Manage feedback settings and recipients",
    description: "Edit feedback intro copy and recipient addresses.",
    legacyCodenames: [
      "feedback.add_feedbackrecipient",
      "feedback.change_feedbackrecipient",
      "feedback.delete_feedbackrecipient",
      "feedback.add_feedbackemailrecipient",
      "feedback.change_feedbackemailrecipient",
      "feedback.delete_feedbackemailrecipient",
      "feedback.view_feedbackemailrecipient",
      "feedback.add_feedbacksettings",
      "feedback.change_feedbacksettings",
      "feedback.add_feedbackformsettings",
      "feedback.change_feedbackformsettings",
      "feedback.delete_feedbackformsettings",
      "feedback.view_feedbackformsettings",
    ],
  }),

  // Harassment
  ...defineResourcePermissions({
    area: "harassment",
    resource: "report",
    plural: "harassment reports",
    legacyModels: ["social.harassment", "harassment.harassment", "harassment.harassmentreport"],
    actions: {
      view: { description: "View confidential harassment reports." },
      change: {
        label: "Update harassment reports",
        description: "Update the status or handling notes of harassment reports.",
      },
    },
  }),
  definePermission({
    area: "harassment",
    resource: "recipient",
    action: "change",
    label: "Manage harassment contact recipients",
    description: "Add, toggle, and remove confidential harassment notification recipients.",
    legacyCodenames: [
      "harassment.add_harassmentrecipient",
      "harassment.change_harassmentrecipient",
      "harassment.delete_harassmentrecipient",
      "harassment.add_harassmentemailrecipient",
      "harassment.change_harassmentemailrecipient",
      "harassment.delete_harassmentemailrecipient",
      "harassment.view_harassmentemailrecipient",
      "social.add_harassmentemailrecipient",
      "social.change_harassmentemailrecipient",
      "social.delete_harassmentemailrecipient",
      "social.view_harassmentemailrecipient",
    ],
  }),

  // Klotterplanket
  ...defineResourcePermissions({
    area: "klotterplanket",
    resource: "post",
    plural: "Klotterplanket posts",
    legacyModels: ["klotterplanket.post"],
    actions: {
      view: {
        label: "View Klotterplanket moderation",
        description: "View Klotterplanket posts in the admin moderation workbench.",
      },
      change: { description: "Edit Klotterplanket posts in moderation." },
      delete: true,
    },
  }),

  // Lucia
  ...defineResourcePermissions({
    area: "lucia",
    resource: "candidate",
    plural: "Lucia candidates",
    legacyModels: ["lucia.candidate"],
    actions: {
      view: { description: "View Lucia candidates in admin." },
      change: {
        label: "Manage Lucia candidates",
        description: "Create, edit, publish, and delete Lucia candidates.",
        legacyCodenames: [
          "lucia.add_candidate",
          "lucia.change_candidate",
          "lucia.delete_candidate",
        ],
      },
    },
  }),

  // Attendance
  ...defineResourcePermissions({
    area: "attendance",
    resource: "event",
    plural: "attendance events",
    legacyModels: ["attendance.attendanceevent"],
    actions: {
      view: {
        label: "View attendance overview",
        description: "View live attendance overviews and export attendance CSV reports.",
      },
      add: { description: "Create new attendance check-in events." },
      change: { description: "Edit attendance event configuration and guest settings." },
      delete: { description: "Delete attendance check-in events." },
    },
  }),
  ...defineResourcePermissions({
    area: "attendance",
    resource: "non_member",
    plural: "attendance non-members",
    legacyModels: ["attendance.nonmember", "attendance.nonmemberattendee"],
    actions: {
      view: { description: "View guest non-member records used for meeting check-in." },
      delete: { description: "Remove guest non-member attendance records." },
    },
  }),
  ...defineResourcePermissions({
    area: "attendance",
    resource: "change",
    plural: "attendance entries",
    legacyModels: ["attendance.attendancechange"],
    actions: {
      change: {
        label: "Correct attendance entries",
        description: "Correct member check-in and check-out timestamps and states.",
        legacyCodenames: [
          "attendance.add_attendancechange",
          "attendance.change_attendancechange",
          "attendance.view_attendancechange",
        ],
      },
      delete: { description: "Delete erroneous attendance log entries." },
    },
  }),
  ...defineResourcePermissions({
    area: "attendance",
    resource: "poll",
    plural: "attendance polls",
    legacyModels: ["attendance.attendancepoll"],
    actions: {
      view: { description: "View polls linked to attendance events." },
      add: { description: "Create polls linked to attendance events." },
      change: { description: "Edit polls linked to attendance events." },
      delete: { description: "Delete polls linked to attendance events." },
    },
  }),

  // Functionaries
  ...defineResourcePermissions({
    area: "functionaries",
    resource: "role",
    plural: "functionary roles",
    legacyModels: [
      "members.functionarytype",
      "members.functionaryrole",
      "functionaries.functionaryrole",
    ],
    actions: {
      view: { description: "View board, tutor, and committee functionary roles." },
      add: true,
      change: {
        description: "Edit functionary role titles, board/tutor flags, and sort order.",
      },
      delete: true,
    },
  }),
  ...defineResourcePermissions({
    area: "functionaries",
    resource: "assignment",
    plural: "functionary assignments",
    legacyModels: ["members.functionary", "functionaries.functionary"],
    actions: {
      view: { description: "View yearly functionary assignments and member history." },
      add: {
        description: "Assign members or officers to functionary roles for a year.",
        legacyCodenames: [
          "members.add_functionary",
          "functionaries.add_functionary",
          "functionaries.change_functionary",
        ],
      },
      delete: { description: "Remove functionary assignments." },
    },
  }),

  // Billing
  ...defineResourcePermissions({
    area: "billing",
    resource: "config",
    plural: "event billing configs",
    legacyModels: ["billing.eventbillingconfiguration"],
    actions: {
      view: { description: "View event billing configurations and pricing." },
      add: { description: "Create new event billing configurations and pricing tiers." },
      change: {
        label: "Change event billing configs",
        description: "Update existing event billing configurations and pricing tiers.",
      },
      delete: { description: "Remove billing configuration from an event." },
    },
  }),
  definePermission({
    area: "billing",
    resource: "invoice",
    action: "view",
    label: "View event invoices",
    description: "View and export event billing invoices.",
    legacyCodenames: ["billing.view_eventinvoice"],
  }),

  // Agent access (OAuth clients, personal tokens, MCP audit logs)
  ...defineResourcePermissions({
    area: "agentaccess",
    resource: "client",
    plural: "OAuth clients",
    legacyModels: ["oauth2_provider.application"],
    actions: {
      view: {
        description: "View registered OAuth 2.1 clients and dynamic client registration settings.",
      },
      add: { description: "Register new OAuth 2.1 clients for MCP / agent integrations." },
      change: {
        description:
          "Edit OAuth clients, redirect URIs, scopes, and dynamic client registration settings.",
      },
      delete: {
        description: "Delete registered OAuth clients and revoke their issued tokens.",
      },
    },
  }),
  ...defineResourcePermissions({
    area: "agentaccess",
    resource: "token",
    plural: "agent tokens",
    actions: {
      view: {
        description: "View personal and OAuth agent access tokens issued across members.",
        legacyCodenames: ["agentaccess.view_personaltoken", "oauth2_provider.view_accesstoken"],
      },
      revoke: {
        label: "Revoke agent tokens",
        description: "Revoke active agent access tokens from the admin workbench.",
        legacyCodenames: ["agentaccess.delete_personaltoken", "oauth2_provider.delete_accesstoken"],
      },
    },
  }),
  definePermission({
    area: "agentaccess",
    resource: "audit",
    action: "view",
    label: "View agent audit log",
    description: "Inspect MCP tool calls and agent token revocation logs.",
    legacyCodenames: ["agentaccess.view_agentauditlog"],
  }),

  // System (Groups, Permissions, Audit)
  ...defineResourcePermissions({
    area: "system",
    resource: "group",
    plural: "staff groups",
    actions: {
      view: {
        description: "View staff groups and their permission assignments.",
        legacyCodenames: ["auth.view_group"],
      },
      manage: {
        label: "Manage staff groups",
        description: "Create, edit, and delete staff groups and update group permissions.",
        legacyCodenames: ["auth.add_group", "auth.change_group", "auth.delete_group"],
      },
    },
  }),
  definePermission({
    area: "system",
    resource: "permission",
    action: "view",
    label: "View permission catalogue",
    description: "View the read-only permission catalogue.",
    legacyCodenames: ["auth.view_permission"],
  }),
  definePermission({
    area: "system",
    resource: "audit",
    action: "view",
    label: "View admin audit log",
    description: "View audit log entries for group, permission, and member changes.",
    legacyCodenames: ["admin.view_logentry"],
  }),
] as const;

export type PermissionKey = (typeof PERMISSION_CATALOGUE)[number]["key"];

export interface PermissionDefinition {
  key: PermissionKey;
  area: string;
  resource: string;
  action: PermissionAction;
  label: string;
  description: string;
  kind: PermissionKind;
  legacyCodenames: readonly string[];
}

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

export const LEGACY_CODENAME_TO_PERMISSION: ReadonlyMap<string, PermissionKey> = new Map(
  PERMISSION_CATALOGUE.flatMap((entry) =>
    entry.legacyCodenames.map((codename) => [codename, entry.key] as const),
  ),
);

export function resolveLegacyCodename(codename: string): PermissionKey | null {
  return LEGACY_CODENAME_TO_PERMISSION.get(codename) ?? null;
}

export const ACTION_PERMISSION_KEYS: ReadonlySet<PermissionKey> = new Set(
  PERMISSION_CATALOGUE.filter((entry) => entry.kind === "action").map((entry) => entry.key),
);

/**
 * Returns true when `permissions` contains at least one action permission
 * (excluding pure narrowing scopes such as `members.member.manage_lifetime`).
 * Holding any action permission automatically grants access to the admin panel.
 */
export function hasAnyActionPermission(
  permissions: Iterable<PermissionKey> | null | undefined,
): boolean {
  if (!permissions) return false;
  for (const key of permissions) {
    if (ACTION_PERMISSION_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns every implemented action permission excluding `system.*` and scope permissions.
 */
export function getAllStandardPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && entry.area !== "system",
  ).map((entry) => entry.key);
}

/**
 * Returns `all` excluding every `members.*` key.
 */
export function getAllExceptMembersPermissionKeys(): PermissionKey[] {
  return getAllStandardPermissionKeys().filter((key) => !key.startsWith("members."));
}

/**
 * Returns all gallery action permissions.
 */
export function getGallerySeedPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && entry.area === "gallery",
  ).map((entry) => entry.key);
}

/**
 * Returns all polls and attendance action permissions.
 */
export function getVoteCounterSeedPermissionKeys(): PermissionKey[] {
  return PERMISSION_CATALOGUE.filter(
    (entry) => entry.kind === "action" && (entry.area === "polls" || entry.area === "attendance"),
  ).map((entry) => entry.key);
}
