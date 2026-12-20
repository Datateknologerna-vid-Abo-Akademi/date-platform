import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Flag } from "lucide-react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { CtfDetailsSection, type CtfEventDraft } from "@/features/ctf/admin/CtfDetailsSection";
import { CtfFlagsPanel } from "@/features/ctf/admin/CtfFlagsPanel";
import { CtfGuessesPanel } from "@/features/ctf/admin/CtfGuessesPanel";
import { CtfPostMortemPanel } from "@/features/ctf/admin/CtfPostMortemPanel";
import {
  type CtfAdminNotice,
  type CtfDetail,
  type CtfDetailPermissions,
  type CtfGuessesPage,
  getCtfPublishStatus,
} from "@/features/ctf/admin/ctf-admin-types";
import {
  deleteCtfEventFn,
  getCtfEventAdminFn,
  listCtfGuessesAdminPageFn,
  updateCtfEventFn,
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

function createEventDraft(event: CtfDetail["event"]): CtfEventDraft {
  return {
    titleSv: event.titleSv,
    titleEn: event.titleEn ?? "",
    titleFi: event.titleFi ?? "",
    contentSv: event.contentSv,
    contentEn: event.contentEn ?? "",
    contentFi: event.contentFi ?? "",
    startDate: toAdminDateTimeInput(event.startDate),
    endDate: toAdminDateTimeInput(event.endDate),
    publishedAt: event.publishedAt ? toAdminDateTimeInput(event.publishedAt) : "",
  };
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
  const [notice, setNotice] = React.useState<CtfAdminNotice | null>(null);
  const [editingEvent, setEditingEvent] = React.useState(false);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [eventDraft, setEventDraft] = React.useState<CtfEventDraft>(() => createEventDraft(event));
  const [eventError, setEventError] = React.useState<string | null>(null);
  const [eventBusy, setEventBusy] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const status = getCtfPublishStatus(event.publishedAt, nowMs);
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

  function startEditEvent() {
    setActiveLanguage("sv");
    setEventDraft(createEventDraft(event));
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
        <CtfDetailsSection
          event={event}
          status={status}
          canChange={permissions.canChangeEvent}
          editing={editingEvent}
          activeLanguage={activeLanguage}
          draft={eventDraft}
          error={eventError}
          busy={eventBusy}
          onStartEdit={startEditEvent}
          onCancelEdit={() => {
            setEditingEvent(false);
            setEventError(null);
          }}
          onLanguageChange={setActiveLanguage}
          onDraftChange={setEventDraft}
          onSubmit={saveEvent}
        />
      ) : null}

      {permissions.canViewFlags ? (
        <CtfFlagsPanel
          eventId={event.id}
          flags={flags}
          permissions={permissions}
          onNotice={setNotice}
        />
      ) : null}

      {permissions.canViewEvent ? (
        <CtfGuessesPanel eventId={event.id} initialGuesses={initialGuesses} />
      ) : null}

      {permissions.canViewPostMortem ? (
        <CtfPostMortemPanel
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
