import type { SupportedLocale } from "@associations/schema";
import type { PermissionKey } from "@/platform/permissions";
import type { AdminHelpAccessCapability, AdminHelpAccessSummary, LocalizedText } from "./types";

interface CapabilitySpec {
  id: string;
  label: LocalizedText;
  /** Any of these permission keys grants this capability. */
  anyOf: readonly PermissionKey[];
  /** True when the capability only reads data (used to detect read-only access). */
  readOnly?: boolean;
}

const CAP_LABELS = {
  view: { en: "View", sv: "Visa", fi: "Katsele" },
  create: { en: "Create", sv: "Skapa", fi: "Luo" },
  edit: { en: "Edit", sv: "Redigera", fi: "Muokkaa" },
  publish: { en: "Publish", sv: "Publicera", fi: "Julkaise" },
  delete: { en: "Delete", sv: "Ta bort", fi: "Poista" },
  manage: { en: "Manage", sv: "Hantera", fi: "Hallitse" },
  settings: { en: "Settings", sv: "Inställningar", fi: "Asetukset" },
  registrations: { en: "Attendees & fields", sv: "Anmälda & fält", fi: "Osallistujat & kentät" },
  bookings: { en: "Manage bookings", sv: "Hantera bokningar", fi: "Hallitse varauksia" },
  closures: { en: "Closures", sv: "Stängningar", fi: "Sulkuajat" },
  polls: { en: "Meeting polls", sv: "Mötesomröstningar", fi: "Kokousäänestykset" },
  categories: { en: "Categories", sv: "Kategorier", fi: "Kategoriat" },
  photos: { en: "Photos", sv: "Bilder", fi: "Kuvat" },
  documents: { en: "Documents", sv: "Dokument", fi: "Asiakirjat" },
  files: { en: "Files", sv: "Filer", fi: "Tiedostot" },
  issues: { en: "Issues", sv: "Utgåvor", fi: "Numerot" },
  flags: { en: "Flags & clues", sv: "Flaggor & ledtrådar", fi: "Liput & vihjeet" },
  postMortem: { en: "Post-mortems", sv: "Efteranalyser", fi: "Jälkianalyysit" },
  groups: { en: "Staff groups", sv: "Admingrupper", fi: "Ryhmät" },
  reset2fa: { en: "Reset 2FA", sv: "Återställ 2FA", fi: "Nollaa 2FA" },
  gdpr: { en: "GDPR export/erase", sv: "GDPR export/radering", fi: "GDPR vienti/poisto" },
  assignments: { en: "Assignments", sv: "Uppdrag", fi: "Tehtävät" },
  recipients: { en: "Recipients", sv: "Mottagare", fi: "Vastaanottajat" },
  review: { en: "Approve / reject", sv: "Godkänn / avslå", fi: "Hyväksy / hylkää" },
  signPay: { en: "Sign & mark paid", sv: "Signera & betala", fi: "Allekirjoita & maksa" },
  signatures: { en: "Signatures", sv: "Signaturer", fi: "Allekirjoitukset" },
  invoices: { en: "View invoices", sv: "Visa fakturor", fi: "Katsele laskuja" },
  tokens: { en: "Revoke tokens", sv: "Återkalla token", fi: "Peru tunnukset" },
  audit: { en: "Audit log", sv: "Ändringslogg", fi: "Tarkastusloki" },
} as const satisfies Record<string, LocalizedText>;

