import { useEffect, useRef } from "react";
import { sanitizeRichHtml } from "@/platform/security/sanitize-html";

export function RichHtmlContent({
  html,
  className = "",
  alreadySanitized = false,
}: {
  html: string | null | undefined;
  className?: string;
  alreadySanitized?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sanitized = alreadySanitized ? (html ?? "") : sanitizeRichHtml(html);

  useEffect(() => {
    const root = containerRef.current;
    if (!sanitized || !root || typeof window === "undefined") return;
    let currentOrigin: string;
    try {
      currentOrigin = new URL(window.location.href).origin;
    } catch {
      return;
    }
    for (const anchor of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      const rawHref = (anchor.getAttribute("href") ?? "").trim();
      if (!rawHref || rawHref.startsWith("#")) continue;
      let linkUrl: URL;
      try {
        linkUrl = new URL(rawHref, document.baseURI);
      } catch {
        continue;
      }
      if (linkUrl.protocol !== "http:" && linkUrl.protocol !== "https:") continue;
      if (linkUrl.origin !== currentOrigin) {
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
      }
    }
  }, [sanitized]);

  if (!sanitized) return null;

  return (
    <div
      ref={containerRef}
      className={`rich-content ck-content ${className}`.trim()}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized by sanitizeRichHtml allowlist
      dangerouslySetInnerHTML={{ __html: sanitized }}
    />
  );
}
