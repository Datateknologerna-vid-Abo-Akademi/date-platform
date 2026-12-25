import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { resolveHeaderVisibility } from "@associations/visibility";
import type { PermissionKey } from "@/platform/permissions";

type FeatureKey = keyof AssociationConfig["features"];
type PermissionClause = PermissionKey | readonly PermissionKey[];
type LocalizedLabelTuple = readonly [label: string, title: string];

export interface PublicRouteMatchLike {
  routeId: string;
  pathname?: string;
  params?: Record<string, unknown>;
  loaderData?: unknown;
}

export interface PublicPageAdminTarget {
  to: string;
  label: string;
  title: string;
}

interface AdminLinkRule {
  routeIds: readonly string[];
  feature?: FeatureKey;
  /** Every clause must match: a string requires that exact permission; an array requires any one of its keys. */
  require: readonly PermissionClause[];
  to: string;
  idPath?: readonly string[];
  paramKey?: string;
  labels: Record<SupportedLocale, LocalizedLabelTuple>;
}

const PUBLIC_ADMIN_LINK_RULES: readonly AdminLinkRule[] = [
  // Static pages
  {
    routeIds: ["/pages/$slug"],
    feature: "pages",
    require: ["pages.page.view", "pages.page.change"],
    to: "/admin/pages",
    idPath: ["id"],
    labels: {
      en: ["Edit page", "Edit this page in admin"],
      sv: ["Redigera sida", "Redigera den här sidan i admin"],
      fi: ["Muokkaa sivua", "Muokkaa tätä sivua hallinnassa"],
    },
  },
  // News
  {
    routeIds: ["/news/$slug"],
    feature: "news",
    require: ["news.post.view", ["news.post.change", "news.post.publish"]],
    to: "/admin/news",
    idPath: ["id"],
    labels: {
      en: ["Edit post", "Edit this news post in admin"],
      sv: ["Redigera inlägg", "Redigera det här nyhetsinlägget i admin"],
      fi: ["Muokkaa uutista", "Muokkaa tätä uutista hallinnassa"],
    },
  },
  {
    routeIds: ["/news/", "/news/author/$author"],
    feature: "news",
    require: ["news.post.view", ["news.post.add", "news.post.change", "news.post.publish"]],
    to: "/admin/news",
    labels: {
      en: ["Manage news", "Open News in admin"],
      sv: ["Hantera nyheter", "Öppna Nyheter i admin"],
      fi: ["Hallitse uutisia", "Avaa Uutiset hallinnassa"],
    },
  },
  // Events
  {
    routeIds: ["/events/$slug/", "/events/$slug/change/", "/events/$slug/change/$token"],
    feature: "events",
    require: ["events.event.view", ["events.event.change", "events.event.publish"]],
    to: "/admin/events",
    idPath: ["event", "id"],
    labels: {
      en: ["Edit event", "Edit this event in admin"],
      sv: ["Redigera evenemang", "Redigera det här evenemanget i admin"],
      fi: ["Muokkaa tapahtumaa", "Muokkaa tätä tapahtumaa hallinnassa"],
    },
  },
  {
    routeIds: ["/events/"],
    feature: "events",
    require: [
      "events.event.view",
      ["events.event.add", "events.event.change", "events.event.publish"],
    ],
    to: "/admin/events",
    labels: {
      en: ["Manage events", "Open Events in admin"],
      sv: ["Hantera evenemang", "Öppna Evenemang i admin"],
      fi: ["Hallitse tapahtumia", "Avaa Tapahtumat hallinnassa"],
    },
  },
  // Booking
  {
    routeIds: ["/booking/$roomId"],
    feature: "booking",
    require: ["booking.room.view", "booking.room.change"],
    to: "/admin/booking",
    idPath: ["room", "id"],
    paramKey: "roomId",
    labels: {
      en: ["Edit room", "Edit this bookable room in admin"],
      sv: ["Redigera rum", "Redigera det här rummet i admin"],
      fi: ["Muokkaa tilaa", "Muokkaa tätä tilaa hallinnassa"],
    },
  },
  {
    routeIds: ["/booking/", "/booking/mine", "/booking/cancel"],
    feature: "booking",
    require: [
      "booking.room.view",
      ["booking.room.add", "booking.room.change", "booking.closure.add"],
    ],
    to: "/admin/booking",
    labels: {
      en: ["Manage booking", "Open Booking in admin"],
      sv: ["Hantera bokning", "Öppna Bokning i admin"],
      fi: ["Hallitse tilavarausta", "Avaa Tilavaraus hallinnassa"],
    },
  },
  {
    routeIds: ["/booking/$roomId", "/booking/", "/booking/mine", "/booking/cancel"],
    feature: "booking",
    require: ["booking.booking.view", "booking.booking.change"],
    to: "/admin/booking/bookings",
    labels: {
      en: ["Manage bookings", "Open Bookings in admin"],
      sv: ["Hantera bokningar", "Öppna Bokningar i admin"],
      fi: ["Hallitse varauksia", "Avaa Varaukset hallinnassa"],
    },
  },
  // Gallery
  {
    routeIds: ["/gallery/$slug"],
    feature: "gallery",
    require: [
      "gallery.album.view",
      ["gallery.album.change", "gallery.photo.add", "gallery.photo.change"],
    ],
    to: "/admin/gallery",
    idPath: ["album", "id"],
    labels: {
      en: ["Edit album", "Edit this gallery album in admin"],
      sv: ["Redigera album", "Redigera det här albumet i admin"],
      fi: ["Muokkaa albumia", "Muokkaa tätä albumia hallinnassa"],
    },
  },
  {
    routeIds: ["/gallery/", "/gallery/upload"],
    feature: "gallery",
    require: [
      "gallery.album.view",
      ["gallery.album.add", "gallery.album.change", "gallery.photo.add"],
    ],
    to: "/admin/gallery",
    labels: {
      en: ["Manage gallery", "Open Gallery in admin"],
      sv: ["Hantera galleri", "Öppna Galleri i admin"],
      fi: ["Hallitse galleriaa", "Avaa Galleria hallinnassa"],
    },
  },
  // Publications
  {
    routeIds: ["/publications/$slug"],
    feature: "publications",
    require: [
      "publications.collection.view",
      ["publications.collection.change", "publications.file.add", "publications.file.change"],
    ],
    to: "/admin/publications",
    idPath: ["detail", "collection", "id"],
    labels: {
      en: ["Edit publication", "Edit this publication collection in admin"],
      sv: ["Redigera publikation", "Redigera den här publikationen i admin"],
      fi: ["Muokkaa julkaisua", "Muokkaa tätä julkaisua hallinnassa"],
    },
  },
  {
    routeIds: ["/publications/"],
    feature: "publications",
    require: [
      "publications.collection.view",
      ["publications.collection.add", "publications.collection.change", "publications.file.add"],
    ],
    to: "/admin/publications",
    labels: {
      en: ["Manage publications", "Open Publications in admin"],
      sv: ["Hantera publikationer", "Öppna Publikationer i admin"],
      fi: ["Hallitse julkaisuja", "Avaa Julkaisut hallinnassa"],
    },
  },
  // Archive & Exam bank
  {
    routeIds: ["/archive/documents/$slug"],
    feature: "archive",
    require: ["archive.collection.view", ["archive.collection.change", "archive.document.add"]],
    to: "/admin/archive",
    idPath: ["collection", "id"],
    labels: {
      en: ["Edit collection", "Edit this archive collection in admin"],
      sv: ["Redigera samling", "Redigera den här arkivsamlingen i admin"],
      fi: ["Muokkaa kokoelmaa", "Muokkaa tätä arkistokokoelmaa hallinnassa"],
    },
  },
  {
    routeIds: ["/archive/", "/archive/documents/"],
    feature: "archive",
    require: [
      "archive.collection.view",
      ["archive.collection.add", "archive.collection.change", "archive.document.add"],
    ],
    to: "/admin/archive",
    labels: {
      en: ["Manage archive", "Open Archive in admin"],
      sv: ["Hantera arkiv", "Öppna Arkiv i admin"],
      fi: ["Hallitse arkistoa", "Avaa Arkisto hallinnassa"],
    },
  },
  {
    routeIds: ["/archive/exams/$slug", "/archive/exams/upload/$slug"],
    feature: "exambank",
    require: ["exambank.archive.view", ["exambank.archive.change", "exambank.file.add"]],
    to: "/admin/exams",
    idPath: ["archive", "id"],
    labels: {
      en: ["Edit exam archive", "Edit this exam archive in admin"],
      sv: ["Redigera tentarkiv", "Redigera det här tentarkivet i admin"],
      fi: ["Muokkaa tenttiarkistoa", "Muokkaa tätä tenttiarkistoa hallinnassa"],
    },
  },
  {
    routeIds: ["/archive/exams/", "/archive/exams/archive-upload"],
    feature: "exambank",
    require: [
      "exambank.archive.view",
      [
        "exambank.archive.add",
        "exambank.archive.change",
        "exambank.file.add",
        "exambank.settings.change",
      ],
    ],
    to: "/admin/exams",
    labels: {
      en: ["Manage exam bank", "Open Exam bank in admin"],
      sv: ["Hantera tentbank", "Öppna Tentbank i admin"],
      fi: ["Hallitse tenttipankkia", "Avaa Tenttipankki hallinnassa"],
    },
  },
  // Polls
  {
    routeIds: ["/polls/$pollId"],
    feature: "polls",
    require: ["polls.poll.view", "polls.poll.change"],
    to: "/admin/polls",
    idPath: ["question", "id"],
    paramKey: "pollId",
    labels: {
      en: ["Edit poll", "Edit this poll in admin"],
      sv: ["Redigera omröstning", "Redigera den här omröstningen i admin"],
      fi: ["Muokkaa äänestystä", "Muokkaa tätä äänestystä hallinnassa"],
    },
  },
  {
    routeIds: ["/polls/"],
    feature: "polls",
    require: ["polls.poll.view", ["polls.poll.add", "polls.poll.change"]],
    to: "/admin/polls",
    labels: {
      en: ["Manage polls", "Open Polls in admin"],
      sv: ["Hantera omröstningar", "Öppna Omröstningar i admin"],
      fi: ["Hallitse äänestyksiä", "Avaa Äänestykset hallinnassa"],
    },
  },
  // CTF
  {
    routeIds: ["/ctf/$slug/", "/ctf/$slug/$flagSlug"],
    feature: "ctf",
    require: ["ctf.event.view", ["ctf.event.change", "ctf.flag.add", "ctf.flag.change"]],
    to: "/admin/ctf",
    idPath: ["ctf", "id"],
    labels: {
      en: ["Edit CTF", "Edit this CTF in admin"],
      sv: ["Redigera CTF", "Redigera den här CTF:en i admin"],
      fi: ["Muokkaa CTF:ää", "Muokkaa tätä CTF:ää hallinnassa"],
    },
  },
  {
    routeIds: ["/ctf/", "/ctf/post-mortem/", "/ctf/post-mortem/$slug"],
    feature: "ctf",
    require: [
      ["ctf.event.view", "ctf.post_mortem.view"],
      ["ctf.event.add", "ctf.event.change", "ctf.post_mortem.change"],
    ],
    to: "/admin/ctf",
    labels: {
      en: ["Manage CTF", "Open CTF in admin"],
      sv: ["Hantera CTF", "Öppna CTF i admin"],
      fi: ["Hallitse CTF:ää", "Avaa CTF hallinnassa"],
    },
  },
  // Attendance
  {
    routeIds: ["/attendance/$slug/", "/attendance/$slug/overview"],
    feature: "attendance",
    require: ["attendance.event.view", ["attendance.event.change", "attendance.change.change"]],
    to: "/admin/attendance",
    idPath: ["event", "id"],
    labels: {
      en: ["Manage attendance", "Manage this attendance event in admin"],
      sv: ["Hantera närvaro", "Hantera den här närvarohändelsen i admin"],
      fi: ["Hallitse läsnäoloa", "Hallitse tätä läsnäolotapahtumaa hallinnassa"],
    },
  },
  {
    routeIds: ["/attendance/"],
    feature: "attendance",
    require: ["attendance.event.view", ["attendance.event.add", "attendance.event.change"]],
    to: "/admin/attendance",
    labels: {
      en: ["Manage attendance", "Open Attendance in admin"],
      sv: ["Hantera närvaro", "Öppna Närvaro i admin"],
      fi: ["Hallitse läsnäoloa", "Avaa Läsnäolo hallinnassa"],
    },
  },
  // Expenses
  {
    routeIds: ["/expenses/$claimId"],
    feature: "expenses",
    require: [["expenses.claim.change", "expenses.claim.review", "expenses.claim.sign"]],
    to: "/admin/expenses",
    idPath: ["claim", "id"],
    paramKey: "claimId",
    labels: {
      en: ["Review claim", "Review this expense claim in admin"],
      sv: ["Granska utlägg", "Granska det här utlägget i admin"],
      fi: ["Tarkista korvaus", "Tarkista tämä kulukorvaus hallinnassa"],
    },
  },
  {
    routeIds: ["/expenses/", "/expenses/new"],
    feature: "expenses",
    require: [["expenses.claim.change", "expenses.claim.review", "expenses.claim.sign"]],
    to: "/admin/expenses",
    labels: {
      en: ["Manage expenses", "Open Expenses in admin"],
      sv: ["Hantera utlägg", "Öppna Utlägg i admin"],
      fi: ["Hallitse kulukorvauksia", "Avaa Kulukorvaukset hallinnassa"],
    },
  },
  // Community modules
  {
    routeIds: ["/members/functionaries", "/members/funktionar"],
    feature: "functionaries",
    require: ["functionaries.role.view", ["functionaries.role.add", "functionaries.role.change"]],
    to: "/admin/functionaries",
    labels: {
      en: ["Manage functionaries", "Open Functionaries in admin"],
      sv: ["Hantera funktionärer", "Öppna Funktionärer i admin"],
      fi: ["Hallitse toimihenkilöitä", "Avaa Toimihenkilöt hallinnassa"],
    },
  },
  {
    routeIds: ["/members/functionaries", "/members/funktionar"],
    feature: "functionaries",
    require: ["functionaries.assignment.view", "functionaries.assignment.add"],
    to: "/admin/functionaries/assignments",
    labels: {
      en: ["Manage assignments", "Open Functionary assignments in admin"],
      sv: ["Hantera uppdrag", "Öppna Funktionärsuppdrag i admin"],
      fi: ["Hallitse tehtäviä", "Avaa Toimihenkilötehtävät hallinnassa"],
    },
  },
  {
    routeIds: ["/alumni/signup", "/alumni/update/", "/alumni/update/$token"],
    feature: "alumni",
    require: ["alumni.recipient.view", "alumni.recipient.add"],
    to: "/admin/alumni",
    labels: {
      en: ["Manage alumni", "Open Alumni in admin"],
      sv: ["Hantera alumner", "Öppna Alumner i admin"],
      fi: ["Hallitse alumneja", "Avaa Alumnit hallinnassa"],
    },
  },
  {
    routeIds: ["/alumni/signup", "/alumni/update/", "/alumni/update/$token"],
    feature: "alumni",
    require: ["alumni.submission.view", "alumni.submission.change"],
    to: "/admin/alumni/submissions",
    labels: {
      en: ["Manage alumni", "Open Alumni submissions in admin"],
      sv: ["Hantera alumner", "Öppna Alumninlämningar i admin"],
      fi: ["Hallitse alumneja", "Avaa Alumnivastaukset hallinnassa"],
    },
  },
  {
    routeIds: ["/forms"],
    feature: "feedback",
    require: ["feedback.settings.change"],
    to: "/admin/feedback/settings",
    labels: {
      en: ["Edit feedback form", "Edit feedback form settings in admin"],
      sv: ["Redigera feedback", "Redigera feedbackinställningar i admin"],
      fi: ["Muokkaa palautetta", "Muokkaa palauteasetuksia hallinnassa"],
    },
  },
  {
    routeIds: ["/social/harassment"],
    feature: "harassment",
    require: ["harassment.recipient.change"],
    to: "/admin/harassment/recipients",
    labels: {
      en: ["Manage recipients", "Manage harassment recipients in admin"],
      sv: ["Hantera mottagare", "Hantera trakasseriombud i admin"],
      fi: ["Hallitse vastaanottajia", "Hallitse häirintävastaanottajia hallinnassa"],
    },
  },
  {
    routeIds: ["/social/harassment"],
    feature: "harassment",
    require: ["harassment.report.view", "harassment.report.change"],
    to: "/admin/harassment",
    labels: {
      en: ["Manage reports", "Open Harassment reports in admin"],
      sv: ["Hantera rapporter", "Öppna Trakasserirapporter i admin"],
      fi: ["Hallitse ilmoituksia", "Avaa Häirintäilmoitukset hallinnassa"],
    },
  },
  {
    routeIds: ["/klotterplanket"],
    feature: "klotterplanket",
    require: [
      "klotterplanket.post.view",
      ["klotterplanket.post.change", "klotterplanket.post.delete"],
    ],
    to: "/admin/klotterplanket",
    labels: {
      en: ["Moderate wall", "Moderate Klotterplanket in admin"],
      sv: ["Moderera planket", "Moderera Klotterplanket i admin"],
      fi: ["Moderoi seinää", "Moderoi Klotterplanketia hallinnassa"],
    },
  },
  {
    routeIds: ["/lucia/$slug"],
    feature: "lucia",
    require: ["lucia.candidate.view", "lucia.candidate.change"],
    to: "/admin/lucia",
    idPath: ["candidate", "id"],
    labels: {
      en: ["Edit candidate", "Edit this Lucia candidate in admin"],
      sv: ["Redigera kandidat", "Redigera den här Luciakandidaten i admin"],
      fi: ["Muokkaa ehdokasta", "Muokkaa tätä Lucia-ehdokasta hallinnassa"],
    },
  },
  {
    routeIds: ["/lucia/", "/lucia/candidates"],
    feature: "lucia",
    require: ["lucia.candidate.view", "lucia.candidate.change"],
    to: "/admin/lucia",
    labels: {
      en: ["Manage Lucia", "Open Lucia in admin"],
      sv: ["Hantera Lucia", "Öppna Lucia i admin"],
      fi: ["Hallitse Luciaa", "Avaa Lucia hallinnassa"],
    },
  },
  {
    routeIds: ["/members/agent-access", "/members/agent-access_/handles"],
    require: ["agentaccess.client.view", ["agentaccess.client.add", "agentaccess.client.change"]],
    to: "/admin/settings/agent-access/clients",
    labels: {
      en: ["Manage agent access", "Open Agent access in admin"],
      sv: ["Hantera agentåtkomst", "Öppna Agentåtkomst i admin"],
      fi: ["Hallitse agenttipääsyä", "Avaa Agenttipääsy hallinnassa"],
    },
  },
];

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readNestedId(loaderData: unknown, path: readonly string[]): string | null {
  let cursor: unknown = loaderData;
  for (const key of path) {
    if (!cursor || typeof cursor !== "object") return null;
    cursor = (cursor as Record<string, unknown>)[key];
  }
  return readNonEmptyString(cursor);
}

