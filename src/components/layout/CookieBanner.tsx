import type { AssociationConfig } from "@associations/schema";
import { ChevronDown, Cookie, ShieldCheck } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { m } from "@/paraglide/messages";

const COOKIE_CONSENT_PREFIX = "cookie-consent:";

export function getCookieConsentStorageKey(associationId: string): string {
  return `${COOKIE_CONSENT_PREFIX}${associationId}`;
}

export function hasAcceptedCookieConsent(
  associationId: string,
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  try {
    const store =
      storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
    return Boolean(store?.getItem(getCookieConsentStorageKey(associationId)));
  } catch {
    // Default to hidden in restricted storage contexts where reads throw.
    return true;
  }
}

export function persistCookieConsent(
  associationId: string,
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  try {
    const store =
      storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
    if (!store) return false;
    store.setItem(getCookieConsentStorageKey(associationId), "1");
    return true;
  } catch {
    return false;
  }
}

export function CookieBanner({ association }: { association: AssociationConfig }) {
  const [visible, setVisible] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const titleId = useId();
  const detailsId = useId();
  const detailsTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setDetailsOpen(false);
    setVisible(!hasAcceptedCookieConsent(association.id));

    const storageKey = getCookieConsentStorageKey(association.id);
    function handleStorage(event: StorageEvent) {
      if (event.key === storageKey && event.newValue) {
        setVisible(false);
      }
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [association.id]);

  if (!visible) return null;

  function accept() {
    persistCookieConsent(association.id);
    setVisible(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape" && detailsOpen) {
      event.stopPropagation();
      setDetailsOpen(false);
      detailsTriggerRef.current?.focus();
    }
  }

  const categories = [
    {
      title: m.cookie_banner_category_session_title(),
      description: m.cookie_banner_category_session_desc(),
    },
    {
      title: m.cookie_banner_category_locale_title(),
      description: m.cookie_banner_category_locale_desc(),
    },
    {
      title: m.cookie_banner_category_security_title(),
      description: m.cookie_banner_category_security_desc(),
    },
  ];

  return (
    <aside
      data-cookie-banner="true"
      aria-labelledby={titleId}
      onKeyDown={handleKeyDown}
      className="cookie-banner"
    >
      <div className="cookie-banner__card rounded-xl p-4">
        <div className="flex items-start gap-3">
          <div
            aria-hidden="true"
            className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-[var(--muted)] text-[var(--assoc-link)]"
          >
            <Cookie className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p id={titleId} className="text-sm font-semibold leading-snug">
              {m.cookie_banner_title()}
            </p>
            <p className="cookie-banner__summary mt-1 text-xs leading-relaxed text-[var(--muted-foreground)] sm:text-[13px]">
              {m.cookie_banner_text({ association: association.shortName })}
            </p>
          </div>
        </div>

        <div
          className={`grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none ${
            detailsOpen ? "mt-3 grid-rows-[1fr]" : "grid-rows-[0fr]"
          }`}
        >
          <div
            id={detailsId}
            aria-hidden={!detailsOpen}
            inert={!detailsOpen}
            className="overflow-hidden"
          >
            <div className="rounded-lg border border-[var(--border)] bg-[var(--muted)]/70 p-3 text-xs">
              <dl className="space-y-2">
                {categories.map((item) => (
                  <div key={item.title}>
                    <dt className="font-semibold text-[var(--card-foreground)]">{item.title}</dt>
                    <dd className="mt-0.5 leading-relaxed text-[var(--muted-foreground)]">
                      {item.description}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2.5 flex items-center gap-1.5 border-t border-[var(--border)] pt-2 text-[11px] font-medium text-[var(--card-foreground)]">
                <ShieldCheck
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-[var(--assoc-link)]"
                />
                <span>{m.cookie_banner_no_tracking()}</span>
              </p>
            </div>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <button
            ref={detailsTriggerRef}
            type="button"
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            onClick={() => setDetailsOpen((open) => !open)}
            className="-ms-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--card-foreground)] sm:min-h-9"
          >
            <span>
              {detailsOpen ? m.cookie_banner_details_hide() : m.cookie_banner_details_show()}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                detailsOpen ? "rotate-180" : ""
              }`}
            />
          </button>
          <button
            type="button"
            onClick={accept}
            className="inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--assoc-button-bg)] px-4 text-xs font-semibold text-[var(--assoc-button-fg)] transition-opacity hover:opacity-90 sm:min-h-9 sm:text-sm"
          >
            {m.cookie_banner_accept()}
          </button>
        </div>
      </div>
    </aside>
  );
}
