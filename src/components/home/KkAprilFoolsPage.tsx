import type { AssociationConfig } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import {
  buildNavigationTree,
  isValidNavTarget,
  type NavItemLike,
  type NavigationNode,
} from "@/features/pages/public-navigation";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { resolveInternalNavHref } from "@/platform/routing/legacy-redirects";
import { type PartnerBannerItem, toSafeLinkHref } from "./PartnerCarousel";

export interface AprilNewsItem {
  id: string;
  slug: string;
  titleSv: string;
  bodySv: string;
  publishedAt: Date | string | number | null;
  createdAt: Date | string | number;
}

export interface AprilEventItem {
  id: string;
  slug: string;
  titleSv: string;
  eventDateStart: Date | string | number;
  redirectLink?: string | null;
}

const APRIL_HTML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  aring: "å",
  Aring: "Å",
  ndash: "-",
  mdash: "-",
};

export function stripHtmlPreview(raw: string, maxLen = 260): string {
  const stripped = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const decoded = stripped.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return APRIL_HTML_ENTITIES[entity] ?? match;
  });
  const plain = decoded.replace(/\s+/g, " ").trim();
  if (plain.length <= maxLen) return plain;
  return `${plain.slice(0, maxLen).trimEnd()}...`;
}

export function buildAprilCalendarRows(nowMs: number) {
  const year = new Date(nowMs).getUTCFullYear();
  const month = 3; // April (0-indexed)
  const firstOffset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: Array<{ key: string; day: number | null }> = [];
  for (let i = 0; i < firstOffset; i++) cells.push({ key: `pad-start-${i}`, day: null });
  for (let d = 1; d <= days; d++) cells.push({ key: `day-${d}`, day: d });
  let endPad = 0;
  while (cells.length % 7 !== 0) {
    cells.push({ key: `pad-end-${endPad++}`, day: null });
  }
  const weeks: Array<{ key: string; days: Array<{ key: string; day: number | null }> }> = [];
  for (let i = 0; i < cells.length; i += 7) {
    weeks.push({ key: `week-${i / 7 + 1}`, days: cells.slice(i, i + 7) });
  }
  return { year, weeks };
}

const DEFAULT_APRIL_NAV_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: "/", label: "Hem" },
  { href: "/news", label: "Nyheter" },
  { href: "/events", label: "Evenemang" },
  { href: "/members/functionaries", label: "Styrelsen & Funktionärer" },
  { href: "/gallery", label: "Bilder" },
  { href: "/publications", label: "Publikationer" },
  { href: "/polls", label: "Omröstningar" },
];

function isExternalHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

function flattenNavLeaves(nodes: NavigationNode[]): NavItemLike[] {
  const out: NavItemLike[] = [];
  for (const node of nodes) {
    if (node.item.href && isValidNavTarget(node.item.href)) {
      out.push(node.item);
    }
    if (node.children.length > 0) {
      out.push(...flattenNavLeaves(node.children));
    }
  }
  return out;
}

function AprilNavLink({
  href,
  label,
  className,
  onClick,
}: {
  href: string;
  label: string;
  className: string;
  onClick?: () => void;
}) {
  const resolved = href.startsWith("/") ? resolveInternalNavHref(href) : null;
  if (resolved) {
    return (
      <Link to={resolved as string} onClick={onClick} className={className}>
        {label}
      </Link>
    );
  }
  return (
    <a
      href={href}
      target={isExternalHref(href) ? "_blank" : undefined}
      rel={isExternalHref(href) ? "noopener noreferrer" : undefined}
      onClick={onClick}
      className={className}
    >
      {label}
    </a>
  );
}

/**
 * Faithful 2000s retro Kemistklubben April Fools throwback homepage
 * (`templates/kk/date/april_start.html` + `static/kk/date/css/april_homepage.css`).
 */
