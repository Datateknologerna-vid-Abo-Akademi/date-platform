import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Camera } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type InstagramEmbedDraft,
  InstagramEmbedFields,
} from "@/features/pages/InstagramEmbedFields";
import { saveInstagramEmbedFn } from "@/features/pages/server-fns";
import { normalizeInstagramEmbedUrl } from "@/features/pages/validation";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/admin/instagram/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("instagram.embed.view")) return { status: "forbidden" as const };
    return {
      status: "ok" as const,
      canChange: permissions.has("instagram.embed.change"),
    };
  },
  component: AdminInstagramNewPage,
});

function AdminInstagramNewPage() {
  const data = Route.useLoaderData();
  const { association } = rootRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<InstagramEmbedDraft>({
    embedUrl: "",
    imageUrl: "",
    caption: "",
  });
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<InstagramEmbedDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const normalizedUrl = normalizeInstagramEmbedUrl(draft.embedUrl);
    if (!normalizedUrl) {
      setError("Enter a valid Instagram post, reel, or TV URL (or shortcode).");
      return;
    }
    setBusy(true);
    try {
      const res = await saveInstagramEmbedFn({ data: { ...draft, embedUrl: normalizedUrl } });
      if (!res.ok) {
        setError(
          res.code === "duplicate_url"
            ? "That Instagram URL is already saved."
            : "Instagram entry not found.",
        );
        return;
      }
      await navigate({ to: "/admin/instagram/$embedId", params: { embedId: res.id } });
    } catch {
      setError("Could not save the Instagram link.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/instagram"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All embeds")}
    </Link>
  );

  const header = (
    <AdminPageHeader
      eyebrow="Content"
      icon={<Camera className="h-7 w-7" />}
      title="New Instagram embed"
      description="Add a public Instagram post URL to feature it on the homepage."
      back={back}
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

  if (!association.features.instagram) {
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

  if (!data.canChange) {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">You do not have permission to add Instagram embeds.</AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      <form onSubmit={create}>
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
                {busy ? "Saving..." : "Add embed"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <InstagramEmbedFields value={draft} onChange={patchDraft} idPrefix="new-instagram" />
        </AdminSection>
      </form>
    </div>
  );
}
