import type { ArsfestPaletteVariant, AssociationConfig } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, TreePine } from "lucide-react";
import * as React from "react";
import { m } from "@/paraglide/messages";
import { toSafeCssBackgroundUrl } from "@/platform/security/css-url";
import "@/styles/arsfest.css";

export type SeasonalEventTheme =
  "default" | "arsfest" | "baal" | "kk100" | "tomtejakt" | "wappmiddag";

const TEMPLATE_TO_THEME: Record<string, Exclude<SeasonalEventTheme, "default">> = {
  "events/arsfest.html": "arsfest",
  "events/baal_detail.html": "baal",
  "events/kk100_detail.html": "kk100",
  "events/tomtejakt.html": "tomtejakt",
  "events/wappmiddag.html": "wappmiddag",
};

const KK100_SLUG_PATTERNS = [
  /^kk[-_]?100(?:[-_]?\d{2,4})?$/,
  /^100[-_]?(?:kemist)?baal(?:[-_]?\d{2,4})?$/,
];
const KK100_TITLE_PATTERNS = [/^(?:kk\s*100|100\s*(?:kemist)?baal)(?:\s+\d{4})?$/];
const BAAL_SLUG_PATTERNS = [/^(?:kemist)?baal(?:[-_]?(?:\d{2,4}|[ivxlcdm]+))?$/];
const BAAL_TITLE_PATTERNS = [/^(?:kemist)?baal(?:\s+(?:\d{2,4}|[ivxlcdm]+))?$/];
const ARSFEST_SLUG_PATTERNS = [
  /^(?:arsfest|annual-ball|biologica)(?:[-_]?(?:\d{2,4}|[ivxlcdm]+))?$/,
  /^arsfest[-_](?:stipendiater|gaster)(?:[-_]?(?:\d{2,4}|[ivxlcdm]+))?$/,
];
const ARSFEST_TITLE_PATTERNS = [
  /^(?:årsfest|arsfest|annual ball|biologica)(?:\s+(?:\d{2,4}|[ivxlcdm]+))?$/,
  /^(?:årsfest|arsfest)\s+(?:gäster|gaster)(?:\s+(?:\d{2,4}|[ivxlcdm]+))?$/,
];
const TOMTEJAKT_SLUG_PATTERNS = [/^tomtejakt(?:en)?(?:[-_]?\d{2,4})?$/];
const TOMTEJAKT_TITLE_PATTERNS = [/^tomtejakt(?:en)?(?:\s+\d{2,4})?$/];
const WAPPMIDDAG_SLUG_PATTERNS = [/^[wv]appmiddag(?:en)?(?:[-_]?\d{2,4})?$/];
const WAPPMIDDAG_TITLE_PATTERNS = [/^[wv]appmiddag(?:en)?(?:\s+\d{2,4})?$/];

function matchesAny(value: string, patterns: readonly RegExp[]): boolean {
  return value.length > 0 && patterns.some((pattern) => pattern.test(value));
}

export function detectSeasonalTheme(
  slug: string,
  explicitTheme?: string,
  eventTemplate?: string | null,
  eventTitle?: string | null,
): SeasonalEventTheme {
  if (
    explicitTheme === "arsfest" ||
    explicitTheme === "baal" ||
    explicitTheme === "kk100" ||
    explicitTheme === "tomtejakt" ||
    explicitTheme === "wappmiddag"
  ) {
    return explicitTheme;
  }
  const normalizedTemplate = eventTemplate?.trim() ?? "";
  if (normalizedTemplate && TEMPLATE_TO_THEME[normalizedTemplate]) {
    return TEMPLATE_TO_THEME[normalizedTemplate];
  }
  const normalizedSlug = slug.trim().toLowerCase();
  const normalizedTitle = (eventTitle ?? "").trim().toLowerCase().replace(/\s+/g, " ");

  if (
    matchesAny(normalizedSlug, KK100_SLUG_PATTERNS) ||
    matchesAny(normalizedTitle, KK100_TITLE_PATTERNS)
  ) {
    return "kk100";
  }
  if (
    matchesAny(normalizedSlug, BAAL_SLUG_PATTERNS) ||
    matchesAny(normalizedTitle, BAAL_TITLE_PATTERNS)
  ) {
    return "baal";
  }
  if (
    matchesAny(normalizedSlug, ARSFEST_SLUG_PATTERNS) ||
    matchesAny(normalizedTitle, ARSFEST_TITLE_PATTERNS)
  ) {
    return "arsfest";
  }
  if (
    matchesAny(normalizedSlug, TOMTEJAKT_SLUG_PATTERNS) ||
    matchesAny(normalizedTitle, TOMTEJAKT_TITLE_PATTERNS)
  ) {
    return "tomtejakt";
  }
  if (
    matchesAny(normalizedSlug, WAPPMIDDAG_SLUG_PATTERNS) ||
    matchesAny(normalizedTitle, WAPPMIDDAG_TITLE_PATTERNS)
  ) {
    return "wappmiddag";
  }
  return "default";
}

