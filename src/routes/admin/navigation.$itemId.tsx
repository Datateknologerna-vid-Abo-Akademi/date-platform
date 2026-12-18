import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowDown, ArrowLeft, ArrowUp, FileText, Menu, Plus } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  type NavigationItemDraft,
  NavigationItemFields,
} from "@/features/pages/NavigationItemFields";
import {
  extractStaticPageSlugFromHref,
  type NavigationTargetSuggestion,
  navigationParentState,
} from "@/features/pages/navigation-tree";
import { PagesSectionNav } from "@/features/pages/PagesSectionNav";
import {
  deleteNavigationItemFn,
  listNavigationAdminFn,
  listNavigationTargetSuggestionsFn,
  listStaticPageSummariesAdminFn,
  reorderNavigationItemsFn,
  saveNavigationItemFn,
} from "@/features/pages/server-fns";

type NavigationItemAdmin = Awaited<ReturnType<typeof listNavigationAdminFn>>[number];
type StaticPageSummary = Awaited<ReturnType<typeof listStaticPageSummariesAdminFn>>[number];
type NavigationDetailData = {
  item: NavigationItemAdmin;
  items: Awaited<ReturnType<typeof listNavigationAdminFn>>;
  suggestions: NavigationTargetSuggestion[];
  pageSummaries: StaticPageSummary[] | null;
  permissions: {
    canAdd: boolean;
    canChange: boolean;
    canDelete: boolean;
    canViewPages: boolean;
    canAddPage: boolean;
  };
};

const LABEL_BY_LANGUAGE: Record<AdminLanguage, "labelSv" | "labelEn" | "labelFi"> = {
  sv: "labelSv",
  en: "labelEn",
  fi: "labelFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export const Route = createFileRoute("/admin/navigation/$itemId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("pages.navigation.view")) return null;
    const canViewPages = permissions.has("pages.page.view");
    const [items, suggestions, pageSummaries] = await Promise.all([
      listNavigationAdminFn(),
      listNavigationTargetSuggestionsFn(),
      canViewPages ? listStaticPageSummariesAdminFn().catch(() => null) : Promise.resolve(null),
    ]);
    const item = items.find((candidate) => candidate.id === params.itemId) ?? null;
    if (!item) throw notFound();
    return {
      item,
      items,
      suggestions,
      pageSummaries,
      permissions: {
        canAdd: permissions.has("pages.navigation.add"),
        canChange: permissions.has("pages.navigation.change"),
        canDelete: permissions.has("pages.navigation.delete"),
        canViewPages,
        canAddPage: permissions.has("pages.page.add"),
      },
    };
  },
  component: AdminNavigationItemPage,
  notFoundComponent: NavigationItemNotFound,
});

function NavigationItemNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Navigation item not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase("This item may have been deleted or the link is out of date.")}
      </p>
      <Link to="/admin/navigation" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All items")}
      </Link>
    </div>
  );
}

function AdminNavigationItemPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view navigation.")}
        </AdminNotice>
      </div>
    );
  }
  return <NavigationItemDetailView data={data} />;
}

