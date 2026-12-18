import { createFileRoute, getRouteApi, Link, notFound, useNavigate } from "@tanstack/react-router";
import * as React from "react";
import { listPublicFunctionariesFn } from "@/features/functionaries/server-fns";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/members/functionaries")({
  validateSearch: (search: Record<string, unknown>): { year?: number | "all"; roleId?: string } => {
    const out: { year?: number | "all"; roleId?: string } = {};
    if (search.year === "all") {
      out.year = "all";
    } else if (typeof search.year === "number" && Number.isInteger(search.year)) {
      out.year = search.year;
    } else if (typeof search.year === "string" && /^\d{4}$/.test(search.year)) {
      out.year = Number.parseInt(search.year, 10);
    }
    if (typeof search.roleId === "number" && Number.isInteger(search.roleId)) {
      out.roleId = String(search.roleId);
    } else if (
      typeof search.roleId === "string" &&
      search.roleId.trim() &&
      search.roleId !== "all"
    ) {
      out.roleId = search.roleId.trim();
    } else if (typeof search.role === "number" && Number.isInteger(search.role)) {
      out.roleId = String(search.role);
    } else if (typeof search.role === "string" && search.role.trim() && search.role !== "all") {
      out.roleId = search.role.trim();
    }
    return out;
  },
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const data = await listPublicFunctionariesFn({ data: deps });
    if (!data.enabled) throw notFound();
    return data;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Funktionärer", en: "Functionaries", fi: "Toimihenkilöt" },
      matches,
    ),
  component: FunctionariesPage,
});

type FunctionariesData = Extract<
  Awaited<ReturnType<typeof listPublicFunctionariesFn>>,
  { enabled: true }
>;
type FunctionaryEntry = FunctionariesData["sections"]["board"][number];

interface GroupedRoleBlock {
  role: FunctionaryEntry["role"];
  members: FunctionaryEntry[];
}

function groupByRole(entries: FunctionaryEntry[]): GroupedRoleBlock[] {
  const byRole = new Map<string, GroupedRoleBlock>();
  for (const entry of entries) {
    const existing = byRole.get(entry.role.id);
    if (existing) {
      existing.members.push(entry);
    } else {
      byRole.set(entry.role.id, { role: entry.role, members: [entry] });
    }
  }
  return Array.from(byRole.values());
}

const LABELS = {
  sv: {
    heading: "Funktionärer",
    allYears: "Alla år",
    chooseYear: "Välj ett år:",
    chooseRole: "Välj en post:",
    allRoles: "Alla poster",
    filter: "Filtrera",
    signInHint: "Logga in för att bläddra bland tidigare år och filtrera på post.",
    board: "Styrelsen",
    tutors: "Tutorer",
    other: "Övriga Funktionärer",
    empty: "Inga funktionärer hittades...",
    contactPrefix: "Vid eventuella frågor kan styrelsen kontaktas via",
  },
  en: {
    heading: "Functionaries",
    allYears: "All years",
    chooseYear: "Choose a year:",
    chooseRole: "Choose a role:",
    allRoles: "All roles",
    filter: "Filter",
    signInHint: "Sign in to browse previous years and filter by role.",
    board: "Board",
    tutors: "Tutors",
    other: "Other Functionaries",
    empty: "No functionaries found...",
    contactPrefix: "For any questions, please contact the board at",
  },
  fi: {
    heading: "Toimihenkilöt",
    allYears: "Kaikki vuodet",
    chooseYear: "Valitse vuosi:",
    chooseRole: "Valitse virka:",
    allRoles: "Kaikki virat",
    filter: "Suodata",
    signInHint: "Kirjaudu sisään selataksesi aiempia vuosia ja suodattaaksesi viran mukaan.",
    board: "Hallitus",
    tutors: "Tuutorit",
    other: "Muut toimihenkilöt",
    empty: "Toimihenkilöitä ei löytynyt...",
    contactPrefix: "Kysymyksissä hallitukseen voi ottaa yhteyttä osoitteessa",
  },
} as const;

