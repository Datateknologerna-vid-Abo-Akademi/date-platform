import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ExternalLink,
  Globe2,
  Settings2,
  Upload,
  Users,
} from "lucide-react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { DateTimePicker } from "@/components/admin/date-time-picker";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { EventAttendeesPanel } from "@/features/events/admin/EventAttendeesPanel";
import { RegistrationFieldsPanel } from "@/features/events/admin/RegistrationFieldsPanel";
import { extractDominantColorFromImageFile } from "@/features/events/dominant-color";
import {
  deleteAdminEventFn,
  getAdminEventFn,
  listAdminEventAttendeesPageFn,
  listAdminEventParentOptionsFn,
  listEventRegistrationFieldsAdminFn,
  updateAdminEventFn,
} from "@/features/events/server-fns";
import { prepareCoverOrBackgroundImage } from "@/lib/image-processing";
import { uploadFileToStorage } from "@/lib/uploads";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

type EventDetailSearch = {
  tab?: "attendees" | "fields";
  attendeeQ?: string;
  attendeePage?: number;
};

export const Route = createFileRoute("/admin/events/$eventId")({
  validateSearch: (search: Record<string, unknown>): EventDetailSearch => {
    const out: EventDetailSearch = {};
    if (search.tab === "attendees" || search.tab === "fields") out.tab = search.tab;
    if (typeof search.attendeeQ === "string" && search.attendeeQ.trim()) {
      out.attendeeQ = search.attendeeQ.trim();
    }
    const rawPage =
      typeof search.attendeePage === "number"
        ? search.attendeePage
        : typeof search.attendeePage === "string"
          ? Number.parseInt(search.attendeePage, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.attendeePage = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    tab: search.tab,
    attendeeQ: search.attendeeQ,
    attendeePage: search.attendeePage ?? 1,
  }),
  remountDeps: ({ params }) => params,
  loader: async ({ params, deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("events.event.view")) return null;
    const canViewRegistration = permissions.has("events.registration.view");
    const tab: "details" | "attendees" | "fields" =
      canViewRegistration && deps.tab ? deps.tab : "details";
    const [event, parents, fields, attendeeData] = await Promise.all([
      getAdminEventFn({ data: params.eventId }),
      tab === "details" ? listAdminEventParentOptionsFn() : Promise.resolve([]),
      tab === "fields" || tab === "attendees"
        ? listEventRegistrationFieldsAdminFn({ data: params.eventId })
        : Promise.resolve([]),
      tab === "attendees"
        ? listAdminEventAttendeesPageFn({
            data: {
              eventId: params.eventId,
              query: deps.attendeeQ,
              page: deps.attendeePage,
              pageSize: 25,
            },
          })
        : Promise.resolve(null),
    ]);
    if (!event) throw notFound();
    return {
      event,
      fields,
      attendeeData,
      parents: parents.filter((candidate) => candidate.id !== event.id),
      tab,
      attendeeQuery: deps.attendeeQ ?? "",
      attendeePage: deps.attendeePage,
      nowMs: Date.now(),
      permissions: {
        canChangeEvent: permissions.has("events.event.change"),
        canDeleteEvent: permissions.has("events.event.delete"),
        canViewRegistration,
        canAddField: permissions.has("events.registration.add"),
        canChangeField: permissions.has("events.event.change"),
        canDeleteField: permissions.has("events.registration.delete"),
      },
    };
  },
  component: AdminEventEditPage,
});

const rootRouteApi = getRouteApi("__root__");

