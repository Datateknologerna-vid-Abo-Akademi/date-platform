import { useRouter } from "@tanstack/react-router";
import { Flag, ListChecks, Pencil, Plus } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { addCtfFlagFn, deleteCtfFlagFn, updateCtfFlagFn } from "../server-fns";
import {
  type CtfDetailPermissions,
  type CtfFlagRecord,
  parseCtfHelsinkiDateTime,
  type SetCtfAdminNotice,
} from "./ctf-admin-types";

type FlagDraft = {
  slug: string;
  title: string;
  flagValue: string;
  clues: string;
  solution: string;
  solverIdentifier: string;
  solvedAt: string;
};

const EMPTY_FLAG: FlagDraft = {
  slug: "",
  title: "",
  flagValue: "",
  clues: "",
  solution: "",
  solverIdentifier: "",
  solvedAt: "",
};

function FlagValue({ value }: { value: string }) {
  return (
    <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs break-all text-stone-700">
      {value}
    </code>
  );
}

function FlagSolved({ flag }: { flag: CtfFlagRecord }) {
  if (!flag.solverId && !flag.solvedAt) {
    return <span className="text-xs text-stone-400">{translateAdminPhrase("Unsolved")}</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-stone-600">
      <AdminStatusBadge tone="success">
        {translateAdminPhrase("Solved")}
        {flag.solverName || flag.solverUsername
          ? ` ${translateAdminPhrase("by {solver}").replace(
              "{solver}",
              flag.solverName ?? flag.solverUsername ?? "",
            )}`
          : ""}
      </AdminStatusBadge>
      {flag.solvedAt ? (
        <span className="text-[11px] text-stone-500">{formatAdminDateTime(flag.solvedAt)}</span>
      ) : null}
    </span>
  );
}

