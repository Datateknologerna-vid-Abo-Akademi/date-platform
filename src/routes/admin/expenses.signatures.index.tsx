import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Eye, FileSignature, Plus } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied } from "@/components/admin/admin-chrome";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  listExpenseSignaturesAdminFn,
  previewExpenseSignaturePdfFn,
} from "@/features/expenses/server-fns";

export const Route = createFileRoute("/admin/expenses/signatures/")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("expenses.signature.view")) return null;
    const signatures = await listExpenseSignaturesAdminFn();
    return {
      signatures,
      canChange: permissions.has("expenses.signature.change"),
    };
  },
  component: AdminExpenseSignaturesPage,
});

function AdminExpenseSignaturesPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const { error, setError, run } = useAdminFormAction();

  if (!data) {
    return (
      <AdminAccessDenied
        variant="card"
        message="You do not have permission to view treasurer signatures."
      />
    );
  }

  const { signatures, canChange } = data;

  async function previewSignature(signatureId: string, scale: number) {
    setBusyId(signatureId);
    await run(
      async () => {
        const result = await previewExpenseSignaturePdfFn({ data: { signatureId, scale } });
        if (!result) {
          setError("Could not generate the signature preview PDF.");
          return;
        }
        const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0));
        const blob = new Blob([bytes], { type: "application/pdf" });
        const url = URL.createObjectURL(blob);
        window.open(url, "_blank", "noopener,noreferrer");
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      {
        trackBusy: false,
        errorMessage: "Could not generate the signature preview PDF.",
        onAfter: () => setBusyId(null),
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<FileSignature className="h-7 w-7" />}
        title="Treasurer signatures"
        description="Manage signature images stamped onto approved expense claim PDFs. Only one signature can be active at a time."
        actions={
          canChange ? (
            <Link to="/admin/expenses/signatures/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New signature")}
            </Link>
          ) : null
        }
      />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <section className="admin-section overflow-hidden">
        {signatures.length === 0 ? (
          <AdminEmptyState
            icon={<FileSignature className="h-5 w-5" />}
            title="No treasurer signatures yet"
            description="Upload a signature image to stamp onto approved expense PDFs."
            action={
              canChange ? (
                <Link to="/admin/expenses/signatures/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New signature")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Signature name")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 sm:table-cell">
                    {translateAdminPhrase("Signature image")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Scale (%)")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Used on claims")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {signatures.map((sig) => (
                  <tr
                    key={sig.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/expenses/signatures/$signatureId",
                          params: { signatureId: sig.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/expenses/signatures/$signatureId"
                        params={{ signatureId: sig.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {sig.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {formatAdminDate(sig.createdAt)}
                        {sig.createdByName ? ` · ${sig.createdByName}` : ""}
                      </p>
                    </td>
                    <td className="hidden px-4 py-3 sm:table-cell">
                      {sig.imageUrl ? (
                        <img
                          src={sig.imageUrl}
                          alt={sig.name}
                          className="h-10 max-w-[140px] rounded border border-[var(--border)] bg-white object-contain p-1"
                        />
                      ) : (
                        <span className="text-xs text-stone-400">-</span>
                      )}
                    </td>
                    <td className="hidden px-4 py-4 tabular-nums text-stone-600 md:table-cell">
                      {sig.scale}%
                    </td>
                    <td className="hidden px-4 py-4 tabular-nums text-stone-600 md:table-cell">
                      <Link
                        to="/admin/expenses/signatures/$signatureId"
                        params={{ signatureId: sig.id }}
                        className={ADMIN_COUNT_LINK_CLASS}
                        title={`View signature usage for ${sig.name}`}
                      >
                        {sig.claimCount}
                      </Link>
                    </td>
                    <td className="px-4 py-4">
                      <AdminStatusBadge tone={sig.isActive ? "success" : "neutral"}>
                        {sig.isActive ? "Active" : "Inactive"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busyId === sig.id}
                          onClick={() => void previewSignature(sig.id, sig.scale)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          {translateAdminPhrase("Preview on form")}
                        </Button>
                        <Link
                          to="/admin/expenses/signatures/$signatureId"
                          params={{ signatureId: sig.id }}
                          className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {canChange ? translateAdminPhrase("Edit") : translateAdminPhrase("View")}
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
