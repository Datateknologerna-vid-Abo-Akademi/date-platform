import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft,
  BookOpen,
  ExternalLink,
  FileText,
  Flag,
  History,
  ListChecks,
  Pencil,
  Plus,
  Search,
} from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { CkeditorField } from "@/components/admin/ckeditor-field";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { DateTimePicker } from "@/components/admin/date-time-picker";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  addCtfFlagFn,
  deleteCtfEventFn,
  deleteCtfFlagFn,
  deleteCtfPostMortemFn,
  getCtfEventAdminFn,
  listCtfGuessesAdminPageFn,
  updateCtfEventFn,
  updateCtfFlagFn,
  upsertCtfPostMortemFn,
} from "@/features/ctf/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

function parseHelsinkiDateTime(value: string): string | null {
  try {
    const iso = helsinkiLocalToIso(value);
    if (!iso) return null;
    return Number.isNaN(new Date(iso).getTime()) ? null : iso;
  } catch {
    return null;
  }
}

function publishStatus(publishedAt: Date | null, nowMs: number) {
  if (publishedAt === null) return "draft" as const;
  return publishedAt.getTime() <= nowMs ? ("published" as const) : ("scheduled" as const);
}

type CtfDetail = NonNullable<Awaited<ReturnType<typeof getCtfEventAdminFn>>>;
type CtfFlagRecord = CtfDetail["flags"][number];
type CtfPostMortemRecord = CtfDetail["postMortem"];
type CtfGuessesPage = Awaited<ReturnType<typeof listCtfGuessesAdminPageFn>>;
type CtfDetailPermissions = {
  canViewEvent: boolean;
  canChangeEvent: boolean;
  canViewFlags: boolean;
  canAddFlag: boolean;
  canChangeFlag: boolean;
  canDeleteFlag: boolean;
  canViewPostMortem: boolean;
  canChangePostMortem: boolean;
  canDeletePostMortem: boolean;
  canViewMembers: boolean;
};
type Notice = { tone: "success" | "error"; message: string };
type SetNotice = (notice: Notice | null) => void;

export const Route = createFileRoute("/admin/ctf/$ctfId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("ctf.event.view") && !permissions.has("ctf.post_mortem.view")) {
      return null;
    }
    const canViewEvent = permissions.has("ctf.event.view");
    const emptyGuesses: CtfGuessesPage = {
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
    };
    const [detail, initialGuesses] = await Promise.all([
      getCtfEventAdminFn({ data: { eventId: params.ctfId } }),
      canViewEvent
        ? listCtfGuessesAdminPageFn({
            data: { ctfId: params.ctfId, page: 1, pageSize: 25 },
          }).catch(() => emptyGuesses)
        : Promise.resolve(emptyGuesses),
    ]);
    if (!detail) throw notFound();
    return {
      detail,
      initialGuesses,
      nowMs,
      permissions: {
        canViewEvent,
        canChangeEvent: permissions.has("ctf.event.change"),
        canViewFlags: permissions.has("ctf.flag.view"),
        canAddFlag: permissions.has("ctf.flag.add"),
        canChangeFlag: permissions.has("ctf.flag.change"),
        canDeleteFlag: permissions.has("ctf.flag.delete"),
        canViewPostMortem: permissions.has("ctf.post_mortem.view"),
        canChangePostMortem: permissions.has("ctf.post_mortem.change"),
        canDeletePostMortem: permissions.has("ctf.post_mortem.delete"),
        canViewMembers: permissions.has("members.member.view"),
      } satisfies CtfDetailPermissions,
    };
  },
  component: AdminCtfDetailPage,
  notFoundComponent: CtfNotFound,
});

function hasRichText(value: string): boolean {
  return value.replace(/<[^>]+>/g, " ").trim().length > 0;
}

function CtfNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("CTF not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase("This CTF may have been deleted or the link is out of date.")}
      </p>
      <Link to="/admin/ctf" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All CTFs")}
      </Link>
    </div>
  );
}

function AdminCtfDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="CTF"
          icon={<Flag className="h-7 w-7" />}
          title="CTF"
          back={
            <Link
              to="/admin/ctf"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All CTFs")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view this CTF.")}
        </AdminNotice>
      </div>
    );
  }
  return (
    <CtfDetailView
      detail={data.detail}
      initialGuesses={data.initialGuesses}
      nowMs={data.nowMs}
      permissions={data.permissions}
    />
  );
}

function CtfDetailView({
  detail,
  initialGuesses,
  nowMs,
  permissions,
}: {
  detail: CtfDetail;
  initialGuesses: CtfGuessesPage;
  nowMs: number;
  permissions: CtfDetailPermissions;
}) {
  const { event, flags, postMortem } = detail;
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<Notice | null>(null);
  const [editingEvent, setEditingEvent] = React.useState(false);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [eventDraft, setEventDraft] = React.useState(() => ({
    titleSv: event.titleSv,
    titleEn: event.titleEn ?? "",
    titleFi: event.titleFi ?? "",
    contentSv: event.contentSv,
    contentEn: event.contentEn ?? "",
    contentFi: event.contentFi ?? "",
    startDate: toAdminDateTimeInput(event.startDate),
    endDate: toAdminDateTimeInput(event.endDate),
    publishedAt: event.publishedAt ? toAdminDateTimeInput(event.publishedAt) : "",
  }));
  const [eventError, setEventError] = React.useState<string | null>(null);
  const [eventBusy, setEventBusy] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const status = publishStatus(event.publishedAt, nowMs);
  const statusLabel =
    status === "published" ? "Published" : status === "scheduled" ? "Scheduled" : "Draft";
  const statusTone =
    status === "published" ? "success" : status === "scheduled" ? "warning" : "neutral";
  const statusDot =
    status === "published"
      ? "bg-emerald-500"
      : status === "scheduled"
        ? "bg-amber-500"
        : "bg-stone-400";

  const languageLabel = activeLanguage === "sv" ? "SV" : activeLanguage === "en" ? "EN" : "FI";
  const filledLanguages = {
    sv: Boolean(eventDraft.titleSv.trim() || eventDraft.contentSv.trim()),
    en: Boolean(eventDraft.titleEn.trim() || eventDraft.contentEn.trim()),
    fi: Boolean(eventDraft.titleFi.trim() || eventDraft.contentFi.trim()),
  };
  const currentTitle =
    activeLanguage === "sv"
      ? eventDraft.titleSv
      : activeLanguage === "en"
        ? eventDraft.titleEn
        : eventDraft.titleFi;
  const currentContent =
    activeLanguage === "sv"
      ? eventDraft.contentSv
      : activeLanguage === "en"
        ? eventDraft.contentEn
        : eventDraft.contentFi;

  function handleDraftTitleChange(next: string) {
    if (activeLanguage === "sv") setEventDraft((current) => ({ ...current, titleSv: next }));
    else if (activeLanguage === "en") setEventDraft((current) => ({ ...current, titleEn: next }));
    else setEventDraft((current) => ({ ...current, titleFi: next }));
  }

  function handleDraftContentChange(next: string) {
    if (activeLanguage === "sv") setEventDraft((current) => ({ ...current, contentSv: next }));
    else if (activeLanguage === "en") setEventDraft((current) => ({ ...current, contentEn: next }));
    else setEventDraft((current) => ({ ...current, contentFi: next }));
  }

  function startEditEvent() {
    setActiveLanguage("sv");
    setEventDraft({
      titleSv: event.titleSv,
      titleEn: event.titleEn ?? "",
      titleFi: event.titleFi ?? "",
      contentSv: event.contentSv,
      contentEn: event.contentEn ?? "",
      contentFi: event.contentFi ?? "",
      startDate: toAdminDateTimeInput(event.startDate),
      endDate: toAdminDateTimeInput(event.endDate),
      publishedAt: event.publishedAt ? toAdminDateTimeInput(event.publishedAt) : "",
    });
    setEventError(null);
    setEditingEvent(true);
  }

  async function saveEvent(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    setEventError(null);
    const startIso = parseHelsinkiDateTime(eventDraft.startDate);
    const endIso = parseHelsinkiDateTime(eventDraft.endDate);
    if (!startIso || !endIso || new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setEventError("Choose a valid start and end time. The end must be after the start.");
      return;
    }
    let publishedAtIso: string | null = null;
    if (eventDraft.publishedAt.trim()) {
      const converted = parseHelsinkiDateTime(eventDraft.publishedAt);
      if (!converted) {
        setEventError("Choose a valid publish date and time, or clear it to save as a draft.");
        return;
      }
      publishedAtIso = converted;
    }
    setEventBusy(true);
    try {
      const result = await updateCtfEventFn({
        data: {
          eventId: event.id,
          titleSv: eventDraft.titleSv,
          titleEn: eventDraft.titleEn,
          titleFi: eventDraft.titleFi,
          contentSv: eventDraft.contentSv,
          contentEn: eventDraft.contentEn,
          contentFi: eventDraft.contentFi,
          startDate: startIso,
          endDate: endIso,
          publishedAt: publishedAtIso,
        },
      });
      if (!result.ok) {
        setEventError("Could not save the CTF details.");
        return;
      }
      setEditingEvent(false);
      await router.invalidate();
      setNotice({ tone: "success", message: "CTF details saved." });
    } catch {
      setEventError("Could not save the CTF details.");
    } finally {
      setEventBusy(false);
    }
  }

  async function togglePublished() {
    setPublishing(true);
    setNotice(null);
    try {
      const nextPublished = status === "draft";
      const result = await updateCtfEventFn({
        data: { eventId: event.id, published: nextPublished },
      });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not update the publication status." });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: nextPublished ? "CTF published." : "CTF unpublished.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the publication status." });
    } finally {
      setPublishing(false);
    }
  }

  async function deleteEvent() {
    setNotice(null);
    try {
      const result = await deleteCtfEventFn({ data: { eventId: event.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not delete the CTF." });
        return;
      }
      await navigate({ to: "/admin/ctf" });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the CTF." });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="CTF"
        icon={<Flag className="h-7 w-7" />}
        title={event.titleSv}
        literalTitle
        badge={
          <AdminStatusBadge tone={statusTone}>
            <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
            {statusLabel}
          </AdminStatusBadge>
        }
        description={translateAdminPhrase("Public page: /ctf/{slug}").replace("{slug}", event.slug)}
        back={
          <Link
            to="/admin/ctf"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All CTFs")}
          </Link>
        }
        actions={
          <>
            {status === "published" ? (
              <Link
                to="/ctf/$slug"
                params={{ slug: event.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
              </Link>
            ) : null}
            {permissions.canChangeEvent ? (
              <Button
                type="button"
                variant="outline"
                disabled={publishing}
                onClick={() => void togglePublished()}
              >
                {translateAdminPhrase(
                  publishing ? "Updating..." : status === "draft" ? "Publish" : "Unpublish",
                )}
              </Button>
            ) : null}
          </>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {permissions.canViewEvent ? (
        <AdminSection
          icon={<FileText className="h-4 w-4" />}
          title="Details"
          description="Title, schedule, and the description shown on the public page."
          actions={
            permissions.canChangeEvent && !editingEvent ? (
              <Button type="button" size="sm" variant="outline" onClick={startEditEvent}>
                <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit details")}
              </Button>
            ) : null
          }
        >
          {editingEvent ? (
            <form onSubmit={saveEvent} className="space-y-4">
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
                    onChange={setActiveLanguage}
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
                    id="ctf-detail-start"
                    required
                    value={eventDraft.startDate}
                    onChange={(startDate) =>
                      setEventDraft((current) => ({ ...current, startDate }))
                    }
                  />
                </label>
                <label className="admin-label" htmlFor="ctf-detail-end">
                  {translateAdminPhrase("Ends")}
                  <DateTimePicker
                    id="ctf-detail-end"
                    required
                    value={eventDraft.endDate}
                    onChange={(endDate) => setEventDraft((current) => ({ ...current, endDate }))}
                  />
                </label>
              </div>
              <fieldset className="rounded-xl border border-[var(--border)] p-4">
                <legend className="px-1 text-xs font-semibold text-stone-600">
                  {translateAdminPhrase("Publishing")}
                </legend>
                <div className="flex flex-wrap items-end gap-3">
                  <label
                    className="admin-label min-w-[240px] flex-1"
                    htmlFor="ctf-detail-published-at"
                  >
                    {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
                    <DateTimePicker
                      id="ctf-detail-published-at"
                      value={eventDraft.publishedAt}
                      onChange={(publishedAt) =>
                        setEventDraft((current) => ({ ...current, publishedAt }))
                      }
                    />
                  </label>
                  {eventDraft.publishedAt ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setEventDraft((current) => ({ ...current, publishedAt: "" }))}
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
              {eventError ? (
                <p role="alert" className="text-sm font-medium text-red-700">
                  {eventError}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="admin-help">
                  {translateAdminPhrase("The slug /")}
                  {event.slug} {translateAdminPhrase("stays fixed once the CTF exists.")}
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={eventBusy}
                    onClick={() => {
                      setEditingEvent(false);
                      setEventError(null);
                    }}
                  >
                    {translateAdminPhrase("Cancel")}
                  </Button>
                  <Button type="submit" disabled={eventBusy}>
                    {translateAdminPhrase(eventBusy ? "Saving..." : "Save details")}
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
                    <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">
                      /{event.slug}
                    </code>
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
      ) : null}

      {permissions.canViewFlags ? (
        <FlagsSection
          eventId={event.id}
          flags={flags}
          permissions={permissions}
          onNotice={setNotice}
        />
      ) : null}

      {permissions.canViewEvent ? (
        <GuessesSection eventId={event.id} initialGuesses={initialGuesses} />
      ) : null}

      {permissions.canViewPostMortem ? (
        <PostMortemSection
          eventId={event.id}
          postMortem={postMortem}
          nowMs={nowMs}
          canChange={permissions.canChangePostMortem}
          canDelete={permissions.canDeletePostMortem}
          onNotice={setNotice}
        />
      ) : null}

      {permissions.canChangeEvent ? (
        <AdminDangerZone
          description="Deleting a CTF also removes its flags, guesses, and post-mortem."
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete CTF")}
              confirmLabel={translateAdminPhrase("Delete CTF")}
              prompt={translateAdminPhrase(
                "Permanently delete this CTF, its flags, guesses, and post-mortem? This cannot be undone.",
              )}
              onConfirm={deleteEvent}
            />
          }
        />
      ) : null}
    </div>
  );
}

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

function FlagsSection({
  eventId,
  flags,
  permissions,
  onNotice,
}: {
  eventId: string;
  flags: CtfFlagRecord[];
  permissions: CtfDetailPermissions;
  onNotice: SetNotice;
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
      solvedAtIso = parseHelsinkiDateTime(draft.solvedAt);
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

function GuessesSection({
  eventId,
  initialGuesses,
}: {
  eventId: string;
  initialGuesses: CtfGuessesPage;
}) {
  const [guesses, setGuesses] = React.useState<CtfGuessesPage>(initialGuesses);
  const [queryInput, setQueryInput] = React.useState("");
  const [appliedQuery, setAppliedQuery] = React.useState("");
  const [correctFilter, setCorrectFilter] = React.useState<"all" | "yes" | "no">("all");
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setGuesses(initialGuesses);
  }, [initialGuesses]);

  async function loadPage(params: { query: string; correct: "all" | "yes" | "no"; page: number }) {
    setLoading(true);
    setError(null);
    try {
      const next = await listCtfGuessesAdminPageFn({
        data: {
          ctfId: eventId,
          query: params.query || undefined,
          correct: params.correct,
          page: params.page,
          pageSize: 25,
        },
      });
      setGuesses(next);
    } catch {
      setError("Could not load guesses.");
    } finally {
      setLoading(false);
    }
  }

  function handleSearch(formEvent: React.FormEvent<HTMLFormElement>) {
    formEvent.preventDefault();
    const trimmed = queryInput.trim();
    setAppliedQuery(trimmed);
    void loadPage({ query: trimmed, correct: correctFilter, page: 1 });
  }

  function handleCorrectChange(nextCorrect: "all" | "yes" | "no") {
    setCorrectFilter(nextCorrect);
    void loadPage({ query: appliedQuery, correct: nextCorrect, page: 1 });
  }

  const hasFilters = Boolean(appliedQuery) || correctFilter !== "all";

  return (
    <AdminSection
      icon={<History className="h-4 w-4" />}
      title={translateAdminPhrase("Guesses ({count})").replace(
        "{count}",
        String(guesses.totalCount),
      )}
      description="Submitted flag guesses from participants, newest first."
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <form onSubmit={handleSearch} className="flex min-w-[220px] flex-1 items-center gap-2">
          <label className="sr-only" htmlFor="ctf-guesses-search">
            {translateAdminPhrase("Search")}
          </label>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
            <Input
              id="ctf-guesses-search"
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              placeholder={translateAdminPhrase("Search guess, flag, or user")}
              className="pl-8"
            />
          </div>
          <AdminSearchButton />
        </form>
        <label className="admin-label" htmlFor="ctf-guesses-correct">
          {translateAdminPhrase("Result")}
          <select
            id="ctf-guesses-correct"
            className="admin-input h-9 py-0"
            value={correctFilter}
            onChange={(event) =>
              handleCorrectChange(
                event.target.value === "yes" || event.target.value === "no"
                  ? event.target.value
                  : "all",
              )
            }
          >
            <option value="all">{translateAdminPhrase("All")}</option>
            <option value="yes">{translateAdminPhrase("Correct")}</option>
            <option value="no">{translateAdminPhrase("Incorrect")}</option>
          </select>
        </label>
        {hasFilters ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => {
              setQueryInput("");
              setAppliedQuery("");
              setCorrectFilter("all");
              void loadPage({ query: "", correct: "all", page: 1 });
            }}
          >
            {translateAdminPhrase("Clear filters")}
          </Button>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="mb-3 text-sm font-medium text-red-700">
          {translateAdminPhrase(error)}
        </p>
      ) : null}

      {guesses.items.length === 0 ? (
        <AdminEmptyState
          icon={<History className="h-5 w-5" />}
          title={hasFilters ? "No guesses match these filters" : "No guesses recorded yet"}
          description={
            hasFilters
              ? "Try a different search term or result filter."
              : "Participant submissions will appear here once the CTF opens."
          }
        />
      ) : (
        <div
          className={`overflow-x-auto rounded-lg border border-[var(--border)] ${loading ? "opacity-60" : ""}`}
        >
          <table className="w-full text-left text-sm md:min-w-[680px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Flag")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("User")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Guess")}
                </th>
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Result")}
                </th>
                <th scope="col" className="px-4 py-3 text-right">
                  {translateAdminPhrase("Submitted")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {guesses.items.map((item) => (
                <tr key={item.id} className="hover:bg-stone-50/80">
                  <td className="px-4 py-3">
                    <p className="font-medium text-stone-900">{item.flagTitle}</p>
                    <p className="font-mono text-[11px] text-stone-400">/{item.flagSlug}</p>
                  </td>
                  <td className="px-4 py-3 text-stone-700">
                    <p className="font-medium text-stone-900">
                      {item.userName || item.userUsername || item.userId}
                    </p>
                    {item.userUsername ? (
                      <p className="font-mono text-[11px] text-stone-400">@{item.userUsername}</p>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs break-all text-stone-700">
                      {item.guess}
                    </code>
                  </td>
                  <td className="px-4 py-3">
                    <AdminStatusBadge tone={item.correct ? "success" : "neutral"}>
                      {translateAdminPhrase(item.correct ? "Correct" : "Incorrect")}
                    </AdminStatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-stone-500">
                    {formatAdminDateTime(item.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <AdminPagination
            page={guesses.page}
            totalPages={guesses.totalPages}
            totalCount={guesses.totalCount}
            itemLabel={translateAdminPhrase("guesses")}
            onPrevious={() =>
              void loadPage({
                query: appliedQuery,
                correct: correctFilter,
                page: Math.max(1, guesses.page - 1),
              })
            }
            onNext={() =>
              void loadPage({
                query: appliedQuery,
                correct: correctFilter,
                page: Math.min(guesses.totalPages, guesses.page + 1),
              })
            }
          />
        </div>
      )}
    </AdminSection>
  );
}

function PostMortemSection({
  eventId,
  postMortem,
  nowMs,
  canChange,
  canDelete,
  onNotice,
}: {
  eventId: string;
  postMortem: CtfPostMortemRecord;
  nowMs: number;
  canChange: boolean;
  canDelete: boolean;
  onNotice: SetNotice;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [overview, setOverview] = React.useState(postMortem?.overview ?? "");
  const [publishedAt, setPublishedAt] = React.useState(
    postMortem?.publishedAt ? toAdminDateTimeInput(postMortem.publishedAt) : "",
  );
  const [published, setPublished] = React.useState(
    postMortem !== null && postMortem.publishedAt !== null,
  );
  const [busy, setBusy] = React.useState<"save" | "delete" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  function startEdit() {
    setOverview(postMortem?.overview ?? "");
    setPublishedAt(postMortem?.publishedAt ? toAdminDateTimeInput(postMortem.publishedAt) : "");
    setPublished(postMortem !== null && postMortem.publishedAt !== null);
    setError(null);
    setEditing(true);
  }

  async function save() {
    setError(null);
    let publishedAtIso: string | null | undefined;
    if (publishedAt.trim()) {
      const converted = parseHelsinkiDateTime(publishedAt);
      if (!converted) {
        setError("Choose a valid publish date and time, or clear it to save as a draft.");
        return;
      }
      publishedAtIso = converted;
    } else if (!published) {
      publishedAtIso = null;
    }
    setBusy("save");
    try {
      const result = await upsertCtfPostMortemFn({
        data: {
          ctfId: eventId,
          overview,
          published: publishedAtIso !== undefined ? publishedAtIso !== null : published,
          ...(publishedAtIso !== undefined ? { publishedAt: publishedAtIso } : {}),
        },
      });
      if (!result.ok) {
        setError("Could not save the post-mortem.");
        return;
      }
      setEditing(false);
      await router.invalidate();
      onNotice({ tone: "success", message: "Post-mortem saved." });
    } catch {
      setError("Could not save the post-mortem.");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setError(null);
    try {
      const result = await deleteCtfPostMortemFn({ data: { ctfId: eventId } });
      if (!result.ok) {
        setError("Could not delete the post-mortem.");
        return;
      }
      setOverview("");
      setPublishedAt("");
      setPublished(false);
      await router.invalidate();
      onNotice({ tone: "success", message: "Post-mortem deleted." });
    } catch {
      setError("Could not delete the post-mortem.");
    }
  }

  const pmStatus = postMortem ? publishStatus(postMortem.publishedAt, nowMs) : null;
  const postMortemState =
    pmStatus === "published"
      ? "Published"
      : pmStatus === "scheduled"
        ? "Scheduled"
        : pmStatus === "draft"
          ? "Draft"
          : "Not started";

  return (
    <AdminSection
      icon={<BookOpen className="h-4 w-4" />}
      title="Post-mortem"
      description="A public write-up of the CTF, shown after the event ends."
      actions={
        <>
          <AdminStatusBadge
            tone={
              postMortemState === "Published"
                ? "success"
                : postMortemState === "Scheduled" || postMortemState === "Draft"
                  ? "warning"
                  : "neutral"
            }
          >
            {translateAdminPhrase(postMortemState)}
          </AdminStatusBadge>
          {canChange && !editing ? (
            <Button type="button" size="sm" variant="outline" onClick={startEdit}>
              <Pencil className="h-3.5 w-3.5" />{" "}
              {translateAdminPhrase(postMortem ? "Edit post-mortem" : "Write post-mortem")}
            </Button>
          ) : null}
        </>
      }
    >
      {editing ? (
        <div className="space-y-4">
          <CkeditorField
            key={`postmortem-${eventId}`}
            name={`postmortem-${eventId}`}
            label={translateAdminPhrase("Overview")}
            value={overview}
            onChange={setOverview}
            minHeight={200}
          />
          <fieldset className="rounded-xl border border-[var(--border)] p-4">
            <legend className="px-1 text-xs font-semibold text-stone-600">
              {translateAdminPhrase("Publishing")}
            </legend>
            <div className="flex flex-wrap items-end gap-3">
              <label
                className="admin-label min-w-[240px] flex-1"
                htmlFor={`postmortem-published-at-${eventId}`}
              >
                {translateAdminPhrase("Publish date and time (Europe/Helsinki, optional)")}
                <DateTimePicker
                  id={`postmortem-published-at-${eventId}`}
                  value={publishedAt}
                  onChange={(next) => {
                    setPublishedAt(next);
                    if (next.trim()) setPublished(true);
                  }}
                />
              </label>
              {publishedAt ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPublishedAt("");
                    setPublished(false);
                  }}
                >
                  {translateAdminPhrase("Clear")}
                </Button>
              ) : null}
            </div>
            {!publishedAt.trim() ? (
              <div className="mt-3 space-y-1">
                <label className="flex items-center gap-2 text-sm text-stone-700">
                  <input
                    type="checkbox"
                    checked={published}
                    onChange={(changeEvent) => setPublished(changeEvent.target.checked)}
                  />
                  {translateAdminPhrase("Publish post-mortem immediately")}
                </label>
                <p className="admin-help">
                  {translateAdminPhrase(
                    "The post-mortem is visible on the public page only after the CTF has ended.",
                  )}
                </p>
              </div>
            ) : (
              <p className="admin-help mt-2">
                {translateAdminPhrase(
                  "The post-mortem will be published at the chosen Europe/Helsinki time (and shown publicly once the CTF has ended).",
                )}
              </p>
            )}
          </fieldset>
          {error ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {translateAdminPhrase(error)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy !== null}
              onClick={() => {
                setEditing(false);
                setError(null);
              }}
            >
              {translateAdminPhrase("Cancel")}
            </Button>
            <Button type="button" disabled={busy !== null} onClick={() => void save()}>
              {translateAdminPhrase(busy === "save" ? "Saving..." : "Save post-mortem")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {postMortem && hasRichText(postMortem.overview) ? (
            <RichHtmlContent html={postMortem.overview} />
          ) : (
            <p className="text-sm text-stone-500">
              {translateAdminPhrase(
                postMortem
                  ? "The post-mortem has no content yet."
                  : "No post-mortem yet. Write one after the CTF to share the solutions.",
              )}
            </p>
          )}
          {postMortem?.publishedAt ? (
            <p className="text-xs text-stone-500">
              {translateAdminPhrase(
                postMortemState === "Scheduled" ? "Scheduled for" : "Published",
              )}{" "}
              {formatAdminDateTime(postMortem.publishedAt)}
            </p>
          ) : null}
          {error && !editing ? (
            <p role="alert" className="text-sm font-medium text-red-700">
              {translateAdminPhrase(error)}
            </p>
          ) : null}
          {postMortem && canDelete ? (
            <div className="border-t border-[var(--border)] pt-4">
              <AdminDeleteAction
                label={translateAdminPhrase("Delete post-mortem")}
                confirmLabel={translateAdminPhrase("Confirm delete")}
                prompt={translateAdminPhrase(
                  "Delete the post-mortem for this CTF? This cannot be undone.",
                )}
                onConfirm={remove}
              />
            </div>
          ) : null}
        </div>
      )}
    </AdminSection>
  );
}
