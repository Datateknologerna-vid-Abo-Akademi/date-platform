import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Menu } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  EMPTY_NAVIGATION_ITEM_DRAFT,
  type NavigationItemDraft,
  NavigationItemFields,
} from "@/features/pages/NavigationItemFields";
import {
  type NavigationTargetSuggestion,
  navigationParentState,
  nextSortOrderForParent,
} from "@/features/pages/navigation-tree";
import { PagesSectionNav } from "@/features/pages/PagesSectionNav";
import {
  listNavigationAdminFn,
  listNavigationTargetSuggestionsFn,
  saveNavigationItemFn,
} from "@/features/pages/server-fns";

type NavigationNewSearch = {
  parent?: string;
  href?: string;
  label?: string;
};

type NavigationAdminList = Awaited<ReturnType<typeof listNavigationAdminFn>>;

export const Route = createFileRoute("/admin/navigation/new")({
  validateSearch: (search: Record<string, unknown>): NavigationNewSearch => {
    const out: NavigationNewSearch = {};
    if (typeof search.parent === "string" && search.parent.trim()) {
      out.parent = search.parent.trim();
    }
    if (typeof search.href === "string" && search.href.trim()) {
      out.href = search.href.trim();
    }
    if (typeof search.label === "string" && search.label.trim()) {
      out.label = search.label.trim();
    }
    return out;
  },
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("pages.navigation.view")) return null;
    const canAdd = permissions.has("pages.navigation.add");
    const canViewPages = permissions.has("pages.page.view");
    const [items, suggestions] = canAdd
      ? await Promise.all([listNavigationAdminFn(), listNavigationTargetSuggestionsFn()])
      : [[], []];
    return { canAdd, canViewPages, items, suggestions };
  },
  component: AdminNavigationNewPage,
});

function AdminNavigationNewPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();

  const back = (
    <Link
      to="/admin/navigation"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All items")}
    </Link>
  );

  if (!data?.canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Menu className="h-7 w-7" />}
          title="New navigation item"
          back={back}
        />
        <AdminNotice tone="error">
          {translateAdminPhrase(
            data
              ? "You do not have permission to add navigation items."
              : "You do not have permission to view navigation.",
          )}
        </AdminNotice>
      </div>
    );
  }

  const formKey = `${search.parent ?? ""}\u0000${search.href ?? ""}\u0000${search.label ?? ""}`;
  return (
    <AdminNavigationNewForm
      key={formKey}
      items={data.items}
      suggestions={data.suggestions}
      canViewPages={data.canViewPages}
      search={search}
      back={back}
    />
  );
}

function AdminNavigationNewForm({
  items,
  suggestions,
  canViewPages,
  search,
  back,
}: {
  items: NavigationAdminList;
  suggestions: readonly NavigationTargetSuggestion[];
  canViewPages: boolean;
  search: NavigationNewSearch;
  back: React.ReactNode;
}) {
  const navigate = useNavigate();
  const router = useRouter();
  const initialParent = React.useMemo(
    () => (search.parent ? (items.find((item) => item.id === search.parent) ?? null) : null),
    [items, search.parent],
  );
  const [draft, setDraft] = React.useState<NavigationItemDraft>(() => {
    const parentKey = initialParent?.id ?? "";
    return {
      ...EMPTY_NAVIGATION_ITEM_DRAFT,
      kind: "link",
      parentKey,
      href: search.href ?? "",
      labelSv: search.label ?? "",
      sortOrder: String(nextSortOrderForParent(items, parentKey || null)),
    };
  });
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<NavigationItemDraft>) {
    setDraft((current) => {
      const next = { ...current, ...patch };
      if (patch.parentKey !== undefined && patch.parentKey !== current.parentKey) {
        next.sortOrder = String(nextSortOrderForParent(items, patch.parentKey || null));
      }
      return next;
    });
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    if (!Number.isInteger(sortOrder) || sortOrder < -2_147_483_648 || sortOrder > 2_147_483_647) {
      setError(translateAdminPhrase("Order must be a whole number."));
      return;
    }
    setBusy(true);
    try {
      const result = await saveNavigationItemFn({
        data: {
          parentKey: draft.parentKey || null,
          labelSv: draft.labelSv,
          labelEn: draft.labelEn.trim() || undefined,
          labelFi: draft.labelFi.trim() || undefined,
          href: draft.kind === "group" ? "" : draft.href,
          sortOrder,
          membersOnly: draft.membersOnly,
        },
      });
      if (!result.ok) {
        setError(
          translateAdminPhrase(
            result.reason === "invalid_parent"
              ? "Choose a parent outside this item's group."
              : result.reason === "missing"
                ? "This item no longer exists."
                : "Check the labels, order, and destination. Use a complete URL, a site path starting with /, or a fragment starting with #.",
          ),
        );
        return;
      }
      await router.invalidate();
      await navigate({ to: "/admin/navigation" });
    } catch {
      setError(translateAdminPhrase("Could not save this item. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const { options } = navigationParentState(items);

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Menu className="h-7 w-7" />}
        title="New navigation item"
        description={
          initialParent
            ? translateAdminPhrase("Adding a sub-item inside {parent}.").replace(
                "{parent}",
                initialParent.labelSv,
              )
            : "Add a link or dropdown group to the site header."
        }
        back={back}
      />

      <PagesSectionNav active="navigation" canViewPages={canViewPages} canViewNavigation />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={save}>
        <AdminSection
          icon={<Menu className="h-4 w-4" />}
          title="Navigation item"
          description="Item type, labels, destination, parent group, audience, and order."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/navigation" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Saving...") : translateAdminPhrase("Add item")}
              </Button>
            </div>
          }
        >
          <NavigationItemFields
            value={draft}
            onChange={patchDraft}
            activeLanguage={activeLanguage}
            onLanguageChange={setActiveLanguage}
            parentOptions={options}
            targetSuggestions={suggestions}
            idPrefix="new-nav"
          />
        </AdminSection>
      </form>
    </div>
  );
}
