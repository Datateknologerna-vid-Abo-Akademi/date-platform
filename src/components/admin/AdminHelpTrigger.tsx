import type { SupportedLocale } from "@associations/schema";
import { HelpCircle, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { markAdminHelpSeenInCache } from "@/features/admin/access-cache";
import { ADMIN_HELP_TRIGGER_COPY } from "@/features/admin/help/trigger-copy";
import { markAdminHelpSeenFn } from "@/platform/auth/server-fns";

export function AdminHelpTrigger({
  locale,
  helpOpen,
  initialSeen,
  onToggleHelp,
  onOpenHelp,
}: {
  locale: SupportedLocale;
  helpOpen: boolean;
  initialSeen: boolean;
  onToggleHelp: () => void;
  onOpenHelp: () => void;
}) {
  const copy = ADMIN_HELP_TRIGGER_COPY[locale];
  const [seen, setSeen] = useState(initialSeen);
  const persistedRef = useRef(initialSeen);

  useEffect(() => {
    if (initialSeen) {
      setSeen(true);
      persistedRef.current = true;
    }
  }, [initialSeen]);

  const markSeen = useCallback(() => {
    setSeen(true);
    markAdminHelpSeenInCache();
    if (persistedRef.current) return;
    persistedRef.current = true;
    void markAdminHelpSeenFn().catch(() => {
      // Non-critical preference update; ignore transient network failures.
    });
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "?" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest('[contenteditable="true"]'))
      ) {
        return;
      }
      event.preventDefault();
      markSeen();
      onToggleHelp();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [markSeen, onToggleHelp]);

  const showHint = !seen && !helpOpen;

  return (
    <div className="relative">
      <button
        type="button"
        data-admin-tour="help-button"
        onClick={() => {
          markSeen();
          onToggleHelp();
        }}
        aria-expanded={helpOpen}
        aria-label={copy.buttonTitle}
        title={copy.buttonTitle}
        className="admin-help-trigger relative"
      >
        <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{copy.buttonLabel}</span>
        {showHint ? <span className="admin-help-beacon" aria-hidden="true" /> : null}
      </button>

      {showHint ? (
        <aside
          data-admin-help-hint="true"
          role="status"
          aria-live="polite"
          className="admin-help-hint"
        >
          <span className="admin-help-hint-arrow" aria-hidden="true" />
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-stone-900">{copy.hintTitle}</p>
            <button
              type="button"
              onClick={markSeen}
              aria-label={copy.hintCloseLabel}
              className="rounded-md p-0.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-stone-600">{copy.hintBody}</p>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                markSeen();
                onOpenHelp();
              }}
              className="admin-primary-button h-7 px-2.5 py-1 text-xs"
            >
              {copy.hintOpenCta}
            </button>
            <button
              type="button"
              onClick={markSeen}
              className="admin-secondary-button h-7 px-2.5 py-1 text-xs"
            >
              {copy.hintDismissCta}
            </button>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
