import { createFileRoute, getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import { GraduationCap, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { AlumniSectionNav } from "@/features/alumni/AlumniSectionNav";
import {
  addAlumniRecipientFn,
  deleteAlumniRecipientFn,
  listAlumniRecipientsAdminPageFn,
} from "@/features/alumni/server-fns";

type RecipientsSearch = { q?: string; page?: number };

const alumniRouteApi = getRouteApi("/admin/alumni");

export const Route = createFileRoute("/admin/alumni/")({
  validateSearch: (search: Record<string, unknown>): RecipientsSearch => {
    const out: RecipientsSearch = {};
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
    if (!permissions.has("alumni.recipient.view")) return null;
    const directory = await listAlumniRecipientsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAddRecipient: permissions.has("alumni.recipient.add"),
      canDeleteRecipient: permissions.has("alumni.recipient.delete"),
    };
  },
  component: AdminAlumniRecipientsPage,
});

function AdminAlumniRecipientsPage() {
  const data = Route.useLoaderData();
  const access = alumniRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [adding, setAdding] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view the alumni mailing list.")}
        </p>
      </div>
    );
  }

  const { directory, canAddRecipient, canDeleteRecipient } = data;

  function updateSearch(patch: Partial<RecipientsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: RecipientsSearch = { ...prev, ...patch };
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

  async function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      await addAlumniRecipientFn({ data: { email } });
      setEmail("");
      setAdding(false);
      await router.invalidate();
      setNotice({ tone: "success", message: translateAdminPhrase("Alumni address added.") });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not add the alumni address."),
      });
    } finally {
      setBusy(false);
    }
  }

  async function remove(recipient: (typeof directory.items)[number]) {
    setNotice(null);
    setBusy(true);
    try {
      const result = await deleteAlumniRecipientFn({ data: { id: recipient.id } });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("The alumni address could not be found."),
        });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: translateAdminPhrase('Address "{email}" removed.').replace(
          "{email}",
          recipient.email,
        ),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not remove the alumni address."),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<GraduationCap className="h-7 w-7" />}
        title="Alumni"
        description={translateAdminPhrase(
          "Manage the alumni mailing list and review signup and update submissions.",
        )}
      />
      <AlumniSectionNav active="recipients" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="alumni-recipient-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="alumni-recipient-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search email address")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} address" : "{count} addresses",
        ).replace("{count}", String(directory.totalCount))}
        activeFilters={
          search.q
            ? [
                {
                  key: "q",
                  label: translateAdminPhrase("Search: {query}").replace("{query}", search.q),
                  onRemove: clearSearch,
                },
              ]
            : []
        }
        onClearFilters={clearSearch}
      />

      <AdminSection
        icon={<GraduationCap className="h-4 w-4" />}
        title="Mailing list"
        description={translateAdminPhrase("These addresses receive alumni notification emails.")}
        actions={
          canAddRecipient && !adding ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAdding(true);
                setNotice(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add address")}
            </Button>
          ) : null
        }
      >
        {adding ? (
          <form
            onSubmit={add}
            className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
          >
            <label className="admin-label min-w-[260px] flex-1" htmlFor="alumni-email">
              {translateAdminPhrase("Email")}
              <Input
                id="alumni-email"
                type="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="alumni@example.org"
              />
              <span className="admin-help">
                {translateAdminPhrase("The address is stored in lowercase.")}
              </span>
            </label>
            <Button type="submit" disabled={busy}>
              {translateAdminPhrase(busy ? "Adding..." : "Add address")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                setEmail("");
              }}
            >
              {translateAdminPhrase("Cancel")}
            </Button>
          </form>
        ) : null}

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<GraduationCap className="h-5 w-5" />}
            title={translateAdminPhrase(
              search.q ? "No addresses match this search" : "No alumni recipients yet",
            )}
            description={translateAdminPhrase(
              search.q
                ? "Try a different email address."
                : "Add the addresses that should receive alumni notifications.",
            )}
            action={
              search.q ? (
                <Button type="button" size="sm" variant="outline" onClick={clearSearch}>
                  {translateAdminPhrase("Clear search")}
                </Button>
              ) : canAddRecipient && !adding ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add address")}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Email")}
                  </th>
                  {canDeleteRecipient ? (
                    <th scope="col" className="px-4 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((recipient) => (
                  <tr key={recipient.id} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3 font-medium break-all text-stone-900">
                      {recipient.email}
                    </td>
                    {canDeleteRecipient ? (
                      <td className="px-4 py-3">
                        <div className="flex justify-end">
                          <AdminDeleteAction
                            layout="inline"
                            label={translateAdminPhrase("Delete")}
                            confirmLabel={translateAdminPhrase("Confirm")}
                            prompt={translateAdminPhrase("Remove recipient?")}
                            disabled={busy}
                            onConfirm={() => remove(recipient)}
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
          itemLabel={translateAdminPhrase("addresses")}
          embedded
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </AdminSection>
    </div>
  );
}
