import {
  type AssociationConfig,
  resolveHeaderVisibility,
  type SupportedLocale,
} from "@associations/schema";
import type { PermissionKey } from "@/platform/permissions";

type FeatureKey = keyof AssociationConfig["features"];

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

interface LocalizedTargetLabels {
  en: { label: string; title: string };
  sv: { label: string; title: string };
  fi: { label: string; title: string };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readNestedId(loaderData: unknown, ...keys: string[]): string | null {
  let cursor: unknown = loaderData;
  for (const key of keys) {
    const obj = asRecord(cursor);
    if (!obj) return null;
    cursor = obj[key];
  }
  return readString(cursor);
}

function makeTarget(
  to: string,
  labels: LocalizedTargetLabels,
  locale: SupportedLocale,
): PublicPageAdminTarget {
  const localized = labels[locale];
  return { to, label: localized.label, title: localized.title };
}

function hasAny(granted: ReadonlySet<PermissionKey>, keys: readonly PermissionKey[]): boolean {
  return keys.some((key) => granted.has(key));
}

function hasFeature(
  association: Pick<AssociationConfig, "features">,
  feature?: FeatureKey,
): boolean {
  return feature === undefined || Boolean(association.features[feature]);
}

function encodeSegment(id: string): string {
  return encodeURIComponent(id);
}

/**
 * Resolves the contextual admin destination for the currently active public
 * frontend route, strictly bound to the signed-in user's edit/manage
 * permissions and the association's enabled feature flags.
 *
 * Returns `null` when:
 * - the user has no admin permissions,
 * - the current page has no corresponding admin screen (e.g. home, login, profile),
 * - the association disabled the owning feature, or
 * - the user lacks edit/manage permission for this page.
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
  const loaderData = leaf?.loaderData;
  const routeParams = leaf?.params;

  // --- Static pages ---
  if (routeId === "/pages/$slug") {
    if (
      !hasFeature(association, "pages") ||
      !granted.has("pages.page.view") ||
      !granted.has("pages.page.change")
    ) {
      return null;
    }
    const pageId = readNestedId(loaderData, "id");
    if (!pageId) return null;
    return makeTarget(
      `/admin/pages/${encodeSegment(pageId)}`,
      {
        en: { label: "Edit page", title: "Edit this page in admin" },
        sv: { label: "Redigera sida", title: "Redigera den här sidan i admin" },
        fi: { label: "Muokkaa sivua", title: "Muokkaa tätä sivua hallinnassa" },
      },
      locale,
    );
  }

  // --- News ---
  if (routeId === "/news/$slug") {
    if (
      !hasFeature(association, "news") ||
      !granted.has("news.post.view") ||
      !hasAny(granted, ["news.post.change", "news.post.publish"])
    ) {
      return null;
    }
    const postId = readNestedId(loaderData, "id");
    if (!postId) return null;
    return makeTarget(
      `/admin/news/${encodeSegment(postId)}`,
      {
        en: { label: "Edit post", title: "Edit this news post in admin" },
        sv: { label: "Redigera inlägg", title: "Redigera det här nyhetsinlägget i admin" },
        fi: { label: "Muokkaa uutista", title: "Muokkaa tätä uutista hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/news/" || routeId === "/news/author/$author") {
    if (
      !hasFeature(association, "news") ||
      !granted.has("news.post.view") ||
      !hasAny(granted, ["news.post.add", "news.post.change", "news.post.publish"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/news",
      {
        en: { label: "Manage news", title: "Open News in admin" },
        sv: { label: "Hantera nyheter", title: "Öppna Nyheter i admin" },
        fi: { label: "Hallitse uutisia", title: "Avaa Uutiset hallinnassa" },
      },
      locale,
    );
  }

  // --- Events ---
  if (
    routeId === "/events/$slug/" ||
    routeId === "/events/$slug/change/" ||
    routeId === "/events/$slug/change/$token"
  ) {
    if (
      !hasFeature(association, "events") ||
      !granted.has("events.event.view") ||
      !hasAny(granted, ["events.event.change", "events.event.publish"])
    ) {
      return null;
    }
    const eventId = readNestedId(loaderData, "event", "id");
    if (!eventId) return null;
    return makeTarget(
      `/admin/events/${encodeSegment(eventId)}`,
      {
        en: { label: "Edit event", title: "Edit this event in admin" },
        sv: { label: "Redigera evenemang", title: "Redigera det här evenemanget i admin" },
        fi: { label: "Muokkaa tapahtumaa", title: "Muokkaa tätä tapahtumaa hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/events/") {
    if (
      !hasFeature(association, "events") ||
      !granted.has("events.event.view") ||
      !hasAny(granted, ["events.event.add", "events.event.change", "events.event.publish"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/events",
      {
        en: { label: "Manage events", title: "Open Events in admin" },
        sv: { label: "Hantera evenemang", title: "Öppna Evenemang i admin" },
        fi: { label: "Hallitse tapahtumia", title: "Avaa Tapahtumat hallinnassa" },
      },
      locale,
    );
  }

  // --- Booking ---
  if (routeId === "/booking/$roomId") {
    if (!hasFeature(association, "booking")) return null;
    const roomId = readNestedId(loaderData, "room", "id") ?? readString(routeParams?.roomId);
    if (roomId && granted.has("booking.room.view") && granted.has("booking.room.change")) {
      return makeTarget(
        `/admin/booking/${encodeSegment(roomId)}`,
        {
          en: { label: "Edit room", title: "Edit this bookable room in admin" },
          sv: { label: "Redigera rum", title: "Redigera det här rummet i admin" },
          fi: { label: "Muokkaa tilaa", title: "Muokkaa tätä tilaa hallinnassa" },
        },
        locale,
      );
    }
    if (granted.has("booking.booking.view") && granted.has("booking.booking.change")) {
      return makeTarget(
        "/admin/booking/bookings",
        {
          en: { label: "Manage bookings", title: "Open Bookings in admin" },
          sv: { label: "Hantera bokningar", title: "Öppna Bokningar i admin" },
          fi: { label: "Hallitse varauksia", title: "Avaa Varaukset hallinnassa" },
        },
        locale,
      );
    }
    return null;
  }

  if (routeId === "/booking/" || routeId === "/booking/mine" || routeId === "/booking/cancel") {
    if (!hasFeature(association, "booking")) return null;
    if (
      granted.has("booking.room.view") &&
      hasAny(granted, ["booking.room.add", "booking.room.change", "booking.closure.add"])
    ) {
      return makeTarget(
        "/admin/booking",
        {
          en: { label: "Manage booking", title: "Open Booking in admin" },
          sv: { label: "Hantera bokning", title: "Öppna Bokning i admin" },
          fi: { label: "Hallitse tilavarausta", title: "Avaa Tilavaraus hallinnassa" },
        },
        locale,
      );
    }
    if (granted.has("booking.booking.view") && granted.has("booking.booking.change")) {
      return makeTarget(
        "/admin/booking/bookings",
        {
          en: { label: "Manage bookings", title: "Open Bookings in admin" },
          sv: { label: "Hantera bokningar", title: "Öppna Bokningar i admin" },
          fi: { label: "Hallitse varauksia", title: "Avaa Varaukset hallinnassa" },
        },
        locale,
      );
    }
    return null;
  }

  // --- Gallery ---
  if (routeId === "/gallery/$slug") {
    if (
      !hasFeature(association, "gallery") ||
      !granted.has("gallery.album.view") ||
      !hasAny(granted, ["gallery.album.change", "gallery.photo.add", "gallery.photo.change"])
    ) {
      return null;
    }
    const albumId = readNestedId(loaderData, "album", "id");
    if (!albumId) return null;
    return makeTarget(
      `/admin/gallery/${encodeSegment(albumId)}`,
      {
        en: { label: "Edit album", title: "Edit this gallery album in admin" },
        sv: { label: "Redigera album", title: "Redigera det här albumet i admin" },
        fi: { label: "Muokkaa albumia", title: "Muokkaa tätä albumia hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/gallery/" || routeId === "/gallery/upload") {
    if (
      !hasFeature(association, "gallery") ||
      !granted.has("gallery.album.view") ||
      !hasAny(granted, ["gallery.album.add", "gallery.album.change", "gallery.photo.add"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/gallery",
      {
        en: { label: "Manage gallery", title: "Open Gallery in admin" },
        sv: { label: "Hantera galleri", title: "Öppna Galleri i admin" },
        fi: { label: "Hallitse galleriaa", title: "Avaa Galleria hallinnassa" },
      },
      locale,
    );
  }

  // --- Publications ---
  if (routeId === "/publications/$slug") {
    if (
      !hasFeature(association, "publications") ||
      !granted.has("publications.collection.view") ||
      !hasAny(granted, [
        "publications.collection.change",
        "publications.file.add",
        "publications.file.change",
      ])
    ) {
      return null;
    }
    const collectionId = readNestedId(loaderData, "detail", "collection", "id");
    if (!collectionId) return null;
    return makeTarget(
      `/admin/publications/${encodeSegment(collectionId)}`,
      {
        en: { label: "Edit publication", title: "Edit this publication collection in admin" },
        sv: { label: "Redigera publikation", title: "Redigera den här publikationen i admin" },
        fi: { label: "Muokkaa julkaisua", title: "Muokkaa tätä julkaisua hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/publications/") {
    if (
      !hasFeature(association, "publications") ||
      !granted.has("publications.collection.view") ||
      !hasAny(granted, [
        "publications.collection.add",
        "publications.collection.change",
        "publications.file.add",
      ])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/publications",
      {
        en: { label: "Manage publications", title: "Open Publications in admin" },
        sv: { label: "Hantera publikationer", title: "Öppna Publikationer i admin" },
        fi: { label: "Hallitse julkaisuja", title: "Avaa Julkaisut hallinnassa" },
      },
      locale,
    );
  }

  // --- Archive & Exam bank ---
  if (routeId === "/archive/documents/$slug") {
    if (
      !hasFeature(association, "archive") ||
      !granted.has("archive.collection.view") ||
      !hasAny(granted, ["archive.collection.change", "archive.document.add"])
    ) {
      return null;
    }
    const collectionId = readNestedId(loaderData, "collection", "id");
    if (!collectionId) return null;
    return makeTarget(
      `/admin/archive/${encodeSegment(collectionId)}`,
      {
        en: { label: "Edit collection", title: "Edit this archive collection in admin" },
        sv: { label: "Redigera samling", title: "Redigera den här arkivsamlingen i admin" },
        fi: { label: "Muokkaa kokoelmaa", title: "Muokkaa tätä arkistokokoelmaa hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/archive/" || routeId === "/archive/documents/") {
    if (
      !hasFeature(association, "archive") ||
      !granted.has("archive.collection.view") ||
      !hasAny(granted, [
        "archive.collection.add",
        "archive.collection.change",
        "archive.document.add",
      ])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/archive",
      {
        en: { label: "Manage archive", title: "Open Archive in admin" },
        sv: { label: "Hantera arkiv", title: "Öppna Arkiv i admin" },
        fi: { label: "Hallitse arkistoa", title: "Avaa Arkisto hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/archive/exams/$slug" || routeId === "/archive/exams/upload/$slug") {
    if (
      !hasFeature(association, "exambank") ||
      !granted.has("exambank.archive.view") ||
      !hasAny(granted, ["exambank.archive.change", "exambank.file.add"])
    ) {
      return null;
    }
    const archiveId = readNestedId(loaderData, "archive", "id");
    if (!archiveId) return null;
    return makeTarget(
      `/admin/exams/${encodeSegment(archiveId)}`,
      {
        en: { label: "Edit exam archive", title: "Edit this exam archive in admin" },
        sv: { label: "Redigera tentarkiv", title: "Redigera det här tentarkivet i admin" },
        fi: { label: "Muokkaa tenttiarkistoa", title: "Muokkaa tätä tenttiarkistoa hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/archive/exams/" || routeId === "/archive/exams/archive-upload") {
    if (
      !hasFeature(association, "exambank") ||
      !granted.has("exambank.archive.view") ||
      !hasAny(granted, [
        "exambank.archive.add",
        "exambank.archive.change",
        "exambank.file.add",
        "exambank.settings.change",
      ])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/exams",
      {
        en: { label: "Manage exam bank", title: "Open Exam bank in admin" },
        sv: { label: "Hantera tentbank", title: "Öppna Tentbank i admin" },
        fi: { label: "Hallitse tenttipankkia", title: "Avaa Tenttipankki hallinnassa" },
      },
      locale,
    );
  }

  // --- Polls ---
  if (routeId === "/polls/$pollId") {
    if (
      !hasFeature(association, "polls") ||
      !granted.has("polls.poll.view") ||
      !granted.has("polls.poll.change")
    ) {
      return null;
    }
    const pollId = readNestedId(loaderData, "question", "id") ?? readString(routeParams?.pollId);
    if (!pollId) return null;
    return makeTarget(
      `/admin/polls/${encodeSegment(pollId)}`,
      {
        en: { label: "Edit poll", title: "Edit this poll in admin" },
        sv: { label: "Redigera omröstning", title: "Redigera den här omröstningen i admin" },
        fi: { label: "Muokkaa äänestystä", title: "Muokkaa tätä äänestystä hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/polls/") {
    if (
      !hasFeature(association, "polls") ||
      !granted.has("polls.poll.view") ||
      !hasAny(granted, ["polls.poll.add", "polls.poll.change"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/polls",
      {
        en: { label: "Manage polls", title: "Open Polls in admin" },
        sv: { label: "Hantera omröstningar", title: "Öppna Omröstningar i admin" },
        fi: { label: "Hallitse äänestyksiä", title: "Avaa Äänestykset hallinnassa" },
      },
      locale,
    );
  }

  // --- CTF ---
  if (routeId === "/ctf/$slug/" || routeId === "/ctf/$slug/$flagSlug") {
    if (
      !hasFeature(association, "ctf") ||
      !granted.has("ctf.event.view") ||
      !hasAny(granted, ["ctf.event.change", "ctf.flag.add", "ctf.flag.change"])
    ) {
      return null;
    }
    const ctfId = readNestedId(loaderData, "ctf", "id");
    if (!ctfId) return null;
    return makeTarget(
      `/admin/ctf/${encodeSegment(ctfId)}`,
      {
        en: { label: "Edit CTF", title: "Edit this CTF in admin" },
        sv: { label: "Redigera CTF", title: "Redigera den här CTF:en i admin" },
        fi: { label: "Muokkaa CTF:ää", title: "Muokkaa tätä CTF:ää hallinnassa" },
      },
      locale,
    );
  }

  if (
    routeId === "/ctf/" ||
    routeId === "/ctf/post-mortem/" ||
    routeId === "/ctf/post-mortem/$slug"
  ) {
    if (
      !hasFeature(association, "ctf") ||
      !hasAny(granted, ["ctf.event.view", "ctf.post_mortem.view"]) ||
      !hasAny(granted, ["ctf.event.add", "ctf.event.change", "ctf.post_mortem.change"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/ctf",
      {
        en: { label: "Manage CTF", title: "Open CTF in admin" },
        sv: { label: "Hantera CTF", title: "Öppna CTF i admin" },
        fi: { label: "Hallitse CTF:ää", title: "Avaa CTF hallinnassa" },
      },
      locale,
    );
  }

  // --- Attendance ---
  if (routeId === "/attendance/$slug/" || routeId === "/attendance/$slug/overview") {
    if (
      !hasFeature(association, "attendance") ||
      !granted.has("attendance.event.view") ||
      !hasAny(granted, ["attendance.event.change", "attendance.change.change"])
    ) {
      return null;
    }
    const eventId = readNestedId(loaderData, "event", "id");
    if (!eventId) return null;
    return makeTarget(
      `/admin/attendance/${encodeSegment(eventId)}`,
      {
        en: { label: "Manage attendance", title: "Manage this attendance event in admin" },
        sv: { label: "Hantera närvaro", title: "Hantera den här närvarohändelsen i admin" },
        fi: { label: "Hallitse läsnäoloa", title: "Hallitse tätä läsnäolotapahtumaa hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/attendance/") {
    if (
      !hasFeature(association, "attendance") ||
      !granted.has("attendance.event.view") ||
      !hasAny(granted, ["attendance.event.add", "attendance.event.change"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/attendance",
      {
        en: { label: "Manage attendance", title: "Open Attendance in admin" },
        sv: { label: "Hantera närvaro", title: "Öppna Närvaro i admin" },
        fi: { label: "Hallitse läsnäoloa", title: "Avaa Läsnäolo hallinnassa" },
      },
      locale,
    );
  }

  // --- Expenses ---
  if (routeId === "/expenses/$claimId") {
    if (
      !hasFeature(association, "expenses") ||
      !hasAny(granted, ["expenses.claim.change", "expenses.claim.review", "expenses.claim.sign"])
    ) {
      return null;
    }
    const claimId = readNestedId(loaderData, "claim", "id") ?? readString(routeParams?.claimId);
    if (!claimId) return null;
    return makeTarget(
      `/admin/expenses/${encodeSegment(claimId)}`,
      {
        en: { label: "Review claim", title: "Review this expense claim in admin" },
        sv: { label: "Granska utlägg", title: "Granska det här utlägget i admin" },
        fi: { label: "Tarkista korvaus", title: "Tarkista tämä kulukorvaus hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/expenses/" || routeId === "/expenses/new") {
    if (
      !hasFeature(association, "expenses") ||
      !hasAny(granted, ["expenses.claim.change", "expenses.claim.review", "expenses.claim.sign"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/expenses",
      {
        en: { label: "Manage expenses", title: "Open Expenses in admin" },
        sv: { label: "Hantera utlägg", title: "Öppna Utlägg i admin" },
        fi: { label: "Hallitse kulukorvauksia", title: "Avaa Kulukorvaukset hallinnassa" },
      },
      locale,
    );
  }

  // --- Community modules ---
  if (routeId === "/members/functionaries" || routeId === "/members/funktionar") {
    if (!hasFeature(association, "functionaries")) return null;
    if (
      granted.has("functionaries.role.view") &&
      hasAny(granted, ["functionaries.role.add", "functionaries.role.change"])
    ) {
      return makeTarget(
        "/admin/functionaries",
        {
          en: { label: "Manage functionaries", title: "Open Functionaries in admin" },
          sv: { label: "Hantera funktionärer", title: "Öppna Funktionärer i admin" },
          fi: { label: "Hallitse toimihenkilöitä", title: "Avaa Toimihenkilöt hallinnassa" },
        },
        locale,
      );
    }
    if (
      granted.has("functionaries.assignment.view") &&
      granted.has("functionaries.assignment.add")
    ) {
      return makeTarget(
        "/admin/functionaries/assignments",
        {
          en: { label: "Manage assignments", title: "Open Functionary assignments in admin" },
          sv: { label: "Hantera uppdrag", title: "Öppna Funktionärsuppdrag i admin" },
          fi: { label: "Hallitse tehtäviä", title: "Avaa Toimihenkilötehtävät hallinnassa" },
        },
        locale,
      );
    }
    return null;
  }

  if (
    routeId === "/alumni/signup" ||
    routeId === "/alumni/update/" ||
    routeId === "/alumni/update/$token"
  ) {
    if (!hasFeature(association, "alumni")) return null;
    if (granted.has("alumni.recipient.view") && granted.has("alumni.recipient.add")) {
      return makeTarget(
        "/admin/alumni",
        {
          en: { label: "Manage alumni", title: "Open Alumni in admin" },
          sv: { label: "Hantera alumner", title: "Öppna Alumner i admin" },
          fi: { label: "Hallitse alumneja", title: "Avaa Alumnit hallinnassa" },
        },
        locale,
      );
    }
    if (granted.has("alumni.submission.view") && granted.has("alumni.submission.change")) {
      return makeTarget(
        "/admin/alumni/submissions",
        {
          en: { label: "Manage alumni", title: "Open Alumni submissions in admin" },
          sv: { label: "Hantera alumner", title: "Öppna Alumninlämningar i admin" },
          fi: { label: "Hallitse alumneja", title: "Avaa Alumnivastaukset hallinnassa" },
        },
        locale,
      );
    }
    return null;
  }

  if (routeId === "/forms") {
    if (!hasFeature(association, "feedback") || !granted.has("feedback.settings.change")) {
      return null;
    }
    return makeTarget(
      "/admin/feedback/settings",
      {
        en: { label: "Edit feedback form", title: "Edit feedback form settings in admin" },
        sv: { label: "Redigera feedback", title: "Redigera feedbackinställningar i admin" },
        fi: { label: "Muokkaa palautetta", title: "Muokkaa palauteasetuksia hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/social/harassment") {
    if (!hasFeature(association, "harassment")) return null;
    if (granted.has("harassment.recipient.change")) {
      return makeTarget(
        "/admin/harassment/recipients",
        {
          en: { label: "Manage recipients", title: "Manage harassment recipients in admin" },
          sv: { label: "Hantera mottagare", title: "Hantera trakasseriombud i admin" },
          fi: {
            label: "Hallitse vastaanottajia",
            title: "Hallitse häirintävastaanottajia hallinnassa",
          },
        },
        locale,
      );
    }
    if (granted.has("harassment.report.view") && granted.has("harassment.report.change")) {
      return makeTarget(
        "/admin/harassment",
        {
          en: { label: "Manage reports", title: "Open Harassment reports in admin" },
          sv: { label: "Hantera rapporter", title: "Öppna Trakasserirapporter i admin" },
          fi: { label: "Hallitse ilmoituksia", title: "Avaa Häirintäilmoitukset hallinnassa" },
        },
        locale,
      );
    }
    return null;
  }

  if (routeId === "/klotterplanket") {
    if (
      !hasFeature(association, "klotterplanket") ||
      !granted.has("klotterplanket.post.view") ||
      !hasAny(granted, ["klotterplanket.post.change", "klotterplanket.post.delete"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/klotterplanket",
      {
        en: { label: "Moderate wall", title: "Moderate Klotterplanket in admin" },
        sv: { label: "Moderera planket", title: "Moderera Klotterplanket i admin" },
        fi: { label: "Moderoi seinää", title: "Moderoi Klotterplanketia hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/lucia/$slug") {
    if (
      !hasFeature(association, "lucia") ||
      !granted.has("lucia.candidate.view") ||
      !granted.has("lucia.candidate.change")
    ) {
      return null;
    }
    const candidateId = readNestedId(loaderData, "candidate", "id");
    if (!candidateId) return null;
    return makeTarget(
      `/admin/lucia/${encodeSegment(candidateId)}`,
      {
        en: { label: "Edit candidate", title: "Edit this Lucia candidate in admin" },
        sv: { label: "Redigera kandidat", title: "Redigera den här Luciakandidaten i admin" },
        fi: { label: "Muokkaa ehdokasta", title: "Muokkaa tätä Lucia-ehdokasta hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/lucia/" || routeId === "/lucia/candidates") {
    if (
      !hasFeature(association, "lucia") ||
      !granted.has("lucia.candidate.view") ||
      !granted.has("lucia.candidate.change")
    ) {
      return null;
    }
    return makeTarget(
      "/admin/lucia",
      {
        en: { label: "Manage Lucia", title: "Open Lucia in admin" },
        sv: { label: "Hantera Lucia", title: "Öppna Lucia i admin" },
        fi: { label: "Hallitse Luciaa", title: "Avaa Lucia hallinnassa" },
      },
      locale,
    );
  }

  if (routeId === "/members/agent-access" || routeId === "/members/agent-access_/handles") {
    if (
      !granted.has("agentaccess.client.view") ||
      !hasAny(granted, ["agentaccess.client.add", "agentaccess.client.change"])
    ) {
      return null;
    }
    return makeTarget(
      "/admin/settings/agent-access/clients",
      {
        en: { label: "Manage agent access", title: "Open Agent access in admin" },
        sv: { label: "Hantera agentåtkomst", title: "Öppna Agentåtkomst i admin" },
        fi: { label: "Hallitse agenttipääsyä", title: "Avaa Agenttipääsy hallinnassa" },
      },
      locale,
    );
  }

  return null;
}
