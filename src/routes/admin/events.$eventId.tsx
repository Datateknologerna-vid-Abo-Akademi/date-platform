import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { ArrowLeft, CalendarClock, Check, ExternalLink } from "lucide-react";
import * as React from "react";
import { AdminBackLink } from "@/components/admin/admin-chrome";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { parseAdminPageParam } from "@/components/admin/list-search";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { EventAttendeesPanel } from "@/features/events/admin/EventAttendeesPanel";
import { EventEditSections } from "@/features/events/admin/EventEditSections";
import {
  type AdminEventRecord,
  buildEventUpdatePayload,
  createInitialEventFormState,
  type EventEditFormState,
  EventEditSaveBar,
  type EventParentOption,
  EventSectionTabs,
  toEventIsoOrNull,
  uploadEventBackgroundImage,
} from "@/features/events/admin/EventFormPrimitives";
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
    const attendeePage = parseAdminPageParam(search.attendeePage);
    if (attendeePage) out.attendeePage = attendeePage;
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

type EventEditData = {
  event: AdminEventRecord;
  fields: Awaited<ReturnType<typeof listEventRegistrationFieldsAdminFn>>;
  attendeeData: Awaited<ReturnType<typeof listAdminEventAttendeesPageFn>> | null;
  parents: EventParentOption[];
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
  const [form, setForm] = React.useState<EventEditFormState>(() =>
    createInitialEventFormState(event),
  );
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [saved, setSaved] = React.useState(false);
  const { error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
  const [uploadingImage, setUploadingImage] = React.useState(false);

  async function handleImageFile(eventChange: React.ChangeEvent<HTMLInputElement>) {
    const file = eventChange.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    await run(
      async () => {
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
      },
      {
        trackBusy: false,
        errorMessage: (err) =>
          err instanceof Error ? err.message : translateAdminPhrase("Could not upload image."),
        onAfter: () => {
          setUploadingImage(false);
          eventChange.target.value = "";
        },
      },
    );
  }

  async function handleDeleteEvent() {
    await run(
      async () => {
        const res = await deleteAdminEventFn({ data: { eventId: event.id } });
        if (!res.ok) {
          setError(translateAdminPhrase("Event not found."));
          return;
        }
        await navigate({ to: "/admin/events" });
      },
      {
        errorMessage: (err) =>
          err instanceof Error ? err.message : translateAdminPhrase("Could not delete the event."),
      },
    );
  }

  function update<K extends keyof EventEditFormState>(key: K, value: EventEditFormState[K]) {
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
    await run(
      async () => {
        const publishedAt = !form.published
          ? null
          : initialPublished && form.publishedAt === initialPublishedAtLocal
            ? initialPublishedAtIso
            : form.publishedAt
              ? toEventIsoOrNull(form.publishedAt)
              : new Date().toISOString();
        const result = await updateAdminEventFn({
          data: buildEventUpdatePayload(event.id, form, {
            eventDateStart: eventDateStartIso,
            eventDateEnd: eventDateEndIso,
            publishedAt,
          }),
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
          return false;
        }
        setSaved(true);
        return true;
      },
      {
        invalidate: true,
        errorMessage: (err) =>
          err instanceof Error
            ? err.message
            : translateAdminPhrase("The event could not be saved. Check the required fields."),
      },
    );
  }

  const publishedAtIso = form.publishedAt ? helsinkiLocalToIso(form.publishedAt) : "";
  const publishedAtValue = form.published
    ? publishedAtIso
      ? new Date(publishedAtIso)
      : new Date(nowMs)
    : null;
  const status: "Draft" | "Scheduled" | "Published" = !publishedAtValue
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
        back={<AdminBackLink to="/admin/events" label="All events" />}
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
        <EventSectionTabs eventId={event.id} activeTab={data.tab} />
      ) : null}

      {data.tab === "details" ? (
        <>
          <EventEditSections
            form={form}
            status={status}
            activeLanguage={activeLanguage}
            onLanguageChange={setActiveLanguage}
            canChangeEvent={permissions.canChangeEvent}
            parents={parents}
            eventTemplates={association.eventTemplates}
            registrationTermsEnabled={association.features.registrationTerms}
            backgroundImageUrl={event.backgroundImageUrl}
            uploadingImage={uploadingImage}
            onUpdate={update}
            onImageFile={(e) => void handleImageFile(e)}
            onClearBackgroundImage={() => {
              setForm((prev) => ({
                ...prev,
                backgroundImageKey: "",
                backgroundImageColor: "",
              }));
              setSaved(false);
            }}
            onSubmit={submit}
          />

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

          <EventEditSaveBar canChangeEvent={permissions.canChangeEvent} saved={saved} busy={busy} />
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
