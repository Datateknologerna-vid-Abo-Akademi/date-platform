import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { AdminSubNav } from "@/components/admin/admin-chrome";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { uploadScopedAsset } from "@/lib/uploads";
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
  const finalized = await uploadScopedAsset({
    scope: "editor",
    keyPrefix: "editor/event-",
    file,
    fallbackExtension: "jpg",
    fallbackContentType: "image/jpeg",
    errors: {
      presign: translateAdminPhrase("Could not prepare the image upload."),
      put: translateAdminPhrase("Could not upload the image to storage."),
      finalize: translateAdminPhrase("Could not confirm the image upload."),
    },
  });
  return finalized.storageKey;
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
  return (
    <AdminSubNav
      label="Event sections"
      active={activeTab}
      items={[
        {
          key: "details",
          to: "/admin/events/$eventId",
          params: { eventId },
          search: {},
          label: "Details",
        },
        {
          key: "attendees",
          to: "/admin/events/$eventId",
          params: { eventId },
          search: { tab: "attendees" },
          label: "Attendees",
        },
        {
          key: "fields",
          to: "/admin/events/$eventId",
          params: { eventId },
          search: { tab: "fields" },
          label: "Registration fields",
        },
      ]}
    />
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
      <div
        data-admin-tour="save-bar"
        className="fixed right-0 bottom-0 left-0 z-30 border-t border-stone-200 bg-white/90 px-4 py-3 backdrop-blur-md lg:left-[264px]"
      >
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