export function CtfFlagsPanel({
  eventId,
  flags,
  permissions,
  onNotice,
}: {
  eventId: string;
  flags: CtfFlagRecord[];
  permissions: CtfDetailPermissions;
  onNotice: SetCtfAdminNotice;
}) {
  const router = useRouter();
  const [adding, setAdding] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<FlagDraft>(EMPTY_FLAG);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [sectionError, setSectionError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"add" | "edit" | null>(null);
  const formOpen = adding || editingId !== null;
  const editingFlag = editingId ? flags.find((flag) => flag.id === editingId) : undefined;

  function startAdd() {
    setAdding(true);
    setEditingId(null);
    setDraft(EMPTY_FLAG);
    setFormError(null);
    setSectionError(null);
  }

  function startEdit(flag: CtfFlagRecord) {
    setAdding(false);
    setEditingId(flag.id);
    setDraft({
      slug: flag.slug,
      title: flag.title,
      flagValue: flag.flagValue,
      clues: flag.clues,
      solution: flag.solution,
      solverIdentifier: flag.solverUsername || flag.solverId || "",
      solvedAt: flag.solvedAt ? toAdminDateTimeInput(flag.solvedAt) : "",
    });
    setFormError(null);
    setSectionError(null);
  }

  function closeForm() {
    setAdding(false);
    setEditingId(null);
    setDraft(EMPTY_FLAG);
    setFormError(null);
  }

  function flagErrorMessage(code: string | undefined): string {
    if (code === "duplicate_flag_slug") {
      return translateAdminPhrase(
        'A flag with the slug "{slug}" already exists in this CTF. Choose a different slug.',
      ).replace("{slug}", draft.slug);
    }
    if (code === "solver_not_found") {
      return translateAdminPhrase("No member matched that solver username, email, or user ID.");
    }
    return translateAdminPhrase("Could not save the flag.");
  }

  async function submitAdd(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    setFormError(null);
    const title = draft.title;
    setBusy("add");
    try {
      const result = await addCtfFlagFn({
        data: {
          ctfId: eventId,
          slug: draft.slug,
          title: draft.title,
          flagValue: draft.flagValue,
          clues: draft.clues,
          solution: draft.solution,
        },
      });
      if (!result.ok) {
        setFormError(flagErrorMessage(result.code));
        return;
      }
      closeForm();
      await router.invalidate();
      onNotice({
        tone: "success",
        message: translateAdminPhrase('Flag "{title}" added.').replace("{title}", title),
      });
    } catch {
      setFormError("Could not save the flag.");
    } finally {
      setBusy(null);
    }
  }

  async function submitEdit(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    if (!editingId) return;
    setFormError(null);
    let solvedAtIso: string | null = null;
    if (draft.solvedAt.trim()) {
      solvedAtIso = parseCtfHelsinkiDateTime(draft.solvedAt);
      if (!solvedAtIso) {
        setFormError("Choose a valid solved date and time, or leave it blank.");
        return;
      }
    }
    const title = draft.title;
    setBusy("edit");
    try {
      const result = await updateCtfFlagFn({
        data: {
          flagId: editingId,
          slug: draft.slug,
          title: draft.title,
          flagValue: draft.flagValue,
          clues: draft.clues,
          solution: draft.solution,
          solverIdentifier: draft.solverIdentifier.trim() || null,
          solvedAt: solvedAtIso,
        },
      });
      if (!result.ok) {
        setFormError(flagErrorMessage(result.code));
        return;
      }
      closeForm();
      await router.invalidate();
      onNotice({
        tone: "success",
        message: translateAdminPhrase('Flag "{title}" saved.').replace("{title}", title),
      });
    } catch {
      setFormError("Could not save the flag.");
    } finally {
      setBusy(null);
    }
  }

  async function removeFlag(flag: CtfFlagRecord) {
    setSectionError(null);
    try {
      const result = await deleteCtfFlagFn({ data: { flagId: flag.id } });
      if (!result.ok) {
        setSectionError("Could not delete the flag.");
        return;
      }
      if (editingId === flag.id) closeForm();
      await router.invalidate();
      onNotice({
        tone: "success",
        message: translateAdminPhrase('Flag "{title}" deleted.').replace("{title}", flag.title),
      });
    } catch {
      setSectionError("Could not delete the flag.");
    }
  }

  return (
    <AdminSection
      tourId="ctf-flags"
      icon={<ListChecks className="h-4 w-4" />}
      title={translateAdminPhrase("Flags ({count})").replace("{count}", String(flags.length))}
      description="Each flag has a public slug, a secret value, and optional clues and solution content."
      actions={
        permissions.canAddFlag && !adding ? (
          <Button type="button" size="sm" variant="outline" onClick={startAdd}>
            <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add flag")}
          </Button>
        ) : null
      }
    >
      {sectionError ? (
        <p role="alert" className="mb-4 text-sm font-medium text-red-700">
          {translateAdminPhrase(sectionError)}
        </p>
      ) : null}

      {formOpen && (adding ? permissions.canAddFlag : permissions.canChangeFlag) ? (
        <form
          onSubmit={adding ? submitAdd : submitEdit}
          className="mb-5 space-y-4 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-stone-900">
              {adding
                ? translateAdminPhrase("New flag")
                : `${translateAdminPhrase("Edit flag")}${editingFlag ? `: ${editingFlag.title}` : ""}`}
            </h3>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="admin-label" htmlFor="flag-slug">
              {translateAdminPhrase("Slug")}
              <Input
                id="flag-slug"
                required
                maxLength={100}
                value={draft.slug}
                onChange={(changeEvent) =>
                  setDraft((current) => ({ ...current, slug: changeEvent.target.value }))
                }
              />
            </label>
            <label className="admin-label" htmlFor="flag-title">
              {translateAdminPhrase("Title")}
              <Input
                id="flag-title"
                required
                maxLength={200}
                value={draft.title}
                onChange={(changeEvent) =>
                  setDraft((current) => ({ ...current, title: changeEvent.target.value }))
                }
              />
            </label>
            <label className="admin-label" htmlFor="flag-value">
              {translateAdminPhrase("Flag value")}
              <Input
                id="flag-value"
                required
                value={draft.flagValue}
                onChange={(changeEvent) =>
                  setDraft((current) => ({ ...current, flagValue: changeEvent.target.value }))
                }
                className="font-mono"
              />
              <span className="admin-help">
                {translateAdminPhrase("The exact string participants must submit.")}
              </span>
            </label>
          </div>
          {!adding ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="admin-label" htmlFor="flag-solver">
                {translateAdminPhrase(
                  permissions.canViewMembers
                    ? "Solver (username, email, or user ID; blank to clear)"
                    : "Solver (username or user ID; blank to clear)",
                )}
                <Input
                  id="flag-solver"
                  placeholder={translateAdminPhrase("e.g. alice or leave blank")}
                  value={draft.solverIdentifier}
                  onChange={(changeEvent) =>
                    setDraft((current) => ({
                      ...current,
                      solverIdentifier: changeEvent.target.value,
                    }))
                  }
                />
              </label>
              <label className="admin-label" htmlFor="flag-solved-at">
                {translateAdminPhrase("Solved date (optional)")}
                <DateTimePicker
                  variant="admin"
                  id="flag-solved-at"
                  value={draft.solvedAt}
                  onChange={(solvedAt) => setDraft((current) => ({ ...current, solvedAt }))}
                />
              </label>
            </div>
          ) : null}
          <CkeditorField
            key={`flag-clues-${editingId ?? "new"}`}
            name={`flag-clues-${editingId ?? "new"}`}
            label={translateAdminPhrase("Clues")}
            value={draft.clues}
            onChange={(clues) => setDraft((current) => ({ ...current, clues }))}
            minHeight={140}
            compact
          />
          <CkeditorField
            key={`flag-solution-${editingId ?? "new"}`}
            name={`flag-solution-${editingId ?? "new"}`}
            label={translateAdminPhrase("Solution")}
            value={draft.solution}
            onChange={(solution) => setDraft((current) => ({ ...current, solution }))}
            minHeight={140}
            compact
          />
          {formError ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {translateAdminPhrase(formError)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy !== null} onClick={closeForm}>
              {adminCancelLabel()}
            </Button>
            <Button type="submit" disabled={busy !== null}>
              {translateAdminPhrase(busy ? "Saving..." : adding ? "Add flag" : "Save flag")}
            </Button>
          </div>
        </form>
      ) : null}

      {flags.length === 0 ? (
        <AdminEmptyState
          icon={<Flag className="h-5 w-5" />}
          title="No flags yet"
          description="Add the first flag so participants can start solving this CTF."
          action={
            permissions.canAddFlag && !adding ? (
              <Button type="button" size="sm" variant="outline" onClick={startAdd}>
                <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add flag")}
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
          <table className="w-full text-left text-sm md:min-w-[720px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Flag")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Value")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Solved")}
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  {translateAdminPhrase("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {flags.map((flag) => {
                const canOpenFlag =
                  permissions.canChangeFlag && editingId !== flag.id && busy === null;
                return (
                  <tr
                    key={flag.id}
                    className={
                      editingId === flag.id
                        ? "bg-stone-100/70"
                        : canOpenFlag
                          ? "cursor-pointer hover:bg-stone-50/80"
                          : "hover:bg-stone-50/80"
                    }
                    onClick={
                      canOpenFlag
                        ? (event) => onAdminRowClick(event, () => startEdit(flag))
                        : undefined
                    }
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-stone-900">{flag.title}</p>
                      <p className="font-mono text-[11px] text-stone-400">/{flag.slug}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 md:hidden">
                        <FlagValue value={flag.flagValue} />
                        <FlagSolved flag={flag} />
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <FlagValue value={flag.flagValue} />
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <FlagSolved flag={flag} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {permissions.canChangeFlag ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy !== null}
                            onClick={() => startEdit(flag)}
                          >
                            <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit")}
                          </Button>
                        ) : null}
                        {permissions.canDeleteFlag ? (
                          <AdminDeleteAction
                            layout="inline"
                            label={translateAdminPhrase("Delete")}
                            confirmLabel={translateAdminPhrase("Confirm")}
                            prompt={translateAdminPhrase("Delete?")}
                            onConfirm={() => removeFlag(flag)}
                          />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminSection>
  );
}
