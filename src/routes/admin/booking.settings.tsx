import { createFileRoute, getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { BookingSectionNav } from "@/features/booking/BookingSectionNav";
import {
  getBookingSettingsAdminFn,
  updateBookingSettingsAdminFn,
} from "@/features/booking/server-fns";

const bookingRouteApi = getRouteApi("/admin/booking");

export const Route = createFileRoute("/admin/booking/settings")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("booking.settings.view")) return null;
    const instructions = await getBookingSettingsAdminFn();
    return {
      instructions,
      canChange: permissions.has("booking.settings.change"),
    };
  },
  component: AdminBookingSettingsPage,
});

function AdminBookingSettingsPage() {
  const data = Route.useLoaderData();
  const bookingAccess = bookingRouteApi.useLoaderData();
  const router = useRouter();
  const [instructions, setInstructions] = React.useState(data?.instructions ?? "");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const back = (
    <Link
      to="/admin/booking"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Booking")}
    </Link>
  );

  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Booking"
          icon={<CalendarDays className="h-7 w-7" />}
          title="Booking settings"
          back={back}
        />
        <AdminNotice tone="error">You do not have permission to view booking settings.</AdminNotice>
      </div>
    );
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      await updateBookingSettingsAdminFn({ data: { codeInstructions: instructions } });
      await router.invalidate();
      setNotice({ tone: "success", message: "Booking instructions saved." });
    } catch {
      setError("Could not save booking instructions.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title="Booking settings"
        description="Public instructions for obtaining the booking code."
        back={back}
      />
      <BookingSectionNav active="settings" {...bookingAccess} />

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
      {!data.canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with booking settings change permission to
          update these instructions.
        </AdminNotice>
      ) : null}

      {data.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<CalendarDays className="h-4 w-4" />}
            title="Booking code instructions"
            description="Shown publicly when a visitor asks how to get the booking code."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/booking" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save instructions"}
                </Button>
              </div>
            }
          >
            <label className="admin-label" htmlFor="booking-instructions">
              Public instructions
              <textarea
                id="booking-instructions"
                className="admin-input min-h-32"
                rows={6}
                maxLength={2000}
                value={instructions}
                onChange={(event) => setInstructions(event.target.value)}
              />
              <span className="admin-help">
                Explain how a member obtains the booking code for a room. Leave blank to show no
                instructions.
              </span>
            </label>
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<CalendarDays className="h-4 w-4" />}
          title="Booking code instructions"
          description="Shown publicly when a visitor asks how to get the booking code."
        >
          <p className="text-sm whitespace-pre-wrap text-stone-700">
            {data.instructions || "No instructions configured."}
          </p>
        </AdminSection>
      )}
    </div>
  );
}