const KK100_STARFIELD_CSS = `
@keyframes kk100-twinkle-drift {
  0% { background-position: 0 0, 40px 60px, 130px 270px; opacity: 0.72; }
  50% { opacity: 1; }
  100% { background-position: -360px 180px, -220px 240px, -110px 410px; opacity: 0.72; }
}
@keyframes kk100-gold-glow {
  from { text-shadow: 0 0 6px rgba(243, 194, 108, 0.25); }
  to { text-shadow: 0 0 18px rgba(205, 186, 132, 0.75); }
}
.kk100-stars-layer {
  background-image:
    radial-gradient(1.5px 1.5px at 20px 30px, #f8e5b8, transparent),
    radial-gradient(1px 1px at 90px 40px, #ffffff, transparent),
    radial-gradient(1.5px 1.5px at 160px 120px, #f3c26c, transparent),
    radial-gradient(1px 1px at 240px 80px, #ffffff, transparent),
    radial-gradient(2px 2px at 310px 190px, #f3c26c, transparent),
    radial-gradient(1px 1px at 65px 210px, #e6eefc, transparent),
    radial-gradient(1.5px 1.5px at 195px 260px, #f8e5b8, transparent);
  background-size: 360px 300px;
}
.kk100-twinkle-layer {
  background-image:
    radial-gradient(2px 2px at 50px 70px, rgba(243, 194, 108, 0.9), transparent),
    radial-gradient(1.5px 1.5px at 180px 40px, rgba(255, 255, 255, 0.85), transparent),
    radial-gradient(2px 2px at 290px 150px, rgba(243, 194, 108, 0.8), transparent);
  background-size: 360px 260px, 280px 240px, 420px 320px;
  animation: kk100-twinkle-drift 42s linear infinite;
}
.kk100-title-glow {
  animation: kk100-gold-glow 2.4s ease-in-out infinite alternate;
}
.kk100-tab-btn {
  background-color: #030826;
  border: 1px solid #f3c26c;
  color: #f3c26c;
}
.kk100-tab-btn:hover,
.kk100-tab-btn.is-active {
  background-color: #f3c26c;
  color: #030826;
  border-color: #f3c26c;
}
@media (prefers-reduced-motion: reduce) {
  .kk100-twinkle-layer,
  .kk100-title-glow {
    animation: none;
  }
}
`;

interface SeasonalTab {
  id: "main" | "anmalan" | "attendees";
  label: string;
  content: React.ReactNode;
}

const TAB_HASH_TO_ID: Record<string, SeasonalTab["id"]> = {
  main: "main",
  anmalan: "anmalan",
  "attendee-list": "attendees",
  attendees: "attendees",
};

const TAB_ID_TO_HASH: Record<SeasonalTab["id"], string> = {
  main: "#/main",
  anmalan: "#/anmalan",
  attendees: "#/attendee-list",
};

interface ArsfestPalette {
  cardBg: string;
  border: string;
  text: string;
  buttonBg: string;
  buttonHoverBg: string;
  buttonActiveBg: string;
  rowHoverBg: string;
  fallbackCanvas: string;
  keepNavbar: boolean;
}

