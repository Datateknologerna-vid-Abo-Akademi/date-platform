import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Newspaper } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  EMPTY_NEWS_POST_DRAFT,
  type NewsPostDraft,
  NewsPostFields,
} from "@/features/pages/NewsPostFields";
import { createNewsPostFn, listNewsCategoriesAdminFn } from "@/features/pages/server-fns";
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

export const Route = createFileRoute("/admin/news/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canAddPost = permissions.has("news.post.add");
    const canPublishPost = permissions.has("news.post.publish");
    const canViewCategories = permissions.has("news.category.view");
    const categories =
      canAddPost && canViewCategories ? await listNewsCategoriesAdminFn().catch(() => []) : [];
    return { canAddPost, canPublishPost, categories };
  },
  component: AdminNewsNewPage,
});

function AdminNewsNewPage() {
  const { canAddPost, canPublishPost, categories } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<NewsPostDraft>(EMPTY_NEWS_POST_DRAFT);
  const [publishImmediately, setPublishImmediately] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  function patchDraft(patch: Partial<NewsPostDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    let publishedAtIso: string | null | undefined;
    if (canPublishPost && draft.publishedAt.trim()) {
      const converted = parseHelsinkiDateTime(draft.publishedAt);
      if (!converted) {
        setError("Choose a valid publish date and time, or leave it blank.");
        return;
      }
      publishedAtIso = converted;
    }
    setBusy(true);
    try {
      const result = await createNewsPostFn({
        data: {
          slug: draft.slug,
          categoryId: draft.categoryId || undefined,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          bodySv: draft.bodySv,
          bodyEn: draft.bodyEn,
          bodyFi: draft.bodyFi,
          titleShine: draft.titleShine,
          publishImmediately: canPublishPost
            ? publishedAtIso !== undefined || publishImmediately
            : false,
          ...(publishedAtIso !== undefined ? { publishedAt: publishedAtIso } : {}),
        },
      });
      if (!result.ok) {
        setError(
          result.code === "duplicate_slug"
            ? "A news post with that slug already exists."
            : "Could not create the post. Check that the slug is unique and review the fields.",
        );
        return;
      }
      await navigate({ to: "/admin/news/$postId", params: { postId: result.id } });
    } catch {
      setError("Could not create the post. Check that the slug is unique and review the fields.");
    } finally {
      setBusy(false);
    }
  }

  if (!canAddPost) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Newspaper className="h-7 w-7" />}
          title="New post"
          back={
            <Link
              to="/admin/news"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All news")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to create news posts.</AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Newspaper className="h-7 w-7" />}
        title="New post"
        description="Write the post and choose its language and category."
        back={
          <Link
            to="/admin/news"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All news")}
          </Link>
        }
      />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={submit} className="space-y-5">
        <AdminSection
          icon={<Newspaper className="h-4 w-4" />}
          title="Post details"
          description="Write the post in Swedish, English, and Finnish. Use the language tabs to switch."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/news" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create post"}
              </Button>
            </div>
          }
        >
          <NewsPostFields
            value={draft}
            onChange={patchDraft}
            categories={categories}
            canPublish={canPublishPost}
            idPrefix="new-news"
          />
          {canPublishPost && !draft.publishedAt.trim() ? (
            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={publishImmediately}
                  onChange={(event) => setPublishImmediately(event.target.checked)}
                />

                {translateAdminPhrase("Publish immediately")}
              </label>
              <p className="admin-help">
                Leave unchecked to save the post as a draft, or set a publish date above to schedule
                it.
              </p>
            </div>
          ) : null}
        </AdminSection>
      </form>
    </div>
  );
}
