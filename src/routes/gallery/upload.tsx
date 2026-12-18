import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Upload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  getGalleryUploadAccessFn,
  uploadPublicGalleryAlbumFn,
} from "@/features/gallery/server-fns";
import { prepareGalleryImageUpload, runWithConcurrency } from "@/lib/image-processing";
import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const UPLOAD_CONCURRENCY = 3;

export const Route = createFileRoute("/gallery/upload")({
  beforeLoad: async ({ location }) => {
    const access = await getGalleryUploadAccessFn().catch(() => null);
    if (!access?.authenticated) {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    if (!access.canUpload) {
      throw redirect({ to: "/gallery" });
    }
  },
  loader: () => ({ defaultYear: new Date().getFullYear() }),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Skapa bildalbum", en: "Create photo album", fi: "Luo kuva-albumi" },
      matches,
      { noIndex: true },
    ),
  component: GalleryUploadPage,
});

interface UploadedGalleryPhoto {
  storageKey: string;
  thumbnailKey: string | null;
  width: number | null;
  height: number | null;
}

async function uploadGalleryFile(year: number, file: File): Promise<UploadedGalleryPhoto> {
  const prepared = await prepareGalleryImageUpload(file);
  const photoUuid = crypto.randomUUID();
  const displayExtension = sanitizeUploadExtension(prepared.displayFile.name, "jpg");
  const displayRelativeKey = `gallery/${year}/${photoUuid}.${displayExtension}`;
  const displayContentType = prepared.displayFile.type || "image/jpeg";
  const finalizedDisplay = await uploadFileToStorage({
    scope: "gallery",
    relativeKey: displayRelativeKey,
    contentType: displayContentType,
    file: prepared.displayFile,
    errors: {
      presign: "Could not prepare the photo upload.",
      put: "Could not upload the photo.",
      finalize: "Could not confirm the photo upload.",
    },
  });

  let thumbnailKey: string | null = null;
  if (prepared.thumbnailFile) {
    try {
      const finalizedThumb = await uploadFileToStorage({
        scope: "gallery",
        relativeKey: `gallery/${year}/thumbs/${photoUuid}.jpg`,
        contentType: prepared.thumbnailFile.type || "image/jpeg",
        file: prepared.thumbnailFile,
        errors: {
          presign: "Could not prepare the thumbnail upload.",
          put: "Could not upload the thumbnail.",
          finalize: "Could not confirm the thumbnail upload.",
        },
      });
      thumbnailKey = finalizedThumb.storageKey;
    } catch {
      thumbnailKey = null;
    }
  }

  return {
    storageKey: finalizedDisplay.storageKey,
    thumbnailKey,
    width: prepared.width,
    height: prepared.height,
  };
}

