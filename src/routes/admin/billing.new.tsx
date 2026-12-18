import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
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
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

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
    setBusy(true);
    try {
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
    } catch {
      setError("Could not save the billing configuration.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/billing"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All configurations")}
    </Link>
  );

  if (!data?.canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Finance"
          icon={<FileSpreadsheet className="h-7 w-7" />}
          title="New billing configuration"
          back={back}
        />
        <AdminNotice tone="error">
          {data
            ? "You do not have permission to create billing configurations."
            : "You do not have permission to view billing configurations."}
        </AdminNotice>
      </div>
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
