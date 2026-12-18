import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Eye, Newspaper } from "lucide-react";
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
import { type NewsPostDraft, NewsPostFields } from "@/features/pages/NewsPostFields";
import {
  bulkSetNewsPublishedFn,
  deleteNewsPostFn,
  getNewsPostAdminFn,
  listNewsCategoriesAdminFn,
  updateNewsPostFn,
} from "@/features/pages/server-fns";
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

type NewsPostDetail = NonNullable<Awaited<ReturnType<typeof getNewsPostAdminFn>>>;
type NewsDetailPermissions = {
  canChangePost: boolean;
  canPublishPost: boolean;
  canDeletePost: boolean;
  canViewCategories: boolean;
};

export const Route = createFileRoute("/admin/news/$postId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    if (
      !permissions.has("news.post.view") &&
      !permissions.has("news.post.change") &&
      !permissions.has("news.post.publish")
    ) {
      return null;
    }
    const canViewCategories = permissions.has("news.category.view");
    const [post, categories] = await Promise.all([
      getNewsPostAdminFn({ data: { id: params.postId } }),
      canViewCategories ? listNewsCategoriesAdminFn().catch(() => []) : Promise.resolve([]),
    ]);
    if (!post) throw notFound();
    return {
      post,
      categories,
      permissions: {
        canChangePost: permissions.has("news.post.change"),
        canPublishPost: permissions.has("news.post.publish"),
        canDeletePost: permissions.has("news.post.delete"),
        canViewCategories,
      } satisfies NewsDetailPermissions,
      nowMs,
    };
  },
  component: AdminNewsDetailPage,
  notFoundComponent: NewsPostNotFound,
});

function NewsPostNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Post not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This post may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/news" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All news")}
      </Link>
    </div>
  );
}

function AdminNewsDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Newspaper className="h-7 w-7" />}
          title="News post"
          back={
            <Link
              to="/admin/news"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All news")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view this news post.</AdminNotice>
      </div>
    );
  }
  return (
    <NewsPostDetailView
      post={data.post}
      categories={data.categories}
      permissions={data.permissions}
      nowMs={data.nowMs}
    />
  );
}

function postStatus(post: NewsPostDetail, now: number) {
  if (post.publishedAt === null) return "draft" as const;
  return post.publishedAt.getTime() <= now ? ("published" as const) : ("scheduled" as const);
}

