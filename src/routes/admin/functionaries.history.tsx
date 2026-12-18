import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, History } from "lucide-react";
import * as React from "react";
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { AdminMemberPicker } from "@/components/admin/member-picker";
import { translateAdminPhrase } from "@/features/admin/copy";
import { FunctionariesSectionNav } from "@/features/functionaries/FunctionariesSectionNav";
import {
  listFunctionaryAssignmentOptionsAdminFn,
  listMemberFunctionaryHistoryFn,
} from "@/features/functionaries/server-fns";
import { functionarySectionLabel } from "@/features/functionaries/validation";

type HistorySearch = { memberId?: string };

const functionariesRouteApi = getRouteApi("/admin/functionaries");

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "roleTitleSv" | "roleTitleEn" | "roleTitleFi"> = {
  sv: "roleTitleSv",
  en: "roleTitleEn",
  fi: "roleTitleFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export const Route = createFileRoute("/admin/functionaries/history")({
  validateSearch: (search: Record<string, unknown>): HistorySearch =>
    typeof search.memberId === "string" && search.memberId.trim()
      ? { memberId: search.memberId.trim() }
      : {},
  loaderDeps: ({ search }) => ({ memberId: search.memberId }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("functionaries.assignment.view")) return null;
    const canViewMembers = permissions.has("members.member.view");
    const [options, history] = await Promise.all([
      canViewMembers
        ? listFunctionaryAssignmentOptionsAdminFn({
            data: { includeMembers: true, includeRolesAndYears: false },
          })
        : Promise.resolve({ roles: [], members: [], years: [] }),
      deps.memberId ? listMemberFunctionaryHistoryFn({ data: deps.memberId }) : Promise.resolve([]),
    ]);
    return { options, history, selectedMemberId: deps.memberId ?? "" };
  },
  component: AdminFunctionaryHistoryPage,
});

function AdminFunctionaryHistoryPage() {
  const data = Route.useLoaderData();
  const access = functionariesRouteApi.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          You do not have permission to view functionary history.
        </p>
      </div>
    );
  }

  const { options, history, selectedMemberId } = data;

  function selectMember(memberId: string) {
    void navigate({
      to: "/admin/functionaries/history",
      search: memberId ? { memberId } : {},
    });
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<History className="h-7 w-7" />}
        title="Functionary history"
        description="Inspect all board, tutor, and committee roles for one member across years."
        back={
          <Link
            to="/admin/functionaries"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Roles")}
          </Link>
        }
      />
      <FunctionariesSectionNav active="history" {...access} />

      <AdminSection
        icon={<History className="h-4 w-4" />}
        title="Member functionary history"
        description="Choose a member to see every recorded functionary role."
      >
        <div className="max-w-md">
          <div className="admin-label">
            <label htmlFor="functionary-history-member">{translateAdminPhrase("Member")}</label>
            <AdminMemberPicker
              id="functionary-history-member"
              value={selectedMemberId}
              initialMembers={options.members}
              placeholderOption={translateAdminPhrase("Select member...")}
              onChange={(id) => selectMember(id)}
            />
          </div>
          {options.members.length === 0 ? (
            <p className="admin-help">
              No members are available. You need member view permission to search the member
              directory.
            </p>
          ) : null}
        </div>

        <div className="mt-5">
          {!selectedMemberId ? (
            <p className="text-sm text-stone-500">
              Select a member to inspect all board, tutor, and committee roles across years.
            </p>
          ) : history.length === 0 ? (
            <AdminEmptyState
              icon={<History className="h-5 w-5" />}
              title="No recorded functionary roles"
              description="This member has not been assigned any functionary roles yet."
            />
          ) : (
            <>
              <div className="mb-3">
                <span className="admin-label">Role title language</span>
                <LanguageTabs
                  label="Role title language"
                  languages={["sv", "en", "fi"]}
                  active={activeLanguage}
                  onChange={setActiveLanguage}
                  filled={{
                    sv: history.some((entry) => Boolean(entry.roleTitleSv)),
                    en: history.some((entry) => Boolean(entry.roleTitleEn)),
                    fi: history.some((entry) => Boolean(entry.roleTitleFi)),
                  }}
                />
              </div>
              <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
                <table className="w-full text-left text-sm md:min-w-[420px]">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                      <th scope="col" className="px-4 py-3">
                        {translateAdminPhrase("Year")}
                      </th>
                      <th scope="col" className="px-4 py-3">
                        Role ({LANGUAGE_LABEL[activeLanguage]})
                      </th>
                      <th scope="col" className="hidden px-4 py-3 md:table-cell">
                        {translateAdminPhrase("Section")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {history.map((entry) => (
                      <tr key={entry.id} className="hover:bg-stone-50/80">
                        <td className="px-4 py-3 font-mono text-xs font-semibold text-stone-700">
                          {entry.year}
                        </td>
                        <td className="px-4 py-3 font-medium text-stone-900">
                          {entry[TITLE_BY_LANGUAGE[activeLanguage]] || entry.roleTitleSv}
                        </td>
                        <td className="hidden px-4 py-3 md:table-cell">
                          <AdminStatusBadge
                            tone={entry.isBoard ? "info" : entry.isTutor ? "warning" : "neutral"}
                          >
                            {functionarySectionLabel(entry)}
                          </AdminStatusBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </AdminSection>
    </div>
  );
}
