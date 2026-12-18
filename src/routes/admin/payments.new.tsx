import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CreditCard } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  createSubscriptionPaymentAdminFn,
  listPaymentFormOptionsAdminFn,
} from "@/features/members/products-server-fns";
import {
  emptySubscriptionPaymentDraft,
  type SubscriptionPaymentDraft,
  SubscriptionPaymentFields,
  subscriptionPaymentDraftPayload,
} from "@/features/members/SubscriptionPaymentFields";

export const Route = createFileRoute("/admin/payments/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const defaultDraft = emptySubscriptionPaymentDraft(new Date());
    if (!permissions.has("members.payment.view")) {
      return { canAdd: false, options: { members: [], subscriptions: [] }, defaultDraft };
    }
    const canAdd = permissions.has("members.payment.add");
    const options = canAdd
      ? await listPaymentFormOptionsAdminFn().catch(() => ({ members: [], subscriptions: [] }))
      : { members: [], subscriptions: [] };
    return { canAdd, options, defaultDraft };
  },
  component: AdminPaymentNewPage,
});

function AdminPaymentNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<SubscriptionPaymentDraft>(() => data.defaultDraft);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<SubscriptionPaymentDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const payload = subscriptionPaymentDraftPayload(draft, { requireAssignment: true });
    if (!payload.ok) {
      setError(payload.error);
      return;
    }
    setBusy(true);
    try {
      const result = await createSubscriptionPaymentAdminFn({
        data: {
          userId: payload.userId,
          subscriptionId: payload.subscriptionId,
          datePaid: payload.datePaid,
          dateExpires: payload.dateExpires,
          amountPaidCents: payload.amountPaidCents,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "invalid_date_range"
            ? "Expiry date cannot be before the payment date."
            : "The selected member or subscription plan no longer exists.",
        );
        return;
      }
      await navigate({
        to: "/admin/payments/$paymentId",
        params: { paymentId: result.id },
      });
    } catch {
      setError("Could not record the payment.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/payments"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All payments")}
    </Link>
  );

  if (!data.canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<CreditCard className="h-7 w-7" />}
          title="Record payment"
          back={back}
        />
        <AdminNotice tone="error">
          You do not have permission to record subscription payments.
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title="Record payment"
        description="Record a paid membership subscription for voting eligibility."
        back={back}
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<CreditCard className="h-4 w-4" />}
          title="Payment details"
          description="Member, plan, paid date, expiry, and amount."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/payments" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Saving...") : translateAdminPhrase("Record payment")}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <SubscriptionPaymentFields
            value={draft}
            onChange={patchDraft}
            options={data.options}
            idPrefix="new-payment"
          />
        </AdminSection>
      </form>
    </div>
  );
}