function getArsfestPalette(variant: ArsfestPaletteVariant): ArsfestPalette {
  if (variant === "forest-gold") {
    return {
      cardBg: "rgba(6, 56, 32, 0.85)",
      border: "#adb5bd",
      text: "#e9ecef",
      buttonBg: "#0a3925",
      buttonHoverBg: "#0d3927",
      buttonActiveBg: "#125236",
      rowHoverBg: "#495057",
      fallbackCanvas: "#000000",
      keepNavbar: false,
    };
  }
  if (variant === "emerald") {
    return {
      cardBg: "rgba(24, 58, 44, 0.86)",
      border: "var(--assoc-primary-lighter)",
      text: "#e9ecef",
      buttonBg: "var(--assoc-primary)",
      buttonHoverBg: "var(--assoc-primary-mid)",
      buttonActiveBg: "var(--assoc-primary-light)",
      rowHoverBg: "var(--assoc-primary-light)",
      fallbackCanvas: "#000000",
      keepNavbar: false,
    };
  }
  if (variant === "crimson") {
    return {
      cardBg: "rgba(17, 17, 14, 0.83)",
      border: "var(--assoc-primary-lighter)",
      text: "#f0f0f0",
      buttonBg: "var(--assoc-primary)",
      buttonHoverBg: "var(--assoc-primary-mid)",
      buttonActiveBg: "var(--assoc-primary-light)",
      rowHoverBg: "var(--assoc-primary-mid)",
      fallbackCanvas: "linear-gradient(180deg, #1f0709 0%, #5c1119 55%, #2e0a0d 100%)",
      keepNavbar: true,
    };
  }
  return {
    cardBg: "rgba(17, 17, 14, 0.83)",
    border: "var(--assoc-primary-lighter)",
    text: "#f0f0f0",
    buttonBg: "var(--assoc-primary)",
    buttonHoverBg: "var(--assoc-primary-mid)",
    buttonActiveBg: "var(--assoc-primary-light)",
    rowHoverBg: "var(--assoc-primary-mid)",
    fallbackCanvas: "#000000",
    keepNavbar: false,
  };
}

/**
 * Port of DaTe 2.0's flagship seasonal event templates:
 * - `arsfest_base.html` + `<assoc>/events/css/arsfest.css` (frosted dark gala + silver border + optional background art)
 * - `baal_detail.html` + `baal.css` (Kemistbaal frosted pearl cards + Josefin Slab + champagne buttons)
 * - `kk100_detail.html` + `kk100.css` (KK 100 midnight navy starry twinkling night sky + gold Prata serif)
 * - `tomtejakt.html` + `tomtejakt.css` (warm cream `#F2ECC6` + Mountains of Christmas + glowing evergreen)
 * - `wappmiddag.html` (floating balloons + festive spring gala shell)
 */
