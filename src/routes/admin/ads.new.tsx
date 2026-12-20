import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Megaphone } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type AdBannerDraft,
  AdBannerFields,
  EMPTY_AD_BANNER_DRAFT,
} from "@/features/pages/AdBannerFields";
import { saveAdBannerFn } from "@/features/pages/server-fns";

export const Route = createFileRoute("/admin/ads/new")({
  loader: ({ context }) => {
    const permissions = context.adminAccess.permissions;
    if (!permissions.includes("ads.banner.view")) return null;
    return { canManage: permissions.includes("ads.banner.change") };
  },
  component: AdminSponsorNewPage,
});

function AdminSponsorNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<AdBannerDraft>(EMPTY_AD_BANNER_DRAFT);
  const { error, setError, busy, clearMessages, run } = useAdminFormAction();

  function patchDraft(patch: Partial<AdBannerDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearMessages();
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) {
      setError("Sort order must be a whole number between 0 and 10000.");
      return;
    }
    await run(
      async () => {
        const result = await saveAdBannerFn({
          data: {
            name: draft.name,
            targetUrl: draft.targetUrl,
            imageUrl: draft.imageUrl,
            sortOrder,
            isActive: draft.isActive,
          },
        });
        if (!result.ok) {
          setError("Could not save the sponsor banner.");
          return;
        }
        await navigate({ to: "/admin/ads/$bannerId", params: { bannerId: result.id } });
      },
      { errorMessage: "Could not save the sponsor banner. Check the URLs and try again." },
    );
  }

  const back = (
    <Link
      to="/admin/ads"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All sponsors")}
    </Link>
  );

  if (!data?.canManage) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Megaphone className="h-7 w-7" />}
          title="New sponsor"
          back={back}
        />
        <AdminNotice tone="error">
          {data
            ? "You do not have permission to create sponsor banners."
            : "You do not have permission to view sponsors."}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Megaphone className="h-7 w-7" />}
        title="New sponsor"
        description="Add a partner logo and link for the homepage."
        back={back}
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<Megaphone className="h-4 w-4" />}
          title="Sponsor banner"
          description="Name, target link, logo, ordering, and homepage visibility."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/ads" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Saving...") : translateAdminPhrase("Add sponsor")}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <AdBannerFields value={draft} onChange={patchDraft} idPrefix="new-banner" />
        </AdminSection>
      </form>
    </div>
  );
}
