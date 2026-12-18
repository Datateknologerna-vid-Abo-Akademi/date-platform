import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type LuciaCandidateDraft,
  LuciaCandidateFields,
} from "@/features/lucia/LuciaCandidateFields";
import {
  deleteLuciaCandidateFn,
  getLuciaCandidateAdminFn,
  saveLuciaCandidateFn,
} from "@/features/lucia/server-fns";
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

function luciaCandidateStatus(publishedAt: Date | null, nowMs: number) {
  if (publishedAt === null) return "draft" as const;
  return publishedAt.getTime() <= nowMs ? ("published" as const) : ("scheduled" as const);
}

type LuciaCandidateAdmin = NonNullable<
  Extract<Awaited<ReturnType<typeof getLuciaCandidateAdminFn>>, { enabled: true }>["candidate"]
>;

export const Route = createFileRoute("/admin/lucia/$candidateId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("lucia.candidate.view")) return { status: "forbidden" as const };
    const result = await getLuciaCandidateAdminFn({ data: { id: params.candidateId } });
    if (!result.enabled) return { status: "disabled" as const };
    if (!result.candidate) throw notFound();
    return {
      status: "ok" as const,
      candidate: result.candidate,
      canChange: permissions.has("lucia.candidate.change"),
      nowMs,
    };
  },
  component: AdminLuciaCandidatePage,
  notFoundComponent: LuciaCandidateNotFound,
});

function LuciaCandidateNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Lucia candidate not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This candidate may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/lucia" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All candidates")}
      </Link>
    </div>
  );
}

function AdminLuciaCandidatePage() {
  const data = Route.useLoaderData();
  const header = (
    <AdminPageHeader
      eyebrow="Community"
      icon={<Sparkles className="h-7 w-7" />}
      title={data.status === "ok" ? data.candidate.title : "Lucia candidate"}
      description="Edit the candidate profile and publishing state."
      back={
        <Link
          to="/admin/lucia"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All candidates")}
        </Link>
      }
    />
  );

  if (data.status === "forbidden") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">You do not have permission to view Lucia candidates.</AdminNotice>
      </div>
    );
  }
  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="info">
          Lucia is not enabled for this association. The admin screen becomes available when the
          association enables the Lucia feature.
        </AdminNotice>
      </div>
    );
  }
  return (
    <LuciaCandidateDetailView
      candidate={data.candidate}
      canChange={data.canChange}
      nowMs={data.nowMs}
    />
  );
}

function LuciaCandidateDetailView({
  candidate,
  canChange,
  nowMs,
}: {
  candidate: LuciaCandidateAdmin;
  canChange: boolean;
  nowMs: number;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<LuciaCandidateDraft>(() => ({
    slug: candidate.slug,
    title: candidate.title,
    content: candidate.content,
    imgUrl: candidate.imgUrl,
    pollUrl: candidate.pollUrl,
    published: candidate.publishedAt !== null,
    publishedAt: candidate.publishedAt ? toAdminDateTimeInput(candidate.publishedAt) : "",
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const status = luciaCandidateStatus(candidate.publishedAt, nowMs);
  const statusTone =
    status === "published" ? "success" : status === "scheduled" ? "warning" : "neutral";
  const statusLabel =
    status === "published" ? "Published" : status === "scheduled" ? "Scheduled" : "Draft";

  function patchDraft(patch: Partial<LuciaCandidateDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    let publishedAtIso: string | null | undefined;
    if (draft.publishedAt.trim()) {
      const converted = parseHelsinkiDateTime(draft.publishedAt);
      if (!converted) {
        setError("Choose a valid publish date and time, or clear it to save as a draft.");
        return;
      }
      publishedAtIso = converted;
    } else if (!draft.published) {
      publishedAtIso = null;
    }
    setBusy(true);
    try {
      const res = await saveLuciaCandidateFn({
        data: {
          id: candidate.id,
          slug: draft.slug,
          title: draft.title,
          content: draft.content,
          imgUrl: draft.imgUrl,
          pollUrl: draft.pollUrl,
          published: publishedAtIso !== undefined ? publishedAtIso !== null : draft.published,
          ...(publishedAtIso !== undefined ? { publishedAt: publishedAtIso } : {}),
        },
      });
      if (!res.ok) {
        setError(
          res.code === "duplicate_slug"
            ? "A Lucia candidate with that slug already exists."
            : res.code === "reserved_slug"
              ? 'Slug "candidates" is reserved.'
              : "Candidate not found.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Lucia candidate saved." });
    } catch {
      setError("Could not save candidate. Check slug and title.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await deleteLuciaCandidateFn({ data: { id: candidate.id } });
      if (!result.ok) {
        setError("Candidate not found.");
        return;
      }
      await navigate({ to: "/admin/lucia" });
    } catch {
      setError("Could not delete the candidate.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Sparkles className="h-7 w-7" />}
        title={candidate.title}
        badge={<AdminStatusBadge tone={statusTone}>{statusLabel}</AdminStatusBadge>}
        description={
          candidate.publishedAt
            ? `Slug: ${candidate.slug} · ${status === "scheduled" ? "Scheduled for" : "Published"} ${formatAdminDateTime(candidate.publishedAt)}`
            : `Slug: ${candidate.slug}`
        }
        back={
          <Link
            to="/admin/lucia"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All candidates")}
          </Link>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}
      {!canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with Lucia candidate change permission to
          edit this candidate.
        </AdminNotice>
      ) : null}

      {canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Sparkles className="h-4 w-4" />}
            title="Candidate"
            description="Name, slug, portrait, poll link, presentation text, and publishing state."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/lucia" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save candidate"}
                </Button>
              </div>
            }
          >
            <LuciaCandidateFields
              value={draft}
              onChange={patchDraft}
              editorKey={candidate.id}
              idPrefix="lucia"
            />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Sparkles className="h-4 w-4" />}
          title="Candidate"
          description="You have view access to this candidate."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Title")}</dt>
              <dd className="text-sm text-stone-700">{candidate.title}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
              <dd className="font-mono text-sm text-stone-700">{candidate.slug}</dd>
            </div>
            <div>
              <dt className="admin-label">Portrait image URL</dt>
              <dd className="text-sm break-all text-stone-700">{candidate.imgUrl || "Not set"}</dd>
            </div>
            <div>
              <dt className="admin-label">Poll / voting URL</dt>
              <dd className="text-sm break-all text-stone-700">{candidate.pollUrl || "Not set"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="admin-label">Presentation text</dt>
              <dd className="mt-1 text-sm text-stone-700">
                {candidate.content ? (
                  <RichHtmlContent html={candidate.content} />
                ) : (
                  "No presentation text"
                )}
              </dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {canChange ? (
        <AdminDangerZone
          description="Deleting a Lucia candidate removes it from the public Lucia page."
          action={
            <AdminDeleteAction
              label="Delete candidate"
              confirmLabel="Delete candidate"
              prompt="Permanently delete this Lucia candidate?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
