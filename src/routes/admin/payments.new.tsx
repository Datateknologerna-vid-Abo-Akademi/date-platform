import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CreditCard } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  createSubscriptionPaymentAdminFn,
  listPaymentFormOptionsAdminFn,
} from "@/features/members/products-server-fns";
import {
  type SubscriptionPaymentDraft,
  SubscriptionPaymentFields,
  subscriptionPaymentDraftPayload,
} from "@/features/members/SubscriptionPaymentFields";
import { emptySubscriptionPaymentDraft } from "@/features/members/subscription-payment-draft";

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
  const { error, setError, busy, run } = useAdminFormAction();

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
    await run(
      async () => {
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
      },
      { errorMessage: "Could not record the payment." },
    );
  }

  const back = <AdminBackLink to="/admin/payments" label="All payments" />;

  if (!data.canAdd) {
    return (
      <AdminAccessDenied
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title="Record payment"
        back={back}
        message="You do not have permission to record subscription payments."
      />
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
