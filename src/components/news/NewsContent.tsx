import type { SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";
import { buildRichHtmlExcerpt, countRichHtmlWords } from "@/platform/security/rich-excerpt";
import { formatNewsPublishedAt, getNewsSurfaceClass } from "./news-format";

export interface NewsCardPost {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  bodySv: string;
  bodyEn: string | null;
  bodyFi: string | null;
  titleShine: boolean;
  publishedAt: Date | null;
  createdAt: Date;
  authorName: string | null;
  authorUsername: string | null;
}

const titleHeadingClass = "mb-2 text-2xl font-medium leading-tight sm:text-[2rem]";
const bylineClass = "mb-2 text-2xl font-medium";
const linkClass = "text-[var(--assoc-link)] hover:text-[var(--assoc-link-hover)]";

export function NewsListCard({
  post,
  locale,
  titleShineEnabled,
  isDarkSurface,
}: {
  post: NewsCardPost;
  locale: SupportedLocale;
  titleShineEnabled: boolean;
  isDarkSurface: boolean;
}) {
  const title = pickLocalizedText({ sv: post.titleSv, en: post.titleEn, fi: post.titleFi }, locale);
  const body = pickLocalizedText({ sv: post.bodySv, en: post.bodyEn, fi: post.bodyFi }, locale);
  const excerpt = buildRichHtmlExcerpt(body, 50);
  const hasMore = countRichHtmlWords(body) > 50;
  const byline = [
    post.authorName,
    formatNewsPublishedAt(post.publishedAt ?? post.createdAt, locale),
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <article
      className={`overflow-auto break-words rounded-[5px] p-5 ${getNewsSurfaceClass(isDarkSurface)}`}
    >
      <h2 className={titleHeadingClass}>
        <Link to="/news/$slug" params={{ slug: post.slug }} className={linkClass}>
          <span className={post.titleShine && titleShineEnabled ? "title-shine" : undefined}>
            {title}
          </span>
        </Link>
      </h2>
      <h4 className={`${bylineClass} text-[var(--muted-foreground)]`}>{byline}</h4>
      <RichHtmlContent html={excerpt} alreadySanitized />
      {hasMore ? (
        <Link
          to="/news/$slug"
          params={{ slug: post.slug }}
          aria-label={`${m.news_read_more()} ${title}`}
          className={`inline-block ${linkClass}`}
        >
          <p className="mt-4">{m.news_read_more()}</p>
        </Link>
      ) : null}
    </article>
  );
}

export function NewsFullArticle({
  title,
  body,
  publishedAt,
  authorName,
  authorUsername,
  locale,
  titleShine,
  titleShineEnabled,
  isDarkSurface,
  headingLevel = "h2",
}: {
  title: string;
  body: string;
  publishedAt: Date | null;
  authorName: string | null;
  authorUsername: string | null;
  locale: SupportedLocale;
  titleShine: boolean;
  titleShineEnabled: boolean;
  isDarkSurface: boolean;
  headingLevel?: "h1" | "h2";
}) {
  const Heading = headingLevel;
  const headingClass =
    headingLevel === "h1"
      ? "mb-2 text-3xl font-medium leading-tight sm:text-[2.5rem]"
      : titleHeadingClass;
  const writtenBy = publishedAt
    ? m.news_written_by({ date: formatNewsPublishedAt(publishedAt, locale) })
    : null;

  return (
    <article
      className={`overflow-auto break-words rounded-[5px] p-5 ${getNewsSurfaceClass(isDarkSurface)}`}
    >
      <Heading className={headingClass}>
        <span className={titleShine && titleShineEnabled ? "title-shine" : undefined}>{title}</span>
      </Heading>
      {writtenBy || authorName ? (
        <h4 className={bylineClass}>
          {writtenBy ? `${writtenBy} ` : ""}
          {authorName ? (
            authorUsername ? (
              <Link
                to="/news/author/$author"
                params={{ author: authorUsername }}
                className={linkClass}
              >
                {authorName}
              </Link>
            ) : (
              <span>{authorName}</span>
            )
          ) : null}
        </h4>
      ) : null}
      <RichHtmlContent html={body} />
    </article>
  );
}
