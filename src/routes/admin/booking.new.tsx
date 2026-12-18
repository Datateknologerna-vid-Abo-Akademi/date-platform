import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type BookingRoomDraft,
  BookingRoomFields,
  EMPTY_BOOKING_ROOM_DRAFT,
  timeValueToMinutes,
} from "@/features/booking/BookingRoomFields";
import { BookingSectionNav } from "@/features/booking/BookingSectionNav";
import { createBookableRoomFn } from "@/features/booking/server-fns";

const bookingRouteApi = getRouteApi("/admin/booking");

export const Route = createFileRoute("/admin/booking/new")({
  loader: ({ context }) => ({
    canAddRoom: context.adminAccess.permissions.includes("booking.room.add"),
  }),
  component: AdminBookingNewRoomPage,
});

function AdminBookingNewRoomPage() {
  const { canAddRoom } = Route.useLoaderData();
  const bookingAccess = bookingRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<BookingRoomDraft>(EMPTY_BOOKING_ROOM_DRAFT);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<BookingRoomDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.nameSv.trim()) {
      setActiveLanguage("sv");
      setError("Enter the Swedish room name before creating the room.");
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
    setBusy(true);
    try {
      const result = await createBookableRoomFn({
        data: {
          slug: draft.slug.trim(),
          nameSv: draft.nameSv,
          nameEn: draft.nameEn.trim() || undefined,
          nameFi: draft.nameFi.trim() || undefined,
          descriptionSv: draft.descriptionSv,
          descriptionEn: draft.descriptionEn.trim() || undefined,
          descriptionFi: draft.descriptionFi.trim() || undefined,
          bookableFromMinutes: from,
          bookableUntilMinutes: until,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "incomplete_bookable_hours"
            ? "Set both bookable times, or leave both empty."
            : result.code === "invalid_bookable_hours"
              ? "Bookable until must be later than bookable from."
              : "A room with this slug already exists.",
        );
        return;
      }
      await navigate({
        to: "/admin/booking/$roomId",
        params: { roomId: result.id },
      });
    } catch {
      setError("Could not create the room. Check that the slug is unique and review the fields.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/booking"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All rooms")}
    </Link>
  );

  if (!canAddRoom) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Workspace"
          icon={<CalendarDays className="h-7 w-7" />}
          title="New room"
          back={back}
        />
        <AdminNotice tone="error">You do not have permission to create rooms.</AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<CalendarDays className="h-7 w-7" />}
        title="New room"
        description="Add a bookable room with its public name, description, and bookable hours."
        back={back}
      />
      <BookingSectionNav active="rooms" {...bookingAccess} />

      <form onSubmit={create}>
        <AdminSection
          icon={<CalendarDays className="h-4 w-4" />}
          title="Room details"
          description="Name, description, and the hours when members may book the room."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/booking" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create room"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <BookingRoomFields
            value={draft}
            onChange={patchDraft}
            activeLanguage={activeLanguage}
            onLanguageChange={setActiveLanguage}
            idPrefix="new-room"
          />
        </AdminSection>
      </form>
    </div>
  );
}