const APP_CAPABILITIES: Readonly<Record<string, readonly CapabilitySpec[]>> = {
  "/admin/events": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["events.event.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["events.event.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["events.event.change"] },
    { id: "publish", label: CAP_LABELS.publish, anyOf: ["events.event.publish"] },
    {
      id: "registrations",
      label: CAP_LABELS.registrations,
      anyOf: ["events.registration.add", "events.registration.delete"],
    },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["events.event.delete"] },
  ],
  "/admin/booking": [
    {
      id: "view",
      label: CAP_LABELS.view,
      anyOf: ["booking.room.view", "booking.booking.view", "booking.closure.view"],
      readOnly: true,
    },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["booking.room.add", "booking.room.change"] },
    { id: "bookings", label: CAP_LABELS.bookings, anyOf: ["booking.booking.change"] },
    {
      id: "closures",
      label: CAP_LABELS.closures,
      anyOf: ["booking.closure.add", "booking.closure.delete"],
    },
    { id: "settings", label: CAP_LABELS.settings, anyOf: ["booking.settings.change"] },
  ],
  "/admin/attendance": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["attendance.event.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["attendance.event.add"] },
    {
      id: "edit",
      label: CAP_LABELS.edit,
      anyOf: ["attendance.event.change", "attendance.change.change"],
    },
    {
      id: "polls",
      label: CAP_LABELS.polls,
      anyOf: ["attendance.poll.add", "attendance.poll.change"],
    },
    {
      id: "delete",
      label: CAP_LABELS.delete,
      anyOf: ["attendance.event.delete", "attendance.change.delete"],
    },
  ],
  "/admin/news": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["news.post.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["news.post.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["news.post.change"] },
    { id: "publish", label: CAP_LABELS.publish, anyOf: ["news.post.publish"] },
    {
      id: "categories",
      label: CAP_LABELS.categories,
      anyOf: ["news.category.add", "news.category.change"],
    },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["news.post.delete"] },
  ],
  "/admin/pages": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["pages.page.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["pages.page.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["pages.page.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["pages.page.delete"] },
  ],
  "/admin/navigation": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["pages.navigation.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["pages.navigation.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["pages.navigation.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["pages.navigation.delete"] },
  ],
  "/admin/ads": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["ads.banner.view"], readOnly: true },
    { id: "manage", label: CAP_LABELS.manage, anyOf: ["ads.banner.change"] },
  ],
  "/admin/instagram": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["instagram.embed.view"], readOnly: true },
    { id: "manage", label: CAP_LABELS.manage, anyOf: ["instagram.embed.change"] },
  ],
  "/admin/gallery": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["gallery.album.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["gallery.album.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["gallery.album.change"] },
    {
      id: "photos",
      label: CAP_LABELS.photos,
      anyOf: ["gallery.photo.add", "gallery.photo.change", "gallery.photo.delete"],
    },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["gallery.album.delete"] },
  ],
  "/admin/archive": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["archive.collection.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["archive.collection.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["archive.collection.change"] },
    {
      id: "documents",
      label: CAP_LABELS.documents,
      anyOf: ["archive.document.add", "archive.document.delete"],
    },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["archive.collection.delete"] },
  ],
  "/admin/exams": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["exambank.archive.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["exambank.archive.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["exambank.archive.change"] },
    {
      id: "files",
      label: CAP_LABELS.files,
      anyOf: ["exambank.file.add", "exambank.file.delete"],
    },
    { id: "settings", label: CAP_LABELS.settings, anyOf: ["exambank.settings.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["exambank.archive.delete"] },
  ],
  "/admin/publications": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["publications.collection.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["publications.collection.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["publications.collection.change"] },
    {
      id: "issues",
      label: CAP_LABELS.issues,
      anyOf: ["publications.file.add", "publications.file.change", "publications.file.delete"],
    },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["publications.collection.delete"] },
  ],
  "/admin/ctf": [
    {
      id: "view",
      label: CAP_LABELS.view,
      anyOf: ["ctf.event.view", "ctf.post_mortem.view"],
      readOnly: true,
    },
    { id: "create", label: CAP_LABELS.create, anyOf: ["ctf.event.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["ctf.event.change"] },
    {
      id: "flags",
      label: CAP_LABELS.flags,
      anyOf: ["ctf.flag.add", "ctf.flag.change", "ctf.flag.delete"],
    },
    {
      id: "postMortem",
      label: CAP_LABELS.postMortem,
      anyOf: ["ctf.post_mortem.change", "ctf.post_mortem.delete"],
    },
  ],
  "/admin/polls": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["polls.poll.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["polls.poll.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["polls.poll.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["polls.poll.delete"] },
  ],
  "/admin/members": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["members.member.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["members.member.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["members.member.change"] },
    { id: "groups", label: CAP_LABELS.groups, anyOf: ["members.member.manage_groups"] },
    { id: "reset2fa", label: CAP_LABELS.reset2fa, anyOf: ["members.member.disable_2fa"] },
    {
      id: "gdpr",
      label: CAP_LABELS.gdpr,
      anyOf: ["members.member.gdpr_export", "members.member.gdpr_erase"],
    },
  ],
  "/admin/membership-types": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["members.membership_type.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["members.membership_type.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["members.membership_type.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["members.membership_type.delete"] },
  ],
  "/admin/subscriptions": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["members.subscription.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["members.subscription.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["members.subscription.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["members.subscription.delete"] },
  ],
  "/admin/payments": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["members.payment.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["members.payment.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["members.payment.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["members.payment.delete"] },
  ],
  "/admin/functionaries": [
    {
      id: "view",
      label: CAP_LABELS.view,
      anyOf: ["functionaries.role.view", "functionaries.assignment.view"],
      readOnly: true,
    },
    {
      id: "edit",
      label: CAP_LABELS.edit,
      anyOf: ["functionaries.role.add", "functionaries.role.change"],
    },
    {
      id: "assignments",
      label: CAP_LABELS.assignments,
      anyOf: ["functionaries.assignment.add", "functionaries.assignment.delete"],
    },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["functionaries.role.delete"] },
  ],
  "/admin/alumni": [
    {
      id: "view",
      label: CAP_LABELS.view,
      anyOf: ["alumni.recipient.view", "alumni.submission.view"],
      readOnly: true,
    },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["alumni.submission.change"] },
    {
      id: "recipients",
      label: CAP_LABELS.recipients,
      anyOf: ["alumni.recipient.add", "alumni.recipient.delete"],
    },
  ],
  "/admin/feedback": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["feedback.submission.view"], readOnly: true },
    { id: "settings", label: CAP_LABELS.settings, anyOf: ["feedback.settings.change"] },
  ],
  "/admin/harassment": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["harassment.report.view"], readOnly: true },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["harassment.report.change"] },
    { id: "recipients", label: CAP_LABELS.recipients, anyOf: ["harassment.recipient.change"] },
  ],
  "/admin/klotterplanket": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["klotterplanket.post.view"], readOnly: true },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["klotterplanket.post.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["klotterplanket.post.delete"] },
  ],
  "/admin/lucia": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["lucia.candidate.view"], readOnly: true },
    { id: "manage", label: CAP_LABELS.manage, anyOf: ["lucia.candidate.change"] },
  ],
  "/admin/expenses": [
    {
      id: "view",
      label: CAP_LABELS.view,
      anyOf: ["expenses.claim.view", "expenses.signature.view"],
      readOnly: true,
    },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["expenses.claim.change"] },
    {
      id: "review",
      label: CAP_LABELS.review,
      anyOf: ["expenses.claim.review", "expenses.claim.change"],
    },
    { id: "signPay", label: CAP_LABELS.signPay, anyOf: ["expenses.claim.sign"] },
    { id: "signatures", label: CAP_LABELS.signatures, anyOf: ["expenses.signature.change"] },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["expenses.claim.delete"] },
  ],
  "/admin/billing": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["billing.config.view"], readOnly: true },
    { id: "create", label: CAP_LABELS.create, anyOf: ["billing.config.add"] },
    { id: "edit", label: CAP_LABELS.edit, anyOf: ["billing.config.change"] },
    { id: "invoices", label: CAP_LABELS.invoices, anyOf: ["billing.invoice.view"], readOnly: true },
    { id: "delete", label: CAP_LABELS.delete, anyOf: ["billing.config.delete"] },
  ],
  "/admin/settings/groups": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["system.group.view"], readOnly: true },
    { id: "manage", label: CAP_LABELS.manage, anyOf: ["system.group.manage"] },
  ],
  "/admin/settings/permissions": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["system.permission.view"], readOnly: true },
  ],
  "/admin/settings/audit": [
    { id: "view", label: CAP_LABELS.view, anyOf: ["system.audit.view"], readOnly: true },
  ],
  "/admin/settings/agent-access": [
    {
      id: "view",
      label: CAP_LABELS.view,
      anyOf: ["agentaccess.client.view", "agentaccess.token.view"],
      readOnly: true,
    },
    {
      id: "manage",
      label: CAP_LABELS.manage,
      anyOf: ["agentaccess.client.add", "agentaccess.client.change", "agentaccess.client.delete"],
    },
    { id: "tokens", label: CAP_LABELS.tokens, anyOf: ["agentaccess.token.revoke"] },
    { id: "audit", label: CAP_LABELS.audit, anyOf: ["agentaccess.audit.view"], readOnly: true },
  ],
};