async function uploadEventBackgroundImage(file: File): Promise<string> {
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

function toIsoOrNull(value: string): string | null {
  if (!value) return null;
  const iso = helsinkiLocalToIso(value);
  return iso || null;
}

const LANGUAGE_LABELS: Record<AdminLanguage, string> = {
  sv: "Swedish",
  en: "English",
  fi: "Finnish",
};

function hasRichText(value: string): boolean {
  return value.replace(/<[^>]+>/g, " ").trim().length > 0;
}

type EventEditData = {
  event: NonNullable<Awaited<ReturnType<typeof getAdminEventFn>>>;
  fields: Awaited<ReturnType<typeof listEventRegistrationFieldsAdminFn>>;
  attendeeData: Awaited<ReturnType<typeof listAdminEventAttendeesPageFn>> | null;
  parents: Awaited<ReturnType<typeof listAdminEventParentOptionsFn>>;
  tab: "details" | "attendees" | "fields";
  attendeeQuery: string;
  attendeePage: number;
  nowMs: number;
  permissions: {
    canChangeEvent: boolean;
    canDeleteEvent: boolean;
    canViewRegistration: boolean;
    canAddField: boolean;
    canChangeField: boolean;
    canDeleteField: boolean;
  };
};

function AdminEventEditPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-4">
        <div className="admin-section p-6">
          <p className="text-sm text-stone-600">
            {translateAdminPhrase("You do not have permission to view this event.")}
          </p>
          <Link to="/admin/events" className="admin-secondary-button mt-4">
            <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All events")}
          </Link>
        </div>
      </div>
    );
  }
  return <AdminEventEditView data={data} />;
}

