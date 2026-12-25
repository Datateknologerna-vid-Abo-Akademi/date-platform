import type * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatRegistrationDeadline } from "@/features/events/display";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";

export interface ManagedRegistrationField {
  id: string;
  name: string;
  labelSv: string;
  labelEn: string | null;
  labelFi: string | null;
  fieldType: string;
  required: boolean;
  choiceList: string | null;
}

export function ManagedRegistrationFieldControl({
  field,
  values,
  setValues,
  idPrefix,
  allowRequired,
  canEdit,
  busy,
  hasInvoice,
  lockedPriceField,
  locale,
}: {
  field: ManagedRegistrationField;
  values: Record<string, string | boolean | number>;
  setValues: React.Dispatch<React.SetStateAction<Record<string, string | boolean | number>>>;
  idPrefix: string;
  allowRequired: boolean;
  canEdit: boolean;
  busy: boolean;
  hasInvoice: boolean;
  lockedPriceField?: string | null;
  locale: "sv" | "en" | "fi";
}) {
  const label = pickLocalizedText(
    { sv: field.labelSv, en: field.labelEn, fi: field.labelFi },
    locale,
  );
  const inputId = `${idPrefix}-${field.id}`;
  const choices = field.choiceList
    ? field.choiceList
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
  const currentValue = String(values[field.name] ?? "");
  const displayChoices =
    currentValue && !choices.includes(currentValue) ? [...choices, currentValue] : choices;

  const isPriceLocked = Boolean(hasInvoice && lockedPriceField && field.name === lockedPriceField);
  const controlDisabled = !canEdit || busy || isPriceLocked;

  if (field.fieldType === "checkbox") {
    return (
      <label htmlFor={inputId} className="flex items-center gap-2 text-sm">
        <input
          id={inputId}
          type="checkbox"
          required={allowRequired && field.required && !isPriceLocked}
          disabled={controlDisabled}
          checked={Boolean(values[field.name])}
          onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.checked }))}
        />
        <span>{label}</span>
      </label>
    );
  }

  if ((field.fieldType === "choice" || field.fieldType === "select") && displayChoices.length > 0) {
    return (
      <div className="space-y-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          {label}
        </label>
        <select
          id={inputId}
          required={allowRequired && field.required && !isPriceLocked}
          disabled={controlDisabled}
          value={currentValue}
          onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
          className="flex h-9 w-full rounded-md border border-[var(--border)] bg-transparent px-3 py-1 text-sm"
        >
          <option value="">--</option>
          {displayChoices.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={inputId}
        type={field.fieldType === "number" ? "number" : "text"}
        required={allowRequired && field.required && !isPriceLocked}
        disabled={controlDisabled}
        value={String(values[field.name] ?? "")}
        onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
      />
    </div>
  );
}

export function ManagedRegistrationCancelSection({
  hasInvoice,
  canCancel,
  hasAvec,
  cancelDeadline,
  changeDeadline,
  associationEmail,
  confirmingCancel,
  busy,
  onStartConfirm,
  onAbortConfirm,
  onConfirmCancel,
}: {
  hasInvoice: boolean;
  canCancel: boolean;
  hasAvec: boolean;
  cancelDeadline: Date | string | null;
  changeDeadline: Date | string;
  associationEmail: string;
  confirmingCancel: boolean;
  busy: boolean;
  onStartConfirm: () => void;
  onAbortConfirm: () => void;
  onConfirmCancel: () => void;
}) {
  return (
    <div className="space-y-2 border-t border-[var(--border)] pt-4">
      <h2 className="text-base font-semibold">{m.events_manage_cancel_heading()}</h2>
      {hasInvoice ? (
        associationEmail ? (
          <div className="space-y-1 text-sm text-[var(--muted-foreground)]">
            <p>{m.events_manage_cancel_invoiced_reason()}</p>
            <p>
              {m.events_manage_cancel_invoiced_contact_prefix()}{" "}
              <a
                href={`mailto:${associationEmail}`}
                className="text-[var(--assoc-link)] hover:underline"
              >
                {associationEmail}
              </a>
              .
            </p>
          </div>
        ) : (
          <p className="text-sm text-[var(--muted-foreground)]">
            {m.events_manage_cancel_invoiced_note()}
          </p>
        )
      ) : canCancel ? (
        <>
          <p className="text-sm text-[var(--muted-foreground)]">
            {hasAvec
              ? m.events_manage_cancel_with_avec({
                  deadline: formatRegistrationDeadline(cancelDeadline ?? changeDeadline),
                })
              : m.events_manage_cancel_solo({
                  deadline: formatRegistrationDeadline(cancelDeadline ?? changeDeadline),
                })}
          </p>
          {confirmingCancel ? (
            <div className="flex items-center gap-2">
              <Button type="button" variant="destructive" disabled={busy} onClick={onConfirmCancel}>
                {m.events_manage_confirm_cancel()}
              </Button>
              <Button type="button" variant="outline" disabled={busy} onClick={onAbortConfirm}>
                {m.events_manage_keep()}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="destructive" disabled={busy} onClick={onStartConfirm}>
              {m.events_manage_cancel_button()}
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-[var(--muted-foreground)]">
          {m.events_manage_cancel_closed_short()}
        </p>
      )}
    </div>
  );
}
