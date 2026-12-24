import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft, FileText, Receipt, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getExpenseClaimFn } from "@/features/expenses/server-fns";
import { formatExpenseStatus, formatPaymentMethod } from "@/features/expenses/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { formatHelsinkiLocaleDate } from "@/platform/i18n/helsinki-time";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

function isImageKey(storageKey: string): boolean {
  return /\.(jpe?g|png|gif|webp)$/i.test(storageKey);
}

function formatHelsinkiDate(date: Date | string, locale: "sv" | "en" | "fi"): string {
  return formatHelsinkiLocaleDate(date, locale);
}

export const Route = createFileRoute("/expenses/$claimId")({
  loader: async ({ params, location }) => {
    const result = await getExpenseClaimFn({ data: { claimId: params.claimId } });
    if (result.status === "login_required") {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    if (result.status !== "ok") {
      throw notFound();
    }
    return result;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.claim) {
      return buildLocalizedRouteHead(
        { sv: "Kostnadsersättning", en: "Expense claim", fi: "Kulukorvaus" },
        matches,
        { noIndex: true },
      );
    }
    const ref = String(loaderData.claim.legacyId ?? loaderData.claim.id.slice(0, 8));
    const title = m.expenses_claim_title({ ref });
    return {
      meta: [
        ...buildOgMetaTags({
          title,
          siteName: siteNameFromMatches(matches),
          type: "website",
        }),
        { name: "robots", content: "noindex, nofollow" },
      ],
    };
  },
  component: ExpenseClaimPage,
});

function ExpenseClaimPage() {
  const { claim, receipts, canReview, reviewedByName } = Route.useLoaderData();
  const locale = getActiveLocale();
  const isPaid = claim.paidAt !== null;

  const badgeLabel = isPaid ? m.expenses_paid() : formatExpenseStatus(claim.status, locale);
  const badgeVariant = isPaid
    ? "outline"
    : claim.status === "approved"
      ? "default"
      : claim.status === "rejected"
        ? "destructive"
        : "secondary";

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/expenses"
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {m.expenses_all_claims()}
        </Link>
        {canReview ? (
          <Link
            to="/admin/expenses/$claimId"
            params={{ claimId: claim.id }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
          >
            <Shield className="h-4 w-4" />
            {m.expenses_open_in_admin()}
          </Link>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Receipt className="h-6 w-6" />
          {m.expenses_claim_title({ ref: String(claim.legacyId ?? claim.id.slice(0, 8)) })}
        </h1>
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
      </div>

      {claim.status === "rejected" ? (
        <div
          role="status"
          className="rounded-lg border border-red-300/70 bg-red-950/10 p-4 text-sm dark:border-red-800/70"
        >
          <p className="font-semibold text-[var(--destructive)]">{m.expenses_rejected_banner()}</p>
          {claim.decisionNote ? (
            <p className="mt-1 whitespace-pre-wrap">{claim.decisionNote}</p>
          ) : null}
        </div>
      ) : claim.paidAt ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4 text-sm"
        >
          {m.expenses_paid_banner({ date: formatHelsinkiDate(claim.paidAt, locale) })}
        </div>
      ) : claim.status === "approved" ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-400/50 bg-emerald-950/10 p-4 text-sm"
        >
          {m.expenses_approved_banner()}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{m.common_details()}</CardTitle>
          <CardDescription>
            {m.expenses_submitted_label()} {formatHelsinkiDate(claim.createdAt, locale)}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="whitespace-pre-wrap">{claim.description}</p>
          <dl className="grid gap-x-6 gap-y-3 border-t border-[var(--border)] pt-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                {m.expenses_recipient()}
              </dt>
              <dd className="mt-0.5 font-medium">{claim.recipientName}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                {m.expenses_amount()}
              </dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {(claim.amountCents / 100).toFixed(2)} EUR
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                {m.expenses_payment()}
              </dt>
              <dd className="mt-0.5">
                {formatPaymentMethod(claim.paymentMethod, locale)}
                {claim.bankAccount ? ` · ${claim.bankAccount}` : ""}
              </dd>
            </div>
            {claim.reviewedAt ? (
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {m.expenses_decision_date()}
                </dt>
                <dd className="mt-0.5 tabular-nums">
                  {formatHelsinkiDate(claim.reviewedAt, locale)}
                </dd>
              </div>
            ) : null}
            {reviewedByName ? (
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {m.expenses_reviewed_by()}
                </dt>
                <dd className="mt-0.5">{reviewedByName}</dd>
              </div>
            ) : null}
            {claim.paidAt ? (
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {m.expenses_paid()}
                </dt>
                <dd className="mt-0.5 tabular-nums">{formatHelsinkiDate(claim.paidAt, locale)}</dd>
              </div>
            ) : null}
            {claim.decisionNote && claim.status !== "rejected" ? (
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {m.expenses_note()}
                </dt>
                <dd className="mt-0.5 whitespace-pre-wrap">{claim.decisionNote}</dd>
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4" />
            {m.expenses_receipts()}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {receipts.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">{m.expenses_no_receipts()}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {receipts.map((receipt, idx) => (
                <div
                  key={receipt.id}
                  className="flex flex-col justify-between gap-2 rounded-md border border-[var(--border)] p-3"
                >
                  {receipt.url && isImageKey(receipt.storageKey) ? (
                    <a href={receipt.url} target="_blank" rel="noopener noreferrer">
                      <img
                        src={receipt.url}
                        alt={`Kvitto ${idx + 1}`}
                        className="max-h-56 w-full rounded object-contain"
                      />
                    </a>
                  ) : (
                    <div className="flex items-center gap-2 py-4 text-sm font-medium">
                      <FileText className="h-5 w-5" />
                      <span>{m.expenses_receipt_pdf({ index: String(idx + 1) })}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--muted-foreground)]">
                    <span>{(receipt.sizeBytes / 1024).toFixed(0)} KB</span>
                    {receipt.url ? (
                      <a
                        href={receipt.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold text-[var(--assoc-link)] hover:underline"
                      >
                        {m.expenses_open_receipt()}
                      </a>
                    ) : (
                      <span>{m.common_unavailable()}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
