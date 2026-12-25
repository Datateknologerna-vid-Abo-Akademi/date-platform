import type { SupportedLocale } from "@associations/schema";
import { Link, useRouter } from "@tanstack/react-router";
import { BookOpen, ExternalLink, Lock } from "lucide-react";
import { useState } from "react";
import { publicationPreview } from "@/features/publications/display";
import { PdfThumbnail } from "@/features/publications/PdfThumbnail";
import {
  type getPublicationCollectionFn,
  unlockPublicationCollectionFn,
} from "@/features/publications/server-fns";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";

export type PublicationCollectionDetail = Awaited<
  ReturnType<typeof getPublicationCollectionFn>
>["detail"];
export type PublicationCollectionInfo = NonNullable<PublicationCollectionDetail["collection"]>;
export type PublicationItem = PublicationCollectionDetail["items"][number];
export type PublicationPasswordTitle = PublicationCollectionDetail["passwordTitle"];

export function PublicationLoginGate({
  slug,
  requestedIssue,
}: {
  slug: string;
  requestedIssue?: string;
}) {
  return (
    <div className="mx-auto max-w-md px-4 py-20 text-center">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-8 text-[var(--card-foreground)] shadow-sm">
        <Lock className="mx-auto h-10 w-10 text-[var(--muted-foreground)]" />
        <h1 className="mt-4 text-2xl font-bold">{m.pdf_login()}</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">{m.pdf_login_help()}</p>
        <Link
          to="/login"
          search={{
            redirect: `/publications/${slug}${requestedIssue ? `?issue=${encodeURIComponent(requestedIssue)}` : ""}`,
          }}
          className="mt-6 inline-flex items-center justify-center rounded-md bg-[var(--assoc-button-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--assoc-button-fg)]"
        >
          {m.nav_login()}
        </Link>
      </div>
    </div>
  );
}

export function PublicationPasswordGate({
  slug,
  passwordTitle,
  locale,
}: {
  slug: string;
  passwordTitle: PublicationPasswordTitle;
  locale: SupportedLocale;
}) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  async function handleUnlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const result = await unlockPublicationCollectionFn({
        data: { slug, password },
      });
      if (!result.ok) {
        setUnlockError(result.code === "rate_limited" ? m.pdf_limited() : m.pdf_incorrect());
        return;
      }
      setPassword("");
      await router.invalidate();
    } catch {
      setUnlockError(m.pdf_incorrect());
    } finally {
      setUnlockBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-20">
      <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-sm">
        <Lock className="h-7 w-7 text-[var(--muted-foreground)]" />
        <h1 className="mt-3 text-xl font-bold text-[var(--card-foreground)]">
          {passwordTitle && <>{pickLocalizedText(passwordTitle, locale)} · </>}
          {m.pdf_password()}
        </h1>
        {passwordTitle?.description && (
          <p className="mt-2 whitespace-pre-line break-words">{passwordTitle.description}</p>
        )}
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">{m.pdf_password_help()}</p>
        <form onSubmit={handleUnlock} className="mt-4 space-y-3">
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={m.auth_password_label()}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--input-bg)] px-3 py-2 text-sm text-[var(--foreground)]"
            required
          />
          {unlockError ? (
            <p className="text-xs font-medium text-[var(--destructive)]">{unlockError}</p>
          ) : null}
          <button
            type="submit"
            disabled={unlockBusy}
            className="w-full cursor-pointer rounded-md bg-[var(--assoc-button-bg)] px-4 py-2 text-sm font-semibold text-[var(--assoc-button-fg)] disabled:opacity-50"
          >
            {unlockBusy ? m.pdf_checking() : m.pdf_unlock()}
          </button>
        </form>
      </div>
    </div>
  );
}

export function PublicationIssueList({
  slug,
  collectionTitle,
  collection,
  items,
  currentPage,
  totalPages,
  locale,
}: {
  slug: string;
  collectionTitle: string;
  collection: PublicationCollectionInfo;
  items: PublicationItem[];
  currentPage: number;
  totalPages: number;
  locale: SupportedLocale;
}) {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-3 py-6 sm:px-6 sm:py-8">
      <Link to="/publications" className="text-sm underline">
        {m.publications_title()}
      </Link>
      <h1 className="text-3xl font-bold">{collectionTitle}</h1>
      {collection.description && (
        <p className="whitespace-pre-line break-words">{collection.description}</p>
      )}
      {items.length === 0 && <p>{m.pdf_none()}</p>}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
        {items.slice((currentPage - 1) * 12, currentPage * 12).map((item) => {
          const title = pickLocalizedText(
            { sv: item.titleSv, en: item.titleEn, fi: item.titleFi },
            locale,
          );
          return (
            <Link
              key={item.id}
              to="/publications/$slug"
              params={{ slug }}
              search={{ issue: item.slug, page: currentPage }}
              preload={false}
              className="group min-w-0 space-y-3 rounded-lg border bg-[var(--card)] p-3 text-[var(--card-foreground)] hover:border-[var(--assoc-link)]"
            >
              <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded bg-[var(--muted)]">
                {item.coverUrl ? (
                  <img
                    src={item.coverUrl}
                    loading="lazy"
                    alt=""
                    className="size-full object-contain"
                  />
                ) : item.pdfUrl && !item.redirectUrl ? (
                  <PdfThumbnail
                    pdfUrl={item.pdfUrl}
                    title={title}
                    fallbackCoverUrl={collection.coverUrl ?? null}
                  />
                ) : collection.coverUrl ? (
                  <img
                    src={collection.coverUrl}
                    loading="lazy"
                    alt=""
                    className="size-full object-contain"
                  />
                ) : (
                  <BookOpen className="size-12 opacity-50" />
                )}
              </div>
              <h2 className="break-words font-semibold group-hover:underline">
                {title}
                {item.redirectUrl && <ExternalLink className="ml-1 inline size-4" />}
              </h2>
              {item.description && (
                <p className="break-words text-sm opacity-75">
                  {publicationPreview(item.description, 18)}
                </p>
              )}
              <p className="text-xs opacity-75">
                {new Date(item.publishedAt).toLocaleDateString(locale, {
                  timeZone: "Europe/Helsinki",
                })}
              </p>
            </Link>
          );
        })}
      </div>
      {totalPages > 1 && (
        <nav className="flex justify-center gap-4">
          {currentPage > 1 && (
            <Link to="/publications/$slug" params={{ slug }} search={{ page: currentPage - 1 }}>
              {m.common_previous()}
            </Link>
          )}
          <span>
            {currentPage} / {totalPages}
          </span>
          {currentPage < totalPages && (
            <Link to="/publications/$slug" params={{ slug }} search={{ page: currentPage + 1 }}>
              {m.common_next()}
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
