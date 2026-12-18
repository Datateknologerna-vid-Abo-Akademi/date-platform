import { createFileRoute, getRouteApi, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays, Check, Copy, ExternalLink, Eye, KeyRound } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type BookingRoomDraft,
  BookingRoomFields,
  minutesToTimeValue,
  timeValueToMinutes,
} from "@/features/booking/BookingRoomFields";
import { BookingSectionNav } from "@/features/booking/BookingSectionNav";
import { RoomClosuresPanel } from "@/features/booking/RoomClosuresPanel";
import {
  getBookableRoomAdminFn,
  rotateRoomBookingCodeAdminFn,
  updateBookableRoomFn,
} from "@/features/booking/server-fns";

const bookingRouteApi = getRouteApi("/admin/booking");

type RoomAdminData = NonNullable<Awaited<ReturnType<typeof getBookableRoomAdminFn>>>;
type RoomDetailData = RoomAdminData & {
  permissions: {
    canChangeRoom: boolean;
    canViewClosures: boolean;
    canAddClosure: boolean;
    canDeleteClosure: boolean;
  };
};

const NAME_BY_LANGUAGE: Record<AdminLanguage, "nameSv" | "nameEn" | "nameFi"> = {
  sv: "nameSv",
  en: "nameEn",
  fi: "nameFi",
};

const DESCRIPTION_BY_LANGUAGE: Record<
  AdminLanguage,
  "descriptionSv" | "descriptionEn" | "descriptionFi"
> = {
  sv: "descriptionSv",
  en: "descriptionEn",
  fi: "descriptionFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

type RoomDetailSearch = { tab?: "closures" };

export const Route = createFileRoute("/admin/booking/$roomId")({
  validateSearch: (search: Record<string, unknown>): RoomDetailSearch => ({
    ...(search.tab === "closures" ? { tab: "closures" as const } : {}),
  }),
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canViewRoom =
      permissions.has("booking.room.view") || permissions.has("booking.closure.view");
    if (!canViewRoom) return null;
    const data = await getBookableRoomAdminFn({ data: { roomId: params.roomId } });
    if (!data) throw notFound();
    const canViewClosures = permissions.has("booking.closure.view");
    return {
      ...data,
      permissions: {
        canChangeRoom: permissions.has("booking.room.change"),
        canViewClosures,
        canAddClosure: permissions.has("booking.closure.add"),
        canDeleteClosure: permissions.has("booking.closure.delete"),
      },
    };
  },
  component: AdminBookingRoomPage,
  notFoundComponent: BookingRoomNotFound,
});

function BookingRoomNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Room not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This room may have been removed or the link is out of date.
      </p>
      <Link to="/admin/booking" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All rooms")}
      </Link>
    </div>
  );
}

function AdminBookingRoomPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Workspace"
          icon={<CalendarDays className="h-7 w-7" />}
          title="Room"
          back={
            <Link
              to="/admin/booking"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All rooms")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view rooms.</AdminNotice>
      </div>
    );
  }
  return <BookingRoomDetailView data={data} />;
}