function FunctionariesPage() {
  const { association } = rootRouteApi.useLoaderData();
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const t = LABELS[locale] ?? LABELS.sv;
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  const [yearDraft, setYearDraft] = React.useState<string>(
    data.allYears ? "all" : String(data.year),
  );
  const [roleDraft, setRoleDraft] = React.useState<string>(data.roleId ?? "all");

  React.useEffect(() => {
    setYearDraft(data.allYears ? "all" : String(data.year));
    setRoleDraft(data.roleId ?? "all");
  }, [data.allYears, data.year, data.roleId]);

  const boardGroups = groupByRole(data.sections.board);
  const tutorGroups = groupByRole(data.sections.tutor);
  const otherGroups = groupByRole(data.sections.other);

  const sections = [
    { key: "board", heading: t.board, groups: boardGroups },
    { key: "tutor", heading: t.tutors, groups: tutorGroups },
    { key: "other", heading: t.other, groups: otherGroups },
  ].filter((section) => section.groups.length > 0);

  function handleFilterSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void navigate({
      to: "/members/functionaries",
      search: {
        year: yearDraft === "all" ? "all" : Number.parseInt(yearDraft, 10),
        roleId: roleDraft !== "all" ? roleDraft : undefined,
      },
    });
  }

  const panelClass = isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[#eaeaea]"
    : "assoc-light-panel bg-white text-zinc-900";

  const roleCardClass = isDarkSurface
    ? "rounded-[5px] border border-[#eaeaea]/40 bg-transparent p-4"
    : "rounded-[5px] border border-zinc-300 bg-transparent p-4";

  const roleHeadingClass = isDarkSurface
    ? "text-[1.25rem] font-normal leading-snug text-[#c7c7c7]"
    : "text-[1.25rem] font-normal leading-snug text-zinc-600";

  return (
    <div className="mx-auto max-w-[800px] py-2 sm:py-4">
      <div className={`rounded-[5px] p-5 sm:p-6 ${panelClass}`}>
        <h1 className="text-[2rem] font-normal leading-tight">
          {t.heading} {data.allYears ? t.allYears : data.year}
        </h1>

        {data.canFilter ? (
          <form onSubmit={handleFilterSubmit} className="mt-3 space-y-2.5">
            <div>
              <label htmlFor="functionary-year" className="mb-1 block text-sm">
                {t.chooseYear}
              </label>
              <select
                id="functionary-year"
                name="year"
                value={yearDraft}
                onChange={(e) => setYearDraft(e.target.value)}
                className="w-full rounded-[5px] border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900"
              >
                <option value="all">{t.allYears}</option>
                {data.availableYears.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="functionary-role" className="mb-1 block text-sm">
                {t.chooseRole}
              </label>
              <select
                id="functionary-role"
                name="role"
                value={roleDraft}
                onChange={(e) => setRoleDraft(e.target.value)}
                className="w-full rounded-[5px] border border-zinc-300 bg-white px-3 py-2 text-base text-zinc-900"
              >
                <option value="all">{t.allRoles}</option>
                {data.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {pickLocalizedText(
                      { sv: role.titleSv, en: role.titleEn, fi: role.titleFi },
                      locale,
                    )}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              className="cursor-pointer rounded-[5px] bg-[var(--assoc-button-bg)] px-5 py-2 text-base font-medium text-[var(--assoc-button-fg)] transition-opacity hover:opacity-90"
            >
              {t.filter}
            </button>
          </form>
        ) : (
          <p className="mt-2 text-sm opacity-75">
            <Link className="underline" to="/login" search={{ redirect: "/members/functionaries" }}>
              {t.signInHint}
            </Link>
          </p>
        )}

        <div className="mt-6 space-y-8">
          {sections.length === 0 ? (
            <p className="text-base">{t.empty}</p>
          ) : (
            sections.map((section) => (
              <section key={section.key}>
                <h2 className="mb-3 text-[1.85rem] font-normal leading-tight">{section.heading}</h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {section.groups.map((group) => (
                    <div key={group.role.id} className={roleCardClass}>
                      <h3 className={roleHeadingClass}>
                        {pickLocalizedText(
                          {
                            sv: group.role.titleSv,
                            en: group.role.titleEn,
                            fi: group.role.titleFi,
                          },
                          locale,
                        )}
                      </h3>
                      <ul className="mt-2 space-y-0.5 text-base leading-relaxed">
                        {group.members.map((member) => (
                          <li key={member.id}>
                            {member.displayName}
                            {data.allYears ? ` (${member.year})` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>

        <p className="mt-8 text-sm opacity-85">
          {t.contactPrefix}{" "}
          <a
            href={`mailto:${association.email}`}
            className="text-[var(--assoc-link)] hover:text-[var(--assoc-link-hover)] hover:underline"
          >
            {association.email}
          </a>
          .
        </p>
      </div>
    </div>
  );
}
