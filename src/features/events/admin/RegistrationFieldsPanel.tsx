import { ArrowDown, ArrowUp, FilePlus2, ListChecks, Pencil } from "lucide-react";
import * as React from "react";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminNotice,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  addEventRegistrationFieldFn,
  deleteEventRegistrationFieldFn,
  type listEventRegistrationFieldsAdminFn,
  reorderEventRegistrationFieldsFn,
  updateEventRegistrationFieldFn,
} from "../server-fns";

type FieldRecord = Awaited<ReturnType<typeof listEventRegistrationFieldsAdminFn>>[number];
type PanelNotice = { tone: "success" | "error"; message: string };

type FieldDraft = {
  name: string;
  labelSv: string;
  labelEn: string;
  labelFi: string;
  fieldType: string;
  required: boolean;
  publicInfo: boolean;
  hideForAvec: boolean;
  choiceList: string;
  choiceNumber: string;
};

const EMPTY_FIELD_DRAFT: FieldDraft = {
  name: "",
  labelSv: "",
  labelEn: "",
  labelFi: "",
  fieldType: "text",
  required: false,
  publicInfo: false,
  hideForAvec: false,
  choiceList: "",
  choiceNumber: "10",
};

const LABEL_LANGUAGE_NAMES: Record<AdminLanguage, string> = {
  sv: "Swedish",
  en: "English",
  fi: "Finnish",
};

function formatFieldMutationError(code: string | undefined, isEditing: boolean): string {
  switch (code) {
    case "reserved_field_name":
      return translateAdminPhrase(
        "That field name is reserved by the registration form. Choose a different name.",
      );
    case "duplicate_field_name":
      return translateAdminPhrase(
        "Another registration field on this event already uses that name.",
      );
    case "empty_choices":
      return translateAdminPhrase("Choice fields must include at least one choice.");
    case "duplicate_choice":
      return translateAdminPhrase("Choice options must be unique.");
    case "name_locked_by_attendees":
      return translateAdminPhrase(
        "The internal field name cannot be changed after attendees have registered.",
      );
    case "empty_name":
      return translateAdminPhrase("Enter a field name.");
    case "not_found":
      return translateAdminPhrase("The registration field could not be found.");
    default:
      return translateAdminPhrase(
        isEditing
          ? "Could not save the registration field."
          : "Could not add the registration field.",
      );
  }
}

