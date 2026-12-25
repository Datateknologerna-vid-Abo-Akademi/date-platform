import { useRouter } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  eraseGdprDataByEmailAdminFn,
  exportGdprDataByEmailAdminFn,
  previewGdprErasureByEmailAdminFn,
} from "../server-fns";
import type { GdprErasureResult } from "../service";

export function MembersGdprLookupPanel() {
  const router = useRouter();
  const [gdprOpen, setGdprOpen] = React.useState(false);
  const [gdprEmail, setGdprEmail] = React.useState("");
  const [gdprPreview, setGdprPreview] = React.useState<GdprErasureResult | null>(null);
  const [gdprBusy, setGdprBusy] = React.useState(false);
  const [gdprError, setGdprError] = React.useState<string | null>(null);
  const [gdprNotice, setGdprNotice] = React.useState<string | null>(null);

  async function handleGdprEmailExport() {
    const email = gdprEmail.trim();
    if (!email) {
      setGdprError("Enter an email address to look up.");
      return;
    }
    setGdprBusy(true);
    setGdprError(null);
    setGdprNotice(null);
    try {
      const payload = await exportGdprDataByEmailAdminFn({ data: { email } });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = email.toLowerCase().replace(/[^a-z0-9._-]+/g, "_");
      a.download = `gdpr-export-${safeName}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setGdprNotice(`GDPR export downloaded for ${payload.email}.`);
    } catch (err) {
      setGdprError(err instanceof Error ? err.message : "Could not export GDPR data.");
    } finally {
      setGdprBusy(false);
    }
  }

  async function handleGdprEmailPreview() {
    const email = gdprEmail.trim();
    if (!email) {
      setGdprError("Enter an email address to preview erasure.");
      return;
    }
    setGdprBusy(true);
    setGdprError(null);
    setGdprNotice(null);
    try {
      const preview = await previewGdprErasureByEmailAdminFn({ data: { email } });
      setGdprPreview(preview);
    } catch (err) {
      setGdprError(err instanceof Error ? err.message : "Could not preview GDPR erasure.");
    } finally {
      setGdprBusy(false);
    }
  }

  async function handleGdprEmailErase() {
    const email = gdprPreview?.email ?? gdprEmail.trim();
    if (!email) return;
    setGdprBusy(true);
    setGdprError(null);
    setGdprNotice(null);
    try {
      const result = await eraseGdprDataByEmailAdminFn({ data: { email } });
      if (!result.ok) {
        setGdprError(
          result.code === "last_superuser"
            ? "Cannot anonymize the last active superuser."
            : "Could not erase personal data.",
        );
        return;
      }
      setGdprPreview(null);
      setGdprNotice(
        `Erased data for ${result.summary.email}: ${result.summary.usersAffected} user(s), ${result.summary.eventRegistrationsAffected} event registration(s), ${result.summary.roomBookingsAffected} room booking(s), ${result.summary.passkeysRevoked} passkey(s).`,
      );
      await router.invalidate();
    } catch (err) {
      setGdprError(err instanceof Error ? err.message : "Could not erase personal data.");
    } finally {
      setGdprBusy(false);
    }
  }

  return (
    <section data-admin-tour="members-gdpr-lookup" className="admin-section overflow-hidden">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-stone-50/80"
        aria-expanded={gdprOpen}
        onClick={() => setGdprOpen((open) => !open)}
      >
        <div>
          <h2 className="text-sm font-semibold text-stone-900">GDPR lookup by email</h2>
          <p className="text-xs text-stone-500">
            Export or dry-run and erase data for any email address, including non-members from event
            registrations, room bookings, or alumni records.
          </p>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-stone-500 transition-transform ${
            gdprOpen ? "rotate-180" : ""
          }`}
        />
      </button>
      {gdprOpen ? (
        <div className="space-y-4 border-t border-[var(--border)] p-5">
          {gdprNotice ? (
            <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
              {gdprNotice}
            </p>
          ) : null}
          {gdprError ? (
            <p
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
            >
              {gdprError}
            </p>
          ) : null}
          <div className="flex flex-wrap items-end gap-3">
            <label className="admin-label min-w-[240px] flex-1" htmlFor="gdpr-lookup-email">
              Email address
              <Input
                id="gdpr-lookup-email"
                type="email"
                placeholder="person@example.org"
                value={gdprEmail}
                onChange={(event) => {
                  setGdprEmail(event.target.value);
                  setGdprPreview(null);
                  setGdprError(null);
                }}
              />
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={gdprBusy || !gdprEmail.trim()}
              onClick={() => void handleGdprEmailExport()}
            >
              Export GDPR JSON
            </Button>
            <Button
              type="button"
              variant="outline"
              className="border-red-200 text-red-700 hover:bg-red-50"
              disabled={gdprBusy || !gdprEmail.trim()}
              onClick={() => void handleGdprEmailPreview()}
            >
              Preview erasure (dry run)
            </Button>
          </div>
          {gdprPreview ? (
            <div className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
              <p className="font-semibold">
                Dry-run impact for <code>{gdprPreview.email}</code>
              </p>
              <ul className="grid gap-1 sm:grid-cols-2">
                <li>Users to anonymize: {gdprPreview.usersAffected}</li>
                <li>Event registrations to anonymize: {gdprPreview.eventRegistrationsAffected}</li>
                <li>Room bookings to anonymize: {gdprPreview.roomBookingsAffected}</li>
                <li>Passkeys to revoke: {gdprPreview.passkeysRevoked}</li>
              </ul>
              <p className="text-red-800">
                Confirming also clears matching sessions, 2FA devices, CTF guesses, alumni
                submissions, alumni update tokens, alumni email recipient entries, and feedback
                emails.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={gdprBusy}
                  className="bg-red-600 text-white hover:bg-red-700"
                  onClick={() => void handleGdprEmailErase()}
                >
                  Confirm erase
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={gdprBusy}
                  onClick={() => setGdprPreview(null)}
                >
                  {translateAdminPhrase("Cancel")}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
