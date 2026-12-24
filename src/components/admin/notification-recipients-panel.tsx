import { Mail, Plus } from "lucide-react";
import * as React from "react";
import { AdminSearchForm } from "@/components/admin/admin-chrome";
import {
  AdminClearFiltersButton,
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminPagination,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam } from "@/components/admin/list-search";
import type { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";

export type NotificationRecipientsSearch = {
  recipientQ?: string;
  recipientActive?: "active" | "paused";
  recipientPage?: number;
};

export interface NotificationRecipientRecord {
  id: string;
  email: string;
  isActive: boolean;
}

export interface NotificationRecipientsDirectory {
  items: ReadonlyArray<NotificationRecipientRecord>;
  page: number;
  totalPages: number;
  totalCount: number;
}

export function validateNotificationRecipientsSearch(
  search: Record<string, unknown>,
): NotificationRecipientsSearch {
  const out: NotificationRecipientsSearch = {};
  if (typeof search.recipientQ === "string" && search.recipientQ.trim()) {
    out.recipientQ = search.recipientQ.trim();
  }
  if (search.recipientActive === "active" || search.recipientActive === "paused") {
    out.recipientActive = search.recipientActive;
  }
  const page = parseAdminPageParam(search.recipientPage);
  if (page) out.recipientPage = page;
  return out;
}

export function notificationRecipientsLoaderDeps(search: NotificationRecipientsSearch) {
  return {
    query: search.recipientQ,
    active: search.recipientActive ?? ("all" as const),
    page: search.recipientPage ?? 1,
  };
}

export interface NotificationRecipientsPanelCopy {
  sectionDescription: string;
  emailPlaceholder: string;
  emptyTitle: string;
  emptyDescription: string;
  duplicateError: string;
  addError: string;
  addedSuccess: string;
  notFoundError: string;
  updateError: string;
  removeError: string;
  removedSuccess: string;
}

export function NotificationRecipientsPanel({
  idPrefix,
  directory,
  search,
  setSearch,
  action,
  onAddRecipient,
  onSetRecipientActive,
  onDeleteRecipient,
  copy,
}: {
  idPrefix: string;
  directory: NotificationRecipientsDirectory;
  search: NotificationRecipientsSearch;
  setSearch: (
    updater: (prev: NotificationRecipientsSearch) => NotificationRecipientsSearch,
  ) => void;
  action: Pick<ReturnType<typeof useAdminFormAction>, "busy" | "setError" | "setNotice" | "run">;
  onAddRecipient: (email: string) => Promise<{ ok: boolean }>;
  onSetRecipientActive: (id: string, isActive: boolean) => Promise<{ ok: boolean }>;
  onDeleteRecipient: (id: string) => Promise<{ ok: boolean }>;
  copy: NotificationRecipientsPanelCopy;
}) {
  const [queryInput, setQueryInput] = React.useState(search.recipientQ ?? "");
  const [adding, setAdding] = React.useState(false);
  const [newRecipient, setNewRecipient] = React.useState("");

  React.useEffect(() => {
    setQueryInput(search.recipientQ ?? "");
  }, [search.recipientQ]);

  function updateSearch(patch: Partial<NotificationRecipientsSearch>, resetPage = true) {
    setSearch((prev) => {
      const next: NotificationRecipientsSearch = { ...prev, ...patch };
      if (resetPage) delete next.recipientPage;
      if (!next.recipientQ) delete next.recipientQ;
      if (!next.recipientActive) delete next.recipientActive;
      if (!next.recipientPage || next.recipientPage <= 1) delete next.recipientPage;
      return next;
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ recipientQ: queryInput.trim() || undefined });
  }

  function clearFilters() {
    setQueryInput("");
    setSearch(() => ({}));
  }

  async function addRecipient(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = newRecipient.trim();
    if (!email) return;
    await action.run(
      async () => {
        const result = await onAddRecipient(email);
        if (!result.ok) {
          action.setError(copy.duplicateError);
          return false;
        }
        setNewRecipient("");
        setAdding(false);
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? copy.addedSuccess : null),
        errorMessage: copy.addError,
      },
    );
  }

  async function toggleRecipient(recipient: NotificationRecipientRecord) {
    await action.run(
      async () => {
        const result = await onSetRecipientActive(recipient.id, !recipient.isActive);
        if (!result.ok) {
          action.setError(copy.notFoundError);
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) =>
          ok ? (recipient.isActive ? "Recipient paused." : "Recipient activated.") : null,
        errorMessage: copy.updateError,
      },
    );
  }

  async function removeRecipient(recipient: NotificationRecipientRecord) {
    await action.run(
      async () => {
        const result = await onDeleteRecipient(recipient.id);
        if (!result.ok) {
          action.setError(copy.notFoundError);
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? copy.removedSuccess : null),
        errorMessage: copy.removeError,
      },
    );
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
    <>
      <AdminFilterBar
        search={
          <AdminSearchForm
            id={`${idPrefix}-recipient-search`}
            value={queryInput}
            onChange={setQueryInput}
            onSubmit={submitSearch}
            label="Search recipients"
            placeholder="Search recipient email"
            showIcon={false}
          />
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "recipient" : "recipients"}`}
        filters={
          <label className="admin-label" htmlFor={`${idPrefix}-recipient-status`}>
            Recipient status
            <select
              id={`${idPrefix}-recipient-status`}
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
        description={copy.sectionDescription}
        actions={
          !adding ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setAdding(true);
                action.setNotice(null);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add recipient")}
            </Button>
          ) : null
        }
      >
        {adding ? (
          <form
            onSubmit={(event) => void addRecipient(event)}
            className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4"
          >
            <label
              className="admin-label min-w-[260px] flex-1"
              htmlFor={`${idPrefix}-recipient-email`}
            >
              {translateAdminPhrase("Email")}
              <Input
                id={`${idPrefix}-recipient-email`}
                type="email"
                required
                value={newRecipient}
                onChange={(event) => setNewRecipient(event.target.value)}
                placeholder={copy.emailPlaceholder}
              />
              <span className="admin-help">The address is stored in lowercase.</span>
            </label>
            <Button type="submit" disabled={action.busy}>
              {action.busy ? "Adding..." : "Add recipient"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={action.busy}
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
            title={activeFilters.length > 0 ? "No recipients match these filters" : copy.emptyTitle}
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : copy.emptyDescription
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
                          disabled={action.busy}
                          onClick={() => void toggleRecipient(recipient)}
                        >
                          {recipient.isActive ? "Pause" : "Activate"}
                        </Button>
                        <AdminDeleteAction
                          layout="inline"
                          label={translateAdminPhrase("Delete")}
                          confirmLabel={translateAdminPhrase("Confirm")}
                          prompt={translateAdminPhrase("Remove recipient?")}
                          disabled={action.busy}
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
    </>
  );
}
