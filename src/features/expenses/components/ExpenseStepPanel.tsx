import { CheckCircle2, FileSignature, Wallet, XCircle } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { getActiveLocale } from "@/platform/i18n";
import { todayHelsinkiIsoDate } from "../validation";

export type ExpenseStepAction = "approve" | "reject" | "sign" | "mark_paid";

export interface ExpenseStepTarget {
  ids: string[];
  summaryLabel: string;
}

export function ExpenseStepPanel({
  action,
  target,
  activeSignatureName,
  busy,
  onCancel,
  onSubmitDecision,
  onSubmitSign,
  onSubmitPaid,
}: {
  action: ExpenseStepAction;
  target: ExpenseStepTarget;
  activeSignatureName: string | null;
  busy: boolean;
  onCancel: () => void;
  onSubmitDecision: (params: {
    decision: "approved" | "rejected";
    decisionDate: string;
    decisionNote: string;
  }) => Promise<void>;
  onSubmitSign: () => Promise<void>;
  onSubmitPaid: (params: { paidDate: string }) => Promise<void>;
}) {
  const locale = getActiveLocale();
  const today = React.useMemo(() => todayHelsinkiIsoDate(), []);
  const [dateValue, setDateValue] = React.useState(today);
  const [note, setNote] = React.useState("");
  const [localError, setLocalError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setDateValue(today);
    setNote("");
    setLocalError(null);
  }, [today]);

  const title =
    action === "approve"
      ? translateAdminPhrase("Approve")
      : action === "reject"
        ? translateAdminPhrase("Reject")
        : action === "sign"
          ? translateAdminPhrase("Confirm signing")
          : translateAdminPhrase("Confirm payment");

  const icon =
    action === "approve" ? (
      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
    ) : action === "reject" ? (
      <XCircle className="h-4 w-4 text-red-700" />
    ) : action === "sign" ? (
      <FileSignature className="h-4 w-4 text-sky-700" />
    ) : (
      <Wallet className="h-4 w-4 text-stone-700" />
    );

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLocalError(null);
    if (action === "approve" || action === "reject") {
      if (!dateValue || dateValue > today) {
        setLocalError(
          locale === "sv"
            ? "Beslutsdatum kan inte vara i framtiden."
            : locale === "fi"
              ? "Päätöspäivä ei voi olla tulevaisuudessa."
              : "Decision date cannot be in the future.",
        );
        return;
      }
      if (action === "reject" && note.trim().length === 0) {
        setLocalError(
          locale === "sv"
            ? "Ange en motivering vid avslag."
            : locale === "fi"
              ? "Anna perustelu hylkäykselle."
              : "Enter a reason when rejecting a claim.",
        );
        return;
      }
      await onSubmitDecision({
        decision: action === "approve" ? "approved" : "rejected",
        decisionDate: dateValue,
        decisionNote: note.trim(),
      });
      return;
    }
    if (action === "sign") {
      await onSubmitSign();
      return;
    }
    if (!dateValue || dateValue > today) {
      setLocalError(
        locale === "sv"
          ? "Betalningsdatum kan inte vara i framtiden."
          : locale === "fi"
            ? "Maksupäivä ei voi olla tulevaisuudessa."
            : "Payment date cannot be in the future.",
      );
      return;
    }
    await onSubmitPaid({ paidDate: dateValue });
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="admin-section border-stone-300 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
        <div className="flex items-center gap-2">
          {icon}
          <h3 className="text-sm font-semibold text-stone-900">{title}</h3>
          <span className="text-xs text-stone-500">({target.summaryLabel})</span>
        </div>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {adminCancelLabel()}
        </Button>
      </div>

      <div className="mt-4 space-y-4">
        {action === "approve" || action === "reject" ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="admin-label" htmlFor="expense-step-decision-date">
                {translateAdminPhrase("Decision date")}
                <Input
                  id="expense-step-decision-date"
                  type="date"
                  required
                  max={today}
                  value={dateValue}
                  onChange={(event) => setDateValue(event.target.value)}
                />
              </label>
            </div>
            <label className="admin-label" htmlFor="expense-step-decision-note">
              {translateAdminPhrase("Reason / motivation")}
              <span className="ml-1.5 font-normal text-stone-400">
                (
                {action === "reject"
                  ? translateAdminPhrase("Required when rejecting")
                  : translateAdminPhrase("Optional note shown to the member")}
                )
              </span>
              <textarea
                id="expense-step-decision-note"
                rows={3}
                maxLength={2000}
                required={action === "reject"}
                className="admin-input"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <p className="text-xs text-stone-500">
              {locale === "sv"
                ? "Medlemmen får e-post med beslutet, beslutsdatumet och motiveringen."
                : locale === "fi"
                  ? "Jäsen saa sähköpostin päätöksestä, päätöspäivästä ja perustelusta."
                  : "The member will receive an email with the decision, date, and note."}
            </p>
          </>
        ) : null}

        {action === "sign" ? (
          <div className="space-y-1.5 text-sm text-stone-700">
            <p>
              {activeSignatureName
                ? locale === "sv"
                  ? `Aktiv signatur som stämplas på PDF-blanketten: ${activeSignatureName}`
                  : locale === "fi"
                    ? `PDF-lomakkeelle lisättävä aktiivinen allekirjoitus: ${activeSignatureName}`
                    : `Active signature stamped onto the PDF form: ${activeSignatureName}`
                : locale === "sv"
                  ? "Ingen aktiv signaturbild är vald. PDF-blanketten signeras med ditt namn och dagens datum."
                  : locale === "fi"
                    ? "Aktiivista allekirjoituskuvaa ei ole valittu. PDF allekirjoitetaan nimelläsi ja tämän päivän päiväyksellä."
                    : "No active signature image is configured. The PDF will be signed with your name and today's date."}
            </p>
            <p className="text-xs text-stone-500">
              {locale === "sv"
                ? "Efter signering låses belopp, mottagare, kontonummer och beslutsstatus."
                : locale === "fi"
                  ? "Allekirjoituksen jälkeen summa, saaja, tilinumero ja päätös lukitaan."
                  : "Once signed, the amount, recipient, bank account, and decision status are locked."}
            </p>
          </div>
        ) : null}

        {action === "mark_paid" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="admin-label" htmlFor="expense-step-paid-date">
              {translateAdminPhrase("Paid date")}
              <Input
                id="expense-step-paid-date"
                type="date"
                required
                max={today}
                value={dateValue}
                onChange={(event) => setDateValue(event.target.value)}
              />
            </label>
          </div>
        ) : null}

        {localError ? (
          <p role="alert" className="text-xs font-medium text-red-700">
            {localError}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="submit"
            disabled={busy}
            variant={action === "reject" ? "outline" : "default"}
            className={action === "reject" ? "border-red-300 text-red-700 hover:bg-red-50" : ""}
          >
            {action === "approve"
              ? translateAdminPhrase("Approve")
              : action === "reject"
                ? translateAdminPhrase("Reject")
                : action === "sign"
                  ? translateAdminPhrase("Sign claim")
                  : translateAdminPhrase("Mark paid")}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
            {adminCancelLabel()}
          </Button>
        </div>
      </div>
    </form>
  );
}
