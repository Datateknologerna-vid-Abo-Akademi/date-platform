import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import type * as React from "react";

const SNOWFLAKES = [
  { glyph: "❅", left: "4%", delayFall: "0s", delayShake: "0s" },
  { glyph: "❅", left: "14%", delayFall: "1s", delayShake: "1s" },
  { glyph: "❆", left: "24%", delayFall: "6s", delayShake: "0.5s" },
  { glyph: "❄", left: "34%", delayFall: "4s", delayShake: "2s" },
  { glyph: "❅", left: "44%", delayFall: "2s", delayShake: "2s" },
  { glyph: "❆", left: "55%", delayFall: "8s", delayShake: "3s" },
  { glyph: "❄", left: "65%", delayFall: "6s", delayShake: "2s" },
  { glyph: "❅", left: "75%", delayFall: "2.5s", delayShake: "1s" },
  { glyph: "❆", left: "84%", delayFall: "1s", delayShake: "0s" },
  { glyph: "❄", left: "92%", delayFall: "3s", delayShake: "1.5s" },
];

export const LUCIA_HEAD = {
  meta: [{ title: "Lucia - Kemistklubben vid Åbo Akademi" }],
  links: [
    {
      rel: "stylesheet",
      href: "https://fonts.googleapis.com/css2?family=Mountains+of+Christmas:wght@400;700&display=swap",
    },
  ],
};

export function LuciaShell({
  heading = "Lucia - Kemistklubben vid Åbo Akademi",
  topRight,
  backTo = "/",
  backLabel = "Tillbaka",
  children,
}: {
  heading?: string | null;
  topRight?: React.ReactNode;
  backTo?: "/" | "/lucia" | "/lucia/candidates";
  backLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="relative min-h-screen w-full overflow-x-hidden px-4 py-10 sm:py-14"
      style={{
        backgroundColor: "#960014",
        color: "#960014",
        fontFamily: "'Mountains of Christmas', Georgia, cursive",
      }}
    >
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        {SNOWFLAKES.map((flake) => (
          <div
            key={flake.left}
            className="lucia-snowflake"
            style={{
              left: flake.left,
              animationDelay: `${flake.delayFall}, ${flake.delayShake}`,
            }}
          >
            {flake.glyph}
          </div>
        ))}
      </div>

      <div
        className="relative z-10 mx-auto max-w-[800px] rounded-[5px] bg-[#eeeeee] px-5 py-8 text-center sm:px-14 sm:py-10"
        style={{
          border: "5px solid rgba(235, 177, 53, 0.64)",
          boxShadow: "0 0 0 7px #00873E, 0 20px 50px rgba(0, 0, 0, 0.35)",
        }}
      >
        <div className="mb-4 flex items-center justify-between text-base">
          <Link
            to={backTo}
            className="inline-flex items-center gap-1.5 font-bold text-[#00873E] transition-colors hover:text-[#00642f]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{backLabel}</span>
          </Link>
          {topRight ?? null}
        </div>

        {heading ? (
          <h1 className="text-3xl font-bold leading-snug sm:text-5xl">{heading}</h1>
        ) : null}

        {children}
      </div>
    </div>
  );
}

export function LuciaLoginGate({ redirectPath }: { redirectPath: string }) {
  return (
    <div className="mt-8 space-y-4 py-6 text-center">
      <p className="text-2xl font-bold">Logga in för att fortsätta.</p>
      <Link
        to="/login"
        search={{ redirect: redirectPath }}
        className="inline-block rounded-md bg-[#00873E] px-5 py-2 text-lg font-bold text-white shadow-xs transition-colors hover:bg-[#00642f]"
      >
        Logga in
      </Link>
    </div>
  );
}
