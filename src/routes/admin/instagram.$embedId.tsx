import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Camera } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type InstagramEmbedDraft,
  InstagramEmbedFields,
} from "@/features/pages/InstagramEmbedFields";
import {
  deleteInstagramEmbedFn,
  getInstagramEmbedAdminFn,
  saveInstagramEmbedFn,
} from "@/features/pages/server-fns";
import { normalizeInstagramEmbedUrl } from "@/features/pages/validation";

type InstagramEmbedAdmin = NonNullable<
  Extract<Awaited<ReturnType<typeof getInstagramEmbedAdminFn>>, { enabled: true }>["embed"]
>;

export const Route = createFileRoute("/admin/instagram/$embedId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("instagram.embed.view")) return { status: "forbidden" as const };
    const result = await getInstagramEmbedAdminFn({ data: { id: params.embedId } });
    if (!result.enabled) return { status: "disabled" as const };
    if (!result.embed) throw notFound();
    return {
      status: "ok" as const,
      embed: result.embed,
      canChange: permissions.has("instagram.embed.change"),
    };
  },
  component: AdminInstagramEmbedPage,
  notFoundComponent: InstagramEmbedNotFound,
});

function InstagramEmbedNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Instagram embed not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This embed may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/instagram" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All embeds")}
      </Link>
    </div>
  );
}

function AdminInstagramEmbedPage() {
  const data = Route.useLoaderData();
  const header = (
    <AdminPageHeader
      eyebrow="Content"
      icon={<Camera className="h-7 w-7" />}
      title={data.status === "ok" ? data.embed.caption || "Instagram embed" : "Instagram embed"}
      description="Edit the public Instagram post URL or caption for the homepage."
      back={
        <Link
          to="/admin/instagram"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All embeds")}
        </Link>
      }
    />
  );

  if (data.status === "forbidden") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">You do not have permission to view Instagram embeds.</AdminNotice>
      </div>
    );
  }
  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="info">
          Instagram is not enabled for this association. The admin screen becomes available when the
          association enables the Instagram feature.
        </AdminNotice>
      </div>
    );
  }
  return <InstagramEmbedDetailView embed={data.embed} canChange={data.canChange} />;
}

function InstagramEmbedDetailView({
  embed,
  canChange,
}: {
  embed: InstagramEmbedAdmin;
  canChange: boolean;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<InstagramEmbedDraft>({
    embedUrl: embed.embedUrl,
    imageUrl: embed.imageUrl,
    caption: embed.caption,
  });
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<InstagramEmbedDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const normalizedUrl = normalizeInstagramEmbedUrl(draft.embedUrl);
    if (!normalizedUrl) {
      setError("Enter a valid Instagram post, reel, or TV URL (or shortcode).");
      return;
    }
    setBusy(true);
    try {
      const res = await saveInstagramEmbedFn({
        data: {
          id: embed.id,
          embedUrl: normalizedUrl,
          imageUrl: draft.imageUrl,
          caption: draft.caption,
        },
      });
      if (!res.ok) {
        setError(
          res.code === "duplicate_url"
            ? "That Instagram URL is already saved."
            : "Instagram entry not found.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Instagram embed saved." });
    } catch {
      setError("Could not save the Instagram link.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      await deleteInstagramEmbedFn({ data: { id: embed.id } });
      await navigate({ to: "/admin/instagram" });
    } catch {
      setError("Could not delete the Instagram link.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Camera className="h-7 w-7" />}
        title={embed.caption || "Instagram embed"}
        description={embed.embedUrl}
        back={
          <Link
            to="/admin/instagram"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All embeds")}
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
          You have view access only. Ask a staff member with Instagram embed change permission to
          edit this embed.
        </AdminNotice>
      ) : null}

      {canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Camera className="h-4 w-4" />}
            title="Instagram embed"
            description="Public post URL and an optional caption."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/instagram" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save embed"}
                </Button>
              </div>
            }
          >
            <InstagramEmbedFields
              value={draft}
              onChange={patchDraft}
              previewImageUrl={embed.resolvedImageUrl}
            />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Camera className="h-4 w-4" />}
          title="Instagram embed"
          description="You have view access to this embed."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">Instagram URL</dt>
              <dd className="text-sm break-all text-stone-700">{embed.embedUrl}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Caption")}</dt>
              <dd className="text-sm text-stone-700">{embed.caption || "No caption"}</dd>
            </div>
            {embed.resolvedImageUrl ? (
              <div className="sm:col-span-2">
                <dt className="admin-label">Photo</dt>
                <dd className="mt-1">
                  <img
                    src={embed.resolvedImageUrl}
                    alt={embed.caption || "Instagram post"}
                    className="max-h-40 rounded-md object-contain"
                  />
                </dd>
              </div>
            ) : null}
          </dl>
        </AdminSection>
      )}

      {canChange ? (
        <AdminDangerZone
          description="Deleting an Instagram embed removes it from the homepage."
          action={
            <AdminDeleteAction
              label="Delete embed"
              confirmLabel="Delete embed"
              prompt="Permanently delete this Instagram embed?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
