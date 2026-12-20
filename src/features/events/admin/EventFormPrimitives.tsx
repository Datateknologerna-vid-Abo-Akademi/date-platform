import { Link } from "@tanstack/react-router";
import { Check, type Globe2 } from "lucide-react";
import type * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { uploadFileToStorage } from "@/lib/uploads";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import type { getAdminEventFn, listAdminEventParentOptionsFn } from "../server-fns";

export type AdminEventRecord = NonNullable<Awaited<ReturnType<typeof getAdminEventFn>>>;
export type EventParentOption = Awaited<ReturnType<typeof listAdminEventParentOptionsFn>>[number];

export type EventEditFormState = {
  slug: string;
  titleSv: string;
  titleEn: string;
  titleFi: string;
  contentSv: string;
  contentEn: string;
  contentFi: string;
  eventDateStart: string;
  eventDateEnd: string;
  signUpEnabled: boolean;
  requireRegistrationTerms: boolean;
  signUpMembersOnly: boolean;
  signUpOpenMembers: string;
  signUpOpenOthers: string;
  signUpDeadline: string;
  signUpCancelling: boolean;
  signUpCancellingDeadline: string;
  signUpMaxParticipants: string;
  avecAllowed: boolean;
  passcode: string;
  captchaRequired: boolean;
  titleShine: boolean;
  template: string;
  redirectLink: string;
  backgroundImageKey: string;
  backgroundImageLayout: string;
  backgroundImageColor: string;
  parentEventId: string;
  published: boolean;
  publishedAt: string;
};

export type EventFormUpdater = <K extends keyof EventEditFormState>(
  key: K,
  value: EventEditFormState[K],
) => void;

export function createInitialEventFormState(event: AdminEventRecord): EventEditFormState {
  return {
    slug: event.slug,
    titleSv: event.titleSv,
    titleEn: event.titleEn ?? "",
    titleFi: event.titleFi ?? "",
    contentSv: event.contentSv,
    contentEn: event.contentEn ?? "",
    contentFi: event.contentFi ?? "",
    eventDateStart: toAdminDateTimeInput(event.eventDateStart),
    eventDateEnd: toAdminDateTimeInput(event.eventDateEnd),
    signUpEnabled: event.signUpEnabled,
    requireRegistrationTerms: event.requireRegistrationTerms,
    signUpMembersOnly: event.signUpMembersOnly,
    signUpOpenMembers: event.signUpOpenMembers ? toAdminDateTimeInput(event.signUpOpenMembers) : "",
    signUpOpenOthers: event.signUpOpenOthers ? toAdminDateTimeInput(event.signUpOpenOthers) : "",
    signUpDeadline: event.signUpDeadline ? toAdminDateTimeInput(event.signUpDeadline) : "",
    signUpCancelling: event.signUpCancelling,
    signUpCancellingDeadline: event.signUpCancellingDeadline
      ? toAdminDateTimeInput(event.signUpCancellingDeadline)
      : "",
    signUpMaxParticipants: String(event.signUpMaxParticipants),
    avecAllowed: event.avecAllowed,
    passcode: event.passcode ?? "",
    captchaRequired: event.captchaRequired,
    titleShine: event.titleShine,
    template: event.template ?? "",
    redirectLink: event.redirectLink ?? "",
    backgroundImageKey: event.backgroundImageKey ?? "",
    backgroundImageLayout: event.backgroundImageLayout,
    backgroundImageColor: event.backgroundImageColor ?? "",
    parentEventId: event.parentEventId ?? "",
    published: event.publishedAt !== null,
    publishedAt: event.publishedAt ? toAdminDateTimeInput(event.publishedAt) : "",
  };
}

export async function uploadEventBackgroundImage(file: File): Promise<string> {
  const extension = file.name.includes(".") ? file.name.split(".").pop()?.toLowerCase() : "jpg";
  const relativeKey = `editor/event-${crypto.randomUUID()}.${extension ?? "jpg"}`;
  await uploadFileToStorage({
    scope: "editor",
    relativeKey,
    contentType: file.type || "image/jpeg",
    file,
    errors: {
      presign: translateAdminPhrase("Could not prepare the image upload."),
      put: translateAdminPhrase("Could not upload the image to storage."),
      finalize: translateAdminPhrase("Could not confirm the image upload."),
    },
  });
  return relativeKey;
}

export function EventFormSection({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof Globe2;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="admin-section overflow-hidden">
      <div className="flex items-start gap-3 border-b border-[var(--border)] px-5 py-4">
        <span className="mt-0.5 flex h-8 w-8 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
          <Icon className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-stone-900">{translateAdminPhrase(title)}</h2>
          <p className="text-xs text-stone-500">{translateAdminPhrase(description)}</p>
        </div>
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

export function EventFormLabel({
  text,
  htmlFor,
  required,
  help,
  children,
}: {
  text: string;
  htmlFor: string;
  required?: boolean;
  help?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="admin-label" htmlFor={htmlFor}>
      {translateAdminPhrase(text)}
      {required ? <span className="ml-0.5 text-amber-700">*</span> : null}
      {children}
      {help ? <span className="admin-help">{translateAdminPhrase(help)}</span> : null}
    </label>
  );
}

export function EventFormToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-stone-200 bg-stone-50/50 p-3 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <span className="block font-semibold text-stone-800">{translateAdminPhrase(label)}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-stone-500">
          {translateAdminPhrase(description)}
        </span>
      </span>
    </label>
  );
}

