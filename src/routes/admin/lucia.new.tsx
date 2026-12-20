import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  emptyLuciaCandidateDraft,
  type LuciaCandidateDraft,
  LuciaCandidateFields,
} from "@/features/lucia/LuciaCandidateFields";
import { saveLuciaCandidateFn } from "@/features/lucia/server-fns";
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

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/admin/lucia/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("lucia.candidate.view")) return { status: "forbidden" as const };
    return {
      status: "ok" as const,
      canChange: permissions.has("lucia.candidate.change"),
    };
  },
  component: AdminLuciaNewPage,
});

function AdminLuciaNewPage() {
  const data = Route.useLoaderData();
  const { association } = rootRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<LuciaCandidateDraft>(emptyLuciaCandidateDraft);
  const { error, setError, busy, clearMessages, run } = useAdminFormAction();

  function patchDraft(patch: Partial<LuciaCandidateDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearMessages();
    let publishedAtIso: string | null | undefined;
    if (draft.publishedAt.trim()) {
      const converted = parseHelsinkiDateTime(draft.publishedAt);
      if (!converted) {
        setError("Choose a valid publish date and time, or leave it blank.");
        return;
      }
      publishedAtIso = converted;
    } else if (!draft.published) {
      publishedAtIso = null;
    }
    await run(
      async () => {
        const res = await saveLuciaCandidateFn({
          data: {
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
        await navigate({ to: "/admin/lucia/$candidateId", params: { candidateId: res.id } });
      },
      { errorMessage: "Could not save candidate. Check slug and title." },
    );
  }

  const back = (
    <Link
      to="/admin/lucia"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All candidates")}
    </Link>
  );

  const header = (
    <AdminPageHeader
      eyebrow="Community"
      icon={<Sparkles className="h-7 w-7" />}
      title="New Lucia candidate"
      description="Create a candidate profile for the public Lucia page."
      back={back}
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
  if (!association.features.lucia) {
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
  if (!data.canChange) {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">
          You do not have permission to create Lucia candidates.
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      <form onSubmit={create}>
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
                {busy ? "Saving..." : "Add candidate"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <LuciaCandidateFields
            value={draft}
            onChange={patchDraft}
            editorKey="new"
            idPrefix="new-lucia"
          />
        </AdminSection>
      </form>
    </div>
  );
}
