import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CreditCard } from "lucide-react";
import * as React from "react";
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
  deleteSubscriptionAdminFn,
  getSubscriptionAdminFn,
  updateSubscriptionAdminFn,
} from "@/features/members/products-server-fns";
import {
  type SubscriptionDraft,
  SubscriptionFields,
  type SubscriptionScale,
  subscriptionDraftPayload,
  subscriptionExpiryLabel,
} from "@/features/members/SubscriptionFields";

type SubscriptionAdmin = NonNullable<Awaited<ReturnType<typeof getSubscriptionAdminFn>>>;
type SubscriptionDetailData = {
  plan: SubscriptionAdmin;
  permissions: { canChange: boolean; canDelete: boolean };
};

export const Route = createFileRoute("/admin/subscriptions/$subscriptionId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.subscription.view")) return null;
    const plan = await getSubscriptionAdminFn({ data: { id: params.subscriptionId } });
    if (!plan) throw notFound();
    return {
      plan,
      permissions: {
        canChange: permissions.has("members.subscription.change"),
        canDelete: permissions.has("members.subscription.delete"),
      },
    };
  },
  component: AdminSubscriptionPage,
  notFoundComponent: SubscriptionNotFound,
});

function SubscriptionNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Subscription not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase(
          "This subscription plan may have been deleted or the link is out of date.",
        )}
      </p>
      <Link to="/admin/subscriptions" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All subscriptions")}
      </Link>
    </div>
  );
}

function AdminSubscriptionPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view subscription plans.")}
        </AdminNotice>
      </div>
    );
  }
  return <SubscriptionDetailView data={data} />;
}

function SubscriptionDetailView({ data }: { data: SubscriptionDetailData }) {
  const { plan, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<SubscriptionDraft>(() => ({
    name: plan.name,
    priceEur: (plan.priceCents / 100).toFixed(2),
    doesExpire: plan.doesExpire,
    renewalScale: (plan.renewalScale as SubscriptionScale | null) ?? "year",
    renewalPeriod: String(plan.renewalPeriod ?? 1),
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function patchDraft(patch: Partial<SubscriptionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const payload = subscriptionDraftPayload(draft);
    if (!payload.ok) {
      setError(translateAdminPhrase(payload.error));
      return;
    }
    setSaving(true);
    try {
      const result = await updateSubscriptionAdminFn({
        data: { id: plan.id, ...payload },
      });
      if (!result.ok) {
        setError(translateAdminPhrase("The subscription plan could not be found."));
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: translateAdminPhrase("Subscription saved.") });
    } catch {
      setError(translateAdminPhrase("Could not save the subscription plan."));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    try {
      const result = await deleteSubscriptionAdminFn({ data: { id: plan.id } });
      if (!result.ok) {
        setError(
          result.code === "in_use"
            ? translateAdminPhrase(
                result.paymentCount === 1
                  ? "Cannot delete: {count} payment references this subscription."
                  : "Cannot delete: {count} payments reference this subscription.",
              ).replace("{count}", String(result.paymentCount))
            : translateAdminPhrase("The subscription plan could not be found."),
        );
        return;
      }
      await navigate({ to: "/admin/subscriptions" });
    } catch {
      setError(translateAdminPhrase("Could not delete the subscription plan."));
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title={plan.name}
        badge={
          <AdminStatusBadge tone={plan.doesExpire ? "neutral" : "info"}>
            {subscriptionExpiryLabel(plan)}
          </AdminStatusBadge>
        }
        description={`${(plan.priceCents / 100).toFixed(2)} ${translateAdminPhrase("EUR")} · ${translateAdminPhrase(
          plan.paymentCount === 1 ? "{count} payment recorded" : "{count} payments recorded",
        ).replace("{count}", String(plan.paymentCount))}`}
        back={
          <Link
            to="/admin/subscriptions"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All subscriptions")}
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
          {translateAdminPhrase(
            "You have view access only. Ask a staff member with subscription change permission to edit this plan.",
          )}
        </AdminNotice>
      ) : null}

      {permissions.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<CreditCard className="h-4 w-4" />}
            title={translateAdminPhrase("Subscription plan")}
            description={translateAdminPhrase("Name, price, expiry, and renewal period.")}
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/subscriptions" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving
                    ? translateAdminPhrase("Saving...")
                    : translateAdminPhrase("Save subscription")}
                </Button>
              </div>
            }
          >
            <SubscriptionFields value={draft} onChange={patchDraft} />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<CreditCard className="h-4 w-4" />}
          title={translateAdminPhrase("Subscription plan")}
          description={translateAdminPhrase("You have view access to this plan.")}
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Name")}</dt>
              <dd className="text-sm text-stone-700">{plan.name}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Price")}</dt>
              <dd className="text-sm text-stone-700">
                {(plan.priceCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Expiry")}</dt>
              <dd className="text-sm text-stone-700">{subscriptionExpiryLabel(plan)}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Payments recorded")}</dt>
              <dd className="text-sm text-stone-700">{plan.paymentCount}</dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {permissions.canDelete && plan.paymentCount > 0 ? (
        <AdminNotice tone="info">
          {translateAdminPhrase(
            plan.paymentCount === 1
              ? "This subscription is referenced by {count} payment. Reassign or remove them before deleting it."
              : "This subscription is referenced by {count} payments. Reassign or remove them before deleting it.",
          ).replace("{count}", String(plan.paymentCount))}
        </AdminNotice>
      ) : null}

      {permissions.canDelete && plan.paymentCount === 0 ? (
        <AdminDangerZone
          description={translateAdminPhrase("Deleting a subscription plan cannot be undone.")}
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete subscription")}
              confirmLabel={translateAdminPhrase("Delete subscription")}
              prompt={translateAdminPhrase("Permanently delete this subscription plan?")}
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
