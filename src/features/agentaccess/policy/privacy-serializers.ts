import { hmacSha256, toHex } from "@/platform/security/encoding";

/**
 * Derives an opaque, per-token HMAC-SHA256 handle (`m_<12 hex>` for members,
 * `h_<12 hex>` for other objects) so PKs never leak and handles cannot be linked
 * across different tokens (`test_handle_stability_non_linkability_and_no_pk_leak`).
 */
export async function deriveOpaqueHandle(
  tokenHandleKey: string,
  namespace: string,
  targetId: string,
): Promise<string> {
  const sig = await hmacSha256(tokenHandleKey, `${namespace}:${targetId}`);
  const hex = toHex(sig).slice(0, 12);
  const prefix = namespace === "members.member" ? "m_" : "h_";
  return `${prefix}${hex}`;
}

/**
 * Audit-argument sanitizer (`agentaccess/privacy.py::sanitize_arguments_for_audit`):
 * strips all free-text, PII, slugs, credentials, and secrets so audit records never store PII.
 */
export function sanitizeArgumentsForAudit(args: Record<string, unknown>): string {
  const safeAllowlist = new Set(["limit", "offset", "page"]);
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(args)) {
    if (safeAllowlist.has(key) && typeof val === "number" && Number.isFinite(val)) {
      cleaned[key] = val;
    }
  }
  return JSON.stringify(cleaned);
}

/**
 * Secret-stripped serializers enforcing `agentaccess/tests/test_bridge_policy.py`:
 * - Events never expose `passcode`
 * - CTF flags never expose `flag` or `solution`
 * - Polls never expose voter lists
 * - Bookings never expose submitter title/purpose/email/name (only opaque `author_handle`)
 */
export function serializeEventForAgent(event: {
  id: string;
  slug: string;
  titleSv: string;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  signUpMaxParticipants: number;
}) {
  return {
    id: event.id,
    slug: event.slug,
    title: event.titleSv,
    event_date_start: event.eventDateStart.toISOString(),
    event_date_end: event.eventDateEnd.toISOString(),
    sign_up_enabled: event.signUpEnabled,
    max_participants: event.signUpMaxParticipants,
  };
}

export function serializeCtfFlagForAgent(flag: {
  id: string;
  ctfId: string;
  slug: string;
  title: string;
  solvedAt: Date | null;
}) {
  return {
    id: flag.id,
    ctf_id: flag.ctfId,
    slug: flag.slug,
    title: flag.title,
    solved: flag.solvedAt !== null,
  };
}

export async function serializeBookingForAgent(
  booking: {
    id: string;
    roomId: string;
    authorId: string | null;
    startsAt: Date;
    endsAt: Date;
    status: string;
  },
  tokenHandleKey: string,
) {
  return {
    handle: await deriveOpaqueHandle(tokenHandleKey, "booking.booking", booking.id),
    room_id: booking.roomId,
    author_handle: booking.authorId
      ? await deriveOpaqueHandle(tokenHandleKey, "members.member", booking.authorId)
      : null,
    starts_at: booking.startsAt.toISOString(),
    ends_at: booking.endsAt.toISOString(),
    status: booking.status,
  };
}

export function serializeBookableRoomForAgent(room: {
  id: string;
  slug: string;
  nameSv: string;
  nameEn: string | null;
  bookableFromMinutes: number | null;
  bookableUntilMinutes: number | null;
  isActive: boolean;
}) {
  return {
    id: room.id,
    slug: room.slug,
    name_sv: room.nameSv,
    name_en: room.nameEn,
    bookable_from_minutes: room.bookableFromMinutes,
    bookable_until_minutes: room.bookableUntilMinutes,
    is_active: room.isActive,
  };
}

export async function serializeExpenseClaimForAgent(
  claim: {
    id: string;
    submittedById: string | null;
    amountCents: number;
    paymentMethod: string;
    status: string;
    signedAt: Date | null;
    paidAt: Date | null;
    createdAt: Date;
  },
  tokenHandleKey: string,
) {
  return {
    handle: await deriveOpaqueHandle(tokenHandleKey, "expenses.claim", claim.id),
    submitter_handle: claim.submittedById
      ? await deriveOpaqueHandle(tokenHandleKey, "members.member", claim.submittedById)
      : null,
    amount_cents: claim.amountCents,
    payment_method: claim.paymentMethod,
    status: claim.status,
    is_signed: claim.signedAt !== null,
    is_paid: claim.paidAt !== null,
    created_at: claim.createdAt.toISOString(),
  };
}

export function serializeAttendanceEventForAgent(event: {
  id: string;
  slug: string;
  title: string;
  startAt: Date;
  endAt: Date | null;
  allowNonMembers: boolean;
}) {
  return {
    id: event.id,
    slug: event.slug,
    title: event.title,
    start_at: event.startAt.toISOString(),
    end_at: event.endAt ? event.endAt.toISOString() : null,
    allow_non_members: event.allowNonMembers,
  };
}

export function serializePublicationCollectionForAgent(collection: {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  accessMode: string;
  isActive: boolean;
}) {
  return {
    id: collection.id,
    slug: collection.slug,
    title_sv: collection.titleSv,
    title_en: collection.titleEn,
    access_mode: collection.accessMode,
    is_active: collection.isActive,
  };
}

export async function serializeMemberForAgent(
  member: {
    id: string;
    isActive: boolean;
    membershipTypeName: string | null;
    yearOfAdmission: number | null;
    archiveAccessEligible: boolean;
  },
  tokenHandleKey: string,
) {
  return {
    handle: await deriveOpaqueHandle(tokenHandleKey, "members.member", member.id),
    is_active: member.isActive,
    membership_type: member.membershipTypeName,
    year_of_admission: member.yearOfAdmission,
    archive_access_eligible: member.archiveAccessEligible,
  };
}

export async function serializeBillingInvoiceForAgent(
  invoice: {
    id: string;
    eventId: string;
    attendeeId: string;
    invoiceNumber: string;
    referenceNumber: string;
    amountCents: number;
    currency: string;
    invoiceDate: Date;
    dueDate: Date;
    createdAt: Date;
  },
  tokenHandleKey: string,
) {
  return {
    id: invoice.id,
    event_id: invoice.eventId,
    attendee_handle: await deriveOpaqueHandle(
      tokenHandleKey,
      "events.attendee",
      invoice.attendeeId,
    ),
    invoice_number: invoice.invoiceNumber,
    reference_number: invoice.referenceNumber,
    amount_cents: invoice.amountCents,
    currency: invoice.currency,
    invoice_date: invoice.invoiceDate.toISOString(),
    due_date: invoice.dueDate.toISOString(),
    created_at: invoice.createdAt.toISOString(),
  };
}
