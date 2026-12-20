import type { AssociationConfig } from "@associations/schema";
import { useEffect, useState } from "react";
import { m } from "@/paraglide/messages";

export function CookieBanner({ association }: { association: AssociationConfig }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const accepted = window.localStorage.getItem(`cookie-consent:${association.id}`);
      if (!accepted) {
        setVisible(true);
      }
    } catch {
      // Ignore storage access restrictions in private contexts.
    }
  }, [association.id]);

  if (!visible) return null;

  function accept() {
    try {
      window.localStorage.setItem(`cookie-consent:${association.id}`, "1");
    } catch {
      // Ignore storage write errors.
    }
    setVisible(false);
  }

  return (
    <aside
      aria-label="Cookie notice"
      className="fixed inset-x-0 bottom-0 z-[1000] border-t border-[#dee2e6] bg-[#f8f9fa] px-4 py-4 text-sm text-[#212529] shadow-[0_-2px_10px_rgba(0,0,0,0.1)]"
    >
      <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-3 text-center sm:flex-row sm:text-left">
        <p className="flex-1 text-sm leading-relaxed text-[#212529]">
          {m.cookie_banner_text({ association: association.shortName })}
        </p>
        <button
          type="button"
          onClick={accept}
          className="shrink-0 cursor-pointer rounded bg-[var(--assoc-button-bg)] px-4 py-2 text-sm font-medium text-[var(--assoc-button-fg)] transition-opacity hover:opacity-90"
        >
          OK
        </button>
      </div>
    </aside>
  );
}
