import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FilePlus2 } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getExamBankCopy } from "@/features/exambank/copy";
import { createPublicExamArchiveFn, getExamBankAccessFn } from "@/features/exambank/server-fns";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/exams/archive-upload")({
  loader: () => getExamBankAccessFn(),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Skapa tentarkiv", en: "Create exam archive", fi: "Luo tenttiarkisto" },
      matches,
      { noIndex: true },
    ),
  component: ExamArchiveUploadPage,
});

function ExamArchiveUploadPage() {
  const result = Route.useLoaderData();
  const navigate = useNavigate();
  const copy = getExamBankCopy(getActiveLocale());
  const [title, setTitle] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await createPublicExamArchiveFn({ data: { title } });
      if (!response.ok) {
        setError(
          response.code === "slug_conflict" ? copy.archiveSlugConflict : copy.archiveAccessDenied,
        );
        return;
      }
      await navigate({ to: "/archive/exams" });
    } catch {
      setError(copy.archiveCreateError);
    } finally {
      setBusy(false);
    }
  }

  if (!result.access.allowed) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="text-lg">{copy.accessTitle}</CardTitle>
          <CardDescription>
            {result.access.reason === "login_required"
              ? copy.loginRequiredAdd
              : result.access.reason === "eligibility_required"
                ? copy.eligibilityRequiredAdd
                : result.access.reason === "password_required"
                  ? copy.passwordRequiredAdd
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
          to="/archive/exams"
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {copy.title}
        </Link>
        <CardTitle className="flex items-center gap-2 text-xl">
          <FilePlus2 className="h-5 w-5" />
          {copy.addArchiveTitle}
        </CardTitle>
        <CardDescription>{copy.addArchiveHint}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="exam-archive-title" className="text-sm font-medium">
              {copy.archiveTitleLabel}
            </label>
            <Input
              id="exam-archive-title"
              required
              maxLength={250}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          {error ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {error}
            </p>
          ) : null}
          <Button type="submit" disabled={busy}>
            {busy ? "..." : copy.createArchive}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
