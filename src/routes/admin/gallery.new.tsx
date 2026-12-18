import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Images } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  emptyGalleryAlbumDraft,
  type GalleryAlbumDraft,
  GalleryAlbumFields,
} from "@/features/gallery/GalleryAlbumFields";
import { createGalleryAlbumFn } from "@/features/gallery/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

export const Route = createFileRoute("/admin/gallery/new")({
  loader: async ({ context }) => ({
    canAddAlbum: context.adminAccess.permissions.includes("gallery.album.add"),
    defaultYear: new Date().getFullYear(),
  }),
  component: AdminGalleryNewPage,
});

function AdminGalleryNewPage() {
  const { canAddAlbum, defaultYear } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<GalleryAlbumDraft>(() =>
    emptyGalleryAlbumDraft(defaultYear),
  );
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [publishImmediately, setPublishImmediately] = React.useState(false);
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<GalleryAlbumDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError("Enter the Swedish album title before creating the album.");
      return;
    }
    const year = Number.parseInt(draft.year, 10);
    if (!Number.isInteger(year) || year < 1900 || year > 3000) {
      setError("Enter a year between 1900 and 3000.");
      return;
    }
    let publishedAtIso: string | undefined;
    if (draft.publishedAt.trim()) {
      const converted = helsinkiLocalToIso(draft.publishedAt);
      if (!converted) {
        setError("Enter a valid publish date and time.");
        return;
      }
      publishedAtIso = converted;
    }
    setBusy(true);
    try {
      const result = await createGalleryAlbumFn({
        data: {
          slug: draft.slug,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          year,
          coverPhotoKey: draft.coverPhotoKey,
          membersOnly: draft.membersOnly,
          hideForGulis: draft.hideForGulis,
          redirectUrl: draft.redirectUrl.trim() || null,
          publishImmediately,
          ...(publishedAtIso !== undefined ? { publishedAt: publishedAtIso } : {}),
        },
      });
      if (!result.ok) {
        setError("An album with this slug already exists. Choose another slug.");
        return;
      }
      await navigate({ to: "/admin/gallery/$albumId", params: { albumId: result.id } });
    } catch {
      setError("Could not create the album. Check that the slug is unique and review the fields.");
    } finally {
      setBusy(false);
    }
  }

  if (!canAddAlbum) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Images className="h-7 w-7" />}
          title="New album"
          back={
            <Link
              to="/admin/gallery"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All albums")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to create gallery albums.</AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Images className="h-7 w-7" />}
        title="New album"
        description="Create the album first, then add photos on the album page."
        back={
          <Link
            to="/admin/gallery"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All albums")}
          </Link>
        }
      />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={submit}>
        <AdminSection
          icon={<Images className="h-4 w-4" />}
          title="Album details"
          description="Choose a name, year, visibility, and where the album should lead."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/gallery" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create album"}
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
            canUploadCover={canAddAlbum}
            idPrefix="new-album"
            titleError={titleError}
          />
          {!draft.publishedAt.trim() ? (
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
                Leave unchecked to add photos before the album appears on the public gallery, or set
                a publish date above.
              </p>
            </div>
          ) : null}
        </AdminSection>
      </form>
    </div>
  );
}
