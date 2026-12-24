import { AdminMemberPicker } from "@/components/admin/member-picker";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  computeSubscriptionExpiryFromPlan,
  type SubscriptionPaymentDraft,
  type SubscriptionPlanOption,
} from "./subscription-payment-draft";

export {
  computeSubscriptionExpiryFromPlan,
  emptySubscriptionPaymentDraft,
  type SubscriptionPaymentDraft,
  type SubscriptionPlanOption,
  subscriptionPaymentDraftPayload,
  toPaymentDateInput,
} from "./subscription-payment-draft";

export function SubscriptionPaymentFields({
  value,
  onChange,
  options,
  idPrefix = "payment",
}: {
  value: SubscriptionPaymentDraft;
  onChange: (patch: Partial<SubscriptionPaymentDraft>) => void;
  options?: {
    members: Array<{ id: string; name: string; email: string }>;
    subscriptions: Array<SubscriptionPlanOption>;
  };
  idPrefix?: string;
}) {
  const selectedPlan = options?.subscriptions.find(
    (subscription) => subscription.id === value.subscriptionId,
  );

  function handlePlanChange(subscriptionId: string) {
    const plan = options?.subscriptions.find((subscription) => subscription.id === subscriptionId);
    if (!plan) {
      onChange({ subscriptionId });
      return;
    }
    const expiry = computeSubscriptionExpiryFromPlan(value.datePaid, plan);
    onChange({
      subscriptionId,
      lifetime: expiry.lifetime,
      dateExpires: expiry.dateExpires,
    });
  }

  function handleDatePaidChange(datePaid: string) {
    if (options && selectedPlan) {
      const expiry = computeSubscriptionExpiryFromPlan(datePaid, selectedPlan);
      onChange({
        datePaid,
        lifetime: expiry.lifetime,
        dateExpires: expiry.dateExpires,
      });
      return;
    }
    onChange({ datePaid });
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {options ? (
          <>
            <div className="admin-label">
              <label htmlFor={`${idPrefix}-member`}>{translateAdminPhrase("Member")}</label>
              <AdminMemberPicker
                id={`${idPrefix}-member`}
                value={value.userId}
                onChange={(userId) => onChange({ userId })}
                initialMembers={options.members}
                placeholderOption={translateAdminPhrase("Select member...")}
                required
              />
            </div>
            <label className="admin-label" htmlFor={`${idPrefix}-sub`}>
              {translateAdminPhrase("Subscription")}
              <select
                id={`${idPrefix}-sub`}
                className="admin-input"
                value={value.subscriptionId}
                onChange={(event) => handlePlanChange(event.target.value)}
                required
              >
                <option value="">{translateAdminPhrase("Select plan...")}</option>
                {options.subscriptions.map((subscription) => (
                  <option key={subscription.id} value={subscription.id}>
                    {subscription.name} ({(subscription.priceCents / 100).toFixed(2)} EUR)
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        <label className="admin-label" htmlFor={`${idPrefix}-paid`}>
          {translateAdminPhrase("Date paid")}
          <DateTimePicker
            variant="admin"
            id={`${idPrefix}-paid`}
            mode="date"
            required
            value={value.datePaid}
            onChange={handleDatePaidChange}
          />
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-exp`}>
          {translateAdminPhrase("Date expires")}
          <DateTimePicker
            variant="admin"
            id={`${idPrefix}-exp`}
            mode="date"
            disabled={value.lifetime}
            value={value.lifetime ? "" : value.dateExpires}
            onChange={(dateExpires) => onChange({ dateExpires })}
          />
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-amount`}>
          {translateAdminPhrase("Amount paid (EUR)")}
          <Input
            id={`${idPrefix}-amount`}
            type="number"
            min="0"
            step="0.01"
            value={value.amountPaidEur}
            onChange={(event) => onChange({ amountPaidEur: event.target.value })}
            placeholder={translateAdminPhrase("Optional")}
          />
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm text-stone-700">
        <input
          type="checkbox"
          checked={value.lifetime}
          onChange={(event) => onChange({ lifetime: event.target.checked })}
        />
        <span>
          {translateAdminPhrase("Non-expiring / lifetime payment")}
          <span className="admin-help block">
            {translateAdminPhrase(
              "Lifetime payments never expire and are always counted as active.",
            )}
          </span>
        </span>
      </label>
    </div>
  );
}
