import { Receipt } from "lucide-react";
import { formatAdminDate, formatAdminDateTime } from "@/components/admin/admin-format";
import { AdminSection } from "@/components/admin/admin-ui";
import { translateAdminPhrase } from "@/features/admin/copy";
import type { ClaimDetailData } from "./expenses-admin-types";

export function ExpenseClaimSummarySection({
  data,
  isSigned,
}: {
  data: ClaimDetailData;
  isSigned: boolean;
}) {
  const { claim } = data;

  return (
    <AdminSection
      tourId="expense-summary"
      icon={<Receipt className="h-4 w-4" />}
      title="Claim details"
      description="What was submitted, by whom, and its review, signing, and payment state."
    >
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <dt className="admin-label">{translateAdminPhrase("Recipient")}</dt>
          <dd className="text-sm text-stone-700">{claim.recipientName}</dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Amount")}</dt>
          <dd className="text-sm tabular-nums text-stone-700">
            {(claim.amountCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
          </dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Payment method")}</dt>
          <dd className="text-sm text-stone-700">
            {claim.paymentMethod === "cash"
              ? translateAdminPhrase("Cash")
              : translateAdminPhrase("Bank transfer")}
          </dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Bank account")}</dt>
          <dd className="text-sm break-words text-stone-700">
            {claim.bankAccount || translateAdminPhrase("Not provided")}
          </dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Submitted by")}</dt>
          <dd className="text-sm text-stone-700">{data.submittedByName ?? "Unknown member"}</dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Submitted at")}</dt>
          <dd className="text-sm text-stone-700">{formatAdminDateTime(claim.createdAt)}</dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Decision date")}</dt>
          <dd className="text-sm text-stone-700">
            {claim.reviewedAt
              ? `${formatAdminDate(claim.reviewedAt)}${data.reviewedByName ? ` · ${data.reviewedByName}` : ""}`
              : translateAdminPhrase("Not reviewed yet")}
          </dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Signed")}</dt>
          <dd className="text-sm text-stone-700">
            {isSigned
              ? [
                  claim.treasurerSignatureDate
                    ? formatAdminDate(claim.treasurerSignatureDate)
                    : translateAdminPhrase("Signed"),
                  data.signedByName,
                  data.signatureName ? `(${data.signatureName})` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : translateAdminPhrase("Not signed")}
          </dd>
        </div>
        <div>
          <dt className="admin-label">{translateAdminPhrase("Paid at")}</dt>
          <dd className="text-sm text-stone-700">
            {claim.paidAt ? formatAdminDate(claim.paidAt) : translateAdminPhrase("Not paid")}
          </dd>
        </div>
        {claim.decisionNote ? (
          <div className="sm:col-span-2 lg:col-span-3">
            <dt className="admin-label">{translateAdminPhrase("Reason / motivation")}</dt>
            <dd className="text-sm whitespace-pre-wrap text-stone-700">{claim.decisionNote}</dd>
          </div>
        ) : null}
        <div className="sm:col-span-2 lg:col-span-3">
          <dt className="admin-label">{translateAdminPhrase("Description")}</dt>
          <dd className="text-sm whitespace-pre-wrap text-stone-700">{claim.description}</dd>
        </div>
      </dl>
    </AdminSection>
  );
}
