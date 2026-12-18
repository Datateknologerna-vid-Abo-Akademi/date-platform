import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Search, Users } from "lucide-react";
import * as React from "react";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { AttendanceSectionNav } from "@/features/attendance/AttendanceSectionNav";
import {
  deleteAttendanceNonMemberAdminFn,
  listAttendanceNonMembersAdminPageFn,
} from "@/features/attendance/server-fns";

type GuestsSearch = { q?: string; page?: number };

const attendanceRouteApi = getRouteApi("/admin/attendance");

export const Route = createFileRoute("/admin/attendance/guests")({
  validateSearch: (search: Record<string, unknown>): GuestsSearch => {
    const out: GuestsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.page = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({ query: search.q, page: search.page ?? 1 }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("attendance.non_member.view")) return null;
    const directory = await listAttendanceNonMembersAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canDelete: permissions.has("attendance.non_member.delete"),
    };
  },
  component: AdminAttendanceGuestsPage,
});

function AdminAttendanceGuestsPage() {
  const data = Route.useLoaderData();
  const attendanceAccess = attendanceRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          You do not have permission to view non-member guests.
        </AdminNotice>
      </div>
    );
  }

  const { directory, canDelete } = data;

  function updateSearch(patch: Partial<GuestsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: GuestsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.page || next.page <= 1) delete next.page;
        return next;
      },
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined });
  }

  function clearSearch() {
    setQueryInput("");
    void navigate({ search: () => ({}) });
  }

  async function removeGuest(guest: (typeof directory.items)[number]) {
    setNotice(null);
    setBusyId(guest.id);
    try {
      const result = await deleteAttendanceNonMemberAdminFn({ data: { id: guest.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "The guest record could not be found." });
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: `Guest "${guest.name}" deleted.` });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the guest record." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<Users className="h-7 w-7" />}
        title="Non-member guests"
        description="Guest names remembered for non-member check-ins. Deleting a guest also removes their check-in records."
        back={
          <Link
            to="/admin/attendance"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Attendance")}
          </Link>
        }
      />
      <AttendanceSectionNav active="guests" {...attendanceAccess} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="attendance-guest-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="attendance-guest-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search guest name"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "guest" : "guests"}`}
        activeFilters={
          search.q
            ? [
                {
                  key: "q",
                  label: `Search: ${search.q}`,
                  onRemove: clearSearch,
                },
              ]
            : []
        }
        onClearFilters={clearSearch}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Guest records</h2>
          <p className="text-xs text-stone-500">
            Names can be reused when checking in non-member guests. Delete records you no longer
            need.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Users className="h-5 w-5" />}
            title={search.q ? "No guests match this search" : "No non-member guests yet"}
            description={
              search.q
                ? "Try a different guest name."
                : "Guest names appear here after a non-member is checked in at an event."
            }
            action={
              search.q ? (
                <Button type="button" size="sm" variant="outline" onClick={clearSearch}>
                  {translateAdminPhrase("Clear search")}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    Guest
                  </th>
                  {canDelete ? (
                    <th scope="col" className="px-5 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((guest) => (
                  <tr key={guest.id} className="hover:bg-stone-50/80">
                    <td className="px-5 py-4">
                      <p className="font-medium text-stone-900">{guest.name}</p>
                      <p className="text-xs text-stone-500">{guest.normalizedName}</p>
                    </td>
                    {canDelete ? (
                      <td className="px-5 py-4">
                        <div className="flex justify-end">
                          <AdminDeleteAction
                            layout="inline"
                            label={translateAdminPhrase("Delete")}
                            confirmLabel={translateAdminPhrase("Confirm")}
                            prompt="Delete guest?"
                            disabled={busyId !== null}
                            onConfirm={() => removeGuest(guest)}
                          />
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="guests"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
