import { FileText, Pencil } from "lucide-react";
import type * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { AdminSection } from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { type CtfDetail, hasRichText } from "./ctf-admin-types";

export type CtfEventDraft = {
  titleSv: string;
  titleEn: string;
  titleFi: string;
  contentSv: string;
  contentEn: string;
  contentFi: string;
  startDate: string;
  endDate: string;
  publishedAt: string;
};

export function CtfDetailsSection({
  event,
  status,
  canChange,
  editing,
  activeLanguage,
  draft,
  error,
  busy,
  onStartEdit,
  onCancelEdit,
  onLanguageChange,
  onDraftChange,
  onSubmit,
}: {
  event: CtfDetail["event"];
  status: "draft" | "scheduled" | "published";
  canChange: boolean;
  editing: boolean;
  activeLanguage: AdminLanguage;
  draft: CtfEventDraft;
  error: string | null;
  busy: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onLanguageChange: (language: AdminLanguage) => void;
  onDraftChange: React.Dispatch<React.SetStateAction<CtfEventDraft>>;
  onSubmit: (formEvent: React.FormEvent<HTMLFormElement>) => void;
}) {
  const languageLabel = activeLanguage === "sv" ? "SV" : activeLanguage === "en" ? "EN" : "FI";
  const filledLanguages = {
    sv: Boolean(draft.titleSv.trim() || draft.contentSv.trim()),
    en: Boolean(draft.titleEn.trim() || draft.contentEn.trim()),
    fi: Boolean(draft.titleFi.trim() || draft.contentFi.trim()),
  };
  const currentTitle =
    activeLanguage === "sv"
      ? draft.titleSv
      : activeLanguage === "en"
        ? draft.titleEn
        : draft.titleFi;
  const currentContent =
    activeLanguage === "sv"
      ? draft.contentSv
      : activeLanguage === "en"
        ? draft.contentEn
        : draft.contentFi;

  function handleDraftTitleChange(next: string) {
    if (activeLanguage === "sv") onDraftChange((current) => ({ ...current, titleSv: next }));
    else if (activeLanguage === "en") onDraftChange((current) => ({ ...current, titleEn: next }));
    else onDraftChange((current) => ({ ...current, titleFi: next }));
  }

  function handleDraftContentChange(next: string) {
    if (activeLanguage === "sv") onDraftChange((current) => ({ ...current, contentSv: next }));
    else if (activeLanguage === "en") onDraftChange((current) => ({ ...current, contentEn: next }));
    else onDraftChange((current) => ({ ...current, contentFi: next }));
  }

  return (
    <AdminSection
      tourId="ctf-details"
      icon={<FileText className="h-4 w-4" />}
      title="Details"
      description="Title, schedule, and the description shown on the public page."
      actions={
        canChange && !editing ? (
          <Button type="button" size="sm" variant="outline" onClick={onStartEdit}>
            <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit details")}
          </Button>
        ) : null
      }
    >
      {editing ? (
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label
                className="text-xs font-semibold text-[var(--foreground)]"
                htmlFor={`ctf-detail-title-${activeLanguage}`}
              >
                {translateAdminPhrase("Title")} ({languageLabel})
              </label>
              <LanguageTabs
                label="Content language"
                languages={["sv", "en", "fi"]}
                active={activeLanguage}
                onChange={onLanguageChange}
                filled={filledLanguages}
              />
            </div>
            <Input
              id={`ctf-detail-title-${activeLanguage}`}
              required={activeLanguage === "sv"}
              maxLength={200}
              value={currentTitle}
              onChange={(changeEvent) => handleDraftTitleChange(changeEvent.target.value)}
            />
            <p className="admin-help">
              {translateAdminPhrase("Swedish is required. English and Finnish are optional.")}
            </p>
          </div>
          <CkeditorField
            key={`ctf-content-${event.id}-${activeLanguage}`}
            name={`ctf-content-${event.id}-${activeLanguage}`}
            label={`${translateAdminPhrase("Description")} (${languageLabel})`}
            value={currentContent}
            onChange={handleDraftContentChange}
            minHeight={220}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="admin-label" htmlFor="ctf-detail-start">
              {translateAdminPhrase("Starts")}
              <DateTimePicker
                variant="admin"
                id="ctf-detail-start"
                required
                value={draft.startDate}
                onChange={(startDate) => onDraftChange((current) => ({ ...current, startDate }))}
              />
            </label>
            <label className="admin-label" htmlFor="ctf-detail-end">
              {translateAdminPhrase("Ends")}
              <DateTimePicker
                variant="admin"
                id="ctf-detail-end"
                required
                value={draft.endDate}
                onChange={(endDate) => onDraftChange((current) => ({ ...current, endDate }))}
              />
            </label>
          </div>
          <fieldset className="rounded-xl border border-[var(--border)] p-4">
            <legend className="px-1 text-xs font-semibold text-stone-600">
              {translateAdminPhrase("Publishing")}
            </legend>
            <div className="flex flex-wrap items-end gap-3">
              <label className="admin-label min-w-[240px] flex-1" htmlFor="ctf-detail-published-at">
                {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
                <DateTimePicker
                  variant="admin"
                  id="ctf-detail-published-at"
                  value={draft.publishedAt}
                  onChange={(publishedAt) =>
                    onDraftChange((current) => ({ ...current, publishedAt }))
                  }
                />
              </label>
              {draft.publishedAt ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onDraftChange((current) => ({ ...current, publishedAt: "" }))}
                >
                  {translateAdminPhrase("Clear")}
                </Button>
              ) : null}
            </div>
            <p className="admin-help mt-2">
              {translateAdminPhrase(
                "Leave blank to keep as a draft, or pick a future Europe/Helsinki time to schedule publishing.",
              )}
            </p>
          </fieldset>
          {error ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="admin-help">
              {translateAdminPhrase("The slug /")}
              {event.slug} {translateAdminPhrase("stays fixed once the CTF exists.")}
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={onCancelEdit}>
                {translateAdminPhrase("Cancel")}
              </Button>
              <Button type="submit" disabled={busy}>
                {translateAdminPhrase(busy ? "Saving..." : "Save details")}
              </Button>
            </div>
          </div>
        </form>
      ) : (
        <>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
              <dd className="text-sm text-stone-700">
                <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">/{event.slug}</code>
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Starts")}</dt>
              <dd className="text-sm text-stone-700">{formatAdminDateTime(event.startDate)}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Ends")}</dt>
              <dd className="text-sm text-stone-700">{formatAdminDateTime(event.endDate)}</dd>
            </div>
            <div>
              <dt className="admin-label">
                {translateAdminPhrase(status === "scheduled" ? "Scheduled for" : "Published")}
              </dt>
              <dd className="text-sm text-stone-700">
                {event.publishedAt
                  ? formatAdminDateTime(event.publishedAt)
                  : translateAdminPhrase("Draft")}
              </dd>
            </div>
          </dl>
          <div className="mt-5 space-y-4 border-t border-[var(--border)] pt-4">
            <div>
              <p className="admin-label">{translateAdminPhrase("Description")} (SV)</p>
              {hasRichText(event.contentSv) ? (
                <RichHtmlContent html={event.contentSv} />
              ) : (
                <p className="text-sm text-stone-500">
                  {translateAdminPhrase(
                    "No description yet. Add one so participants know what this CTF involves.",
                  )}
                </p>
              )}
            </div>
            {event.titleEn || hasRichText(event.contentEn ?? "") ? (
              <div>
                <p className="admin-label">
                  {translateAdminPhrase("Title")} (EN): {event.titleEn || event.titleSv}
                </p>
                {hasRichText(event.contentEn ?? "") ? (
                  <RichHtmlContent html={event.contentEn ?? ""} />
                ) : null}
              </div>
            ) : null}
            {event.titleFi || hasRichText(event.contentFi ?? "") ? (
              <div>
                <p className="admin-label">
                  {translateAdminPhrase("Title")} (FI): {event.titleFi || event.titleSv}
                </p>
                {hasRichText(event.contentFi ?? "") ? (
                  <RichHtmlContent html={event.contentFi ?? ""} />
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}
    </AdminSection>
  );
}
