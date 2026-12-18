import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft, FileText, Receipt, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getExpenseClaimFn } from "@/features/expenses/server-fns";
import { formatExpenseStatus, formatPaymentMethod } from "@/features/expenses/validation";
import { getActiveLocale } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

function isImageKey(storageKey: string): boolean {
  return /\.(jpe?g|png|gif|webp)$/i.test(storageKey);
}

function formatHelsinkiDate(date: Date | string, locale: "sv" | "en" | "fi"): string {
  return new Date(date).toLocaleDateString(
    locale === "en" ? "en-GB" : locale === "fi" ? "fi-FI" : "sv-FI",
    { timeZone: "Europe/Helsinki" },
  );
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
    const locale = getActiveLocale();
    const ref = loaderData.claim.legacyId ?? loaderData.claim.id.slice(0, 8);
    const title =
      locale === "en"
        ? `Expense claim #${ref}`
        : locale === "fi"
          ? `Kulukorvaus #${ref}`
          : `Kostnadsersättning #${ref}`;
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

  const badgeLabel = isPaid
    ? locale === "en"
      ? "Paid"
      : locale === "fi"
        ? "Maksettu"
        : "Betald"
    : formatExpenseStatus(claim.status, locale);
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
          {locale === "en"
            ? "All claims"
            : locale === "fi"
              ? "Kaikki kulukorvaukset"
              : "Alla kostnadsersättningar"}
        </Link>
        {canReview ? (
          <Link
            to="/admin/expenses/$claimId"
            params={{ claimId: claim.id }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
          >
            <Shield className="h-4 w-4" />
            {locale === "en"
              ? "Open in admin"
              : locale === "fi"
                ? "Avaa hallinnassa"
                : "Öppna i admin"}
          </Link>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Receipt className="h-6 w-6" />
          {locale === "en"
            ? `Expense claim #${claim.legacyId ?? claim.id.slice(0, 8)}`
            : locale === "fi"
              ? `Kulukorvaus #${claim.legacyId ?? claim.id.slice(0, 8)}`
              : `Kostnadsersättning #${claim.legacyId ?? claim.id.slice(0, 8)}`}
        </h1>
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
      </div>

      {claim.status === "rejected" ? (
        <div
          role="status"
          className="rounded-lg border border-red-300/70 bg-red-950/10 p-4 text-sm dark:border-red-800/70"
        >
          <p className="font-semibold text-[var(--destructive)]">
            {locale === "en"
              ? "The board has rejected this expense claim."
              : locale === "fi"
                ? "Hallitus on hylännyt kulukorvauksen."
                : "Styrelsen har nekat kostnadsersättningen."}
          </p>
          {claim.decisionNote ? (
            <p className="mt-1 whitespace-pre-wrap">{claim.decisionNote}</p>
          ) : null}
        </div>
      ) : claim.paidAt ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-4 text-sm"
        >
          {locale === "en"
            ? `This expense claim was paid on ${formatHelsinkiDate(claim.paidAt, locale)}.`
            : locale === "fi"
              ? `Kulukorvaus maksettiin ${formatHelsinkiDate(claim.paidAt, locale)}.`
              : `Kostnadsersättningen betalades ut ${formatHelsinkiDate(claim.paidAt, locale)}.`}
        </div>
      ) : claim.status === "approved" ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-400/50 bg-emerald-950/10 p-4 text-sm"
        >
          {locale === "en"
            ? "The board has approved this expense claim. The amount will be paid using your chosen payment method."
            : locale === "fi"
              ? "Hallitus on hyväksynyt kulukorvauksen. Summa maksetaan valitsemallasi maksutavalla."
              : "Styrelsen har godkänt kostnadsersättningen. Beloppet betalas ut enligt den valda betalningsmetoden."}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {locale === "en" ? "Details" : locale === "fi" ? "Tiedot" : "Uppgifter"}
          </CardTitle>
          <CardDescription>
            {locale === "en" ? "Submitted" : locale === "fi" ? "Lähetetty" : "Inskickad"}{" "}
            {formatHelsinkiDate(claim.createdAt, locale)}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="whitespace-pre-wrap">{claim.description}</p>
          <dl className="grid gap-x-6 gap-y-3 border-t border-[var(--border)] pt-4 sm:grid-cols-2">
            <div>
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                {locale === "en" ? "Recipient" : locale === "fi" ? "Saaja" : "Mottagare"}
              </dt>
              <dd className="mt-0.5 font-medium">{claim.recipientName}</dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                {locale === "en" ? "Amount" : locale === "fi" ? "Summa" : "Belopp"}
              </dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {(claim.amountCents / 100).toFixed(2)} EUR
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                {locale === "en" ? "Payment" : locale === "fi" ? "Maksutapa" : "Betalning"}
              </dt>
              <dd className="mt-0.5">
                {formatPaymentMethod(claim.paymentMethod, locale)}
                {claim.bankAccount ? ` · ${claim.bankAccount}` : ""}
              </dd>
            </div>
            {claim.reviewedAt ? (
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {locale === "en"
                    ? "Decision date"
                    : locale === "fi"
                      ? "Päätöspäivä"
                      : "Beslutsdatum"}
                </dt>
                <dd className="mt-0.5 tabular-nums">
                  {formatHelsinkiDate(claim.reviewedAt, locale)}
                </dd>
              </div>
            ) : null}
            {reviewedByName ? (
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {locale === "en"
                    ? "Reviewed by"
                    : locale === "fi"
                      ? "Käsittelijä"
                      : "Behandlad av"}
                </dt>
                <dd className="mt-0.5">{reviewedByName}</dd>
              </div>
            ) : null}
            {claim.paidAt ? (
              <div>
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {locale === "en" ? "Paid" : locale === "fi" ? "Maksettu" : "Betald"}
                </dt>
                <dd className="mt-0.5 tabular-nums">{formatHelsinkiDate(claim.paidAt, locale)}</dd>
              </div>
            ) : null}
            {claim.decisionNote && claim.status !== "rejected" ? (
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-[var(--muted-foreground)]">
                  {locale === "en" ? "Note" : locale === "fi" ? "Perustelu" : "Motivering"}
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
            {locale === "en" ? "Receipts" : locale === "fi" ? "Kuitit" : "Kvitton"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {receipts.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">
              {locale === "en"
                ? "No receipts attached."
                : locale === "fi"
                  ? "Ei liitettyjä kuitteja."
                  : "Inga bifogade kvitton."}
            </p>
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
                      <span>
                        {locale === "en"
                          ? `Receipt ${idx + 1} (PDF)`
                          : locale === "fi"
                            ? `Kuitti ${idx + 1} (PDF)`
                            : `Kvitto ${idx + 1} (PDF)`}
                      </span>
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
                        {locale === "en"
                          ? "Open receipt"
                          : locale === "fi"
                            ? "Avaa kuitti"
                            : "Öppna kvitto"}
                      </a>
                    ) : (
                      <span>
                        {locale === "en"
                          ? "Unavailable"
                          : locale === "fi"
                            ? "Ei saatavilla"
                            : "Ej tillgänglig"}
                      </span>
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