function matchesPermissions(
  granted: ReadonlySet<PermissionKey>,
  clauses: readonly PermissionClause[],
): boolean {
  return clauses.every((clause) =>
    typeof clause === "string" ? granted.has(clause) : clause.some((key) => granted.has(key)),
  );
}

/**
 * Resolves the contextual admin destination for the currently active public
 * frontend route, strictly bound to the signed-in user's edit/manage
 * permissions and the association's enabled feature flags.
 */
export function resolvePublicPageAdminTarget(params: {
  matches: readonly PublicRouteMatchLike[];
  pathname: string;
  permissions: readonly PermissionKey[];
  association: Pick<AssociationConfig, "features"> & Partial<Pick<AssociationConfig, "header">>;
  locale: SupportedLocale;
}): PublicPageAdminTarget | null {
  const { matches, pathname, permissions, association, locale } = params;
  if (
    association.header &&
    !resolveHeaderVisibility({ header: association.header }).showPageAdminEdit
  ) {
    return null;
  }
  if (permissions.length === 0) return null;

  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (
    normalizedPath === "/" ||
    normalizedPath === "/admin" ||
    normalizedPath.startsWith("/admin/")
  ) {
    return null;
  }

  const granted = new Set(permissions);
  const leaf = matches[matches.length - 1];
  const routeId = leaf?.routeId ?? "";

  for (const rule of PUBLIC_ADMIN_LINK_RULES) {
    if (!rule.routeIds.includes(routeId)) continue;
    if (rule.feature !== undefined && !association.features[rule.feature]) continue;
    if (!matchesPermissions(granted, rule.require)) continue;

    let to = rule.to;
    if (rule.idPath || rule.paramKey) {
      const recordId =
        (rule.idPath ? readNestedId(leaf?.loaderData, rule.idPath) : null) ??
        (rule.paramKey ? readNonEmptyString(leaf?.params?.[rule.paramKey]) : null);
      if (!recordId) continue;
      to = `${rule.to}/${encodeURIComponent(recordId)}`;
    }

    const [label, title] = rule.labels[locale];
    return { to, label, title };
  }

  return null;
}
