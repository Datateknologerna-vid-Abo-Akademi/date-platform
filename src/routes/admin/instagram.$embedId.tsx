import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { Camera } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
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
  notFoundComponent: createAdminNotFound({
    title: "Instagram embed not found",
    description: "This embed may have been deleted or the link is out of date.",
    backTo: "/admin/instagram",
    backLabel: "All embeds",
  }),
});

function AdminInstagramEmbedPage() {
  const data = Route.useLoaderData();
  const header = (
    <AdminPageHeader
      eyebrow="Content"
      icon={<Camera className="h-7 w-7" />}
      title={data.status === "ok" ? data.embed.caption || "Instagram embed" : "Instagram embed"}
      description="Edit the public Instagram post URL or caption for the homepage."
      back={<AdminBackLink to="/admin/instagram" label="All embeds" />}
    />
  );

  if (data.status === "forbidden") {
    return (
      <AdminAccessDenied
        header={header}
        message="You do not have permission to view Instagram embeds."
      />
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
  const { notice, setNotice, error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });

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
    await run(
      async () => {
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
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? "Instagram embed saved." : null),
        errorMessage: "Could not save the Instagram link.",
      },
    );
  }

  async function remove() {
    await run(
      async () => {
        await deleteInstagramEmbedFn({ data: { id: embed.id } });
        await navigate({ to: "/admin/instagram" });
      },
      { errorMessage: "Could not delete the Instagram link." },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Camera className="h-7 w-7" />}
        title={embed.caption || "Instagram embed"}
        description={embed.embedUrl}
        back={<AdminBackLink to="/admin/instagram" label="All embeds" />}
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
