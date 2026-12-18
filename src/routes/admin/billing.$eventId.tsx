import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Download, FileSpreadsheet } from "lucide-react";
import * as React from "react";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type BillingConfigDraft,
  BillingConfigFields,
  billingConfigDraftPayload,
} from "@/features/billing/BillingConfigFields";
import {
  deleteEventBillingConfigAdminFn,
  exportBillingInvoicesCsvAdminFn,
  getBillingConfigAdminFn,
  upsertEventBillingConfigAdminFn,
} from "@/features/billing/server-fns";
import { formatBillingDateInput } from "@/features/billing/validation";
import { downloadCsvFile } from "@/lib/csv-download";

type BillingConfigAdmin = NonNullable<Awaited<ReturnType<typeof getBillingConfigAdminFn>>>;
type BillingConfigDetailData = {
  config: BillingConfigAdmin;
  permissions: { canChange: boolean; canDelete: boolean; canViewInvoices: boolean };
};

export const Route = createFileRoute("/admin/billing/$eventId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("billing.config.view")) return null;
    const config = await getBillingConfigAdminFn({ data: { eventId: params.eventId } });
    if (!config) throw notFound();
    return {
      config,
      permissions: {
        canChange: permissions.has("billing.config.change"),
        canDelete: permissions.has("billing.config.delete"),
        canViewInvoices: permissions.has("billing.invoice.view"),
      },
    };
  },
  component: AdminBillingConfigPage,
  notFoundComponent: BillingConfigNotFound,
});

function BillingConfigNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Billing configuration not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This event has no billing configuration, or the link is out of date.
      </p>
      <Link to="/admin/billing" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All configurations")}
      </Link>
    </div>
  );
}

function AdminBillingConfigPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          You do not have permission to view billing configurations.
        </AdminNotice>
      </div>
    );
  }
  return <BillingConfigDetailView data={data} />;
}

function integrationLabel(value: string): string {
  return value === "stripe" ? "Stripe" : "Invoice (Finnish ref)";
}

function BillingConfigDetailView({ data }: { data: BillingConfigDetailData }) {
  const { config, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<BillingConfigDraft>(() => ({
    eventId: config.eventId,
    integrationType: config.integrationType === "stripe" ? "stripe" : "invoice",
    basePriceEur: (config.basePriceCents / 100).toFixed(2),
    currency: config.currency,
    dueDate: formatBillingDateInput(config.dueDate),
    priceSelector: config.priceSelector ?? "",
    selectionPricesJson: config.selectionPricesJson || "{}",
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<BillingConfigDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const payload = billingConfigDraftPayload({ ...draft, eventId: config.eventId });
    if (!payload.ok) {
      setError(payload.error);
      return;
    }
    setBusy(true);
    try {
      const result = await upsertEventBillingConfigAdminFn({ data: payload });
      if (!result.ok) {
        setError(
          result.code === "not_found"
            ? "The billing configuration could not be found."
            : result.code === "event_not_found"
              ? "The selected event could not be found."
              : "Could not save the billing configuration.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Billing configuration saved." });
    } catch {
      setError("Could not save the billing configuration.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await deleteEventBillingConfigAdminFn({
        data: { eventId: config.eventId },
      });
      if (!result.ok) {
        setError("The billing configuration could not be found.");
        return;
      }
      await navigate({ to: "/admin/billing" });
    } catch {
      setError("Could not delete the billing configuration.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadCsv() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const csv = await exportBillingInvoicesCsvAdminFn({ data: config.eventId });
      downloadCsvFile(csv, `invoices-${config.eventId}.csv`);
    } catch {
      setError("Could not export invoice CSV.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<FileSpreadsheet className="h-7 w-7" />}
        title={config.eventTitleSv}
        literalTitle
        badge={
          <AdminStatusBadge tone={config.integrationType === "stripe" ? "info" : "neutral"}>
            {integrationLabel(config.integrationType)}
          </AdminStatusBadge>
        }
        description={`${(config.basePriceCents / 100).toFixed(2)} ${config.currency} · due ${formatAdminDate(config.dueDate)}${permissions.canViewInvoices ? ` · ${config.invoiceCount} ${config.invoiceCount === 1 ? "invoice" : "invoices"}` : ""}`}
        back={
          <Link
            to="/admin/billing"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All configurations")}
          </Link>
        }
        actions={
          permissions.canViewInvoices ? (
            <>
              <Link
                to="/admin/billing/invoices"
                search={{ eventId: config.eventId }}
                className="admin-secondary-button"
              >
                {translateAdminPhrase("Invoices")}
              </Link>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => void downloadCsv()}
              >
                <Download className="h-4 w-4" /> {translateAdminPhrase("Export CSV")}
              </Button>
            </>
          ) : null
        }
      />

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
      {!permissions.canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with billing configuration change permission
          to edit this configuration.
        </AdminNotice>
      ) : null}

      {permissions.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<FileSpreadsheet className="h-4 w-4" />}
            title="Billing configuration"
            description="Integration, due date, base price, currency, and price selector."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/billing" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save configuration"}
                </Button>
              </div>
            }
          >
            <BillingConfigFields value={draft} onChange={patchDraft} idPrefix="billing" />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<FileSpreadsheet className="h-4 w-4" />}
          title="Billing configuration"
          description="You have view access to this configuration."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Integration")}</dt>
              <dd className="text-sm text-stone-700">{integrationLabel(config.integrationType)}</dd>
            </div>
            <div>
              <dt className="admin-label">Due date</dt>
              <dd className="text-sm text-stone-700">{formatAdminDate(config.dueDate)}</dd>
            </div>
            <div>
              <dt className="admin-label">Base price</dt>
              <dd className="text-sm text-stone-700">
                {(config.basePriceCents / 100).toFixed(2)} {config.currency}
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Currency")}</dt>
              <dd className="text-sm text-stone-700">{config.currency}</dd>
            </div>
            <div>
              <dt className="admin-label">Price selector</dt>
              <dd className="text-sm text-stone-700">{config.priceSelector || "Not used"}</dd>
            </div>
            <div>
              <dt className="admin-label">Selection prices JSON</dt>
              <dd className="font-mono text-xs break-words text-stone-700">
                {config.selectionPricesJson || "{}"}
              </dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {permissions.canDelete ? (
        <AdminDangerZone
          description="Deleting a billing configuration removes pricing settings for this event. Issued invoices stay."
          action={
            <AdminDeleteAction
              label="Delete configuration"
              confirmLabel="Delete configuration"
              prompt="Permanently delete this billing configuration?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
