import { createFileRoute, Link, notFound, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Upload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getExamBankCopy } from "@/features/exambank/copy";
import { addPublicExamFileFn, getExamArchiveUploadContextFn } from "@/features/exambank/server-fns";
import { sanitizeUploadExtension, uploadFileToStorage } from "@/lib/uploads";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/exams/upload/$slug")({
  remountDeps: ({ params }) => params,
  loader: async ({ params }) => {
    const result = await getExamArchiveUploadContextFn({ data: params.slug });
    if (result.access.allowed && !result.archive) {
      throw notFound();
    }
    return result;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Ladda upp tent", en: "Upload exam", fi: "Lataa tentti" },
      matches,
      { noIndex: true },
    ),
  component: ExamUploadPage,
});

async function uploadExamFile(
  archiveSlug: string,
  title: string,
  file: File,
  copy: ReturnType<typeof getExamBankCopy>,
) {
  const extension = sanitizeUploadExtension(file.name, "pdf");
  const relativeKey = `exambank/${archiveSlug}/${crypto.randomUUID()}.${extension}`;
  const contentType = file.type || "application/pdf";
  const finalized = await uploadFileToStorage({
    scope: "exambank",
    relativeKey,
    contentType,
    file,
    errors: {
      presign: copy.uploadError,
      put: copy.uploadError,
      finalize: copy.uploadError,
    },
  });
  const saved = await addPublicExamFileFn({
    data: { archiveSlug, title, storageKey: finalized.storageKey },
  });
  if (!saved.ok) {
    throw new Error(saved.code === "not_found" ? copy.archiveNotFound : copy.uploadAccessDenied);
  }
}

function ExamUploadPage() {
  const result = Route.useLoaderData();
  const { slug } = Route.useParams();
  const navigate = useNavigate();
  const copy = getExamBankCopy(getActiveLocale());
  const [title, setTitle] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="file"]');
    const files = input?.files ? Array.from(input.files) : [];
    if (files.length === 0) {
      setError(copy.chooseFile);
      return;
    }
    setBusy(true);
    try {
      for (const file of files) {
        await uploadExamFile(slug, title, file, copy);
      }
      await navigate({ to: "/archive/exams/$slug", params: { slug } });
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.uploadError);
    } finally {
      setBusy(false);
    }
  }

  if (!result.access.allowed || !result.archive) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="text-lg">{copy.title}</CardTitle>
          <CardDescription>
            {result.access.allowed
              ? copy.archiveMissing
              : result.access.reason === "login_required"
                ? copy.loginRequiredUpload
                : result.access.reason === "eligibility_required"
                  ? copy.eligibilityRequiredUpload
                  : result.access.reason === "password_required"
                    ? copy.passwordRequiredUpload
                    : copy.disabled}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Link
            to="/archive/exams"
            className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            {copy.openExamBank}
          </Link>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <Link
          to="/archive/exams/$slug"
          params={{ slug }}
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {result.archive.title}
        </Link>
        <CardTitle className="flex items-center gap-2 text-xl">
          <Upload className="h-5 w-5" />
          {copy.uploadTitle}
        </CardTitle>
        <CardDescription>{copy.uploadHint}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="exam-file-title" className="text-sm font-medium">
              {copy.examTitleLabel}
            </label>
            <Input
              id="exam-file-title"
              required
              maxLength={250}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="exam-files" className="text-sm font-medium">
              {copy.examFilesLabel}
            </label>
            <input
              id="exam-files"
              type="file"
              multiple
              required
              accept=".pdf,.doc,.docx,.docm,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.odt,.ods,.odp,.zip,.7z,.rar,.gz,.tar,.jpg,.jpeg,.png,.webp"
              className="block w-full text-sm"
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={busy}>
            {busy ? copy.uploading : copy.upload}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
