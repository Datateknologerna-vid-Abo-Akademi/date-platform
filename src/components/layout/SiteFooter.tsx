import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import {
  resolveAssociationAddressLine1,
  resolveAssociationFullName,
} from "@associations/visibility";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { m } from "@/paraglide/messages";
import { resolveRootRedirectPath } from "@/platform/features";
import { getActiveLocale } from "@/platform/i18n";

function SocialPlatformIcon({ platform }: { platform: string }) {
  switch (platform) {
    case "instagram":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7.75 2h8.5A5.76 5.76 0 0 1 22 7.75v8.5A5.76 5.76 0 0 1 16.25 22h-8.5A5.76 5.76 0 0 1 2 16.25v-8.5A5.76 5.76 0 0 1 7.75 2Zm0 2A3.75 3.75 0 0 0 4 7.75v8.5A3.75 3.75 0 0 0 7.75 20h8.5A3.75 3.75 0 0 0 20 16.25v-8.5A3.75 3.75 0 0 0 16.25 4h-8.5ZM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.25-2.35a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Z" />
        </svg>
      );
    case "facebook":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13.5 22v-8h2.7l.4-3h-3.1V9.1c0-.9.3-1.5 1.6-1.5h1.7V4.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3V11H7.3v3h2.8v8h3.4Z" />
        </svg>
      );
    case "linkedin":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6.9 8.7H3.6V21h3.3V8.7ZM5.2 3a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8Zm15.2 11c0-3.3-1.8-5.5-4.7-5.5-1.7 0-2.8.9-3.3 1.8h-.1V8.7H9.2V21h3.3v-6.1c0-1.6.3-3.2 2.3-3.2s2 1.8 2 3.3v6h3.3v-7Z" />
        </svg>
      );
    case "github":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.15-1.11-1.46-1.11-1.46-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.03a9.56 9.56 0 0 1 5 0c1.91-1.3 2.75-1.03 2.75-1.03.55 1.38.2 2.4.1 2.65.64.7 1.03 1.6 1.03 2.69 0 3.85-2.34 4.7-4.57 4.95.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
        </svg>
      );
    case "x":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14.7 10.6 22.1 2h-1.8l-6.4 7.4L8.8 2H2.9l7.8 11.3L2.9 22h1.8l6.8-7.8 5.4 7.8h5.9l-8.1-11.4Zm-2.4 2.8-.8-1.1L5.2 3.3H8l5 7.1.8 1.1 6.6 9.3h-2.8l-5.3-7.4Z" />
        </svg>
      );
    case "tiktok":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6a2.6 2.6 0 0 1 3.42-2.46V9.66a5.8 5.8 0 0 0-.82-.06 5.71 5.71 0 0 0-5.71 5.71 5.71 5.71 0 0 0 5.71 5.71 5.71 5.71 0 0 0 5.72-5.71V9.01a7.33 7.33 0 0 0 4.29 1.38V7.3a4.28 4.28 0 0 1-3.27-1.48Z" />
        </svg>
      );
    default:
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2 8.2 5.8l2.3 2.3V13h3V8.1l2.3-2.3L12 2Zm-1.5 13v7h3v-7h-3Z" />
        </svg>
      );
  }
}