function GalleryUploadPage() {
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const { defaultYear } = Route.useLoaderData();
  const [title, setTitle] = React.useState("");
  const [year, setYear] = React.useState(String(defaultYear));
  const [files, setFiles] = React.useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = React.useState<{
    done: number;
    total: number;
  } | null>(null);
  const [warning, setWarning] = React.useState<{
    skippedNames: string[];
    createdSlug: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setWarning(null);
    const parsedYear = Number.parseInt(year, 10);
    if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 3000) {
      setError(
        locale === "en"
          ? "Enter a year between 1900 and 3000."
          : locale === "fi"
            ? "Anna vuosi väliltä 1900-3000."
            : "Ange ett år mellan 1900 och 3000.",
      );
      return;
    }
    if (files.length === 0) {
      setError(
        locale === "en"
          ? "Choose at least one photo."
          : locale === "fi"
            ? "Valitse vähintään yksi kuva."
            : "Välj minst en bild.",
      );
      return;
    }
    setBusy(true);
    setUploadProgress({ done: 0, total: files.length });
    try {
      const results = await runWithConcurrency(files, UPLOAD_CONCURRENCY, async (file) => {
        try {
          return await uploadGalleryFile(parsedYear, file);
        } finally {
          setUploadProgress((current) =>
            current ? { done: current.done + 1, total: current.total } : null,
          );
        }
      });

      const uploadedPhotos: UploadedGalleryPhoto[] = [];
      const skippedNames: string[] = [];
      for (const item of results) {
        if (item.status === "fulfilled") {
          uploadedPhotos.push(item.value);
        } else {
          skippedNames.push(files[item.index]?.name ?? `#${item.index + 1}`);
        }
      }

      if (uploadedPhotos.length === 0) {
        setError(
          locale === "en"
            ? `Could not upload the selected photos (${skippedNames.join(", ")}).`
            : locale === "fi"
              ? `Valittujen kuvien lataaminen epäonnistui (${skippedNames.join(", ")}).`
              : `Kunde inte ladda upp de valda bilderna (${skippedNames.join(", ")}).`,
        );
        return;
      }

      const result = await uploadPublicGalleryAlbumFn({
        data: {
          title,
          year: parsedYear,
          photos: uploadedPhotos,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "unauthorized"
            ? locale === "en"
              ? "Sign in to create an album."
              : locale === "fi"
                ? "Kirjaudu sisään luodaksesi albumin."
                : "Logga in för att skapa ett album."
            : result.code === "forbidden"
              ? locale === "en"
                ? "You do not have permission to create gallery albums."
                : locale === "fi"
                  ? "Sinulla ei ole oikeutta luoda galleria-albumeja."
                  : "Du har inte behörighet att skapa bildalbum."
              : locale === "en"
                ? "Could not create the album."
                : locale === "fi"
                  ? "Albumin luominen epäonnistui."
                  : "Kunde inte skapa albumet.",
        );
        return;
      }

      if (skippedNames.length > 0) {
        setWarning({ skippedNames, createdSlug: result.slug });
        setFiles([]);
        return;
      }
      await navigate({ to: "/gallery/$slug", params: { slug: result.slug } });
    } catch {
      setError(
        locale === "en"
          ? "Could not upload the photos."
          : locale === "fi"
            ? "Kuvien lataaminen epäonnistui."
            : "Kunde inte ladda upp bilderna.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <Link
          to="/gallery"
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-link)] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {locale === "en" ? "Gallery" : locale === "fi" ? "Galleria" : "Galleri"}
        </Link>
        <CardTitle className="flex items-center gap-2 text-xl">
          <Upload className="h-5 w-5" />
          {locale === "en"
            ? "Create new album"
            : locale === "fi"
              ? "Luo uusi albumi"
              : "Skapa nytt album"}
        </CardTitle>
        <CardDescription>
          {locale === "en"
            ? "Name the album and upload its photos."
            : locale === "fi"
              ? "Nimeä albumi ja lataa sen kuvat."
              : "Namnge albumet och ladda upp dess bilder."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1.5">
              <label htmlFor="gallery-upload-title" className="text-sm font-medium">
                {locale === "en"
                  ? "Album name"
                  : locale === "fi"
                    ? "Albumin nimi"
                    : "Albumets namn"}
              </label>
              <Input
                id="gallery-upload-title"
                required
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="gallery-upload-year" className="text-sm font-medium">
                {locale === "en" ? "Year" : locale === "fi" ? "Vuosi" : "År"}
              </label>
              <Input
                id="gallery-upload-year"
                type="number"
                min={1900}
                max={3000}
                required
                value={year}
                onChange={(event) => setYear(event.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="gallery-upload-photos" className="text-sm font-medium">
              {locale === "en" ? "Photos" : locale === "fi" ? "Kuvat" : "Bilder"}
            </label>
            <input
              id="gallery-upload-photos"
              type="file"
              multiple
              required
              accept="image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif"
              className="block w-full text-sm"
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
          </div>
          {warning ? (
            <div
              role="status"
              className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
            >
              <p>
                {locale === "en"
                  ? `Album created, but ${warning.skippedNames.length} file(s) failed to upload and were skipped: ${warning.skippedNames.join(", ")}`
                  : locale === "fi"
                    ? `Albumi luotiin, mutta ${warning.skippedNames.length} tiedosto(a) epäonnistui ja ohitettiin: ${warning.skippedNames.join(", ")}`
                    : `Albumet skapades, men ${warning.skippedNames.length} fil(er) misslyckades och hoppades över: ${warning.skippedNames.join(", ")}`}
              </p>
              <Link
                to="/gallery/$slug"
                params={{ slug: warning.createdSlug }}
                className="inline-block font-semibold underline"
              >
                {locale === "en" ? "Open album" : locale === "fi" ? "Avaa albumi" : "Öppna albumet"}
              </Link>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={busy}>
            {busy
              ? uploadProgress
                ? `${uploadProgress.done} / ${uploadProgress.total}`
                : "..."
              : locale === "en"
                ? "Upload"
                : locale === "fi"
                  ? "Lataa"
                  : "Ladda upp"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
