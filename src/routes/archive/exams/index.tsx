import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { ChevronRight, FileText, LockKeyhole, LogIn, Plus } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getExamBankCopy } from "@/features/exambank/copy";
import { getExamBankOverviewFn, unlockExamBankFn } from "@/features/exambank/server-fns";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/exams/")({
  loader: () => getExamBankOverviewFn(),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Tentbank", en: "Exam bank", fi: "Tenttiarkisto" }, matches),
  component: ExamBankPage,
});

function ExamBankPage() {
  const result = Route.useLoaderData();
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

  if (!result.access.allowed) {
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <LockKeyhole className="h-5 w-5" />
            {copy.accessTitle}
          </CardTitle>
          <CardDescription>
            {result.access.reason === "login_required"
              ? copy.loginRequired
              : result.access.reason === "eligibility_required"
                ? copy.eligibilityRequired
                : result.access.reason === "password_required"
                  ? copy.passwordRequired
                  : copy.disabled}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {result.access.reason === "login_required" ? (
            <Link
              to="/login"
              search={{ redirect: "/archive/exams" }}
              className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              <LogIn className="h-4 w-4" />
              {copy.signIn}
            </Link>
          ) : null}
          {result.access.reason === "password_required" ? (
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
    <div className="space-y-6">
      <div className="border-b-2 border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <FileText className="h-6 w-6" />
            {copy.title}
          </h1>
          <Link
            to="/archive/exams/archive-upload"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] px-3 py-2 text-sm font-medium hover:border-[var(--assoc-link)]"
          >
            <Plus className="h-4 w-4" />
            {copy.addArchive}
          </Link>
        </div>
      </div>

      {result.archives.length === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-14 text-center text-sm text-[var(--muted-foreground)]">
          {copy.noArchives}
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {result.archives.map((archive) => (
            <Link
              key={archive.id}
              to="/archive/exams/$slug"
              params={{ slug: archive.slug }}
              className="group"
            >
              <Card className="h-full transition-colors hover:border-[var(--assoc-link)]">
                <CardHeader className="flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle className="text-base">{archive.title}</CardTitle>
                    <CardDescription>{archive.courseCode ?? copy.courseArchive}</CardDescription>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted-foreground)] transition-transform group-hover:translate-x-1" />
                </CardHeader>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
