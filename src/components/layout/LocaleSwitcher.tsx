import type { SupportedLocale } from "@associations/schema";
import { ChevronDown, Globe } from "lucide-react";
import { type FocusEvent, type KeyboardEvent, useCallback, useEffect, useId, useRef } from "react";
import { m } from "@/paraglide/messages";
import { LOCALE_LABELS, switchLocale } from "@/platform/i18n";
import {
  headerActionClass,
  isDesktopViewport,
  resolveHoverMenuTriggerClick,
} from "./site-chrome-helpers";

export function LanguageFlag({ locale }: { locale: SupportedLocale }) {
  if (locale === "sv") {
    return (
      <svg className="h-3 w-4 shrink-0 rounded-[2px]" viewBox="0 0 16 10" aria-hidden="true">
        <rect width="16" height="10" fill="#006aa7" />
        <rect x="4" width="2" height="10" fill="#fecc00" />
        <rect y="4" width="16" height="2" fill="#fecc00" />
      </svg>
    );
  }
  if (locale === "fi") {
    return (
      <svg
        className="h-3 w-4 shrink-0 rounded-[2px] border border-black/10"
        viewBox="0 0 16 10"
        aria-hidden="true"
      >
        <rect width="16" height="10" fill="#ffffff" />
        <rect x="4" width="2.4" height="10" fill="#002f6c" />
        <rect y="4" width="16" height="2.4" fill="#002f6c" />
      </svg>
    );
  }
  return (
    <svg className="h-3 w-4 shrink-0 rounded-[2px]" viewBox="0 0 16 10" aria-hidden="true">
      <rect width="16" height="10" fill="#012169" />
      <path d="M0 0h1.8L16 8.9V10h-1.8L0 1.1Zm16 0v1.1L1.8 10H0V8.9L14.2 0Z" fill="#fff" />
      <path d="M0 0h1L16 9.4V10h-1L0 .6Zm16 0v.6L1 10H0v-.6L15 0Z" fill="#c8102e" />
      <path d="M6.4 0h3.2v10H6.4zM0 3.4h16v3.2H0z" fill="#fff" />
      <path d="M7.1 0h1.8v10H7.1zM0 4.1h16v1.8H0z" fill="#c8102e" />
    </svg>
  );
}

export function LocaleSwitcher({
  availableLocales,
  currentLocale,
  open,
  hideOnMobile,
  onOpenChange,
  onBeforeOpen,
}: {
  availableLocales: SupportedLocale[];
  currentLocale: SupportedLocale;
  open: boolean;
  hideOnMobile: boolean;
  onOpenChange: (open: boolean) => void;
  onBeforeOpen: () => void;
}) {
  const languageId = useId();
  const languageTrigger = useRef<HTMLButtonElement>(null);
  const languageControls = useRef<HTMLDivElement>(null);
  const langCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedByHoverRef = useRef(false);

  const clearLangCloseTimer = useCallback(() => {
    if (langCloseTimer.current !== null) {
      clearTimeout(langCloseTimer.current);
      langCloseTimer.current = null;
    }
  }, []);

  useEffect(() => {
    if (!open) {
      clearLangCloseTimer();
      openedByHoverRef.current = false;
    }
  }, [open, clearLangCloseTimer]);

  useEffect(() => {
    return () => clearLangCloseTimer();
  }, [clearLangCloseTimer]);

  function onLanguageBlur(event: FocusEvent<HTMLButtonElement>) {
    if (event.relatedTarget && !languageControls.current?.contains(event.relatedTarget)) {
      onOpenChange(false);
    }
  }

  function onLanguageKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (open && event.key === "Escape") {
      onOpenChange(false);
      languageTrigger.current?.focus();
    }
  }

  return (
    <div className={hideOnMobile ? "relative hidden lg:block" : "relative"} ref={languageControls}>
      <button
        ref={languageTrigger}
        type="button"
        onMouseEnter={() => {
          if (isDesktopViewport()) {
            clearLangCloseTimer();
            onBeforeOpen();
            if (!open) {
              openedByHoverRef.current = true;
            }
            onOpenChange(true);
          }
        }}
        onMouseLeave={() => {
          if (isDesktopViewport()) {
            clearLangCloseTimer();
            langCloseTimer.current = setTimeout(() => {
              onOpenChange(false);
              langCloseTimer.current = null;
            }, 120);
          }
        }}
        onKeyDown={onLanguageKeyDown}
        onBlur={onLanguageBlur}
        onClick={() => {
          clearLangCloseTimer();
          onBeforeOpen();
          const decision = resolveHoverMenuTriggerClick(open, openedByHoverRef.current);
          openedByHoverRef.current = decision.openedByHover;
          onOpenChange(decision.nextOpen);
        }}
        className={headerActionClass}
        aria-expanded={open}
        aria-controls={languageId}
        aria-label={`${m.language_label()}: ${currentLocale.toUpperCase()}`}
      >
        <Globe aria-hidden="true" className="hidden size-4 sm:block" />
        <span>{currentLocale.toUpperCase()}</span>
        <ChevronDown aria-hidden="true" className="size-3" />
      </button>
      <ul
        id={languageId}
        hidden={!open}
        onMouseEnter={() => {
          if (isDesktopViewport()) {
            clearLangCloseTimer();
          }
        }}
        onMouseLeave={() => {
          if (isDesktopViewport()) {
            clearLangCloseTimer();
            langCloseTimer.current = setTimeout(() => {
              onOpenChange(false);
              langCloseTimer.current = null;
            }, 120);
          }
        }}
        className="absolute end-0 top-full z-50 w-40 rounded-md border border-current/20 bg-[var(--assoc-primary-transparent)] p-1 text-[var(--assoc-primary-foreground)] shadow-xl backdrop-blur-md"
      >
        {availableLocales.map((loc) => (
          <li key={loc}>
            <button
              type="button"
              onKeyDown={onLanguageKeyDown}
              onBlur={onLanguageBlur}
              onClick={() => {
                onOpenChange(false);
                switchLocale(loc);
              }}
              className={`${headerActionClass} w-full justify-start aria-[current=true]:font-semibold`}
              aria-current={loc === currentLocale ? "true" : undefined}
            >
              <LanguageFlag locale={loc} />
              <span lang={loc}>{LOCALE_LABELS[loc]}</span>
              {loc === currentLocale ? <span aria-hidden="true">✓</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
