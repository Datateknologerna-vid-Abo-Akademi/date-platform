import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Eye, Images } from "lucide-react";
import * as React from "react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { type GalleryAlbumDraft, GalleryAlbumFields } from "@/features/gallery/GalleryAlbumFields";
import { GalleryPhotosPanel } from "@/features/gallery/GalleryPhotosPanel";
import {
  deleteGalleryAlbumFn,
  getGalleryAlbumAdminFn,
  updateGalleryAlbumFn,
} from "@/features/gallery/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

type AlbumDetail = NonNullable<Awaited<ReturnType<typeof getGalleryAlbumAdminFn>>>;
type AlbumPermissions = {
  canChangeAlbum: boolean;
  canDeleteAlbum: boolean;
  canViewPhotos: boolean;
  canAddPhoto: boolean;
  canChangePhoto: boolean;
  canDeletePhoto: boolean;
  canChangeCover: boolean;
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = {
  sv: "Swedish",
  en: "English",
  fi: "Finnish",
};

export const Route = createFileRoute("/admin/gallery/$albumId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("gallery.album.view")) return null;
    const album = await getGalleryAlbumAdminFn({ data: { id: params.albumId } });
    if (!album) throw notFound();
    return {
      album,
      permissions: {
        canChangeAlbum: permissions.has("gallery.album.change"),
        canDeleteAlbum: permissions.has("gallery.album.delete"),
        canViewPhotos: permissions.has("gallery.photo.view"),
        canAddPhoto: permissions.has("gallery.photo.add"),
        canChangePhoto: permissions.has("gallery.photo.change"),
        canDeletePhoto: permissions.has("gallery.photo.delete"),
        canChangeCover:
          permissions.has("gallery.album.change") || permissions.has("gallery.photo.change"),
      } satisfies AlbumPermissions,
    };
  },
  component: AdminGalleryDetailPage,
  notFoundComponent: GalleryAlbumNotFound,
});

function GalleryAlbumNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Album not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This album may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/gallery" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All albums")}
      </Link>
    </div>
  );
}

function AdminGalleryDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Images className="h-7 w-7" />}
          title="Gallery album"
          back={
            <Link
              to="/admin/gallery"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All albums")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view gallery albums.</AdminNotice>
      </div>
    );
  }
  return <GalleryAlbumDetailView album={data.album} permissions={data.permissions} />;
}

