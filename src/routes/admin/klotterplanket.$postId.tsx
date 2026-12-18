import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, StickyNote } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  deleteKlotterPostFn,
  getKlotterPostAdminFn,
  updateKlotterPostFn,
} from "@/features/klotterplanket/server-fns";

type KlotterPostAdmin = NonNullable<
  Extract<Awaited<ReturnType<typeof getKlotterPostAdminFn>>, { enabled: true }>["post"]
>;

export const Route = createFileRoute("/admin/klotterplanket/$postId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("klotterplanket.post.view")) return { status: "forbidden" as const };
    const result = await getKlotterPostAdminFn({ data: { id: params.postId } });
    if (!result.enabled) return { status: "disabled" as const };
    if (!result.post) throw notFound();
    return {
      status: "ok" as const,
      post: result.post,
      canChange: permissions.has("klotterplanket.post.change"),
      canDelete: permissions.has("klotterplanket.post.delete"),
    };
  },
  component: AdminKlotterPostPage,
  notFoundComponent: KlotterPostNotFound,
});

function KlotterPostNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Post not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This post may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/klotterplanket" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All posts")}
      </Link>
    </div>
  );
}

function AdminKlotterPostPage() {
  const data = Route.useLoaderData();
  const header = (
    <AdminPageHeader
      eyebrow="Community"
      icon={<StickyNote className="h-7 w-7" />}
      title={data.status === "ok" ? data.post.pseudonym : "Klotterplanket post"}
      description="Edit the pseudonym or text of this post, or remove it from the board."
      back={
        <Link
          to="/admin/klotterplanket"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All posts")}
        </Link>
      }
    />
  );

  if (data.status === "forbidden") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">
          You do not have permission to view Klotterplanket posts.
        </AdminNotice>
      </div>
    );
  }
  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="info">
          Klotterplanket is not enabled for this association. The admin screen becomes available
          when the association enables the Klotterplanket feature.
        </AdminNotice>
      </div>
    );
  }
  return (
    <KlotterPostDetailView post={data.post} canChange={data.canChange} canDelete={data.canDelete} />
  );
}

function KlotterPostDetailView({
  post,
  canChange,
  canDelete,
}: {
  post: KlotterPostAdmin;
  canChange: boolean;
  canDelete: boolean;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [pseudonym, setPseudonym] = React.useState(post.pseudonym);
  const [content, setContent] = React.useState(post.content);
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await updateKlotterPostFn({
        data: { id: post.id, pseudonym, content },
      });
      if (!result.ok) {
        setError("Post not found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Post saved." });
    } catch {
      setError("Could not update the post.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await deleteKlotterPostFn({ data: { id: post.id } });
      if (!result.ok) {
        setError("Post not found.");
        return;
      }
      await navigate({ to: "/admin/klotterplanket" });
    } catch {
      setError("Could not delete the post.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<StickyNote className="h-7 w-7" />}
        title={post.pseudonym}
        description={`Posted ${formatAdminDateTime(post.createdAt)}`}
        back={
          <Link
            to="/admin/klotterplanket"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All posts")}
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
          You have view access only. Ask a staff member with Klotterplanket change permission to
          edit this post.
        </AdminNotice>
      ) : null}

      {canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<StickyNote className="h-4 w-4" />}
            title="Post"
            description="Pseudonym and text shown on the public board."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/klotterplanket" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save post"}
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              <label className="admin-label" htmlFor="klotter-pseudonym">
                Pseudonym
                <Input
                  id="klotter-pseudonym"
                  required
                  maxLength={50}
                  value={pseudonym}
                  onChange={(event) => setPseudonym(event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="klotter-content">
                {translateAdminPhrase("Content")}
                <textarea
                  id="klotter-content"
                  required
                  maxLength={1000}
                  rows={5}
                  className="admin-input"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                />
                <span className="admin-help">Up to 1000 characters.</span>
              </label>
            </div>
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<StickyNote className="h-4 w-4" />}
          title="Post"
          description="You have view access to this post."
        >
          <dl className="space-y-4">
            <div>
              <dt className="admin-label">Pseudonym</dt>
              <dd className="text-sm text-stone-700">{post.pseudonym}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Content")}</dt>
              <dd className="text-sm whitespace-pre-wrap text-stone-700">{post.content}</dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {canDelete ? (
        <AdminDangerZone
          description="Deleting a post removes it from the public Klotterplanket board."
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete post")}
              confirmLabel={translateAdminPhrase("Delete post")}
              prompt="Permanently delete this post?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