export function KkAprilFoolsPage({
  association,
  news,
  events,
  ads,
  nowMs,
  navItems,
  isAuthenticated = false,
}: {
  association: AssociationConfig;
  news: AprilNewsItem[];
  events: AprilEventItem[];
  ads: PartnerBannerItem[];
  nowMs: number;
  navItems?: NavItemLike[];
  isAuthenticated?: boolean;
}) {
  const locale = getActiveLocale();
  const [openGroupId, setOpenGroupId] = useState<string | null>(null);
  const calendarRows = useMemo(() => {
    // Classic April month table (April 1 highlight)
    return buildAprilCalendarRows(nowMs);
  }, [nowMs]);
  const navTree = useMemo(
    () => (navItems?.length ? buildNavigationTree(navItems) : []),
    [navItems],
  );
  const hasHomeLink = useMemo(
    () =>
      navTree.some(
        (node) => node.item.href === "/" || resolveInternalNavHref(node.item.href) === "/",
      ),
    [navTree],
  );

  return (
    <div
      className="min-h-screen w-full px-2 py-7 text-black sm:px-4"
      style={{
        backgroundColor: "#2d2d2d",
        fontFamily: '"Helvetica Neue", "Lucida Grande", Helvetica, Arial, sans-serif',
      }}
    >
      <div className="mx-auto w-full max-w-[900px] bg-[#dfdfdf] p-4 shadow-lg sm:p-5">
        <header className="relative flex min-h-[168px] flex-col justify-between bg-white px-5 pb-3 pt-10">
          {association.branding.footerLogoUrl ? (
            <img
              src={association.branding.footerLogoUrl}
              alt={association.name}
              className="pointer-events-none absolute right-4 top-3 hidden h-32 w-auto object-contain opacity-90 sm:block"
            />
          ) : null}
          <div className="relative z-10 pr-0 sm:pr-36">
            <div className="text-4xl font-bold leading-none tracking-tight text-black sm:text-[58px]">
              {association.name}
            </div>
            {association.hero?.subtitle ? (
              <div className="mt-1 text-[15px] font-bold text-black">
                {association.hero.subtitle}
              </div>
            ) : null}
            <div className="mt-1.5 text-xs font-bold text-red-600">
              Det har skett ett fel, vänligen meddela styrelsen på {association.email}
            </div>
          </div>
          <div className="relative z-10 mt-3 flex justify-end gap-3 text-right text-xs">
            {isAuthenticated ? (
              <>
                <Link to="/members/profile" className="text-black underline">
                  Min profil
                </Link>
                <Link to="/members/functionaries" className="text-black underline">
                  Medlemssidor
                </Link>
              </>
            ) : (
              <Link to="/login" search={{ redirect: "/" }} className="text-black underline">
                Logga in
              </Link>
            )}
          </div>
        </header>

        {/* Classic #4c6250 muted sage navigation bar */}
        <nav
          aria-label="April fools navigation"
          className="flex flex-wrap items-center gap-1 bg-[#4c6250] px-2 py-1 text-[13px] font-semibold text-white"
        >
          {navTree.length > 0 ? (
            <>
              {!hasHomeLink ? (
                <Link
                  to="/"
                  className="px-3 py-1.5 text-white no-underline transition-colors hover:bg-[#7a9c80]"
                >
                  Hem
                </Link>
              ) : null}
              {navTree.map((node) => {
                const label = pickLocalizedText(
                  {
                    sv: node.item.labelSv,
                    en: node.item.labelEn,
                    fi: node.item.labelFi,
                  },
                  locale,
                );
                const hasHref = Boolean(node.item.href && isValidNavTarget(node.item.href));
                if (node.children.length === 0) {
                  if (!hasHref) return null;
                  return (
                    <AprilNavLink
                      key={node.item.id}
                      href={node.item.href}
                      label={label}
                      className="px-3 py-1.5 text-white no-underline transition-colors hover:bg-[#7a9c80]"
                    />
                  );
                }
                const isOpen = openGroupId === node.item.id;
                const childLeaves = flattenNavLeaves(node.children);
                return (
                  <div key={node.item.id} className="relative flex items-center">
                    {hasHref ? (
                      <AprilNavLink
                        href={node.item.href}
                        label={label}
                        onClick={() => setOpenGroupId(null)}
                        className="px-3 py-1.5 text-white no-underline transition-colors hover:bg-[#7a9c80]"
                      />
                    ) : null}
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenGroupId(isOpen ? null : node.item.id)}
                      className="cursor-pointer px-2 py-1.5 text-white transition-colors hover:bg-[#7a9c80]"
                    >
                      {hasHref ? "▾" : `${label} ▾`}
                    </button>
                    {isOpen && childLeaves.length > 0 ? (
                      <div className="absolute left-0 top-full z-30 min-w-44 border border-[#3a4d3d] bg-[#4c6250] py-1 shadow-md">
                        {childLeaves.map((child) => {
                          const childLabel = pickLocalizedText(
                            {
                              sv: child.labelSv,
                              en: child.labelEn,
                              fi: child.labelFi,
                            },
                            locale,
                          );
                          return (
                            <AprilNavLink
                              key={child.id}
                              href={child.href}
                              label={childLabel}
                              onClick={() => setOpenGroupId(null)}
                              className="block px-3 py-1.5 text-white no-underline transition-colors hover:bg-[#7a9c80]"
                            />
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </>
          ) : (
            DEFAULT_APRIL_NAV_LINKS.map((item) => (
              <Link
                key={item.href}
                to={item.href as string}
                className="px-3 py-1.5 text-white no-underline transition-colors hover:bg-[#7a9c80]"
              >
                {item.label}
              </Link>
            ))
          )}
        </nav>

        {/* Retro 2-column white body (7fr / 2fr) */}
        <div className="mt-4 grid min-h-[55vh] bg-white text-[14px] leading-relaxed text-[#444] md:grid-cols-[7fr_2fr]">
          {/* Left: News column */}
          <div className="p-5 sm:p-7">
            {news.length === 0 ? (
              <h3 className="text-base font-bold text-[#333]">inga nyheter hittades...</h3>
            ) : (
              <div>
                {news.map((item) => (
                  <article key={item.id} className="border-b border-gray-400 py-4 first:pt-0">
                    <h3 className="text-lg font-bold text-[#222]">{item.titleSv}</h3>
                    <small className="block text-xs text-gray-500">
                      {new Date(item.publishedAt ?? item.createdAt).toLocaleDateString("sv", {
                        timeZone: "Europe/Helsinki",
                      })}
                    </small>
                    <p className="mt-3 text-[14px] text-[#333]">{stripHtmlPreview(item.bodySv)}</p>
                    <div className="mt-2">
                      <Link
                        to="/news/$slug"
                        params={{ slug: item.slug }}
                        className="text-blue-700 underline hover:text-blue-900"
                      >
                        Läs mera...
                      </Link>
                    </div>
                  </article>
                ))}
              </div>
            )}
            <div className="mt-4">
              <Link to="/news" className="text-blue-700 underline hover:text-blue-900">
                Mera nyheter...
              </Link>
            </div>
          </div>

          {/* Right: Retro bordered sidebar */}
          <aside className="border-t border-gray-400 p-3 md:border-l md:border-t-0">
            <div className="bg-[#e8ece9] px-2 py-1 text-xs font-bold uppercase tracking-wide text-[#2d3d30]">
              Evenemang
            </div>
            <div className="space-y-1.5 py-2.5 text-xs">
              {events.length === 0 ? (
                <p className="text-gray-500">inga aktiva evenemang hittades...</p>
              ) : (
                events.slice(0, 4).map((ev) => {
                  const safeRedirect = toSafeLinkHref(ev.redirectLink);
                  return safeRedirect ? (
                    <a
                      key={ev.id}
                      href={safeRedirect}
                      className="block font-bold text-blue-700 underline hover:text-blue-900"
                    >
                      {ev.titleSv}
                    </a>
                  ) : (
                    <Link
                      key={ev.id}
                      to="/events/$slug"
                      params={{ slug: ev.slug }}
                      className="block font-bold text-blue-700 underline hover:text-blue-900"
                    >
                      {ev.titleSv}
                    </Link>
                  );
                })
              )}
            </div>

            <div className="mt-2 bg-[#e8ece9] px-2 py-1 text-xs font-bold uppercase tracking-wide text-[#2d3d30]">
              Kalender (April {calendarRows.year})
            </div>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full border-collapse border border-gray-400 text-center text-[11px]">
                <thead>
                  <tr className="bg-gray-100">
                    {["Må", "Ti", "On", "To", "Fr", "Lö", "Sö"].map((d) => (
                      <th key={d} className="border border-gray-400 px-1 py-0.5 font-bold">
                        {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {calendarRows.weeks.map((week) => (
                    <tr key={week.key}>
                      {week.days.map((cell) => (
                        <td
                          key={cell.key}
                          className={`border border-gray-400 px-1 py-0.5 ${
                            cell.day === 1 ? "bg-[#4c6250] font-bold text-white" : ""
                          }`}
                        >
                          {cell.day ?? ""}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {ads.length > 0 ? (
              <div className="mt-4">
                <div className="mb-1.5 text-xs font-bold text-[#333]">Samarbetspartners</div>
                <div className="space-y-3 border-y-2 border-gray-400 py-3">
                  {ads.map((ad) => {
                    const safeHref = toSafeLinkHref(ad.targetUrl);
                    const safeImageUrl = toSafeLinkHref(ad.imageUrl);
                    if (!safeHref) {
                      return (
                        <div key={ad.id} className="flex items-center justify-center">
                          {safeImageUrl ? (
                            <img
                              src={safeImageUrl}
                              alt={ad.name}
                              className="max-h-16 w-auto max-w-[120px] object-contain"
                            />
                          ) : (
                            <span className="text-xs font-semibold text-[#333]">{ad.name}</span>
                          )}
                        </div>
                      );
                    }
                    return (
                      <a
                        key={ad.id}
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-center"
                      >
                        {safeImageUrl ? (
                          <img
                            src={safeImageUrl}
                            alt={ad.name}
                            className="max-h-16 w-auto max-w-[120px] object-contain"
                          />
                        ) : (
                          <span className="text-xs font-semibold text-[#333]">{ad.name}</span>
                        )}
                      </a>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </aside>
        </div>

        <footer className="mt-4 flex flex-col items-center justify-between gap-3 bg-white px-4 py-3 text-xs text-black sm:flex-row">
          <div className="text-center sm:text-left">
            <div>{association.fullName}</div>
            {association.address ? (
              <>
                <div>{association.address.line1}</div>
                {association.address.line2 ? <div>{association.address.line2}</div> : null}
                <div>{association.address.postalCode}</div>
              </>
            ) : null}
          </div>
          <div className="text-center text-[11px] font-semibold text-zinc-700">Glad 1 April!</div>
          <div className="text-center sm:text-right">
            {association.address?.officeHours ? <div>{association.address.officeHours}</div> : null}
            <div>E-post: {association.email.replace("@", "(at)")}</div>
          </div>
        </footer>
      </div>
    </div>
  );
}
