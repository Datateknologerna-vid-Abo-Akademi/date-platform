import { createFileRoute, getRouteApi, notFound, useRouter } from "@tanstack/react-router";
import { StickyNote } from "lucide-react";
import * as React from "react";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createKlotterPostFn, listKlotterPostsFn } from "@/features/klotterplanket/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

function klotterRateLimitedMessage(locale: string): string {
  if (locale === "en") return "Too many posts in a short time. Please wait a moment and try again.";
  if (locale === "fi")
    return "Liian monta viestiä lyhyessä ajassa. Odota hetki ja yritä uudelleen.";
  return "För många inlägg på kort tid. Vänta en stund och försök igen.";
}

function formatHelsinkiTimestamp(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = helsinkiParts(date);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(parts.day)}.${pad(parts.month)}.${parts.year} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/klotterplanket")({
  loader: async () => {
    const data = await listKlotterPostsFn();
    if (!data.enabled) {
      throw notFound();
    }
    return data.posts;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Klotterplanket", en: "Klotterplanket", fi: "Klotterplanket" },
      matches,
    ),
  component: KlotterplanketPage,
});

function KlotterplanketPage() {
  const posts = Route.useLoaderData();
  const { turnstileSiteKey } = rootRouteApi.useLoaderData();
  const locale = getActiveLocale();
  const router = useRouter();
  const [pseudonym, setPseudonym] = React.useState("");
  const [content, setContent] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [busy, setBusy] = React.useState(false);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await createKlotterPostFn({
        data: { pseudonym, content, turnstileToken: turnstileToken || undefined },
      });
      if (!result.ok) {
        setError(
          result.code === "rate_limited"
            ? klotterRateLimitedMessage(locale)
            : result.code === "captcha_failed"
              ? m.klotter_captcha_failed()
              : result.code === "validation_failed"
                ? m.klotter_validation_error()
                : m.klotter_error(),
        );
        return;
      }
      setPseudonym("");
      setContent("");
      setSuccess(m.klotter_success());
      await router.invalidate();
    } catch {
      setError(m.klotter_error());
    } finally {
      setBusy(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
        <StickyNote className="h-6 w-6" />
        Klotterplanket
      </h1>
      <p className="text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
        {m.klotter_intro()}
      </p>

      <Card>
        <CardContent className="pt-5">
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor="klotter-pseudonym" className="text-sm font-medium">
                {m.klotter_pseudonym_label()}
              </label>
              <Input
                id="klotter-pseudonym"
                placeholder={m.klotter_pseudonym_placeholder()}
                maxLength={50}
                required
                value={pseudonym}
                onChange={(e) => setPseudonym(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="klotter-content" className="text-sm font-medium">
                {m.klotter_content_label()}
              </label>
              <textarea
                id="klotter-content"
                placeholder={m.klotter_content_placeholder()}
                maxLength={1000}
                rows={3}
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
              />
            </div>
            <TurnstileWidget
              siteKey={turnstileSiteKey}
              onToken={setTurnstileToken}
              resetKey={captchaReset}
            />
            {success ? (
              <p role="status" className="text-sm font-medium text-[var(--success)]">
                {success}
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-[var(--destructive)]">
                {error}
              </p>
            ) : null}
            <Button type="submit" disabled={busy}>
              {busy ? "..." : m.klotter_submit()}
            </Button>
          </form>
        </CardContent>
      </Card>

      <h2 className="text-xl font-semibold">{m.klotter_posts_heading()}</h2>
      <div className="space-y-3">
        {posts.length === 0 ? (
          <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-10 text-center text-sm text-[var(--muted-foreground)]">
            {m.klotter_empty()}
          </p>
        ) : (
          posts.map((post) => (
            <Card key={post.id}>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="min-w-0 break-words text-sm">{post.pseudonym}</CardTitle>
                  <CardDescription className="shrink-0">
                    {formatHelsinkiTimestamp(post.createdAt)}
                  </CardDescription>
                </div>
              </CardHeader>
              <CardContent className="break-words whitespace-pre-wrap text-sm">
                {post.content}
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
