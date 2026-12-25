import { createFileRoute, getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { BookingSectionNav } from "@/components/admin/admin-section-navs";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel } from "@/features/admin/copy";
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
  const { notice, setNotice, error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });

  const back = <AdminBackLink to="/admin/booking" label="Booking" />;

  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title="Booking settings"
        back={back}
        message="You do not have permission to view booking settings."
      />
    );
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(() => updateBookingSettingsAdminFn({ data: { codeInstructions: instructions } }), {
      invalidate: true,
      successMessage: "Booking instructions saved.",
      errorMessage: "Could not save booking instructions.",
    });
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
            tourId="booking-instructions"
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
          tourId="booking-instructions"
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
