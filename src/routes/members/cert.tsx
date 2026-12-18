import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import {
  Asterisk,
  Atom,
  Award,
  CheckCircle2,
  Cog,
  Disc,
  Frown,
  LogIn,
  Smile,
  Snowflake,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { getOwnMemberProfileFn } from "@/features/members/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/members/cert")({
  loader: async () => getOwnMemberProfileFn().catch(() => null),
  head: () => ({
    meta: [{ title: m.cert_title({}, { locale: getActiveLocale() }) }],
  }),
  component: MembershipCertificatePage,
});

function formatHelsinkiWallClock(date: Date): string {
  const parts = new Intl.DateTimeFormat("fi-FI", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("day")}.${get("month")}.${get("year")} ${get("hour")}:${get("minute")}:${get("second")}`;
}

/**
 * Digital Membership Card / Medlemspass (`templates/common/members/certificate.html`).
 * Features live 500ms-ticking anti-screenshot clock, spinning crest emblem,
 * and color-coded status banner (green = active, orange = supporting, red = inactive).
 */
function MembershipCertificatePage() {
  const { association } = rootRouteApi.useLoaderData();
  const profile = Route.useLoaderData();
  const [now, setNow] = useState<Date | null>(null);
  const clockText = now ? formatHelsinkiWallClock(now) : "";

  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 500);
    return () => window.clearInterval(timer);
  }, []);

  if (!profile) {
    return (
      <div className="mx-auto max-w-md py-10 text-center">
        <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-8 text-[var(--card-foreground)] shadow-xs">
          <h1 className="text-2xl font-bold text-[var(--card-foreground)]">{m.cert_title()}</h1>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">
            {m.cert_login_prompt({ association: association.name })}
          </p>
          <Link
            to="/login"
            search={{ redirect: "/members/cert" }}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-[var(--assoc-button-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--assoc-button-fg)] hover:opacity-90"
          >
            <LogIn className="h-4 w-4" />
            <span>{m.nav_login()}</span>
          </Link>
        </div>
      </div>
    );
  }

  const isActive = profile.hasActiveSubscription;
  const isSupporting = isActive && profile.permissionProfile === "supporting";
  const weekday = now
    ? now.toLocaleDateString("en-US", { weekday: "short", timeZone: "Europe/Helsinki" })
    : "";
  const DailyIcon =
    (
      {
        Mon: Atom,
        Tue: Asterisk,
        Wed: Smile,
        Thu: Award,
        Fri: Cog,
        Sat: Disc,
        Sun: Snowflake,
      } as Record<string, typeof Award>
    )[weekday] ?? Award;

  const bannerColor = !isActive ? "#8d1f1f" : isSupporting ? "#b45309" : "#1f8d1f";

  return (
    <div className="mx-auto max-w-md py-4">
      <div className="assoc-light-panel overflow-hidden rounded-xl border border-zinc-200 bg-white text-center shadow-lg">
        {/* Live verification banner */}
        <div
          className="relative flex h-[260px] flex-col items-center justify-between px-4 py-4 text-white"
          style={{ backgroundColor: bannerColor }}
        >
          <div>
            <h1 className="text-2xl font-bold tracking-wide">{association.name}</h1>
            <div
              id="clock-wrapper"
              className="mt-1 font-mono text-lg font-semibold tabular-nums tracking-wider"
              aria-live="off"
            >
              {clockText || "..."}
            </div>
          </div>

          <div className="my-2 flex items-center justify-center">
            {isActive ? (
              <DailyIcon
                className="cert-spin h-20 w-20 text-white drop-shadow"
                aria-hidden="true"
              />
            ) : (
              <Frown className="h-20 w-20 text-white/95" aria-hidden="true" />
            )}
          </div>

          <div className="flex items-center gap-1.5 text-sm font-bold uppercase tracking-wider">
            {isActive ? (
              <>
                <CheckCircle2 className="h-7 w-7 text-white" aria-hidden="true" />
                <span>{m.cert_valid()}</span>
              </>
            ) : (
              <>
                <XCircle className="h-7 w-7 text-white" aria-hidden="true" />
                <span>{m.cert_inactive()}</span>
              </>
            )}
          </div>
        </div>

        {/* Member details */}
        <div className="space-y-2 p-6 text-zinc-900">
          <p className="text-base font-bold">
            {profile.membershipTypeName ?? m.cert_title()} -{" "}
            {isActive ? m.cert_valid() : m.cert_inactive()}
          </p>
          {profile.subscriptionExpiresAt && (
            <p>
              {m.cert_valid_until({
                date: new Date(profile.subscriptionExpiresAt).toLocaleDateString("fi-FI", {
                  timeZone: "Europe/Helsinki",
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                }),
              })}
            </p>
          )}
          <p className="text-xl font-semibold">
            {profile.firstName || profile.lastName
              ? `${profile.firstName ?? ""} ${profile.lastName ?? ""}`.trim()
              : profile.name}
          </p>
          {profile.username ? <p className="text-sm text-zinc-500">@{profile.username}</p> : null}
          <div className="pt-3">
            <Link
              to="/members/profile"
              className="text-xs font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {m.cert_back()}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
