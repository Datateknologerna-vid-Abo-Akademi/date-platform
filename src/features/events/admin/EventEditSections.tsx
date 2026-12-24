import { Link } from "@tanstack/react-router";
import { CalendarClock, ExternalLink, Globe2, Settings2, Upload } from "lucide-react";
import type * as React from "react";
import {
  AdminFormLabel,
  AdminFormSection,
  AdminFormToggle,
  AdminSummaryRow,
} from "@/components/admin/admin-form-primitives";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import type {
  EventEditFormState,
  EventFormUpdater,
  EventParentOption,
} from "./EventFormPrimitives";
import { EventRegistrationSettingsSection } from "./EventRegistrationSettingsSection";

const LANGUAGE_LABELS: Record<AdminLanguage, string> = {
  sv: "Swedish",
  en: "English",
  fi: "Finnish",
};

function hasRichText(value: string): boolean {
  return value.replace(/<[^>]+>/g, " ").trim().length > 0;
}

export function EventEditSections({
  form,
  status,
  activeLanguage,
  onLanguageChange,
  canChangeEvent,
  parents,
  eventTemplates,
  registrationTermsEnabled,
  backgroundImageUrl,
  uploadingImage,
  onUpdate,
  onImageFile,
  onClearBackgroundImage,
  onSubmit,
}: {
  form: EventEditFormState;
  status: "Draft" | "Scheduled" | "Published";
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  canChangeEvent: boolean;
  parents: EventParentOption[];
  eventTemplates: ReadonlyArray<{ value: string; label: string }>;
  registrationTermsEnabled: boolean;
  backgroundImageUrl: string | null;
  uploadingImage: boolean;
  onUpdate: EventFormUpdater;
  onImageFile: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onClearBackgroundImage: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form id="event-form" onSubmit={onSubmit} className="space-y-5">
      <fieldset
        disabled={!canChangeEvent}
        className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]"
      >
        <div className="space-y-6">
          <AdminFormSection
            icon={Globe2}
            title="Essentials"
            description="The public name, URL, and description."
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <span className="admin-label">{translateAdminPhrase("Content language")}</span>
                <LanguageTabs
                  label={translateAdminPhrase("Content language")}
                  active={activeLanguage}
                  onChange={onLanguageChange}
                  filled={{
                    sv: Boolean(form.titleSv.trim() || hasRichText(form.contentSv)),
                    en: Boolean(form.titleEn.trim() || hasRichText(form.contentEn)),
                    fi: Boolean(form.titleFi.trim() || hasRichText(form.contentFi)),
                  }}
                />
              </div>
              <div className="w-full sm:w-72">
                <AdminFormLabel
                  text="Slug"
                  htmlFor="event-slug"
                  required
                  help="Lowercase letters, digits, and hyphens."
                >
                  <Input
                    id="event-slug"
                    required
                    value={form.slug}
                    onChange={(e) => onUpdate("slug", e.target.value.toLowerCase())}
                  />
                </AdminFormLabel>
              </div>
            </div>
            <AdminFormLabel
              text={translateAdminPhrase("Title ({language})").replace(
                "{language}",
                translateAdminPhrase(LANGUAGE_LABELS[activeLanguage]),
              )}
              htmlFor={`event-title-${activeLanguage}`}
              required={activeLanguage === "sv"}
            >
              <Input
                id={`event-title-${activeLanguage}`}
                required={activeLanguage === "sv"}
                value={
                  activeLanguage === "sv"
                    ? form.titleSv
                    : activeLanguage === "en"
                      ? form.titleEn
                      : form.titleFi
                }
                onChange={(e) =>
                  onUpdate(
                    activeLanguage === "sv"
                      ? "titleSv"
                      : activeLanguage === "en"
                        ? "titleEn"
                        : "titleFi",
                    e.target.value,
                  )
                }
              />
            </AdminFormLabel>
            <div>
              <span className="admin-label">
                {translateAdminPhrase("Description ({language})").replace(
                  "{language}",
                  translateAdminPhrase(LANGUAGE_LABELS[activeLanguage]),
                )}
              </span>
              <CkeditorField
                name={`content${activeLanguage.toUpperCase()}`}
                value={
                  activeLanguage === "sv"
                    ? form.contentSv
                    : activeLanguage === "en"
                      ? form.contentEn
                      : form.contentFi
                }
                onChange={(html) =>
                  onUpdate(
                    activeLanguage === "sv"
                      ? "contentSv"
                      : activeLanguage === "en"
                        ? "contentEn"
                        : "contentFi",
                    html,
                  )
                }
                minHeight={280}
              />
            </div>
          </AdminFormSection>

          <AdminFormSection
            icon={CalendarClock}
            title="Schedule"
            description="When the event happens and when it becomes visible."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminFormLabel text="Starts" htmlFor="event-start" required>
                <DateTimePicker
                  variant="admin"
                  id="event-start"
                  required
                  value={form.eventDateStart}
                  onChange={(value) => onUpdate("eventDateStart", value)}
                />
              </AdminFormLabel>
              <AdminFormLabel text="Ends" htmlFor="event-end" required>
                <DateTimePicker
                  variant="admin"
                  id="event-end"
                  required
                  value={form.eventDateEnd}
                  onChange={(value) => onUpdate("eventDateEnd", value)}
                />
              </AdminFormLabel>
            </div>
            <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4">
              <label className="flex items-start gap-2 text-sm font-medium text-stone-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={form.published}
                  onChange={(e) => onUpdate("published", e.target.checked)}
                />
                <span>
                  {translateAdminPhrase("Visible on the public site")}
                  <span className="admin-help block">
                    {translateAdminPhrase(
                      "Leave unchecked for a draft. Set a time to schedule publication.",
                    )}
                  </span>
                </span>
              </label>
              {form.published ? (
                <div className="mt-3 max-w-xs">
                  <AdminFormLabel
                    text="Publish at"
                    htmlFor="event-published-at"
                    help="Empty means immediately on save."
                  >
                    <DateTimePicker
                      variant="admin"
                      id="event-published-at"
                      value={form.publishedAt}
                      onChange={(value) => onUpdate("publishedAt", value)}
                    />
                  </AdminFormLabel>
                </div>
              ) : null}
            </div>
          </AdminFormSection>

          <EventRegistrationSettingsSection
            form={form}
            registrationTermsEnabled={registrationTermsEnabled}
            onUpdate={onUpdate}
          />

          <AdminFormSection
            icon={Settings2}
            title="Presentation"
            description="How the event appears on the public site."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <AdminFormToggle
                label="Title shine"
                description="Use the gold shine treatment on event titles."
                checked={form.titleShine}
                onChange={(value) => onUpdate("titleShine", value)}
              />
              <AdminFormLabel
                text="Event template"
                htmlFor="event-template"
                help="Optional legacy gala/seasonal presentation shell."
              >
                <select
                  id="event-template"
                  value={form.template}
                  onChange={(e) => onUpdate("template", e.target.value)}
                  className="admin-input"
                >
                  <option value="">{translateAdminPhrase("Normal event page")}</option>
                  {eventTemplates.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                  {form.template &&
                  !eventTemplates.some((option) => option.value === form.template) ? (
                    <option value={form.template}>{form.template}</option>
                  ) : null}
                </select>
              </AdminFormLabel>
              <AdminFormLabel
                text="Redirect link"
                htmlFor="event-redirect-link"
                help="Optional external URL (https://...) that visitors are redirected to instead of the event detail page."
              >
                <Input
                  id="event-redirect-link"
                  type="url"
                  placeholder="https://example.org/external-signup"
                  value={form.redirectLink}
                  onChange={(e) => onUpdate("redirectLink", e.target.value)}
                />
              </AdminFormLabel>
              <AdminFormLabel
                text="Parent event"
                htmlFor="event-parent"
                help="Only set this for child events."
              >
                <select
                  id="event-parent"
                  value={form.parentEventId}
                  onChange={(e) => onUpdate("parentEventId", e.target.value)}
                  className="admin-input"
                >
                  <option value="">{translateAdminPhrase("Standalone event")}</option>
                  {parents.map((parent) => (
                    <option key={parent.id} value={parent.id}>
                      {parent.titleSv}
                    </option>
                  ))}
                </select>
              </AdminFormLabel>
              <AdminFormLabel
                text="Background image key"
                htmlFor="event-background"
                help="Upload an image or enter a B2 object key (e.g. events/2027/arsfest.jpg)."
              >
                <div className="space-y-2">
                  {backgroundImageUrl && form.backgroundImageKey ? (
                    <img
                      src={backgroundImageUrl}
                      alt=""
                      className="h-24 w-full max-w-xs rounded-lg border border-[var(--border)] object-cover"
                    />
                  ) : null}
                  <Input
                    id="event-background"
                    value={form.backgroundImageKey}
                    onChange={(e) => onUpdate("backgroundImageKey", e.target.value)}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50">
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingImage
                        ? translateAdminPhrase("Uploading...")
                        : translateAdminPhrase("Upload image")}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="sr-only"
                        disabled={uploadingImage}
                        onChange={onImageFile}
                      />
                    </label>
                    {form.backgroundImageKey ? (
                      <button
                        type="button"
                        className="text-xs font-medium text-stone-500 hover:text-red-700"
                        onClick={onClearBackgroundImage}
                      >
                        {translateAdminPhrase("Clear image")}
                      </button>
                    ) : null}
                  </div>
                </div>
              </AdminFormLabel>
              <AdminFormLabel text="Background layout" htmlFor="event-background-layout">
                <select
                  id="event-background-layout"
                  value={form.backgroundImageLayout}
                  onChange={(e) => onUpdate("backgroundImageLayout", e.target.value)}
                  className="admin-input"
                >
                  <option value="full">{translateAdminPhrase("Full background")}</option>
                  <option value="sides">{translateAdminPhrase("Image on the sides")}</option>
                </select>
              </AdminFormLabel>
            </div>
          </AdminFormSection>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
          <div className="admin-section p-5">
            <p className="text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
              {translateAdminPhrase("Status")}
            </p>
            <p className="mt-2 text-lg font-semibold text-stone-900">
              {translateAdminPhrase(status)}
            </p>
            <p className="mt-1 text-xs text-stone-500">
              {form.published
                ? translateAdminPhrase("The event is visible according to its publish time.")
                : translateAdminPhrase("The event is hidden from visitors.")}
            </p>
            <div className="mt-4 space-y-2 border-t border-stone-200 pt-3 text-xs text-stone-500">
              <AdminSummaryRow
                label={translateAdminPhrase("Starts")}
                value={form.eventDateStart.replace("T", " ") || translateAdminPhrase("Not set")}
              />
              <AdminSummaryRow
                label={translateAdminPhrase("Capacity")}
                value={
                  form.signUpMaxParticipants === "0"
                    ? translateAdminPhrase("Unlimited")
                    : form.signUpMaxParticipants
                }
              />
              <AdminSummaryRow
                label={translateAdminPhrase("Registration")}
                value={translateAdminPhrase(form.signUpEnabled ? "Open" : "Closed")}
              />
              <AdminSummaryRow
                label={translateAdminPhrase("Avec")}
                value={translateAdminPhrase(form.avecAllowed ? "Allowed" : "Not allowed")}
              />
            </div>
          </div>

          <div className="admin-section p-5">
            <p className="text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
              {translateAdminPhrase("Public page")}
            </p>
            <Link
              to="/events/$slug"
              params={{ slug: form.slug }}
              target="_blank"
              className="mt-2 flex items-center gap-2 text-sm font-semibold text-stone-900 hover:underline"
            >
              /events/{form.slug} <ExternalLink className="h-3.5 w-3.5" />
            </Link>
            <p className="mt-2 text-xs text-stone-500">
              {translateAdminPhrase("Changes to the slug change the public URL.")}
            </p>
          </div>
        </aside>
      </fieldset>
    </form>
  );
}