export function SiteFooter({
  association,
  locale,
  partnerBadgeHref,
  year: initialYear,
}: {
  association: AssociationConfig;
  locale?: SupportedLocale;
  partnerBadgeHref?: string | null;
  year?: number;
}) {
  const isLight = association.palette.isLightCanvas;
  const activeLocale = locale ?? getActiveLocale(association);
  const resolvedFullName = resolveAssociationFullName(association, activeLocale);
  const resolvedAddressLine1 = resolveAssociationAddressLine1(association.address, activeLocale);
  const [year, setYear] = useState<number | null>(initialYear ?? null);
  useEffect(() => {
    setYear(new Date().getFullYear());
  }, []);
  if (association.footer.style === "none") {
    return null;
  }
  const isMinimal = association.footer.style === "minimal";
  const homePath = resolveRootRedirectPath(association) ?? "/";
  const resolvedPartnerBadgeHref =
    partnerBadgeHref ??
    association.branding.partnerBadge?.href ??
    (association.features.news ? "/news" : homePath);

  return (
    <footer className={`mt-auto w-full px-5 pb-4 pt-6 ${isLight ? "text-zinc-900" : "text-white"}`}>
      <div className="w-full">
        <hr className={isLight ? "border-black/15" : "border-white/25"} />

        {/* Social media icon row */}
        {association.socialLinks.length > 0 ? (
          <section
            aria-label="Social links"
            className="my-6 flex flex-wrap items-center justify-center gap-2"
          >
            {association.socialLinks.map((item) => (
              <a
                key={`${item.platform}-${item.url}`}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={item.platform}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-[4px] border transition-colors ${
                  isLight
                    ? "border-black/35 text-zinc-900 hover:bg-black/10"
                    : "border-white/60 text-white hover:bg-white hover:text-black"
                }`}
              >
                <SocialPlatformIcon platform={item.platform} />
              </a>
            ))}
          </section>
        ) : null}

        {/* Legacy 3-column (col-md-4) branded footer row: logo left, contact centered, optional partner right */}
        {!isMinimal ? (
          <div className="grid grid-cols-1 items-center gap-6 py-4 text-center md:grid-cols-3 md:text-left">
            <div className="flex justify-center">
              {association.branding.footerLogoUrl ? (
                <img
                  src={association.branding.footerLogoUrl}
                  alt={`${resolvedFullName} logo`}
                  className={`max-h-[120px] w-auto object-contain md:max-h-[200px] ${
                    association.branding.invertFooterLogo ? "brightness-0 invert" : ""
                  } ${isLight ? "drop-shadow-[0_4px_12px_rgba(0,0,0,0.22)]" : ""}`}
                />
              ) : (
                <span className="text-2xl font-bold tracking-wider">{association.shortName}</span>
              )}
            </div>

            <div className="mx-auto max-w-[22rem] space-y-5 text-base leading-relaxed md:mx-0 md:max-w-none">
              <p>
                {m.footer_board_contact(
                  { association: resolvedFullName },
                  { locale: activeLocale },
                )}
              </p>
              <p>
                {m.footer_email_heading({}, { locale: activeLocale })}:
                <br />
                <a href={`mailto:${association.email}`} className="hover:underline">
                  {association.email}
                </a>
                {association.address?.officeHours ? (
                  <>
                    <br />
                    {association.address.officeHours}
                  </>
                ) : null}
              </p>
              {association.address ? (
                <p>
                  {m.footer_address_heading({}, { locale: activeLocale })}:
                  <br />
                  {resolvedAddressLine1}
                  {association.address.line2 ? (
                    <>
                      <br />
                      {association.address.line2}
                    </>
                  ) : null}
                  <br />
                  {association.address.postalCode}
                </p>
              ) : null}
            </div>

            {association.branding.partnerBadge ? (
              <div className="flex justify-center">
                {resolvedPartnerBadgeHref.startsWith("/") &&
                !resolvedPartnerBadgeHref.startsWith("//") ? (
                  <Link
                    to={resolvedPartnerBadgeHref as string}
                    className="inline-block transition-transform hover:scale-[1.03] hover:opacity-85"
                    aria-label={association.branding.partnerBadge.label}
                  >
                    <img
                      src={association.branding.partnerBadge.imageUrl}
                      alt={association.branding.partnerBadge.label}
                      className="max-h-[160px] w-auto object-contain md:max-h-[200px]"
                    />
                  </Link>
                ) : (
                  <a
                    href={resolvedPartnerBadgeHref}
                    target={resolvedPartnerBadgeHref.startsWith("http") ? "_blank" : undefined}
                    rel={
                      resolvedPartnerBadgeHref.startsWith("http")
                        ? "noopener noreferrer"
                        : undefined
                    }
                    className="inline-block transition-transform hover:scale-[1.03] hover:opacity-85"
                    aria-label={association.branding.partnerBadge.label}
                  >
                    <img
                      src={association.branding.partnerBadge.imageUrl}
                      alt={association.branding.partnerBadge.label}
                      className="max-h-[160px] w-auto object-contain md:max-h-[200px]"
                    />
                  </a>
                )}
              </div>
            ) : (
              <div className="hidden md:block" aria-hidden="true" />
            )}
          </div>
        ) : null}

        {association.branding.showDateCredit ? (
          <p className="mb-2 mt-4 text-center text-sm">
            {m.footer_date_credit_prefix({}, { locale: activeLocale })}{" "}
            <a
              href="https://datateknologerna.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              DaTe
            </a>
            {association.branding.creditBadgeUrl ? (
              <>
                <br />
                <a
                  href="https://datateknologerna.org/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Datateknologerna vid Åbo Akademi rf"
                  className="mt-1 inline-block transition-opacity hover:opacity-80"
                >
                  <img
                    src={association.branding.creditBadgeUrl}
                    alt=""
                    className={`mx-auto max-h-[40px] w-auto ${isLight ? "brightness-0" : ""}`}
                  />
                </a>
              </>
            ) : null}
          </p>
        ) : null}

        <div className="p-3 text-center text-sm">&copy; {year ?? ""}</div>
      </div>
    </footer>
  );
}
