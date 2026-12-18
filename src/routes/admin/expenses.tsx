import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { FileSignature, Receipt } from "lucide-react";
import { translateAdminPhrase } from "@/features/admin/copy";

export const Route = createFileRoute("/admin/expenses")({
  loader: ({ context }) => {
    const perms = new Set(context.adminAccess.permissions);
    return {
      canViewClaims: perms.has("expenses.claim.view"),
      canViewSignatures: perms.has("expenses.signature.view"),
    };
  },
  component: AdminExpensesLayout,
});

function AdminExpensesLayout() {
  const { canViewClaims, canViewSignatures } = Route.useLoaderData();
  const pathname = useRouterState({
    select: (state) => state.resolvedLocation?.pathname ?? state.location.pathname,
  });
  const isSignatures = pathname.startsWith("/admin/expenses/signatures");

  return (
    <div className="space-y-4">
      {canViewClaims && canViewSignatures ? (
        <nav
          aria-label={translateAdminPhrase("Expense claims")}
          className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] pb-2"
        >
          <Link
            to="/admin/expenses"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              !isSignatures
                ? "bg-[var(--foreground)] text-[var(--background)]"
                : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            }`}
          >
            <Receipt className="h-3.5 w-3.5" />
            {translateAdminPhrase("Expense claims")}
          </Link>
          <Link
            to="/admin/expenses/signatures"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isSignatures
                ? "bg-[var(--foreground)] text-[var(--background)]"
                : "text-stone-600 hover:bg-stone-100 hover:text-stone-900"
            }`}
          >
            <FileSignature className="h-3.5 w-3.5" />
            {translateAdminPhrase("Treasurer signatures")}
          </Link>
        </nav>
      ) : null}
      <Outlet />
    </div>
  );
}
