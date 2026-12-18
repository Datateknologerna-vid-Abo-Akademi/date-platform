import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Mail, Plus } from "lucide-react";
import * as React from "react";
import {
  AdminClearFiltersButton,
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { HarassmentSectionNav } from "@/features/harassment/HarassmentSectionNav";
import {
  addHarassmentRecipientFn,
  deleteHarassmentRecipientFn,
  listHarassmentRecipientsAdminPageFn,
  setHarassmentRecipientActiveFn,
} from "@/features/harassment/server-fns";

type RecipientsSearch = {
  recipientQ?: string;
  recipientActive?: "active" | "paused";
  recipientPage?: number;
};

const harassmentRouteApi = getRouteApi("/admin/harassment");

export const Route = createFileRoute("/admin/harassment/recipients")({
  validateSearch: (search: Record<string, unknown>): RecipientsSearch => {
    const out: RecipientsSearch = {};
    if (typeof search.recipientQ === "string" && search.recipientQ.trim()) {
      out.recipientQ = search.recipientQ.trim();
    }
    if (search.recipientActive === "active" || search.recipientActive === "paused") {
      out.recipientActive = search.recipientActive;
    }
    const rawPage =
      typeof search.recipientPage === "number"
        ? search.recipientPage
        : typeof search.recipientPage === "string"
          ? Number.parseInt(search.recipientPage, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.recipientPage = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.recipientQ,
    active: search.recipientActive ?? "all",
    page: search.recipientPage ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("harassment.recipient.change")) return null;
    const directory = await listHarassmentRecipientsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return { directory };
  },
  component: AdminHarassmentRecipientsPage,
});

function AdminHarassmentRecipientsPage() {
  const data = Route.useLoaderData();
  const access = harassmentRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.recipientQ ?? "");
  const [adding, setAdding] = React.useState(false);
  const [newRecipient, setNewRecipient] = React.useState("");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setQueryInput(search.recipientQ ?? "");
  }, [search.recipientQ]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          You do not have permission to manage harassment contact recipients.
        </p>
      </div>
    );
  }

  const { directory } = data;

  function updateSearch(patch: Partial<RecipientsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: RecipientsSearch = { ...prev, ...patch };
        if (resetPage) delete next.recipientPage;
        if (!next.recipientQ) delete next.recipientQ;
        if (!next.recipientActive) delete next.recipientActive;
        if (!next.recipientPage || next.recipientPage <= 1) delete next.recipientPage;
        return next;
      },
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ recipientQ: queryInput.trim() || undefined });
  }

  function clearFilters() {
    setQueryInput("");
    void navigate({ search: () => ({}) });
  }

  async function addRecipient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!newRecipient.trim()) return;
    setBusy(true);
    try {
      const result = await addHarassmentRecipientFn({ data: { email: newRecipient.trim() } });
      if (!result.ok) {
        setError("That email is already on the harassment contact recipient list.");
        return;
      }
      setNewRecipient("");
      setAdding(false);
      await router.invalidate();
      setNotice({ tone: "success", message: "Contact recipient added." });
    } catch {
      setError("Could not add the harassment contact recipient.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleRecipient(recipient: (typeof directory.items)[number]) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await setHarassmentRecipientActiveFn({
        data: { id: recipient.id, isActive: !recipient.isActive },
      });
      if (!result.ok) {
        setError("The harassment contact recipient could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: recipient.isActive ? "Recipient paused." : "Recipient activated.",
      });
    } catch {
      setError("Could not update the harassment contact recipient.");
    } finally {
      setBusy(false);
    }
  }

  async function removeRecipient(recipient: (typeof directory.items)[number]) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await deleteHarassmentRecipientFn({ data: { id: recipient.id } });
      if (!result.ok) {
        setError("The harassment contact recipient could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Contact recipient removed." });
    } catch {
      setError("Could not remove the harassment contact recipient.");
    } finally {
      setBusy(false);
    }
  }

  const activeFilters = [
    ...(search.recipientQ
      ? [
          {
            key: "q",
            label: `Search: ${search.recipientQ}`,
            onRemove: () => {
              setQueryInput("");
              updateSearch({ recipientQ: undefined });
            },
          },
        ]
      : []),
    ...(search.recipientActive
      ? [
          {
            key: "active",
            label: `Status: ${search.recipientActive === "active" ? "Active" : "Paused"}`,
            onRemove: () => updateSearch({ recipientActive: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Mail className="h-7 w-7" />}
        title="Harassment contact recipients"
        description="Only redacted notification links are sent to these addresses; report content stays in admin."
        back={
          <Link
            to="/admin/harassment"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Reports
          </Link>
        }
      />
      <HarassmentSectionNav active="recipients" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="harassment-recipient-search">
              Search recipients
            </label>
            <div className="relative min-w-0 flex-1">
              <Input
                id="harassment-recipient-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search recipient email"
                className="pl-3"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "recipient" : "recipients"}`}
        filters={
          <label className="admin-label" htmlFor="harassment-recipient-status">
            Recipient status
            <select
              id="harassment-recipient-status"
              className="admin-input h-9 py-0"
              value={search.recipientActive ?? "all"}
              onChange={(event) =>
                updateSearch({
                  recipientActive:
                    event.target.value === "active" || event.target.value === "paused"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">All recipients</option>
              <option value="active">{translateAdminPhrase("Active")}</option>
              <option value="paused">Paused</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <AdminSection
        icon={<Mail className="h-4 w-4" />}
        title="Notification recipients"
        description="Active recipients receive a redacted notification when a new report is submitted."
        actions={
          !adding ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAdding(true);
                setNotice(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add recipient")}
            </Button>
          ) : null
        }
      >
        {adding ? (
          <form
            onSubmit={addRecipient}
            className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
          >
            <label
              className="admin-label min-w-[260px] flex-1"
              htmlFor="harassment-recipient-email"
            >
              {translateAdminPhrase("Email")}
              <Input
                id="harassment-recipient-email"
                type="email"
                required
                value={newRecipient}
                onChange={(event) => setNewRecipient(event.target.value)}
                placeholder="ombud@example.org"
              />
              <span className="admin-help">The address is stored in lowercase.</span>
            </label>
            <Button type="submit" disabled={busy}>
              {busy ? "Adding..." : "Add recipient"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setAdding(false);
                setNewRecipient("");
              }}
            >
              {translateAdminPhrase("Cancel")}
            </Button>
          </form>
        ) : null}

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Mail className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No recipients match these filters"
                : "No contact recipients yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Add the people who should receive redacted report notifications."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : !adding ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add recipient")}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm md:min-w-[540px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Recipient")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((recipient) => (
                  <tr key={recipient.id} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3">
                      <p
                        className={
                          recipient.isActive
                            ? "font-medium break-all text-stone-900"
                            : "font-medium break-all text-stone-400 line-through"
                        }
                      >
                        {recipient.email}
                      </p>
                      <div className="mt-1 md:hidden">
                        <AdminStatusBadge tone={recipient.isActive ? "success" : "neutral"}>
                          {recipient.isActive ? "Active" : "Paused"}
                        </AdminStatusBadge>
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <AdminStatusBadge tone={recipient.isActive ? "success" : "neutral"}>
                        {recipient.isActive ? "Active" : "Paused"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void toggleRecipient(recipient)}
                        >
                          {recipient.isActive ? "Pause" : "Activate"}
                        </Button>
                        <AdminDeleteAction
                          layout="inline"
                          label={translateAdminPhrase("Delete")}
                          confirmLabel={translateAdminPhrase("Confirm")}
                          prompt={translateAdminPhrase("Remove recipient?")}
                          disabled={busy}
                          onConfirm={() => removeRecipient(recipient)}
                        />
                      </div>
                    </td>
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
          itemLabel="recipients"
          embedded
          onPrevious={() => updateSearch({ recipientPage: directory.page - 1 }, false)}
          onNext={() => updateSearch({ recipientPage: directory.page + 1 }, false)}
        />
      </AdminSection>
    </div>
  );
}