function NewsPostDetailView({
  post,
  categories,
  permissions,
  nowMs,
}: {
  post: NewsPostDetail;
  categories: Array<{ id: string; nameSv: string }>;
  permissions: NewsDetailPermissions;
  nowMs: number;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const serverPublishedAt = post.publishedAt ? toAdminDateTimeInput(post.publishedAt) : "";
  const [draft, setDraft] = React.useState<NewsPostDraft>(() => ({
    slug: post.slug,
    categoryId: post.categoryId ?? "",
    titleSv: post.titleSv,
    titleEn: post.titleEn ?? "",
    titleFi: post.titleFi ?? "",
    bodySv: post.bodySv,
    bodyEn: post.bodyEn ?? "",
    bodyFi: post.bodyFi ?? "",
    titleShine: post.titleShine,
    publishedAt: serverPublishedAt,
  }));
  React.useEffect(() => {
    setDraft((current) => ({ ...current, publishedAt: serverPublishedAt }));
  }, [serverPublishedAt]);
  const [saving, setSaving] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const status = postStatus(post, nowMs);
  const statusLabel =
    status === "published" ? "Published" : status === "scheduled" ? "Scheduled" : "Draft";
  const statusTone =
    status === "published" ? "success" : status === "scheduled" ? "warning" : "neutral";
  const categoryOptions =
    categories.length > 0
      ? categories
      : post.categoryId
        ? [{ id: post.categoryId, nameSv: post.categoryName ?? "Category" }]
        : [];

  function patchDraft(patch: Partial<NewsPostDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function savePost(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    let publishedAtIso: string | null | undefined;
    if (permissions.canPublishPost) {
      if (draft.publishedAt.trim()) {
        const converted = parseHelsinkiDateTime(draft.publishedAt);
        if (!converted) {
          setNotice({
            tone: "error",
            message: "Choose a valid publish date and time, or clear it to save as draft.",
          });
          return;
        }
        publishedAtIso = converted;
      } else {
        publishedAtIso = null;
      }
    }
    setSaving(true);
    try {
      const result = await updateNewsPostFn({
        data: {
          id: post.id,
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
            publishImmediately: permissions.canPublishPost
              ? publishedAtIso !== null
              : post.publishedAt !== null,
            ...(permissions.canPublishPost ? { publishedAt: publishedAtIso } : {}),
          },
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "duplicate_slug"
              ? "A news post with that slug already exists."
              : "Could not save the post.",
        });
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Post saved." });
    } catch {
      setNotice({
        tone: "error",
        message: "Could not save the post. Check that the slug is unique and review the fields.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished() {
    setPublishing(true);
    setNotice(null);
    try {
      const nextPublished = status === "draft";
      const result = await bulkSetNewsPublishedFn({
        data: { postIds: [post.id], published: nextPublished },
      });
      if (result.updated === 0) {
        setNotice({ tone: "error", message: "Could not update the publication status." });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: nextPublished ? "Post published." : "Post unpublished.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the publication status." });
    } finally {
      setPublishing(false);
    }
  }

  async function deletePost() {
    setNotice(null);
    try {
      const result = await deleteNewsPostFn({ data: { id: post.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not delete the post." });
        return;
      }
      await navigate({ to: "/admin/news" });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the post." });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Newspaper className="h-7 w-7" />}
        title={post.titleSv}
        literalTitle
        badge={
          <AdminStatusBadge tone={statusTone}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                status === "published"
                  ? "bg-emerald-500"
                  : status === "scheduled"
                    ? "bg-amber-500"
                    : "bg-stone-400"
              }`}
            />
            {statusLabel}
          </AdminStatusBadge>
        }
        description={`Public page: /news/${post.slug} · Updated ${formatAdminDateTime(post.updatedAt)}`}
        back={
          <Link
            to="/admin/news"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All news")}
          </Link>
        }
        actions={
          <>
            {status === "published" ? (
              <Link
                to="/news/$slug"
                params={{ slug: post.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
              </Link>
            ) : null}
            {permissions.canPublishPost ? (
              <Button
                type="button"
                variant="outline"
                disabled={publishing}
                onClick={() => void togglePublished()}
              >
                {publishing ? "Updating..." : status === "draft" ? "Publish" : "Unpublish"}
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

      {permissions.canChangePost ? (
        <form id="news-post-form" onSubmit={savePost}>
          <AdminSection
            icon={<Newspaper className="h-4 w-4" />}
            title="Post details"
            description="Write the post in Swedish, English, and Finnish. Use the language tabs to switch."
            footer={
              <>
                <p className="admin-help">
                  {permissions.canPublishPost
                    ? "Set a future publish date to schedule, clear it for a draft, or use Publish and Unpublish above."
                    : "Publication is controlled by staff with news publish permission."}
                </p>
                <div className="ml-auto flex gap-2">
                  <Link to="/admin/news" className="admin-secondary-button">
                    {adminCancelLabel()}
                  </Link>
                  <Button type="submit" disabled={saving}>
                    {saving ? "Saving..." : "Save post"}
                  </Button>
                </div>
              </>
            }
          >
            <NewsPostFields
              value={draft}
              onChange={patchDraft}
              categories={categoryOptions}
              canPublish={permissions.canPublishPost}
              idPrefix="news-post"
            />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Eye className="h-4 w-4" />}
          title="Post"
          description="You have view access to this post. Ask a staff member with news change permission to edit it."
        >
          <dl className="grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
              <dd className="text-sm text-stone-700">
                <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs">
                  /news/{post.slug}
                </code>
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Category")}</dt>
              <dd className="text-sm text-stone-700">{post.categoryName ?? "No category"}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Published")}</dt>
              <dd className="text-sm text-stone-700">
                {post.publishedAt ? formatAdminDateTime(post.publishedAt) : "Not published"}
              </dd>
            </div>
          </dl>
          <div className="mt-5 space-y-5 border-t border-[var(--border)] pt-4">
            <div>
              <p className="admin-label">Title (SV)</p>
              <p className="text-base font-semibold text-stone-900">{post.titleSv}</p>
              <RichHtmlContent html={post.bodySv} />
            </div>
            {post.titleEn || post.bodyEn ? (
              <div>
                <p className="admin-label">Title (EN)</p>
                <p className="text-base font-semibold text-stone-900">
                  {post.titleEn ?? "No English title"}
                </p>
                <RichHtmlContent html={post.bodyEn} />
              </div>
            ) : null}
            {post.titleFi || post.bodyFi ? (
              <div>
                <p className="admin-label">Title (FI)</p>
                <p className="text-base font-semibold text-stone-900">
                  {post.titleFi ?? "No Finnish title"}
                </p>
                <RichHtmlContent html={post.bodyFi} />
              </div>
            ) : null}
          </div>
        </AdminSection>
      )}

      {permissions.canDeletePost ? (
        <AdminDangerZone
          description="Deleting a post removes it from the public news pages and feeds."
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete post")}
              confirmLabel={translateAdminPhrase("Delete post")}
              prompt="Permanently delete this news post? This cannot be undone."
              onConfirm={deletePost}
            />
          }
        />
      ) : null}
    </div>
  );
}