export function EventSummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <span className="font-medium text-stone-700">{value}</span>
    </div>
  );
}

export function toEventIsoOrNull(value: string): string | null {
  if (!value) return null;
  const iso = helsinkiLocalToIso(value);
  return iso || null;
}

export function buildEventUpdatePayload(
  eventId: string,
  form: EventEditFormState,
  dates: { eventDateStart: string; eventDateEnd: string; publishedAt: string | null },
) {
  return {
    eventId,
    slug: form.slug,
    titleSv: form.titleSv,
    titleEn: form.titleEn || null,
    titleFi: form.titleFi || null,
    contentSv: form.contentSv,
    contentEn: form.contentEn || null,
    contentFi: form.contentFi || null,
    eventDateStart: dates.eventDateStart,
    eventDateEnd: dates.eventDateEnd,
    signUpEnabled: form.signUpEnabled,
    requireRegistrationTerms: form.requireRegistrationTerms,
    signUpMembersOnly: form.signUpMembersOnly,
    signUpOpenMembers: toEventIsoOrNull(form.signUpOpenMembers),
    signUpOpenOthers: toEventIsoOrNull(form.signUpOpenOthers),
    signUpDeadline: toEventIsoOrNull(form.signUpDeadline),
    signUpCancelling: form.signUpCancelling,
    signUpCancellingDeadline: toEventIsoOrNull(form.signUpCancellingDeadline),
    signUpMaxParticipants: Number.parseInt(form.signUpMaxParticipants, 10) || 0,
    avecAllowed: form.avecAllowed,
    passcode: form.passcode || null,
    captchaRequired: form.captchaRequired,
    titleShine: form.titleShine,
    template: form.template || null,
    redirectLink: form.redirectLink.trim() || null,
    backgroundImageKey: form.backgroundImageKey || null,
    backgroundImageLayout: form.backgroundImageLayout,
    backgroundImageColor:
      form.backgroundImageKey && form.backgroundImageColor ? form.backgroundImageColor : null,
    parentEventId: form.parentEventId || null,
    publishedAt: dates.publishedAt,
  };
}

export function EventSectionTabs({
  eventId,
  activeTab,
}: {
  eventId: string;
  activeTab: "details" | "attendees" | "fields";
}) {
  function tabClass(active: boolean) {
    return `rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
      active
        ? "bg-[var(--foreground)] text-[var(--background)]"
        : "text-stone-600 hover:bg-stone-100"
    }`;
  }

  return (
    <nav
      aria-label={translateAdminPhrase("Event sections")}
      className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
    >
      <Link
        to="/admin/events/$eventId"
        params={{ eventId }}
        search={{}}
        className={tabClass(activeTab === "details")}
      >
        {translateAdminPhrase("Details")}
      </Link>
      <Link
        to="/admin/events/$eventId"
        params={{ eventId }}
        search={{ tab: "attendees" }}
        className={tabClass(activeTab === "attendees")}
      >
        {translateAdminPhrase("Attendees")}
      </Link>
      <Link
        to="/admin/events/$eventId"
        params={{ eventId }}
        search={{ tab: "fields" }}
        className={tabClass(activeTab === "fields")}
      >
        {translateAdminPhrase("Registration fields")}
      </Link>
    </nav>
  );
}

export function EventEditSaveBar({
  canChangeEvent,
  saved,
  busy,
}: {
  canChangeEvent: boolean;
  saved: boolean;
  busy: boolean;
}) {
  return (
    <>
      <div className="h-20" aria-hidden="true" />
      <div className="fixed right-0 bottom-0 left-0 z-30 border-t border-stone-200 bg-white/90 px-4 py-3 backdrop-blur-md lg:left-[264px]">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-3 px-0 sm:px-2">
          <p className="text-xs text-stone-500">
            {canChangeEvent
              ? saved
                ? translateAdminPhrase("All changes saved.")
                : translateAdminPhrase("Unsaved changes stay on this page until you save.")
              : translateAdminPhrase("You have view access only.")}
          </p>
          <div className="flex items-center gap-2">
            <Link to="/admin/events" className="admin-secondary-button">
              {canChangeEvent
                ? translateAdminPhrase("Cancel")
                : translateAdminPhrase("Back to events")}
            </Link>
            {canChangeEvent ? (
              <Button type="submit" form="event-form" disabled={busy}>
                {busy ? (
                  translateAdminPhrase("Saving...")
                ) : saved ? (
                  <>
                    <Check className="h-4 w-4" /> {translateAdminPhrase("Saved")}
                  </>
                ) : (
                  translateAdminPhrase("Save event")
                )}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