function NavigationItemDetailView({ data }: { data: NavigationDetailData }) {
  const { item, items, suggestions, pageSummaries, permissions } = data;
  const linkedPageSlug = extractStaticPageSlugFromHref(item.href);
  const linkedPage =
    linkedPageSlug && pageSummaries
      ? (pageSummaries.find((candidate) => candidate.slug === linkedPageSlug) ?? null)
      : null;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<NavigationItemDraft>(() => ({
    kind: item.href.trim() ? "link" : "group",
    labelSv: item.labelSv,
    labelEn: item.labelEn ?? "",
    labelFi: item.labelFi ?? "",
    parentKey: item.parentKey ?? "",
    href: item.href,
    sortOrder: String(item.sortOrder),
    membersOnly: item.membersOnly,
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [moving, setMoving] = React.useState(false);

  React.useEffect(() => {
    setDraft((current) => ({ ...current, sortOrder: String(item.sortOrder) }));
  }, [item.sortOrder]);

  const parentState = navigationParentState(items, item.id);
  const parentLabel = item.parentKey
    ? items.find((candidate) => candidate.id === item.parentKey)?.labelSv
    : null;
  const siblings = items
    .filter((candidate) => candidate.parentKey === item.parentKey)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
  const siblingIndex = siblings.findIndex((candidate) => candidate.id === item.id);
  const canMoveUp = siblingIndex > 0;
  const canMoveDown = siblingIndex >= 0 && siblingIndex < siblings.length - 1;

  function patchDraft(patch: Partial<NavigationItemDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    if (!Number.isInteger(sortOrder) || sortOrder < -2_147_483_648 || sortOrder > 2_147_483_647) {
      setError(translateAdminPhrase("Order must be a whole number."));
      return;
    }
    setSaving(true);
    try {
      const result = await saveNavigationItemFn({
        data: {
          id: item.id,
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
      setNotice({ tone: "success", message: translateAdminPhrase("Navigation item saved.") });
    } catch {
      setError(translateAdminPhrase("Could not save this item. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function move(direction: -1 | 1) {
    const targetIndex = siblingIndex + direction;
    if (siblingIndex < 0 || targetIndex < 0 || targetIndex >= siblings.length) return;
    setNotice(null);
    setError(null);
    setMoving(true);
    try {
      const next = [...siblings];
      const [moved] = next.splice(siblingIndex, 1);
      if (!moved) return;
      next.splice(targetIndex, 0, moved);
      const result = await reorderNavigationItemsFn({
        data: {
          parentKey: item.parentKey,
          orderedIds: next.map((entry) => entry.id),
        },
      });
      if (!result.ok) {
        setError(translateAdminPhrase("Could not update the navigation order."));
        return;
      }
      patchDraft({ sortOrder: String((targetIndex + 1) * 10) });
      await router.invalidate();
      setNotice({ tone: "success", message: translateAdminPhrase("Navigation order updated.") });
    } catch {
      setError(translateAdminPhrase("Could not update the navigation order."));
    } finally {
      setMoving(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    try {
      const result = await deleteNavigationItemFn({ data: item.id });
      if (!result.ok) {
        setError(
          translateAdminPhrase(
            "This item has children or no longer exists. Reload before trying again.",
          ),
        );
        return;
      }
      await navigate({ to: "/admin/navigation" });
    } catch {
      setError(translateAdminPhrase("Could not remove this item. Try again."));
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Menu className="h-7 w-7" />}
        title={item.labelSv}
        literalTitle
        badge={
          <>
            <AdminStatusBadge tone={item.href ? "neutral" : "info"}>
              {translateAdminPhrase(item.href ? "Link" : "Group heading")}
            </AdminStatusBadge>
            <AdminStatusBadge tone={item.membersOnly ? "info" : "neutral"}>
              {translateAdminPhrase(item.membersOnly ? "Signed-in visitors" : "Everyone")}
            </AdminStatusBadge>
          </>
        }
        description={`${item.href || translateAdminPhrase("Group heading")} · ${translateAdminPhrase(
          "order {order}",
        ).replace("{order}", String(item.sortOrder))}${
          parentLabel
            ? ` · ${translateAdminPhrase("inside {parent}").replace("{parent}", parentLabel)}`
            : ""
        }`}
        back={
          <Link
            to="/admin/navigation"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All items")}
          </Link>
        }
        actions={
          <>
            {permissions.canAdd ? (
              <Link
                to="/admin/navigation/new"
                search={{ parent: item.id }}
                className="admin-secondary-button"
              >
                <Plus className="h-4 w-4" /> {translateAdminPhrase("Add sub-item")}
              </Link>
            ) : null}
            {permissions.canChange ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canMoveUp || moving || saving}
                  onClick={() => void move(-1)}
                >
                  <ArrowUp className="h-4 w-4" /> {translateAdminPhrase("Move up")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canMoveDown || moving || saving}
                  onClick={() => void move(1)}
                >
                  <ArrowDown className="h-4 w-4" /> {translateAdminPhrase("Move down")}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <PagesSectionNav
        active="navigation"
        canViewPages={permissions.canViewPages}
        canViewNavigation
      />

      {linkedPageSlug && pageSummaries !== null ? (
        <div className="admin-section flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
              <FileText className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-stone-900">
                {translateAdminPhrase("Linked page")}
              </p>
              {linkedPage ? (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-600">
                  <span className="font-medium text-stone-800">{linkedPage.titleSv}</span>
                  <span className="font-mono text-[11px] text-stone-400">
                    /pages/{linkedPage.slug}
                  </span>
                  <AdminStatusBadge tone={linkedPage.published ? "success" : "neutral"}>
                    {translateAdminPhrase(linkedPage.published ? "Published" : "Draft")}
                  </AdminStatusBadge>
                </div>
              ) : (
                <p className="mt-0.5 text-xs text-stone-500">
                  {translateAdminPhrase("No static page exists at {path} yet.").replace(
                    "{path}",
                    `/pages/${linkedPageSlug}`,
                  )}{" "}
                  {translateAdminPhrase(
                    "Create it so visitors clicking this menu link see content instead of a 404.",
                  )}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {linkedPage ? (
              <Link
                to="/admin/pages/$pageId"
                params={{ pageId: linkedPage.id }}
                className="admin-secondary-button"
              >
                <FileText className="h-4 w-4" /> {translateAdminPhrase("Edit page")}
              </Link>
            ) : permissions.canAddPage ? (
              <Link
                to="/admin/pages/new"
                search={{ slug: linkedPageSlug, title: item.labelSv }}
                className="admin-secondary-button"
              >
                <Plus className="h-4 w-4" /> {translateAdminPhrase("Create page")}
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}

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
      {!permissions.canChange ? (
        <AdminNotice tone="info">
          {translateAdminPhrase(
            "You have view access only. Ask a staff member with navigation change permission to edit this item.",
          )}
        </AdminNotice>
      ) : null}

      <form onSubmit={save}>
        <AdminSection
          icon={<Menu className="h-4 w-4" />}
          title="Navigation item"
          description="Labels, parent group, destination, audience, and order."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/navigation" className="admin-secondary-button">
                {permissions.canChange
                  ? translateAdminPhrase("Cancel")
                  : translateAdminPhrase("Back to navigation")}
              </Link>
              {permissions.canChange ? (
                <Button type="submit" disabled={saving || moving}>
                  {saving ? translateAdminPhrase("Saving...") : translateAdminPhrase("Save item")}
                </Button>
              ) : null}
            </div>
          }
        >
          <fieldset disabled={!permissions.canChange} className="min-w-0">
            <NavigationItemFields
              value={draft}
              onChange={patchDraft}
              activeLanguage={activeLanguage}
              onLanguageChange={setActiveLanguage}
              parentOptions={parentState.options}
              targetSuggestions={suggestions}
              idPrefix="item"
            />
          </fieldset>
          {!permissions.canChange ? (
            <div className="mt-5 border-t border-[var(--border)] pt-4">
              <span className="admin-label">{translateAdminPhrase("Label preview")}</span>
              <LanguageTabs
                label={translateAdminPhrase("Label language")}
                languages={["sv", "en", "fi"]}
                active={activeLanguage}
                onChange={setActiveLanguage}
                filled={{
                  sv: Boolean(item.labelSv),
                  en: Boolean(item.labelEn),
                  fi: Boolean(item.labelFi),
                }}
              />
              <p className="mt-3 text-sm font-semibold text-stone-900">
                {item[LABEL_BY_LANGUAGE[activeLanguage]] || item.labelSv}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {translateAdminPhrase("{language} label").replace(
                  "{language}",
                  LANGUAGE_LABEL[activeLanguage],
                )}
              </p>
            </div>
          ) : null}
        </AdminSection>
      </form>

      {permissions.canDelete && parentState.hasChildren ? (
        <AdminNotice tone="info">
          {translateAdminPhrase(
            "This item has children. Move or delete its children before deleting this item.",
          )}
        </AdminNotice>
      ) : null}

      {permissions.canDelete && !parentState.hasChildren ? (
        <AdminDangerZone
          description="Deleting a navigation item removes it from the site header."
          action={
            <AdminDeleteAction
              label="Delete item"
              confirmLabel="Delete item"
              prompt="Permanently delete this navigation item?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