export function RegistrationFieldsPanel({
  eventId,
  fields,
  canAdd,
  canChange,
  canDelete,
  onChanged,
}: {
  eventId: string;
  fields: FieldRecord[];
  canAdd: boolean;
  canChange: boolean;
  canDelete: boolean;
  onChanged: () => Promise<void>;
}) {
  const [notice, setNotice] = React.useState<PanelNotice | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<FieldDraft>(EMPTY_FIELD_DRAFT);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const formOpen = adding || editingId !== null;
  const showActions = canChange || canDelete;

  function startAdd() {
    setNotice(null);
    setAdding(true);
    setEditingId(null);
    setActiveLanguage("sv");
    setDraft(EMPTY_FIELD_DRAFT);
  }

  function startEdit(field: FieldRecord) {
    setNotice(null);
    setAdding(false);
    setEditingId(field.id);
    setActiveLanguage("sv");
    setDraft({
      name: field.name,
      labelSv: field.labelSv,
      labelEn: field.labelEn ?? "",
      labelFi: field.labelFi ?? "",
      fieldType: field.fieldType,
      required: field.required,
      publicInfo: field.publicInfo,
      hideForAvec: Boolean(field.hideForAvec),
      choiceList: field.choiceList ?? "",
      choiceNumber: String(field.choiceNumber),
    });
  }

  function closeForm() {
    setAdding(false);
    setEditingId(null);
    setActiveLanguage("sv");
    setDraft(EMPTY_FIELD_DRAFT);
  }

  function patchDraft(patch: Partial<FieldDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  const fieldPayload = {
    name: draft.name,
    labelSv: draft.labelSv,
    labelEn: draft.labelEn.trim() || null,
    labelFi: draft.labelFi.trim() || null,
    fieldType: draft.fieldType,
    required: draft.required,
    publicInfo: draft.publicInfo,
    hideForAvec: draft.hideForAvec,
    choiceList: draft.choiceList,
    choiceNumber: Number.parseInt(draft.choiceNumber, 10) || 0,
  };

  async function submitForm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    if (!draft.labelSv.trim()) {
      setActiveLanguage("sv");
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Swedish label is required."),
      });
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        const result = await updateEventRegistrationFieldFn({
          data: { fieldId: editingId, ...fieldPayload },
        });
        if (!result.ok) {
          setNotice({
            tone: "error",
            message: formatFieldMutationError(result.code, true),
          });
          return;
        }
        const editedLabel = draft.labelSv;
        closeForm();
        await onChanged();
        setNotice({
          tone: "success",
          message: translateAdminPhrase('Field "{label}" saved.').replace("{label}", editedLabel),
        });
      } else {
        const addedLabel = draft.labelSv;
        const result = await addEventRegistrationFieldFn({ data: { eventId, ...fieldPayload } });
        if (!result.ok) {
          setNotice({
            tone: "error",
            message: formatFieldMutationError(result.code, false),
          });
          return;
        }
        closeForm();
        await onChanged();
        setNotice({
          tone: "success",
          message: translateAdminPhrase('Field "{label}" added.').replace("{label}", addedLabel),
        });
      }
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase(
          editingId
            ? "Could not save the registration field."
            : "Could not add the registration field.",
        ),
      });
    } finally {
      setBusy(false);
    }
  }

  async function removeField(field: FieldRecord) {
    setNotice(null);
    setBusy(true);
    try {
      const result = await deleteEventRegistrationFieldFn({ data: { fieldId: field.id } });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("Could not delete the registration field."),
        });
        return;
      }
      if (editingId === field.id) closeForm();
      await onChanged();
      setNotice({
        tone: "success",
        message: translateAdminPhrase('Field "{label}" deleted.').replace("{label}", field.labelSv),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not delete the registration field."),
      });
    } finally {
      setBusy(false);
    }
  }

  async function moveField(index: number, direction: -1 | 1) {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= fields.length) return;
    setNotice(null);
    setBusy(true);
    try {
      const next = [...fields];
      const [moved] = next.splice(index, 1);
      if (!moved) return;
      next.splice(targetIndex, 0, moved);
      const result = await reorderEventRegistrationFieldsFn({
        data: { eventId, orderedFieldIds: next.map((item) => item.id) },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("Could not reorder registration fields."),
        });
        return;
      }
      await onChanged();
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not reorder registration fields."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminSection
      tourId="event-registration-fields"
      icon={<ListChecks className="h-4 w-4" />}
      title="Registration fields"
      description="Custom questions shown after the participant enters their details."
      actions={
        canAdd && !adding ? (
          <Button type="button" size="sm" variant="outline" onClick={startAdd}>
            <FilePlus2 className="h-3.5 w-3.5" /> {translateAdminPhrase("Add field")}
          </Button>
        ) : null
      }
    >
      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {formOpen ? (
        <form
          onSubmit={submitForm}
          className="mt-4 space-y-4 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase(
                editingId ? "Edit registration field" : "New registration field",
              )}
            </h3>
            <LanguageTabs
              label={translateAdminPhrase("Label language")}
              active={activeLanguage}
              onChange={setActiveLanguage}
              filled={{
                sv: Boolean(draft.labelSv.trim()),
                en: Boolean(draft.labelEn.trim()),
                fi: Boolean(draft.labelFi.trim()),
              }}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="admin-label" htmlFor="field-name">
              {translateAdminPhrase("Name")}
              <Input
                id="field-name"
                required
                maxLength={100}
                value={draft.name}
                onChange={(event) => patchDraft({ name: event.target.value })}
              />
              <span className="admin-help">
                {translateAdminPhrase("Internal identifier, for example dietary.")}
              </span>
            </label>
            <label className="admin-label" htmlFor={`field-label-${activeLanguage}`}>
              {translateAdminPhrase("Label ({language})").replace(
                "{language}",
                translateAdminPhrase(LABEL_LANGUAGE_NAMES[activeLanguage]),
              )}
              <Input
                id={`field-label-${activeLanguage}`}
                required={activeLanguage === "sv"}
                maxLength={200}
                value={
                  activeLanguage === "sv"
                    ? draft.labelSv
                    : activeLanguage === "en"
                      ? draft.labelEn
                      : draft.labelFi
                }
                onChange={(event) =>
                  patchDraft(
                    activeLanguage === "sv"
                      ? { labelSv: event.target.value }
                      : activeLanguage === "en"
                        ? { labelEn: event.target.value }
                        : { labelFi: event.target.value },
                  )
                }
              />
              <span className="admin-help">
                {translateAdminPhrase("Shown to participants on the sign-up form.")}
              </span>
            </label>
            <label className="admin-label" htmlFor="field-type">
              {translateAdminPhrase("Type")}
              <select
                id="field-type"
                className="admin-input"
                value={draft.fieldType}
                onChange={(event) => patchDraft({ fieldType: event.target.value })}
              >
                <option value="text">{translateAdminPhrase("Text")}</option>
                <option value="choice">{translateAdminPhrase("Choice")}</option>
                <option value="checkbox">{translateAdminPhrase("Checkbox")}</option>
                <option value="number">{translateAdminPhrase("Number")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="field-order">
              {translateAdminPhrase("Order")}
              <Input
                id="field-order"
                type="number"
                min={0}
                value={draft.choiceNumber}
                onChange={(event) => patchDraft({ choiceNumber: event.target.value })}
              />
              <span className="admin-help">
                {translateAdminPhrase("Lower numbers appear first.")}
              </span>
            </label>
            <label className="admin-label" htmlFor="field-choices">
              {translateAdminPhrase("Choices")}
              <Input
                id="field-choices"
                value={draft.choiceList}
                onChange={(event) => patchDraft({ choiceList: event.target.value })}
              />
              <span className="admin-help">
                {translateAdminPhrase("Comma-separated, only used for choice fields.")}
              </span>
            </label>
          </div>
          <div className="flex flex-wrap gap-5">
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={draft.required}
                onChange={(event) => patchDraft({ required: event.target.checked })}
              />
              {translateAdminPhrase("Required")}
            </label>
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={draft.publicInfo}
                onChange={(event) => patchDraft({ publicInfo: event.target.checked })}
              />
              {translateAdminPhrase("Show in attendee list")}
            </label>
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={draft.hideForAvec}
                onChange={(event) => patchDraft({ hideForAvec: event.target.checked })}
              />
              {translateAdminPhrase("Hide for avec")}
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy} onClick={closeForm}>
              {translateAdminPhrase("Cancel")}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy
                ? translateAdminPhrase("Saving...")
                : translateAdminPhrase(editingId ? "Save field" : "Add field")}
            </Button>
          </div>
        </form>
      ) : null}

      <div className="mt-4">
        {fields.length === 0 ? (
          <AdminEmptyState
            icon={<ListChecks className="h-5 w-5" />}
            title="No registration fields yet"
            description="Add a question to collect extra information during sign-up."
            action={
              canAdd && !adding ? (
                <Button type="button" size="sm" variant="outline" onClick={startAdd}>
                  <FilePlus2 className="h-3.5 w-3.5" /> {translateAdminPhrase("Add field")}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm md:min-w-[640px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Order")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Field")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Type")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Required")}
                  </th>
                  {showActions ? (
                    <th scope="col" className="px-4 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {fields.map((field, index) => (
                  <tr key={field.id} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3 font-mono text-xs text-stone-500">
                      {field.choiceNumber}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-stone-900">{field.labelSv}</p>
                      {field.labelEn || field.labelFi ? (
                        <p className="text-[11px] text-stone-500">
                          {[
                            field.labelEn ? `EN: ${field.labelEn}` : null,
                            field.labelFi ? `FI: ${field.labelFi}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                      <p className="font-mono text-[11px] text-stone-400">{field.name}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-stone-600 capitalize">{field.fieldType}</span>
                        {field.publicInfo ? (
                          <AdminStatusBadge tone="info">
                            {translateAdminPhrase("Public")}
                          </AdminStatusBadge>
                        ) : null}
                        {field.hideForAvec ? (
                          <AdminStatusBadge tone="neutral">
                            {translateAdminPhrase("Hide for avec")}
                          </AdminStatusBadge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-stone-600">
                      {translateAdminPhrase(field.required ? "Yes" : "No")}
                    </td>
                    {showActions ? (
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {canChange ? (
                            <>
                              <button
                                type="button"
                                disabled={busy || index === 0}
                                aria-label={translateAdminPhrase("Move {label} up").replace(
                                  "{label}",
                                  field.labelSv,
                                )}
                                title={translateAdminPhrase("Move up")}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                                onClick={() => void moveField(index, -1)}
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busy || index === fields.length - 1}
                                aria-label={translateAdminPhrase("Move {label} down").replace(
                                  "{label}",
                                  field.labelSv,
                                )}
                                title={translateAdminPhrase("Move down")}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                                onClick={() => void moveField(index, 1)}
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => startEdit(field)}
                              >
                                <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit")}
                              </Button>
                            </>
                          ) : null}
                          {canDelete ? (
                            <AdminDeleteAction
                              layout="inline"
                              label={translateAdminPhrase("Delete")}
                              confirmLabel={translateAdminPhrase("Confirm")}
                              prompt={translateAdminPhrase("Delete?")}
                              disabled={busy}
                              onConfirm={() => removeField(field)}
                            />
                          ) : null}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminSection>
  );
}