function AdminEventEditView({ data }: { data: EventEditData }) {
  const { event, parents, permissions, nowMs } = data;
  const { association } = rootRouteApi.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const initialPublished = event.publishedAt !== null;
  const initialPublishedAtLocal = React.useMemo(
    () => (event.publishedAt ? toAdminDateTimeInput(event.publishedAt) : ""),
    [event.publishedAt],
  );
  const initialPublishedAtIso = React.useMemo(
    () => (event.publishedAt ? new Date(event.publishedAt).toISOString() : null),
    [event.publishedAt],
  );
  const [form, setForm] = React.useState(() => ({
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
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [uploadingImage, setUploadingImage] = React.useState(false);

  async function handleImageFile(eventChange: React.ChangeEvent<HTMLInputElement>) {
    const file = eventChange.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    setError(null);
    try {
      const prepared = await prepareCoverOrBackgroundImage(file, 1920);
      const [key, dominantColor] = await Promise.all([
        uploadEventBackgroundImage(prepared.file),
        extractDominantColorFromImageFile(prepared.file),
      ]);
      setForm((prev) => ({
        ...prev,
        backgroundImageKey: key,
        backgroundImageColor: dominantColor ?? "",
      }));
      setSaved(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : translateAdminPhrase("Could not upload image."),
      );
    } finally {
      setUploadingImage(false);
      eventChange.target.value = "";
    }
  }

  async function handleDeleteEvent() {
    setBusy(true);
    setError(null);
    try {
      const res = await deleteAdminEventFn({ data: { eventId: event.id } });
      if (!res.ok) {
        setError(translateAdminPhrase("Event not found."));
        return;
      }
      await navigate({ to: "/admin/events" });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : translateAdminPhrase("Could not delete the event."),
      );
    } finally {
      setBusy(false);
    }
  }

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setSaved(false);
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(submitEvent: React.FormEvent<HTMLFormElement>) {
    submitEvent.preventDefault();
    setError(null);
    setSaved(false);
    const eventDateStartIso = helsinkiLocalToIso(form.eventDateStart);
    const eventDateEndIso = helsinkiLocalToIso(form.eventDateEnd);
    if (
      !eventDateStartIso ||
      !eventDateEndIso ||
      new Date(eventDateEndIso) <= new Date(eventDateStartIso)
    ) {
      setError(
        translateAdminPhrase("Choose a valid start and end time. The end must be after the start."),
      );
      return;
    }
    setBusy(true);
    try {
      const publishedAt = !form.published
        ? null
        : initialPublished && form.publishedAt === initialPublishedAtLocal
          ? initialPublishedAtIso
          : form.publishedAt
            ? toIsoOrNull(form.publishedAt)
            : new Date().toISOString();
      const result = await updateAdminEventFn({
        data: {
          eventId: event.id,
          slug: form.slug,
          titleSv: form.titleSv,
          titleEn: form.titleEn || null,
          titleFi: form.titleFi || null,
          contentSv: form.contentSv,
          contentEn: form.contentEn || null,
          contentFi: form.contentFi || null,
          eventDateStart: eventDateStartIso,
          eventDateEnd: eventDateEndIso,
          signUpEnabled: form.signUpEnabled,
          requireRegistrationTerms: form.requireRegistrationTerms,
          signUpMembersOnly: form.signUpMembersOnly,
          signUpOpenMembers: toIsoOrNull(form.signUpOpenMembers),
          signUpOpenOthers: toIsoOrNull(form.signUpOpenOthers),
          signUpDeadline: toIsoOrNull(form.signUpDeadline),
          signUpCancelling: form.signUpCancelling,
          signUpCancellingDeadline: toIsoOrNull(form.signUpCancellingDeadline),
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
          publishedAt,
        },
      });
      if (!result.ok) {
        const code = "code" in result ? result.code : undefined;
        setError(
          translateAdminPhrase(
            code === "duplicate_slug"
              ? "An event with this slug already exists."
              : code === "invalid_dates"
                ? "Choose a valid start and end time. The end must be after the start."
                : code === "invalid_parent"
                  ? "Invalid parent event selection."
                  : code === "cannot_reparent_with_attendees"
                    ? "Cannot change parent event while attendees exist."
                    : "The event could not be saved.",
          ),
        );
        return;
      }
      setSaved(true);
      await router.invalidate();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : translateAdminPhrase("The event could not be saved. Check the required fields."),
      );
    } finally {
      setBusy(false);
    }
  }

  const publishedAtIso = form.publishedAt ? helsinkiLocalToIso(form.publishedAt) : "";
  const publishedAtValue = form.published
    ? publishedAtIso
      ? new Date(publishedAtIso)
      : new Date(nowMs)
    : null;
  const status = !publishedAtValue
    ? "Draft"
    : publishedAtValue.getTime() > nowMs
      ? "Scheduled"
      : "Published";

  const statusTone =
    status === "Published" ? "success" : status === "Scheduled" ? "warning" : "neutral";
  const statusDot =
    status === "Published"
      ? "bg-emerald-500"
      : status === "Scheduled"
        ? "bg-amber-500"
        : "bg-stone-400";
  const headerDescription = translateAdminPhrase(
    data.tab === "details"
      ? "/{slug} · Edit the event, its registration window, and the public page."
      : data.tab === "attendees"
        ? "/{slug} · Manage registrations for this event."
        : "/{slug} · Manage custom registration questions.",
  ).replace("{slug}", form.slug);

  function tabClass(active: boolean) {
    return `rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
      active
        ? "bg-[var(--foreground)] text-[var(--background)]"
        : "text-stone-600 hover:bg-stone-100"
    }`;
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<CalendarClock className="h-7 w-7" />}
        title={form.titleSv || translateAdminPhrase("Untitled event")}
        literalTitle
        badge={
          <AdminStatusBadge tone={statusTone}>
            <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
            {translateAdminPhrase(status)}
          </AdminStatusBadge>
        }
        description={headerDescription}
        back={
          <Link
            to="/admin/events"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All events")}
          </Link>
        }
        actions={
          <>
            <Link
              to="/events/$slug"
              params={{ slug: form.slug }}
              target="_blank"
              className="admin-secondary-button"
            >
              <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
            </Link>
            {data.tab === "details" && permissions.canChangeEvent ? (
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
          </>
        }
      />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      {!permissions.canChangeEvent ? (
        <AdminNotice tone="info">
          {translateAdminPhrase(
            "You have view access only. Ask a staff member with event change permission to edit this event.",
          )}
        </AdminNotice>
      ) : null}

      {permissions.canViewRegistration ? (
        <nav
          aria-label={translateAdminPhrase("Event sections")}
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
        >
          <Link
            to="/admin/events/$eventId"
            params={{ eventId: event.id }}
            search={{}}
            className={tabClass(data.tab === "details")}
          >
            {translateAdminPhrase("Details")}
          </Link>
          <Link
            to="/admin/events/$eventId"
            params={{ eventId: event.id }}
            search={{ tab: "attendees" }}
            className={tabClass(data.tab === "attendees")}
          >
            {translateAdminPhrase("Attendees")}
          </Link>
          <Link
            to="/admin/events/$eventId"
            params={{ eventId: event.id }}
            search={{ tab: "fields" }}
            className={tabClass(data.tab === "fields")}
          >
            {translateAdminPhrase("Registration fields")}
          </Link>
        </nav>
      ) : null}

      {data.tab === "details" ? (
        <>
          <form id="event-form" onSubmit={submit} className="space-y-5">
            <fieldset
              disabled={!permissions.canChangeEvent}
              className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_300px]"
            >
              <div className="space-y-6">
                <Section
                  icon={Globe2}
                  title="Essentials"
                  description="The public name, URL, and description."
                >
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <span className="admin-label">
                        {translateAdminPhrase("Content language")}
                      </span>
                      <LanguageTabs
                        label={translateAdminPhrase("Content language")}
                        active={activeLanguage}
                        onChange={setActiveLanguage}
                        filled={{
                          sv: Boolean(form.titleSv.trim() || hasRichText(form.contentSv)),
                          en: Boolean(form.titleEn.trim() || hasRichText(form.contentEn)),
                          fi: Boolean(form.titleFi.trim() || hasRichText(form.contentFi)),
                        }}
                      />
                    </div>
                    <div className="w-full sm:w-72">
                      <Label
                        text="Slug"
                        htmlFor="event-slug"
                        required
                        help="Lowercase letters, digits, and hyphens."
                      >
                        <Input
                          id="event-slug"
                          required
                          value={form.slug}
                          onChange={(e) => update("slug", e.target.value.toLowerCase())}
                        />
                      </Label>
                    </div>
                  </div>
                  <Label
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
                        update(
                          activeLanguage === "sv"
                            ? "titleSv"
                            : activeLanguage === "en"
                              ? "titleEn"
                              : "titleFi",
                          e.target.value,
                        )
                      }
                    />
                  </Label>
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
                        update(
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
                </Section>

                <Section
                  icon={CalendarClock}
                  title="Schedule"
                  description="When the event happens and when it becomes visible."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Label text="Starts" htmlFor="event-start" required>
                      <DateTimePicker
                        id="event-start"
                        required
                        value={form.eventDateStart}
                        onChange={(value) => update("eventDateStart", value)}
                      />
                    </Label>
                    <Label text="Ends" htmlFor="event-end" required>
                      <DateTimePicker
                        id="event-end"
                        required
                        value={form.eventDateEnd}
                        onChange={(value) => update("eventDateEnd", value)}
                      />
                    </Label>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-4">
                    <label className="flex items-start gap-2 text-sm font-medium text-stone-800">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={form.published}
                        onChange={(e) => update("published", e.target.checked)}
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
                        <Label
                          text="Publish at"
                          htmlFor="event-published-at"
                          help="Empty means immediately on save."
                        >
                          <DateTimePicker
                            id="event-published-at"
                            value={form.publishedAt}
                            onChange={(value) => update("publishedAt", value)}
                          />
                        </Label>
                      </div>
                    ) : null}
                  </div>
                </Section>

                <Section
                  icon={Users}
                  title="Registration"
                  description="Capacity, sign-up windows, cancelling, and participant options."
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Toggle
                      label="Registration enabled"
                      description="Show the sign-up form on the public page."
                      checked={form.signUpEnabled}
                      onChange={(value) => update("signUpEnabled", value)}
                    />
                    {association.features.registrationTerms ? (
                      <Toggle
                        label="Require registration terms"
                        description="Participants must accept the event registration terms."
                        checked={form.requireRegistrationTerms}
                        onChange={(value) => update("requireRegistrationTerms", value)}
                      />
                    ) : null}
                    <Toggle
                      label="Members only content"
                      description="Require a signed-in member to view the event page."
                      checked={form.signUpMembersOnly}
                      onChange={(value) => update("signUpMembersOnly", value)}
                    />
                    <Toggle
                      label="Allow avec"
                      description="Participants may bring one accompanying guest."
                      checked={form.avecAllowed}
                      onChange={(value) => update("avecAllowed", value)}
                    />
                    <Toggle
                      label="Self-service cancelling"
                      description="Participants can cancel their own registration."
                      checked={form.signUpCancelling}
                      onChange={(value) => update("signUpCancelling", value)}
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Label text="Capacity" htmlFor="event-capacity" help="0 means unlimited.">
                      <Input
                        id="event-capacity"
                        type="number"
                        min={0}
                        value={form.signUpMaxParticipants}
                        onChange={(e) => update("signUpMaxParticipants", e.target.value)}
                      />
                    </Label>
                    <Label text="Sign-up opens (members)" htmlFor="event-open-members">
                      <DateTimePicker
                        id="event-open-members"
                        value={form.signUpOpenMembers}
                        onChange={(value) => update("signUpOpenMembers", value)}
                      />
                    </Label>
                    <Label text="Sign-up opens (others)" htmlFor="event-open-others">
                      <DateTimePicker
                        id="event-open-others"
                        value={form.signUpOpenOthers}
                        onChange={(value) => update("signUpOpenOthers", value)}
                      />
                    </Label>
                    <Label text="Sign-up closes" htmlFor="event-deadline">
                      <DateTimePicker
                        id="event-deadline"
                        value={form.signUpDeadline}
                        onChange={(value) => update("signUpDeadline", value)}
                      />
                    </Label>
                    <Label
                      text="Cancelling closes"
                      htmlFor="event-cancel-deadline"
                      help="Empty follows the sign-up deadline."
                    >
                      <DateTimePicker
                        id="event-cancel-deadline"
                        value={form.signUpCancellingDeadline}
                        onChange={(value) => update("signUpCancellingDeadline", value)}
                      />
                    </Label>
                    <Label
                      text="Passcode"
                      htmlFor="event-passcode"
                      help="Optional public-page password."
                    >
                      <Input
                        id="event-passcode"
                        value={form.passcode}
                        onChange={(e) => update("passcode", e.target.value)}
                      />
                    </Label>
                    <Toggle
                      label="Captcha on sign-up"
                      description="Require Turnstile for the registration form."
                      checked={form.captchaRequired}
                      onChange={(value) => update("captchaRequired", value)}
                    />
                  </div>
                </Section>

                <Section
                  icon={Settings2}
                  title="Presentation"
                  description="How the event appears on the public site."
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Toggle
                      label="Title shine"
                      description="Use the gold shine treatment on event titles."
                      checked={form.titleShine}
                      onChange={(value) => update("titleShine", value)}
                    />
                    <Label
                      text="Event template"
                      htmlFor="event-template"
                      help="Optional legacy gala/seasonal presentation shell."
                    >
                      <select
                        id="event-template"
                        value={form.template}
                        onChange={(e) => update("template", e.target.value)}
                        className="admin-input"
                      >
                        <option value="">{translateAdminPhrase("Normal event page")}</option>
                        {association.eventTemplates.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                        {form.template &&
                        !association.eventTemplates.some(
                          (option) => option.value === form.template,
                        ) ? (
                          <option value={form.template}>{form.template}</option>
                        ) : null}
                      </select>
                    </Label>
                    <Label
                      text="Redirect link"
                      htmlFor="event-redirect-link"
                      help="Optional external URL (https://...) that visitors are redirected to instead of the event detail page."
                    >
                      <Input
                        id="event-redirect-link"
                        type="url"
                        placeholder="https://example.org/external-signup"
                        value={form.redirectLink}
                        onChange={(e) => update("redirectLink", e.target.value)}
                      />
                    </Label>
                    <Label
                      text="Parent event"
                      htmlFor="event-parent"
                      help="Only set this for child events."
                    >
                      <select
                        id="event-parent"
                        value={form.parentEventId}
                        onChange={(e) => update("parentEventId", e.target.value)}
                        className="admin-input"
                      >
                        <option value="">{translateAdminPhrase("Standalone event")}</option>
                        {parents.map((parent) => (
                          <option key={parent.id} value={parent.id}>
                            {parent.titleSv}
                          </option>
                        ))}
                      </select>
                    </Label>
                    <Label
                      text="Background image key"
                      htmlFor="event-background"
                      help="Upload an image or enter a B2 object key (e.g. events/2027/arsfest.jpg)."
                    >
                      <div className="space-y-2">
                        {event.backgroundImageUrl && form.backgroundImageKey ? (
                          <img
                            src={event.backgroundImageUrl}
                            alt=""
                            className="h-24 w-full max-w-xs rounded-lg border border-[var(--border)] object-cover"
                          />
                        ) : null}
                        <Input
                          id="event-background"
                          value={form.backgroundImageKey}
                          onChange={(e) => update("backgroundImageKey", e.target.value)}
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
                              onChange={(e) => void handleImageFile(e)}
                            />
                          </label>
                          {form.backgroundImageKey ? (
                            <button
                              type="button"
                              className="text-xs font-medium text-stone-500 hover:text-red-700"
                              onClick={() => {
                                setForm((prev) => ({
                                  ...prev,
                                  backgroundImageKey: "",
                                  backgroundImageColor: "",
                                }));
                                setSaved(false);
                              }}
                            >
                              {translateAdminPhrase("Clear image")}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </Label>
                    <Label text="Background layout" htmlFor="event-background-layout">
                      <select
                        id="event-background-layout"
                        value={form.backgroundImageLayout}
                        onChange={(e) => update("backgroundImageLayout", e.target.value)}
                        className="admin-input"
                      >
                        <option value="full">{translateAdminPhrase("Full background")}</option>
                        <option value="sides">{translateAdminPhrase("Image on the sides")}</option>
                      </select>
                    </Label>
                  </div>
                </Section>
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
                    <SummaryRow
                      label={translateAdminPhrase("Starts")}
                      value={
                        form.eventDateStart.replace("T", " ") || translateAdminPhrase("Not set")
                      }
                    />
                    <SummaryRow
                      label={translateAdminPhrase("Capacity")}
                      value={
                        form.signUpMaxParticipants === "0"
                          ? translateAdminPhrase("Unlimited")
                          : form.signUpMaxParticipants
                      }
                    />
                    <SummaryRow
                      label={translateAdminPhrase("Registration")}
                      value={translateAdminPhrase(form.signUpEnabled ? "Open" : "Closed")}
                    />
                    <SummaryRow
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

          {permissions.canDeleteEvent ? (
            <AdminDangerZone
              description={translateAdminPhrase(
                "Deleting an event also removes registrations and linked billing records.",
              )}
              action={
                <AdminDeleteAction
                  label={translateAdminPhrase("Delete event")}
                  confirmLabel={translateAdminPhrase("Delete event")}
                  prompt={translateAdminPhrase(
                    "Permanently delete this event and all linked registration records? This cannot be undone.",
                  )}
                  onConfirm={handleDeleteEvent}
                />
              }
            />
          ) : null}

          <div className="h-20" aria-hidden="true" />

          <div className="fixed right-0 bottom-0 left-0 z-30 border-t border-stone-200 bg-white/90 px-4 py-3 backdrop-blur-md lg:left-[264px]">
            <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-3 px-0 sm:px-2">
              <p className="text-xs text-stone-500">
                {permissions.canChangeEvent
                  ? saved
                    ? translateAdminPhrase("All changes saved.")
                    : translateAdminPhrase("Unsaved changes stay on this page until you save.")
                  : translateAdminPhrase("You have view access only.")}
              </p>
              <div className="flex items-center gap-2">
                <Link to="/admin/events" className="admin-secondary-button">
                  {permissions.canChangeEvent
                    ? translateAdminPhrase("Cancel")
                    : translateAdminPhrase("Back to events")}
                </Link>
                {permissions.canChangeEvent ? (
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
      ) : data.tab === "attendees" && data.attendeeData ? (
        <EventAttendeesPanel
          eventId={event.id}
          maxParticipants={event.signUpMaxParticipants}
          fields={data.fields}
          data={data.attendeeData}
          query={data.attendeeQuery}
          onSearch={(query) => {
            void navigate({
              to: "/admin/events/$eventId",
              params: { eventId: event.id },
              search: { tab: "attendees", attendeeQ: query || undefined },
            });
          }}
          onPageChange={(nextPage) => {
            void navigate({
              to: "/admin/events/$eventId",
              params: { eventId: event.id },
              search: {
                tab: "attendees",
                attendeeQ: data.attendeeQuery || undefined,
                attendeePage: nextPage > 1 ? nextPage : undefined,
              },
            });
          }}
          onChanged={async () => {
            await router.invalidate();
          }}
        />
      ) : data.tab === "fields" ? (
        <RegistrationFieldsPanel
          eventId={event.id}
          fields={data.fields}
          canAdd={permissions.canAddField}
          canChange={permissions.canChangeField}
          canDelete={permissions.canDeleteField}
          onChanged={async () => {
            await router.invalidate();
          }}
        />
      ) : null}
    </div>
  );
}

function Section({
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

function Label({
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

function Toggle({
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

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <span className="font-medium text-stone-700">{value}</span>
    </div>
  );
}
