import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CreditCard } from "lucide-react";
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
  deleteSubscriptionPaymentAdminFn,
  getSubscriptionPaymentAdminFn,
  updateSubscriptionPaymentAdminFn,
} from "@/features/members/products-server-fns";
import {
  computeSubscriptionExpiryFromPlan,
  type SubscriptionPaymentDraft,
  SubscriptionPaymentFields,
  subscriptionPaymentDraftPayload,
  toPaymentDateInput,
} from "@/features/members/SubscriptionPaymentFields";

type PaymentAdmin = NonNullable<Awaited<ReturnType<typeof getSubscriptionPaymentAdminFn>>>;
type PaymentDetailData = {
  payment: PaymentAdmin;
  permissions: { canChange: boolean; canDelete: boolean };
};

export const Route = createFileRoute("/admin/payments/$paymentId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.payment.view")) return null;
    const payment = await getSubscriptionPaymentAdminFn({ data: { id: params.paymentId } });
    if (!payment) throw notFound();
    return {
      payment,
      permissions: {
        canChange: permissions.has("members.payment.change"),
        canDelete: permissions.has("members.payment.delete"),
      },
    };
  },
  component: AdminPaymentPage,
  notFoundComponent: PaymentNotFound,
});

function PaymentNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Payment not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase("This payment may have been deleted or the link is out of date.")}
      </p>
      <Link to="/admin/payments" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All payments")}
      </Link>
    </div>
  );
}

function AdminPaymentPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          You do not have permission to view subscription payments.
        </AdminNotice>
      </div>
    );
  }
  return <PaymentDetailView data={data} />;
}

function PaymentDetailView({ data }: { data: PaymentDetailData }) {
  const { payment, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<SubscriptionPaymentDraft>(() => ({
    userId: payment.userId,
    subscriptionId: payment.subscriptionId,
    datePaid: toPaymentDateInput(payment.datePaid),
    dateExpires: toPaymentDateInput(payment.dateExpires),
    lifetime: payment.dateExpires === null,
    amountPaidEur:
      payment.amountPaidCents === null ? "" : (payment.amountPaidCents / 100).toFixed(2),
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function patchDraft(patch: Partial<SubscriptionPaymentDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const payload = subscriptionPaymentDraftPayload(draft, { requireAssignment: false });
    if (!payload.ok) {
      setError(payload.error);
      return;
    }
    setSaving(true);
    try {
      const result = await updateSubscriptionPaymentAdminFn({
        data: {
          id: payment.id,
          datePaid: payload.datePaid,
          dateExpires: payload.dateExpires,
          amountPaidCents: payload.amountPaidCents,
        },
      });
      if (!result.ok) {
        setError("The payment could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Payment saved." });
    } catch {
      setError("Could not save the payment.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    try {
      const result = await deleteSubscriptionPaymentAdminFn({ data: { id: payment.id } });
      if (!result.ok) {
        setError("The payment could not be found.");
        return;
      }
      await navigate({ to: "/admin/payments" });
    } catch {
      setError("Could not delete the payment.");
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title={payment.memberName}
        badge={
          <AdminStatusBadge tone={payment.isActive ? "success" : "neutral"}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${payment.isActive ? "bg-emerald-500" : "bg-stone-400"}`}
            />
            {payment.isActive ? "Active" : "Expired"}
          </AdminStatusBadge>
        }
        description={`${payment.memberEmail} · ${payment.subscriptionName} (${(payment.priceCents / 100).toFixed(2)} EUR)`}
        back={
          <Link
            to="/admin/payments"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All payments")}
          </Link>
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
          You have view access only. Ask a staff member with payment change permission to edit this
          payment.
        </AdminNotice>
      ) : null}

      {permissions.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<CreditCard className="h-4 w-4" />}
            title="Payment details"
            description="Paid date, expiry, and amount. The member and plan stay fixed once recorded."
            footer={
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={() => {
                    const expiry = computeSubscriptionExpiryFromPlan(draft.datePaid, {
                      doesExpire: payment.doesExpire,
                      renewalScale: payment.renewalScale,
                      renewalPeriod: payment.renewalPeriod,
                    });
                    patchDraft(expiry);
                  }}
                >
                  {translateAdminPhrase("Recalculate expiry from plan")}
                </Button>
                <div className="ml-auto flex gap-2">
                  <Link to="/admin/payments" className="admin-secondary-button">
                    {adminCancelLabel()}
                  </Link>
                  <Button type="submit" disabled={saving}>
                    {saving
                      ? translateAdminPhrase("Saving...")
                      : translateAdminPhrase("Save payment")}
                  </Button>
                </div>
              </div>
            }
          >
            <SubscriptionPaymentFields value={draft} onChange={patchDraft} idPrefix="payment" />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<CreditCard className="h-4 w-4" />}
          title="Payment details"
          description="You have view access to this payment."
        >
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Member")}</dt>
              <dd className="text-sm text-stone-700">
                {payment.memberName} ({payment.memberEmail})
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Subscription")}</dt>
              <dd className="text-sm text-stone-700">
                {payment.subscriptionName} ({(payment.priceCents / 100).toFixed(2)} EUR)
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Status")}</dt>
              <dd className="text-sm text-stone-700">
                {translateAdminPhrase(payment.isActive ? "Active" : "Expired")}
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Date paid")}</dt>
              <dd className="text-sm text-stone-700">{formatAdminDate(payment.datePaid)}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Date expires")}</dt>
              <dd className="text-sm text-stone-700">
                {payment.dateExpires
                  ? formatAdminDate(payment.dateExpires)
                  : translateAdminPhrase("Lifetime")}
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Amount paid")}</dt>
              <dd className="text-sm text-stone-700">
                {payment.amountPaidCents === null
                  ? translateAdminPhrase("Not recorded")
                  : `${(payment.amountPaidCents / 100).toFixed(2)} EUR`}
              </dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {permissions.canDelete ? (
        <AdminDangerZone
          description="Deleting a payment removes it from voting eligibility records."
          action={
            <AdminDeleteAction
              label="Delete payment"
              confirmLabel="Delete payment"
              prompt="Permanently delete this payment?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
