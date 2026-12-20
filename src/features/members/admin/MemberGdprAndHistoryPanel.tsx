import { Link, useRouter } from "@tanstack/react-router";
import { Award, ShieldCheck } from "lucide-react";
import * as React from "react";
import { formatAdminDate } from "@/components/admin/admin-format";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import type { listMemberFunctionaryHistoryFn } from "@/features/functionaries/server-fns";
import {
  eraseMemberGdprAdminFn,
  exportMemberGdprAdminFn,
  previewMemberGdprAdminFn,
} from "../server-fns";
import type { GdprErasureResult } from "../service";

type FunctionaryHistory = Awaited<ReturnType<typeof listMemberFunctionaryHistoryFn>>;

export function MemberGdprAndHistoryPanel({
  memberId,
  memberUsername,
  gdprAnonymizedAt,
  canGdprExport,
  canGdprErase,
  canViewFunctionaries,
  functionaryHistory,
  busy,
  onBusyChange,
  onNotice,
  onError,
}: {
  memberId: string;
  memberUsername: string | null;
  gdprAnonymizedAt: Date | string | null;
  canGdprExport: boolean;
  canGdprErase: boolean;
  canViewFunctionaries: boolean;
  functionaryHistory: FunctionaryHistory | null;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: string | null) => void;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [confirmErase, setConfirmErase] = React.useState(false);
  const [erasePreview, setErasePreview] = React.useState<GdprErasureResult | null>(null);

  async function handleGdprExport() {
    onBusyChange(true);
    onError(null);
    onNotice(null);
    try {
      const payload = await exportMemberGdprAdminFn({ data: { memberId } });
      if (!payload) return;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gdpr-export-${memberUsername ?? memberId}.json`;
      a.click();
      URL.revokeObjectURL(url);
      onNotice("GDPR export downloaded and logged.");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not export GDPR data.");
    } finally {
      onBusyChange(false);
    }
  }

  async function handlePreviewGdprErase() {
    onBusyChange(true);
    onError(null);
    onNotice(null);
    try {
      const result = await previewMemberGdprAdminFn({ data: { memberId } });
      if (!result.ok) {
        onError("Could not load GDPR erasure preview for this member.");
        return;
      }
      setErasePreview(result.preview);
      setConfirmErase(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not preview GDPR erasure.");
    } finally {
      onBusyChange(false);
    }
  }

  async function handleGdprErase() {
    onBusyChange(true);
    onError(null);
    onNotice(null);
    try {
      const result = await eraseMemberGdprAdminFn({ data: { memberId } });
      if (!result.ok) {
        onError(
          result.code === "last_superuser"
            ? "Cannot anonymize the last active superuser."
            : "Could not anonymize member data.",
        );
        return;
      }
      setConfirmErase(false);
      setErasePreview(null);
      onNotice("Personal data has been anonymized and logged.");
      await router.invalidate();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not anonymize member data.");
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <>
      {canGdprExport || canGdprErase ? (
        <section className="admin-section space-y-3 p-5">
          <p className="text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
            GDPR &amp; Privacy
          </p>
          {gdprAnonymizedAt ? (
            <p className="text-xs text-stone-500">
              Anonymized on {formatAdminDate(gdprAnonymizedAt)}.
            </p>
          ) : null}
          {canGdprExport ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              className="w-full"
              onClick={() => void handleGdprExport()}
            >
              Download GDPR export (JSON)
            </Button>
          ) : null}
          {canGdprErase ? (
            !confirmErase ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="w-full border-red-200 text-red-700 hover:bg-red-50"
                onClick={() => void handlePreviewGdprErase()}
              >
                Anonymize / erase personal data
              </Button>
            ) : (
              <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                <p>
                  This permanently anonymizes the member profile, revokes sessions, and redacts PII
                  across linked tables.
                </p>
                {erasePreview ? (
                  <ul className="space-y-0.5 rounded border border-red-200 bg-white/70 px-2.5 py-2 text-[11px] text-red-900">
                    <li>Users affected: {erasePreview.usersAffected}</li>
                    <li>Event registrations: {erasePreview.eventRegistrationsAffected}</li>
                    <li>Room bookings: {erasePreview.roomBookingsAffected}</li>
                    <li>Passkeys revoked: {erasePreview.passkeysRevoked}</li>
                  </ul>
                ) : null}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    className="bg-red-600 text-white hover:bg-red-700"
                    onClick={() => void handleGdprErase()}
                  >
                    Confirm erase
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setConfirmErase(false);
                      setErasePreview(null);
                    }}
                  >
                    {translateAdminPhrase("Cancel")}
                  </Button>
                </div>
              </div>
            )
          ) : null}
        </section>
      ) : null}

      {canViewFunctionaries && functionaryHistory !== null ? (
        <section className="admin-section space-y-3 p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
              <Award className="h-3.5 w-3.5" /> Functionary history ({functionaryHistory.length})
            </p>
            <Link
              to="/admin/functionaries"
              className="text-xs font-semibold text-stone-700 hover:underline"
            >
              Manage
            </Link>
          </div>
          {functionaryHistory.length === 0 ? (
            <p className="text-xs text-stone-500">No functionary roles recorded for this member.</p>
          ) : (
            <ul className="divide-y divide-stone-200 text-xs">
              {functionaryHistory.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="font-medium text-stone-800">{item.roleTitleSv}</span>
                  <span className="font-mono text-stone-500">{item.year}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs leading-relaxed text-stone-600">
        <p className="flex items-center gap-1.5 font-semibold text-stone-800">
          <ShieldCheck className="h-3.5 w-3.5" /> Capability model
        </p>
        <p className="mt-1">
          Staff groups grant role-based permissions. Superusers bypass group checks and can manage
          direct permissions here.
        </p>
      </div>
    </>
  );
}
