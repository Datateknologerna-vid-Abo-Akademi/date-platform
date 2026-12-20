import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Megaphone } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { toSafeLinkHref } from "@/components/home/PartnerCarousel";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { type AdBannerDraft, AdBannerFields } from "@/features/pages/AdBannerFields";
import { deleteAdBannerFn, getAdBannerAdminFn, saveAdBannerFn } from "@/features/pages/server-fns";

type BannerAdmin = NonNullable<Awaited<ReturnType<typeof getAdBannerAdminFn>>>;
type BannerDetailData = {
  banner: BannerAdmin;
  canManage: boolean;
};

export const Route = createFileRoute("/admin/ads/$bannerId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("ads.banner.view")) return null;
    const banner = await getAdBannerAdminFn({ data: { id: params.bannerId } });
    if (!banner) throw notFound();
    return {
      banner,
      canManage: permissions.has("ads.banner.change"),
    };
  },
  component: AdminSponsorPage,
  notFoundComponent: SponsorNotFound,
});

function SponsorNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Sponsor not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase(
          "This sponsor banner may have been deleted or the link is out of date.",
        )}
      </p>
      <Link to="/admin/ads" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All sponsors")}
      </Link>
    </div>
  );
}

function AdminSponsorPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Megaphone className="h-7 w-7" />}
          title="Sponsor"
          back={
            <Link
              to="/admin/ads"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All sponsors")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view sponsors.")}
        </AdminNotice>
      </div>
    );
  }
  return <SponsorDetailView data={data} />;
}

function SponsorDetailView({ data }: { data: BannerDetailData }) {
  const { banner, canManage } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<AdBannerDraft>(() => ({
    name: banner.name,
    targetUrl: banner.targetUrl,
    imageUrl: banner.imageUrl,
    sortOrder: String(banner.sortOrder),
    isActive: banner.isActive,
  }));
  const {
    notice,
    setNotice,
    error,
    setError,
    busy: saving,
    clearMessages,
    run,
  } = useAdminFormAction();

  function patchDraft(patch: Partial<AdBannerDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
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
            id: banner.id,
            name: draft.name,
            targetUrl: draft.targetUrl,
            imageUrl: draft.imageUrl,
            sortOrder,
            isActive: draft.isActive,
          },
        });
        if (!result.ok) {
          setError("The sponsor banner could not be found.");
          return false;
        }
        await router.invalidate();
        return true;
      },
      {
        successMessage: (saved) => (saved ? "Sponsor saved." : null),
        errorMessage: "Could not save the sponsor banner. Check the URLs and try again.",
      },
    );
  }

  async function deleteBanner() {
    await run(
      async () => {
        const result = await deleteAdBannerFn({ data: { id: banner.id } });
        if (!result.ok) {
          setError("The sponsor banner could not be found.");
          return;
        }
        await navigate({ to: "/admin/ads" });
      },
      {
        trackBusy: false,
        errorMessage: "Could not delete the sponsor banner.",
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Megaphone className="h-7 w-7" />}
        title={banner.name}
        badge={
          <AdminStatusBadge tone={banner.isActive ? "success" : "neutral"}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${banner.isActive ? "bg-emerald-500" : "bg-stone-400"}`}
            />
            {banner.isActive ? "Active" : "Hidden"}
          </AdminStatusBadge>
        }
        description={translateAdminPhrase("Target: {url} · sort order {sortOrder}")
          .replace("{url}", banner.targetUrl || translateAdminPhrase("None"))
          .replace("{sortOrder}", String(banner.sortOrder))}
        back={
          <Link
            to="/admin/ads"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All sponsors")}
          </Link>
        }
        actions={(() => {
          const safeTargetUrl = toSafeLinkHref(banner.targetUrl);
          return safeTargetUrl ? (
            <a
              href={safeTargetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="admin-secondary-button"
            >
              <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("Visit sponsor")}
            </a>
          ) : null;
        })()}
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
      {!canManage ? (
        <AdminNotice tone="info">
          {translateAdminPhrase(
            "You have view access only. Ask a staff member with sponsor change permission to edit this banner.",
          )}
        </AdminNotice>
      ) : null}

      {canManage ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Megaphone className="h-4 w-4" />}
            title="Sponsor banner"
            description="Name, target link, logo, ordering, and homepage visibility."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/ads" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving
                    ? translateAdminPhrase("Saving...")
                    : translateAdminPhrase("Save sponsor")}
                </Button>
              </div>
            }
          >
            <AdBannerFields value={draft} onChange={patchDraft} idPrefix="banner" />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Megaphone className="h-4 w-4" />}
          title="Sponsor banner"
          description="You have view access to this banner."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Sponsor name")}</dt>
              <dd className="text-sm text-stone-700">{banner.name}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Target URL")}</dt>
              <dd className="text-sm break-all text-stone-700">
                {banner.targetUrl || translateAdminPhrase("None")}
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Sort order")}</dt>
              <dd className="text-sm text-stone-700">{banner.sortOrder}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Status")}</dt>
              <dd className="text-sm text-stone-700">
                {translateAdminPhrase(banner.isActive ? "Active" : "Hidden")}
              </dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Logo image URL")}</dt>
              <dd className="text-sm break-all text-stone-700">
                {banner.imageUrl || translateAdminPhrase("None")}
              </dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {canManage ? (
        <AdminDangerZone
          description="Deleting a sponsor banner removes it from the homepage."
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete sponsor")}
              confirmLabel={translateAdminPhrase("Delete sponsor")}
              prompt="Permanently delete this sponsor banner?"
              onConfirm={deleteBanner}
            />
          }
        />
      ) : null}
    </div>
  );
}
