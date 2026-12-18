import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { Plus, Receipt, Shield } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { listOwnExpenseClaimsPageFn } from "@/features/expenses/server-fns";
import { formatExpenseStatus, formatPaymentMethod } from "@/features/expenses/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/expenses/")({
  validateSearch: (search: Record<string, unknown>): { page?: number } => {
    const raw =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    return Number.isInteger(raw) && raw >= 1 ? { page: raw } : {};
  },
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ location, deps }) => {
    const data = await listOwnExpenseClaimsPageFn({ data: { page: deps.page } });
    if (!data.enabled) {
      throw notFound();
    }
    if (data.claims === null) {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    return {
      claims: data.claims,
      canReview: data.canReview,
      page: data.page,
      totalPages: data.totalPages,
    };
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Kostnadsersättningar", en: "Expense claims", fi: "Kulukorvaukset" },
      matches,
      { noIndex: true },
    ),
  component: ExpensesPage,
});

function formatMemberClaimBadge(
  claim: { status: string; paidAt: Date | null },
  locale: "sv" | "en" | "fi",
): { label: string; variant: "default" | "destructive" | "secondary" | "outline" } {
  if (claim.paidAt) {
    return {
      label: locale === "en" ? "Paid" : locale === "fi" ? "Maksettu" : "Betald",
      variant: "outline",
    };
  }
  return {
    label: formatExpenseStatus(claim.status, locale),
    variant:
      claim.status === "approved"
        ? "default"
        : claim.status === "rejected"
          ? "destructive"
          : "secondary",
  };
}

function ExpensesPage() {
  const { claims, canReview, page, totalPages } = Route.useLoaderData();
  const locale = getActiveLocale();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2 border-b-2 border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Receipt className="h-6 w-6" />
            {m.expenses_title()}
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {canReview ? (
              <Link
                to="/admin/expenses"
                className="inline-flex items-center gap-1.5 rounded-md border border-current/25 px-3 py-2 text-sm font-medium transition-colors hover:bg-current/10"
              >
                <Shield className="h-4 w-4" />
                {locale === "en"
                  ? "Review in admin"
                  : locale === "fi"
                    ? "Käsittele hallinnassa"
                    : "Hantera i admin"}
              </Link>
            ) : null}
            <Link
              to="/expenses/new"
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--assoc-button-bg)] px-3.5 py-2 text-sm font-semibold text-[var(--assoc-button-fg)] shadow-xs transition-opacity hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              {m.expenses_new_claim()}
            </Link>
          </div>
        </div>
        <p className="text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
          {locale === "en"
            ? "Here you can see your submitted claims and their status. Receipts and bank account details are only visible to the board and site administrators."
            : locale === "fi"
              ? "Täällä näet omat kulukorvaushakemuksesi ja niiden tilan. Kuitit ja tilinumerot näkyvät vain hallitukselle ja ylläpitäjille."
              : "Här ser du dina inskickade utlägg och deras status. Kvittona och kontonumret går bara till styrelsen och webbplatsens administratörer."}
        </p>
      </div>

      {claims.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-[var(--muted-foreground)]">
            {m.expenses_empty()}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {claims.map((claim) => {
            const badge = formatMemberClaimBadge(claim, locale);
            return (
              <Link
                key={claim.id}
                to="/expenses/$claimId"
                params={{ claimId: claim.id }}
                className="block"
              >
                <Card className="transition-colors hover:border-[var(--assoc-link)]">
                  <CardHeader className="flex-row items-center justify-between gap-3">
                    <div>
                      <CardTitle className="text-base">{claim.description}</CardTitle>
                      <CardDescription>
                        {new Intl.NumberFormat(locale, {
                          style: "currency",
                          currency: "EUR",
                        }).format(claim.amountCents / 100)}{" "}
                        · {formatPaymentMethod(claim.paymentMethod, locale)} · {claim.recipientName}{" "}
                        ·{" "}
                        {new Date(claim.createdAt).toLocaleDateString(locale, {
                          timeZone: "Europe/Helsinki",
                        })}
                      </CardDescription>
                    </div>
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </CardHeader>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      {totalPages > 1 ? (
        <nav
          aria-label={
            locale === "en" ? "Pagination" : locale === "fi" ? "Sivunavigointi" : "Sidnavigering"
          }
          className="flex items-center justify-center gap-3 pt-2 text-sm"
        >
          {page > 1 ? (
            <Link
              to="/expenses"
              search={{ page: page - 1 }}
              rel="prev"
              aria-label={
                locale === "en"
                  ? "Previous page"
                  : locale === "fi"
                    ? "Edellinen sivu"
                    : "Föregående sida"
              }
              className="font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
            >
              &laquo;
            </Link>
          ) : (
            <span
              aria-hidden="true"
              className="text-[var(--assoc-canvas-muted,var(--muted-foreground))]"
            >
              &laquo;
            </span>
          )}
          <span className="tabular-nums">
            {page} / {totalPages}
          </span>
          {page < totalPages ? (
            <Link
              to="/expenses"
              search={{ page: page + 1 }}
              rel="next"
              aria-label={
                locale === "en" ? "Next page" : locale === "fi" ? "Seuraava sivu" : "Nästa sida"
              }
              className="font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
            >
              &raquo;
            </Link>
          ) : (
            <span
              aria-hidden="true"
              className="text-[var(--assoc-canvas-muted,var(--muted-foreground))]"
            >
              &raquo;
            </span>
          )}
        </nav>
      ) : null}
    </div>
  );
}