export function SeasonalEventShell({
  theme,
  association,
  title,
  titleShine,
  dateLabel,
  backgroundImageUrl: rawBackgroundImageUrl,
  tabs,
}: {
  theme: Exclude<SeasonalEventTheme, "default">;
  association: AssociationConfig;
  title: string;
  titleShine: boolean;
  dateLabel: string;
  backgroundImageUrl?: string | null;
  tabs: SeasonalTab[];
}) {
  const backgroundImageUrl = toSafeCssBackgroundUrl(rawBackgroundImageUrl);
  const [activeTab, setActiveTab] = React.useState<SeasonalTab["id"]>("main");
  const currentTab = tabs.find((t) => t.id === activeTab) ?? tabs[0];
  const availableTabIds = tabs.map((tab) => tab.id).join(",");
  const usesHashTabs = theme === "arsfest" || theme === "baal" || theme === "kk100";

  React.useEffect(() => {
    if (!usesHashTabs) return;
    const tabIds = new Set(availableTabIds.split(",").filter(Boolean));
    const syncFromHash = () => {
      const normalized = window.location.hash.replace(/^#\/?/, "").replace(/\/+$/, "");
      const mapped = TAB_HASH_TO_ID[normalized];
      if (mapped && tabIds.has(mapped)) {
        setActiveTab(mapped);
      } else {
        setActiveTab("main");
      }
    };
    if (window.location.hash) {
      syncFromHash();
    }
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, [usesHashTabs, availableTabIds]);

  function selectTab(id: SeasonalTab["id"]) {
    setActiveTab(id);
    if (usesHashTabs && typeof window !== "undefined") {
      window.history.replaceState(null, "", TAB_ID_TO_HASH[id]);
    }
  }

  if (theme === "tomtejakt") {
    return (
      <div
        className="min-h-screen w-full px-3 py-10 sm:px-6 sm:py-14"
        style={{
          backgroundColor: "#F2ECC6",
          color: "#292929",
          fontFamily: "'Mountains of Christmas', Georgia, cursive",
          ...(backgroundImageUrl
            ? {
                backgroundImage: `url("${backgroundImageUrl}")`,
                backgroundSize: "cover",
                backgroundPosition: "center center",
                backgroundAttachment: "fixed",
                backgroundRepeat: "no-repeat",
              }
            : {}),
        }}
      >
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Mountains+of+Christmas:wght@400;700&display=swap"
        />
        <div className="mx-auto max-w-3xl space-y-6">
          <div className="rounded-lg border-2 border-[#006c33]/30 bg-[#F2ECC6] p-6 text-center shadow-md sm:p-8">
            <div className="mb-3 flex items-center justify-center gap-4">
              <TreePine className="tomte-tree-glow h-12 w-12 text-[#006c33]" aria-hidden="true" />
              {association.branding.footerLogoUrl ? (
                <img
                  src={association.branding.footerLogoUrl}
                  alt={association.name}
                  className="max-h-16 w-auto object-contain"
                />
              ) : null}
              <TreePine className="tomte-tree-glow h-12 w-12 text-[#006c33]" aria-hidden="true" />
            </div>
            <h1
              className="text-4xl font-bold text-[#7c1d1d] sm:text-5xl"
              style={{ fontFamily: "'Mountains of Christmas', Georgia, cursive" }}
            >
              {title}
            </h1>
            <p
              className="mt-2 text-sm font-semibold text-zinc-700"
              style={{ fontFamily: "'Josefin Sans', sans-serif" }}
            >
              {dateLabel}
            </p>
          </div>

          <div
            className="assoc-light-panel space-y-8 rounded-lg border border-[#006c33]/25 bg-white/95 p-6 text-zinc-900 shadow-md sm:p-8"
            style={{ fontFamily: "'Josefin Sans', sans-serif" }}
          >
            {tabs.map((tab, index) => (
              <section
                key={tab.id}
                className={index > 0 ? "border-t border-[#006c33]/20 pt-6" : undefined}
              >
                {tab.content}
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (theme === "wappmiddag") {
    return (
      <div
        className="relative min-h-screen w-full overflow-x-hidden px-3 py-10 sm:px-6 sm:py-14"
        style={{
          ...(backgroundImageUrl
            ? {
                background: `url("${backgroundImageUrl}") center center / cover no-repeat fixed`,
              }
            : { background: "linear-gradient(160deg, #e8f3ee 0%, #f5f2e8 48%, #ddeae4 100%)" }),
          fontFamily: "'Comfortaa', 'Josefin Sans', sans-serif",
        }}
      >
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Comfortaa:wght@500;700&display=swap"
        />

        <div className="relative z-10 mx-auto max-w-3xl space-y-6">
          {/* Frosted header box with mirrored black line-art balloons matching wappmiddag.css */}
          <div className="relative overflow-hidden rounded-lg border-t-4 border-[var(--assoc-primary)] bg-[#ebebeb]/85 p-6 text-center text-zinc-900 shadow-xl backdrop-blur-md sm:p-10">
            {association.branding.seasonalAssets?.wappBalloonUrl ? (
              <>
                <img
                  src={association.branding.seasonalAssets.wappBalloonUrl}
                  alt=""
                  aria-hidden="true"
                  className="wapp-balloon pointer-events-none absolute left-3 top-3 hidden h-28 w-auto -scale-x-100 opacity-85 sm:block"
                />
                <img
                  src={association.branding.seasonalAssets.wappBalloonUrl}
                  alt=""
                  aria-hidden="true"
                  className="wapp-balloon-alt pointer-events-none absolute right-3 top-3 hidden h-28 w-auto opacity-85 sm:block"
                />
              </>
            ) : null}

            {association.branding.footerLogoUrl ? (
              <div className="mb-3 flex justify-center">
                <img
                  src={association.branding.footerLogoUrl}
                  alt={association.name}
                  className="max-h-16 w-auto object-contain"
                />
              </div>
            ) : null}

            <h1
              className="relative z-10 text-3xl font-bold tracking-wide text-zinc-900 sm:text-4xl"
              style={{ fontFamily: "'Comfortaa', 'Josefin Sans', sans-serif" }}
            >
              {title}
            </h1>
            <p className="relative z-10 mt-2 text-sm font-medium text-zinc-600">{dateLabel}</p>

            <div className="relative z-10 mt-6 flex flex-wrap justify-center gap-2">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={activeTab === tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`cursor-pointer rounded-md border px-4 py-2 text-sm font-bold transition-colors ${
                    activeTab === tab.id
                      ? "border-[var(--assoc-button-bg)] bg-[var(--assoc-button-bg)] text-[var(--assoc-button-fg)] shadow-xs"
                      : "border-zinc-400/60 bg-white/80 text-zinc-900 hover:bg-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="assoc-light-panel rounded-lg border-t-2 border-[var(--assoc-primary)] bg-white/92 p-6 text-zinc-900 shadow-xl backdrop-blur-md sm:p-8">
            {currentTab?.content}
          </div>
        </div>
      </div>
    );
  }

  if (theme === "baal") {
    return (
      <div
        data-seasonal-takeover="true"
        data-seasonal-theme="baal"
        className={`min-h-screen w-full px-3 pb-14 pt-[6vh] sm:px-6 sm:pt-[8vh] ${
          backgroundImageUrl ? "md:bg-fixed" : ""
        }`}
        style={{
          ...(backgroundImageUrl
            ? {
                backgroundColor: "#e8e2d5",
                backgroundImage: `url("${backgroundImageUrl}")`,
                backgroundPosition: "center center",
                backgroundRepeat: "no-repeat",
                backgroundSize: "cover",
              }
            : {
                background: "linear-gradient(160deg, #f3efe6 0%, #e7dfd0 48%, #dcd2be 100%)",
              }),
          fontFamily: "'Josefin Slab', Georgia, serif",
        }}
      >
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Josefin+Slab:ital,wght@0,600;0,700;1,600&display=swap"
        />
        <div className="mx-auto w-full max-w-[800px] space-y-4">
          <div>
            <Link
              to="/events"
              className="inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--assoc-primary)]/40 bg-[#ebebeb]/85 px-3 py-1.5 text-xs font-semibold text-zinc-900 shadow-xs backdrop-blur-md transition-opacity hover:opacity-90"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {m.events_back_to_events()}
            </Link>
          </div>

          <div className="rounded-md border-t-2 border-[var(--assoc-primary)] bg-[#ebebeb]/82 px-6 py-8 text-center text-zinc-900 shadow-lg backdrop-blur-md sm:px-10 sm:py-10">
            {association.branding.footerLogoUrl ? (
              <div className="mb-4 flex justify-center">
                <img
                  src={association.branding.footerLogoUrl}
                  alt={association.name}
                  className="max-h-24 w-auto object-contain"
                />
              </div>
            ) : null}

            <h1 className="text-4xl font-bold tracking-wide text-zinc-900 sm:text-5xl">
              <span className={titleShine ? "title-shine" : ""}>{title}</span>
            </h1>
            <p className="mt-2 text-sm font-semibold text-zinc-700">{dateLabel}</p>

            <nav
              aria-label="Event sections"
              className="mt-6 flex flex-wrap items-center justify-center gap-2.5"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-nav={tab.id}
                  aria-pressed={activeTab === tab.id}
                  onClick={() => selectTab(tab.id)}
                  className={`cursor-pointer rounded-[5px] px-4 py-2 text-sm font-bold shadow-sm transition-colors ${
                    activeTab === tab.id
                      ? "bg-[var(--assoc-button-bg)] text-[var(--assoc-button-fg)]"
                      : "bg-[#d4c5a4] text-zinc-900 hover:bg-[#c6b58f]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="assoc-light-panel rounded-md border-t-2 border-[var(--assoc-primary)] bg-[#f3f3f3]/88 px-5 py-6 text-zinc-900 shadow-lg backdrop-blur-md sm:px-8 sm:py-8">
            {currentTab?.content}
          </div>
        </div>
      </div>
    );
  }

  if (theme === "kk100") {
    const kk100Vars = {
      "--arsfest-card-bg": "rgba(3, 8, 38, 0.84)",
      "--arsfest-border": "#f3c26c",
      "--arsfest-text": "#f3c26c",
      "--arsfest-btn-bg": "#030826",
      "--arsfest-btn-hover-bg": "#d0af55",
      "--arsfest-btn-active-bg": "#f3c26c",
      "--arsfest-row-hover-bg": "rgba(243, 194, 108, 0.18)",
    } as React.CSSProperties;

    return (
      <div
        data-seasonal-takeover="true"
        data-seasonal-theme="kk100"
        className="arsfest-shell relative min-h-screen w-full overflow-x-hidden px-3 pb-14 pt-[6vh] sm:px-6 sm:pt-[8vh]"
        style={{
          backgroundColor: "#030826",
          backgroundImage: backgroundImageUrl
            ? `linear-gradient(180deg, rgba(3, 8, 38, 0.65) 0%, rgba(3, 8, 38, 0.88) 100%), url("${backgroundImageUrl}")`
            : "radial-gradient(ellipse at top, #0c174d 0%, #030826 65%, #010414 100%)",
          backgroundPosition: "center center",
          backgroundRepeat: "no-repeat",
          backgroundSize: "cover",
          fontFamily: "'Prata', Georgia, serif",
          ...kk100Vars,
        }}
      >
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Prata&display=swap" />
        <style>{KK100_STARFIELD_CSS}</style>
        <div
          aria-hidden="true"
          className="kk100-stars-layer pointer-events-none fixed inset-0 z-0 opacity-80"
        />
        <div
          aria-hidden="true"
          className="kk100-twinkle-layer pointer-events-none fixed inset-0 z-0"
        />

        <div className="relative z-10 mx-auto w-full max-w-[800px] space-y-4">
          <div>
            <Link
              to="/events"
              className="arsfest-card inline-flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-[#f3c26c] hover:text-[#030826]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {m.events_back_to_events()}
            </Link>
          </div>

          <div className="arsfest-card px-6 py-8 text-center sm:px-10 sm:py-10">
            {association.branding.footerLogoUrl ? (
              <div className="mb-4 flex justify-center">
                <img
                  src={association.branding.footerLogoUrl}
                  alt={association.name}
                  className={`max-h-28 w-auto object-contain ${
                    association.branding.invertFooterLogo ? "brightness-0 invert" : ""
                  }`}
                />
              </div>
            ) : null}

            <h1 className="kk100-title-glow text-4xl font-semibold tracking-wide text-[#f3c26c] sm:text-6xl">
              <span className={titleShine ? "title-shine-on-dark" : ""}>{title}</span>
            </h1>
            <p className="mt-2 text-sm text-[#f3c26c]/80">{dateLabel}</p>

            <nav
              aria-label="Event sections"
              className="mt-6 flex flex-wrap items-center justify-center gap-2.5"
            >
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-nav={tab.id}
                  aria-pressed={activeTab === tab.id}
                  onClick={() => selectTab(tab.id)}
                  className={`kk100-tab-btn cursor-pointer rounded-[5px] px-4 py-2.5 text-sm font-medium transition-colors ${
                    activeTab === tab.id ? "is-active" : ""
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          </div>

          <div className="arsfest-card arsfest-content px-5 py-6 sm:px-8 sm:py-8">
            {currentTab?.content}
          </div>
        </div>
      </div>
    );
  }

  // Flagship Årsfest (Annual Ball) frosted gala shell matching legacy arsfest_base.html + arsfest.css
  const arsfestPaletteVariant = association.branding.arsfestPalette ?? "default";
  const palette = getArsfestPalette(arsfestPaletteVariant);
  const seasonalAssets = association.branding.seasonalAssets;
  const logoSrc = seasonalAssets?.arsfestLogoUrl ?? association.branding.footerLogoUrl ?? null;
  const isLargeLogo = Boolean(seasonalAssets?.arsfestLargeLogo);
  const isCrimsonRounded = arsfestPaletteVariant === "crimson";
  const bgStyle: React.CSSProperties = backgroundImageUrl
    ? {
        backgroundColor: "#000000",
        backgroundImage: `url("${backgroundImageUrl}")`,
        backgroundPosition: "center center",
        backgroundRepeat: "no-repeat",
        backgroundSize: "cover",
      }
    : {
        background: palette.fallbackCanvas,
      };
  const cssVars = {
    "--arsfest-card-bg": palette.cardBg,
    "--arsfest-border": palette.border,
    "--arsfest-text": palette.text,
    "--arsfest-btn-bg": palette.buttonBg,
    "--arsfest-btn-hover-bg": palette.buttonHoverBg,
    "--arsfest-btn-active-bg": palette.buttonActiveBg,
    "--arsfest-row-hover-bg": palette.rowHoverBg,
  } as React.CSSProperties;

  return (
    <div
      data-seasonal-takeover={palette.keepNavbar ? undefined : "true"}
      className={`arsfest-shell min-h-screen w-full px-3 pb-14 pt-[6vh] sm:px-6 sm:pt-[8vh] ${
        backgroundImageUrl ? "md:bg-fixed" : ""
      }`}
      style={{ ...bgStyle, ...cssVars }}
    >
      <div className="mx-auto w-full max-w-[800px] space-y-4">
        {!palette.keepNavbar ? (
          <div>
            <Link
              to="/events"
              className="arsfest-card inline-flex items-center gap-1.5 rounded-[5px] px-3 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {m.events_back_to_events()}
            </Link>
          </div>
        ) : null}
        {/* Frosted gala header card matching legacy .content.header-box */}
        <div
          className={`arsfest-card px-6 py-8 text-center sm:px-10 sm:py-10 ${
            isCrimsonRounded ? "rounded-[14px]" : ""
          }`}
        >
          {logoSrc ? (
            <div className="mb-4 flex justify-center">
              <img
                src={logoSrc}
                alt={seasonalAssets?.arsfestLogoAlt ?? association.name}
                className={
                  isLargeLogo
                    ? "h-[200px] w-[200px] object-contain sm:h-[260px] sm:w-[260px]"
                    : `max-h-28 w-auto object-contain ${
                        association.branding.invertFooterLogo ? "brightness-0 invert" : ""
                      }`
                }
              />
            </div>
          ) : null}

          <h1 className="text-4xl font-semibold tracking-wide sm:text-6xl">
            <span className={titleShine ? "title-shine-on-dark" : ""}>{title}</span>
          </h1>

          <nav
            aria-label="Event sections"
            className="mt-5 flex flex-wrap items-center justify-center gap-2.5"
          >
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                data-nav={tab.id}
                aria-pressed={activeTab === tab.id}
                onClick={() => selectTab(tab.id)}
                className={`arsfest-tab-btn cursor-pointer rounded-[5px] px-3.5 py-2.5 text-sm font-medium transition-all ${
                  activeTab === tab.id ? "is-active" : ""
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        {/* Active gala content panel rendered directly on the frosted dark card */}
        <div
          className={`arsfest-card arsfest-content px-5 py-6 sm:px-8 sm:py-8 ${
            isCrimsonRounded ? "rounded-[14px]" : ""
          }`}
        >
          {currentTab?.content}
        </div>
      </div>
    </div>
  );
}