function BookingRoomDetailView({ data }: { data: RoomDetailData }) {
  const { room, closures, permissions } = data;
  const search = Route.useSearch();
  const activeTab: "details" | "closures" =
    permissions.canViewClosures && search.tab === "closures" ? "closures" : "details";
  const bookingAccess = bookingRouteApi.useLoaderData();
  const router = useRouter();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<BookingRoomDraft>(() => ({
    slug: room.slug,
    nameSv: room.nameSv,
    nameEn: room.nameEn ?? "",
    nameFi: room.nameFi ?? "",
    descriptionSv: room.descriptionSv,
    descriptionEn: room.descriptionEn ?? "",
    descriptionFi: room.descriptionFi ?? "",
    bookableFrom: minutesToTimeValue(room.bookableFromMinutes),
    bookableUntil: minutesToTimeValue(room.bookableUntilMinutes),
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [saving, setSaving] = React.useState(false);
  const [actionBusy, setActionBusy] = React.useState<"toggle" | "rotate" | null>(null);
  const [confirmRotate, setConfirmRotate] = React.useState(false);
  const [copiedCode, setCopiedCode] = React.useState(false);

  async function copyBookingCode() {
    if (!room.currentCode) return;
    try {
      await navigator.clipboard.writeText(room.currentCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard access can be unavailable in restricted contexts.
    }
  }

  function patchDraft(patch: Partial<BookingRoomDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function tabClass(active: boolean) {
    return `rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
      active
        ? "bg-[var(--foreground)] text-[var(--background)]"
        : "text-stone-600 hover:bg-stone-100"
    }`;
  }

  const hoursLabel =
    room.bookableFromMinutes === null || room.bookableUntilMinutes === null
      ? "Any time"
      : `${minutesToTimeValue(room.bookableFromMinutes)} to ${minutesToTimeValue(room.bookableUntilMinutes)}`;

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    if (!draft.nameSv.trim()) {
      setActiveLanguage("sv");
      setError("Enter the Swedish room name before saving.");
      return;
    }
    const from = timeValueToMinutes(draft.bookableFrom);
    const until = timeValueToMinutes(draft.bookableUntil);
    if (from === undefined || until === undefined) {
      setError("Enter valid bookable times.");
      return;
    }
    if ((from === null) !== (until === null)) {
      setError("Set both bookable times, or leave both empty.");
      return;
    }
    if (from !== null && until !== null && until <= from) {
      setError("Bookable until must be later than bookable from.");
      return;
    }
    setSaving(true);
    try {
      const result = await updateBookableRoomFn({
        data: {
          roomId: room.id,
          nameSv: draft.nameSv,
          nameEn: draft.nameEn.trim(),
          nameFi: draft.nameFi.trim(),
          descriptionSv: draft.descriptionSv,
          descriptionEn: draft.descriptionEn.trim(),
          descriptionFi: draft.descriptionFi.trim(),
          bookableFromMinutes: from,
          bookableUntilMinutes: until,
          isActive: room.isActive,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "incomplete_bookable_hours"
            ? "Set both bookable times, or leave both empty."
            : result.code === "invalid_bookable_hours"
              ? "Bookable until must be later than bookable from."
              : "The room could not be found.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Room saved." });
    } catch {
      setError("Could not save the room.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive() {
    setNotice(null);
    setError(null);
    setActionBusy("toggle");
    try {
      const result = await updateBookableRoomFn({
        data: { roomId: room.id, isActive: !room.isActive },
      });
      if (!result.ok) {
        setError("Could not update the room status.");
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: room.isActive ? "Room deactivated." : "Room activated.",
      });
    } catch {
      setError("Could not update the room status.");
    } finally {
      setActionBusy(null);
    }
  }

  async function rotateCode() {
    setNotice(null);
    setError(null);
    setActionBusy("rotate");
    try {
      const result = await rotateRoomBookingCodeAdminFn({ data: { roomId: room.id } });
      if (!result.ok) {
        setError("Could not rotate the booking code.");
        return;
      }
      await router.invalidate();
      setConfirmRotate(false);
      setNotice({
        tone: "success",
        message: `Booking code rotated. New code: ${result.newCode}. The previous code remains valid during the 15-minute grace window.`,
      });
    } catch {
      setError("Could not rotate the booking code.");
    } finally {
      setActionBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<CalendarDays className="h-7 w-7" />}
        title={room.nameSv}
        literalTitle
        badge={
          <AdminStatusBadge tone={room.isActive ? "success" : "neutral"}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${room.isActive ? "bg-emerald-500" : "bg-stone-400"}`}
            />
            {room.isActive ? "Active" : "Inactive"}
          </AdminStatusBadge>
        }
        description={`/booking/${room.slug} · ${hoursLabel} · code generation ${room.codeGeneration}`}
        back={
          <Link
            to="/admin/booking"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All rooms")}
          </Link>
        }
        actions={
          <>
            <Link
              to="/booking/$roomId"
              params={{ roomId: room.slug }}
              target="_blank"
              className="admin-secondary-button"
            >
              <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
            </Link>
            {permissions.canChangeRoom ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={actionBusy !== null}
                  onClick={() => void toggleActive()}
                >
                  {actionBusy === "toggle"
                    ? "Updating..."
                    : room.isActive
                      ? "Deactivate"
                      : "Activate"}
                </Button>
                {confirmRotate ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      className="text-red-700"
                      disabled={actionBusy !== null}
                      onClick={() => void rotateCode()}
                    >
                      {actionBusy === "rotate" ? "Rotating..." : "Confirm rotate"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={actionBusy !== null}
                      onClick={() => setConfirmRotate(false)}
                    >
                      {translateAdminPhrase("Cancel")}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={actionBusy !== null}
                    onClick={() => setConfirmRotate(true)}
                  >
                    Rotate code
                  </Button>
                )}
              </>
            ) : null}
          </>
        }
      />
      <BookingSectionNav active="rooms" {...bookingAccess} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}
      {!permissions.canChangeRoom ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with room change permission to edit this
          room.
        </AdminNotice>
      ) : null}

      {room.currentCode ? (
        <div className="admin-section flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 rounded-lg bg-stone-100 p-2 text-stone-700">
              <KeyRound className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold tracking-[0.12em] text-stone-500 uppercase">
                Current booking code
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-3">
                <code className="rounded-md bg-stone-100 px-2.5 py-1 font-mono text-lg font-bold tracking-[0.2em] text-stone-900">
                  {room.currentCode}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copyBookingCode()}
                >
                  {copiedCode ? (
                    <>
                      <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-600" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy code
                    </>
                  )}
                </Button>
              </div>
              <p className="mt-1.5 text-xs text-stone-500">
                Generation {room.codeGeneration}
                {room.lastRotatedAt
                  ? ` · Last rotated ${formatAdminDateTime(room.lastRotatedAt)}`
                  : " · Not rotated yet"}
                . Rotating invalidates active anonymous unlock sessions immediately, while the
                previous code keeps working for a 15-minute grace window.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {permissions.canViewClosures ? (
        <nav
          aria-label="Room sections"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
        >
          <Link
            to="/admin/booking/$roomId"
            params={{ roomId: room.id }}
            search={{}}
            className={tabClass(activeTab === "details")}
          >
            {translateAdminPhrase("Details")}
          </Link>
          <Link
            to="/admin/booking/$roomId"
            params={{ roomId: room.id }}
            search={{ tab: "closures" }}
            className={tabClass(activeTab === "closures")}
          >
            Closures ({closures.length})
          </Link>
        </nav>
      ) : null}

      {activeTab === "details" ? (
        permissions.canChangeRoom ? (
          <form onSubmit={save}>
            <AdminSection
              icon={<CalendarDays className="h-4 w-4" />}
              title="Room details"
              description="Name, description, and the hours when members may book the room."
              footer={
                <div className="ml-auto flex gap-2">
                  <Link to="/admin/booking" className="admin-secondary-button">
                    {adminCancelLabel()}
                  </Link>
                  <Button type="submit" disabled={saving || actionBusy !== null}>
                    {saving ? "Saving..." : "Save room"}
                  </Button>
                </div>
              }
            >
              <BookingRoomFields
                value={draft}
                onChange={patchDraft}
                activeLanguage={activeLanguage}
                onLanguageChange={setActiveLanguage}
                slugFixed
                idPrefix="room"
              />
              <p className="mt-4 border-t border-[var(--border)] pt-3 text-xs text-stone-500">
                Rooms cannot be deleted. Deactivate this room to hide it from public booking.
              </p>
            </AdminSection>
          </form>
        ) : (
          <AdminSection
            icon={<Eye className="h-4 w-4" />}
            title="Room"
            description="You have view access to this room."
          >
            <div className="space-y-4">
              <div>
                <span className="admin-label">Room name</span>
                <LanguageTabs
                  label="Room language"
                  languages={["sv", "en", "fi"]}
                  active={activeLanguage}
                  onChange={setActiveLanguage}
                  filled={{
                    sv: Boolean(room.nameSv),
                    en: Boolean(room.nameEn),
                    fi: Boolean(room.nameFi),
                  }}
                />
                <p className="mt-3 text-sm font-semibold text-stone-900">
                  {room[NAME_BY_LANGUAGE[activeLanguage]] ?? "Not set"}
                </p>
                <p className="mt-1 text-xs text-stone-500">{LANGUAGE_LABEL[activeLanguage]} name</p>
              </div>
              <div>
                <p className="admin-label">Description ({LANGUAGE_LABEL[activeLanguage]})</p>
                <p className="text-sm whitespace-pre-wrap text-stone-700">
                  {room[DESCRIPTION_BY_LANGUAGE[activeLanguage]] || "No description."}
                </p>
              </div>
              <dl className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3">
                <div>
                  <dt className="admin-label">Public URL</dt>
                  <dd className="text-sm text-stone-700">/booking/{room.slug}</dd>
                </div>
                <div>
                  <dt className="admin-label">Bookable hours</dt>
                  <dd className="text-sm text-stone-700">{hoursLabel}</dd>
                </div>
                <div>
                  <dt className="admin-label">{translateAdminPhrase("Status")}</dt>
                  <dd className="text-sm text-stone-700">
                    {room.isActive ? "Active" : "Inactive"}
                  </dd>
                </div>
              </dl>
            </div>
          </AdminSection>
        )
      ) : (
        <RoomClosuresPanel
          roomId={room.id}
          closures={closures}
          canAdd={permissions.canAddClosure}
          canDelete={permissions.canDeleteClosure}
          onChanged={async () => {
            await router.invalidate();
          }}
        />
      )}
    </div>
  );
}
