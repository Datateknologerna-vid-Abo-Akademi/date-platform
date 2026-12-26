import { Link } from "@tanstack/react-router";
import { FileText, Menu, Plus } from "lucide-react";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { translateAdminPhrase } from "@/features/admin/copy";
import { extractStaticPageSlugFromHref } from "../navigation-tree";
import type { NavigationAdminPage, StaticPageSummary } from "./NavigationTreeTypes";

export function NavigationFilteredTable({
  directory,
  pagesBySlug,
  canAdd,
  canChange,
  canAddPage = false,
  onClearFilters,
  onEditItem,
  onPageChange,
}: {
  directory: NavigationAdminPage;
  pagesBySlug: Map<string, StaticPageSummary>;
  canAdd: boolean;
  canChange: boolean;
  canAddPage?: boolean;
  onClearFilters: () => void;
  onEditItem: (itemId: string) => void;
  onPageChange: (page: number) => void;
}) {
  return (
    <>
      {directory.items.length === 0 ? (
        <AdminEmptyState
          icon={<Menu className="h-5 w-5" />}
          title="No navigation items match these filters"
          description="Try a different search or clear the filters."
          action={<AdminClearFiltersButton onClick={onClearFilters} />}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm md:min-w-[720px]">
            <thead>
              <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                <th scope="col" className="px-5 py-3">
                  {translateAdminPhrase("Item")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Destination")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Audience")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Order")}
                </th>
                <th scope="col" className="px-5 py-3 text-right">
                  {translateAdminPhrase("Actions")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {directory.items.map((item) => {
                const linkedPageSlug = extractStaticPageSlugFromHref(item.href);
                const linkedPage = linkedPageSlug
                  ? (pagesBySlug.get(linkedPageSlug) ?? null)
                  : null;
                return (
                  <tr
                    key={item.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) => onAdminRowClick(event, () => onEditItem(item.id))}
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/navigation/$itemId"
                        params={{ itemId: item.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {item.labelSv}
                      </Link>
                      {item.parentLabelSv ? (
                        <p className="mt-0.5 text-xs text-stone-500">
                          {translateAdminPhrase("Inside {parent}").replace(
                            "{parent}",
                            item.parentLabelSv,
                          )}
                        </p>
                      ) : null}
                      <p className="mt-1 text-xs text-stone-500 md:hidden">
                        {item.href || translateAdminPhrase("Dropdown group")} ·{" "}
                        {translateAdminPhrase(item.membersOnly ? "Signed-in" : "Everyone")} ·{" "}
                        {translateAdminPhrase("order {order}").replace(
                          "{order}",
                          String(item.sortOrder),
                        )}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {item.href ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {linkedPage ? (
                            <Link
                              to="/admin/pages/$pageId"
                              params={{ pageId: linkedPage.id }}
                              title={linkedPage.titleSv}
                              className="font-mono text-stone-700 underline-offset-2 hover:text-stone-950 hover:underline"
                            >
                              {item.href}
                            </Link>
                          ) : (
                            <span className="font-mono">{item.href}</span>
                          )}
                          {linkedPage && !linkedPage.published ? (
                            <AdminStatusBadge tone="neutral">
                              {translateAdminPhrase("Draft")}
                            </AdminStatusBadge>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-stone-400">
                          {translateAdminPhrase("Dropdown group")}
                        </span>
                      )}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={item.membersOnly ? "info" : "neutral"}>
                        {translateAdminPhrase(item.membersOnly ? "Signed-in" : "Everyone")}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-600 md:table-cell">
                      {item.sortOrder}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end gap-1">
                        {linkedPage ? (
                          <Link
                            to="/admin/pages/$pageId"
                            params={{ pageId: linkedPage.id }}
                            title={linkedPage.titleSv}
                            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">
                              {translateAdminPhrase("Edit page")}
                            </span>
                          </Link>
                        ) : linkedPageSlug && canAddPage ? (
                          <Link
                            to="/admin/pages/new"
                            search={{ slug: linkedPageSlug, title: item.labelSv }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">
                              {translateAdminPhrase("Create page")}
                            </span>
                          </Link>
                        ) : null}
                        {canAdd ? (
                          <Link
                            to="/admin/navigation/new"
                            search={{ parent: item.id }}
                            className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">
                              {translateAdminPhrase("Add sub-item")}
                            </span>
                          </Link>
                        ) : null}
                        <Link
                          to="/admin/navigation/$itemId"
                          params={{ itemId: item.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase(canChange ? "Edit" : "View")}
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination
        page={directory.page}
        totalPages={directory.totalPages}
        totalCount={directory.totalCount}
        itemLabel="items"
        onPrevious={() => onPageChange(directory.page - 1)}
        onNext={() => onPageChange(directory.page + 1)}
      />
    </>
  );
}
