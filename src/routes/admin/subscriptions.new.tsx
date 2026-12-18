import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, CreditCard } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { createSubscriptionAdminFn } from "@/features/members/products-server-fns";
import {
  EMPTY_SUBSCRIPTION_DRAFT,
  type SubscriptionDraft,
  SubscriptionFields,
  subscriptionDraftPayload,
} from "@/features/members/SubscriptionFields";

export const Route = createFileRoute("/admin/subscriptions/new")({
  loader: ({ context }) => {
    const permissions = context.adminAccess.permissions;
    if (!permissions.includes("members.subscription.view")) return null;
    return { canAdd: permissions.includes("members.subscription.add") };
  },
  component: AdminSubscriptionNewPage,
});

function AdminSubscriptionNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<SubscriptionDraft>(EMPTY_SUBSCRIPTION_DRAFT);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<SubscriptionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const payload = subscriptionDraftPayload(draft);
    if (!payload.ok) {
      setError(translateAdminPhrase(payload.error));
      return;
    }
    setBusy(true);
    try {
      const result = await createSubscriptionAdminFn({ data: payload });
      await navigate({
        to: "/admin/subscriptions/$subscriptionId",
        params: { subscriptionId: result.id },
      });
    } catch {
      setError(translateAdminPhrase("Could not create the subscription plan."));
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/subscriptions"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All subscriptions")}
    </Link>
  );

  if (!data?.canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<CreditCard className="h-7 w-7" />}
          title={translateAdminPhrase("New subscription")}
          back={back}
        />
        <AdminNotice tone="error">
          {translateAdminPhrase(
            data
              ? "You do not have permission to create subscription plans."
              : "You do not have permission to view subscription plans.",
          )}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title={translateAdminPhrase("New subscription")}
        description={translateAdminPhrase(
          "Add a membership fee plan with its price and renewal period.",
        )}
        back={back}
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<CreditCard className="h-4 w-4" />}
          title={translateAdminPhrase("Subscription plan")}
          description={translateAdminPhrase("Name, price, expiry, and renewal period.")}
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/subscriptions" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy
                  ? translateAdminPhrase("Creating...")
                  : translateAdminPhrase("Create subscription")}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <SubscriptionFields value={draft} onChange={patchDraft} idPrefix="new-subscription" />
        </AdminSection>
      </form>
    </div>
  );
}
