import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, FileText, LockKeyhole, Upload } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ExamArchiveFileList } from "@/features/exambank/components/ExamArchiveFileList";
import { getExamBankCopy } from "@/features/exambank/copy";
import { type ExamFileSearch, parseExamFileSearch } from "@/features/exambank/filter";
import { getExamArchiveFn, unlockExamBankFn } from "@/features/exambank/server-fns";
import { getActiveLocale } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/exams/$slug")({
  validateSearch: (search: Record<string, unknown>): ExamFileSearch => parseExamFileSearch(search),
  remountDeps: ({ params }) => params,
  loader: async ({ params }) => {
    const result = await getExamArchiveFn({ data: params.slug });
    if (result.access.allowed && !result.archive) {
      throw notFound();
    }
    return result;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.archive) {
      return buildLocalizedRouteHead(
        { sv: "Tentbank", en: "Exam bank", fi: "Tenttiarkisto" },
        matches,
      );
    }
    return {
      meta: buildOgMetaTags({
        title: loaderData.archive.title,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: ExamArchivePage,
});

function ExamArchivePage() {
  const result = Route.useLoaderData();
  const { slug } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const copy = getExamBankCopy(getActiveLocale());
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function unlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const response = await unlockExamBankFn({ data: { password } });
      if (!response.ok) {
        setError(response.code === "rate_limited" ? copy.rateLimited : copy.invalidPassword);
        return;
      }
      setPassword("");
      await router.invalidate();
    } catch {
      setError(copy.invalidPassword);
    } finally {
      setBusy(false);
    }
  }

  if (!result.access.allowed || !result.archive) {
    const reason = result.access.allowed ? "disabled" : result.access.reason;
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <LockKeyhole className="h-5 w-5" />
            {copy.title}
          </CardTitle>
          <CardDescription>
            {reason === "login_required"
              ? copy.loginRequiredArchive
              : reason === "eligibility_required"
                ? copy.eligibilityRequiredArchive
                : reason === "disabled"
                  ? copy.disabled
                  : copy.passwordRequiredArchive}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {reason === "login_required" ? (
            <Link
              to="/login"
              search={{ redirect: `/archive/exams/${slug}` }}
              className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {copy.signIn}
            </Link>
          ) : null}
          {reason === "password_required" ? (
            <form onSubmit={unlock} className="space-y-3">
              <Input
                type="password"
                autoComplete="current-password"
                required
                placeholder={copy.passwordPlaceholder}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {error ? (
                <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
                  {error}
                </p>
              ) : null}
              <Button type="submit" disabled={busy}>
                {busy ? "..." : copy.unlock}
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/archive/exams"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {copy.allArchives}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <FileText className="h-6 w-6" />
            {result.archive.title}
          </h1>
          <Link
            to="/archive/exams/upload/$slug"
            params={{ slug: result.archive.slug }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-2 text-sm font-medium hover:border-[var(--assoc-link)]"
          >
            <Upload className="h-4 w-4" />
            {copy.uploadExam}
          </Link>
        </div>
        {result.archive.courseCode ? (
          <p className="text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
            {result.archive.courseCode}
          </p>
        ) : null}
      </div>

      <ExamArchiveFileList
        files={result.files}
        query={search.q ?? ""}
        page={search.page ?? 1}
        onQueryChange={(nextQuery) => {
          const trimmed = nextQuery.trim();
          void navigate({
            replace: true,
            search: trimmed ? { q: trimmed } : {},
          });
        }}
        onPageChange={(nextPage) => {
          const trimmed = (search.q ?? "").trim();
          void navigate({
            search: {
              ...(trimmed ? { q: trimmed } : {}),
              ...(nextPage > 1 ? { page: nextPage } : {}),
            },
          });
        }}
        noFilesLabel={copy.noFiles}
        downloadLabel={copy.download}
        unavailableLabel={copy.unavailable}
      />
    </div>
  );
}