function GalleryAlbumDetailView({
  album,
  permissions,
}: {
  album: AlbumDetail;
  permissions: AlbumPermissions;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const serverPublishedAt = album.publishedAt ? toAdminDateTimeInput(album.publishedAt) : "";
  const [draft, setDraft] = React.useState<GalleryAlbumDraft>(() => ({
    slug: album.slug,
    titleSv: album.titleSv,
    titleEn: album.titleEn ?? "",
    titleFi: album.titleFi ?? "",
    year: String(album.year),
    membersOnly: album.membersOnly,
    hideForGulis: album.hideForGulis,
    redirectUrl: album.redirectUrl ?? "",
    publishedAt: serverPublishedAt,
    coverPhotoKey: album.coverPhotoKey ?? null,
    coverPreviewUrl: album.coverUrl ?? null,
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [detailsError, setDetailsError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const published = album.publishedAt !== null;
  const visibilityLabel = album.membersOnly ? "Members only" : "Public";

  React.useEffect(() => {
    setDraft((current) => ({ ...current, publishedAt: serverPublishedAt }));
  }, [serverPublishedAt]);

  React.useEffect(() => {
    setDraft((current) => ({
      ...current,
      coverPhotoKey: album.coverPhotoKey ?? null,
      coverPreviewUrl: album.coverUrl ?? null,
    }));
  }, [album.coverPhotoKey, album.coverUrl]);

  function patchDraft(patch: Partial<GalleryAlbumDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function saveAlbum(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setDetailsError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError("Enter the Swedish album title before saving.");
      return;
    }
    const year = Number.parseInt(draft.year, 10);
    if (!Number.isInteger(year) || year < 1900 || year > 3000) {
      setDetailsError("Enter a year between 1900 and 3000.");
      return;
    }
    let publishedAtIso: string | null = null;
    if (draft.publishedAt.trim()) {
      const converted = helsinkiLocalToIso(draft.publishedAt);
      if (!converted) {
        setDetailsError("Enter a valid publish date and time.");
        return;
      }
      publishedAtIso = converted;
    }
    setSaving(true);
    try {
      const result = await updateGalleryAlbumFn({
        data: {
          id: album.id,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          year,
          coverPhotoKey: draft.coverPhotoKey,
          membersOnly: draft.membersOnly,
          hideForGulis: draft.hideForGulis,
          redirectUrl: draft.redirectUrl.trim() || null,
          publishedAt: publishedAtIso,
        },
      });
      if (!result.ok) {
        setDetailsError("Could not save the album.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Album saved." });
    } catch {
      setDetailsError("Could not save the album. Check the slug and other fields.");
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished() {
    setPublishing(true);
    setNotice(null);
    try {
      const result = await updateGalleryAlbumFn({
        data: { id: album.id, published: !published },
      });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not update the publication status." });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: published ? "Album unpublished." : "Album published.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the publication status." });
    } finally {
      setPublishing(false);
    }
  }

  async function deleteAlbum() {
    setNotice(null);
    try {
      const result = await deleteGalleryAlbumFn({ data: { id: album.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not delete the album." });
        return;
      }
      await navigate({ to: "/admin/gallery" });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the album." });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Images className="h-7 w-7" />}
        title={album.titleSv}
        literalTitle
        badge={
          <>
            <AdminStatusBadge tone={published ? "success" : "neutral"}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${published ? "bg-emerald-500" : "bg-stone-400"}`}
              />
              {published ? "Published" : "Draft"}
            </AdminStatusBadge>
            <AdminStatusBadge tone={album.membersOnly ? "info" : "neutral"}>
              {visibilityLabel}
            </AdminStatusBadge>
            {album.hideForGulis ? (
              <AdminStatusBadge tone="warning">
                {translateAdminPhrase("Freshmen hidden")}
              </AdminStatusBadge>
            ) : null}
          </>
        }
        description={`Public page: /gallery/${album.slug} · ${album.year} · ${album.photoCount} ${album.photoCount === 1 ? "photo" : "photos"}${album.redirectUrl ? " · Redirects externally" : ""}`}
        back={
          <Link
            to="/admin/gallery"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All albums")}
          </Link>
        }
        actions={
          <>
            {published ? (
              <Link
                to="/gallery/$slug"
                params={{ slug: album.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
              </Link>
            ) : null}
            {permissions.canChangeAlbum ? (
              <Button
                type="button"
                variant="outline"
                disabled={publishing}
                onClick={() => void togglePublished()}
              >
                {publishing ? "Updating..." : published ? "Unpublish" : "Publish"}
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

      {permissions.canChangeAlbum ? (
        <form onSubmit={saveAlbum}>
          <AdminSection
            icon={<Images className="h-4 w-4" />}
            title="Album details"
            description="Title, year, visibility, and destination of this album."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/gallery" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save album"}
                </Button>
              </div>
            }
          >
            <GalleryAlbumFields
              value={draft}
              onChange={patchDraft}
              activeLanguage={activeLanguage}
              onLanguageChange={(language) => {
                setActiveLanguage(language);
                if (language === "sv") setTitleError(null);
              }}
              slugFixed
              canUploadCover={permissions.canChangeCover}
              idPrefix="album"
              titleError={titleError}
            />
            {detailsError ? (
              <p role="alert" className="mt-4 text-sm font-medium text-red-700">
                {detailsError}
              </p>
            ) : null}
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Eye className="h-4 w-4" />}
          title="Album"
          description="You have view access to this album."
        >
          <div className="space-y-4">
            <div>
              <span className="admin-label">Album title</span>
              <LanguageTabs
                label="Album title language"
                languages={["sv", "en", "fi"]}
                active={activeLanguage}
                onChange={setActiveLanguage}
                filled={{
                  sv: Boolean(album.titleSv),
                  en: Boolean(album.titleEn),
                  fi: Boolean(album.titleFi),
                }}
              />
              <p className="mt-3 text-sm text-stone-700">
                <span className="font-semibold">{LANGUAGE_LABEL[activeLanguage]}: </span>
                {album[TITLE_BY_LANGUAGE[activeLanguage]] ?? "Not set"}
              </p>
            </div>
            <dl className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3">
              <div>
                <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
                <dd className="text-sm text-stone-700">/gallery/{album.slug}</dd>
              </div>
              <div>
                <dt className="admin-label">{translateAdminPhrase("Year")}</dt>
                <dd className="text-sm text-stone-700">{album.year}</dd>
              </div>
              <div>
                <dt className="admin-label">{translateAdminPhrase("Visibility")}</dt>
                <dd className="text-sm text-stone-700">
                  {visibilityLabel}
                  {album.hideForGulis ? ", freshmen hidden" : ""}
                </dd>
              </div>
            </dl>
          </div>
        </AdminSection>
      )}

      {permissions.canViewPhotos ? (
        <GalleryPhotosPanel
          albumId={album.id}
          albumSlug={album.slug}
          albumYear={album.year}
          photoCount={album.photoCount}
          canAddPhoto={permissions.canAddPhoto}
          canDeletePhoto={permissions.canDeletePhoto}
          canChangeCover={permissions.canChangeCover}
          onAlbumChanged={async () => {
            await router.invalidate();
          }}
          onNotice={setNotice}
        />
      ) : null}

      {permissions.canDeleteAlbum ? (
        <AdminDangerZone
          description="Deleting an album removes all its photos from the gallery and cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete album"
              confirmLabel="Delete album"
              prompt="Permanently delete this album and all its photos? This cannot be undone."
              onConfirm={deleteAlbum}
            />
          }
        />
      ) : null}
    </div>
  );
}
