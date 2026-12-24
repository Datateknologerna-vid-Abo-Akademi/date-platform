import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { FileSignature, Receipt } from "lucide-react";
import { AdminSubNav } from "@/components/admin/admin-chrome";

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
      <AdminSubNav
        label="Expense claims"
        variant="underline"
        active={isSignatures ? "signatures" : "claims"}
        items={[
          {
            key: "claims",
            to: "/admin/expenses",
            label: "Expense claims",
            icon: Receipt,
            show: canViewClaims,
          },
          {
            key: "signatures",
            to: "/admin/expenses/signatures",
            label: "Treasurer signatures",
            icon: FileSignature,
            show: canViewSignatures,
          },
        ]}
      />
      <Outlet />
    </div>
  );
}