/**
 * Computes a plain-language summary of what the signed-in admin can and cannot
 * do inside a given admin section, based on their live granted permissions.
 */
export function summarizeAdminHelpAccess(
  prefix: string,
  permissions: readonly PermissionKey[],
  locale: SupportedLocale,
): AdminHelpAccessSummary | null {
  const specs = APP_CAPABILITIES[prefix];
  if (!specs || specs.length === 0) return null;

  const grantedSet = new Set<PermissionKey>(permissions);
  const lifetimeScoped =
    prefix === "/admin/members" && grantedSet.has("members.member.manage_lifetime");

  const capabilities: AdminHelpAccessCapability[] = specs.map((spec) => {
    const rawGranted = spec.anyOf.some((key) => grantedSet.has(key));
    const granted =
      lifetimeScoped && (spec.id === "create" || spec.id === "groups") ? false : rawGranted;
    return {
      id: spec.id,
      label: spec.label[locale],
      granted,
    };
  });

  const writeSpecs = specs.filter((spec) => !spec.readOnly);
  const hasAnyWrite = writeSpecs.some((spec) => {
    const cap = capabilities.find((item) => item.id === spec.id);
    return Boolean(cap?.granted);
  });
  const hasAnyRead = specs
    .filter((spec) => spec.readOnly)
    .some((spec) => capabilities.find((item) => item.id === spec.id)?.granted);

  const allGranted = capabilities.every((cap) => cap.granted);
  const hasRestrictedActions = capabilities.some((cap) => !cap.granted);

  return {
    capabilities,
    isReadOnly: writeSpecs.length > 0 && hasAnyRead && !hasAnyWrite,
    hasRestrictedActions,
    allGranted,
    lifetimeScoped,
  };
}
