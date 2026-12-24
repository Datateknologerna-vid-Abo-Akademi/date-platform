import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FileSpreadsheet } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel } from "@/features/admin/copy";
import {
  type BillingConfigDraft,
  BillingConfigFields,
  billingConfigDraftPayload,
  emptyBillingConfigDraft,
} from "@/features/billing/BillingConfigFields";
import {
  listBillingEventOptionsAdminFn,
  upsertEventBillingConfigAdminFn,
} from "@/features/billing/server-fns";

export const Route = createFileRoute("/admin/billing/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("billing.config.view")) return null;
    const canAdd = permissions.has("billing.config.add");
    const events = canAdd
      ? await listBillingEventOptionsAdminFn({ data: { unconfiguredOnly: true } })
      : [];
    return { canAdd, events, nowMs: Date.now() };
  },
  component: AdminBillingNewPage,
});

function AdminBillingNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<BillingConfigDraft>(() =>
    emptyBillingConfigDraft("", data?.nowMs ?? 0),
  );
  const { error, setError, busy, run } = useAdminFormAction();

  function patchDraft(patch: Partial<BillingConfigDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const payload = billingConfigDraftPayload(draft);
    if (!payload.ok) {
      setError(payload.error);
      return;
    }
    await run(
      async () => {
        const result = await upsertEventBillingConfigAdminFn({ data: payload });
        if (!result.ok) {
          setError(
            result.code === "event_not_found"
              ? "The selected event could not be found."
              : result.code === "already_exists"
                ? "This event already has a billing configuration."
                : "Could not save the billing configuration.",
          );
          return;
        }
        await navigate({
          to: "/admin/billing/$eventId",
          params: { eventId: payload.eventId },
        });
      },
      { errorMessage: "Could not save the billing configuration." },
    );
  }

  const back = <AdminBackLink to="/admin/billing" label="All configurations" />;

  if (!data?.canAdd) {
    return (
      <AdminAccessDenied
        eyebrow="Finance"
        icon={<FileSpreadsheet className="h-7 w-7" />}
        title="New billing configuration"
        back={back}
        message={
          data
            ? "You do not have permission to create billing configurations."
            : "You do not have permission to view billing configurations."
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<FileSpreadsheet className="h-7 w-7" />}
        title="New billing configuration"
        description="Choose an event and configure its invoice pricing and due date."
        back={back}
      />

      {data.events.length === 0 ? (
        <AdminNotice tone="info">
          Every event already has a billing configuration. Open an existing configuration to edit
          it.
        </AdminNotice>
      ) : null}

      <form onSubmit={create}>
        <AdminSection
          icon={<FileSpreadsheet className="h-4 w-4" />}
          title="Billing configuration"
          description="Event, integration, due date, base price, currency, and price selector."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/billing" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy || data.events.length === 0}>
                {busy ? "Saving..." : "Add configuration"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <BillingConfigFields
            value={draft}
            onChange={patchDraft}
            eventOptions={data.events}
            idPrefix="new-billing"
          />
        </AdminSection>
      </form>
    </div>
  );
}
