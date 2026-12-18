import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FileText, Menu } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { navigationParentState, nextSortOrderForParent } from "@/features/pages/navigation-tree";
import { PagesSectionNav } from "@/features/pages/PagesSectionNav";
import {
  EMPTY_STATIC_PAGE_DRAFT,
  type StaticPageDraft,
  StaticPageFields,
} from "@/features/pages/StaticPageFields";
import {
  listNavigationAdminFn,
  saveNavigationItemFn,
  upsertStaticPageFn,
} from "@/features/pages/server-fns";

type PageNewSearch = {
  slug?: string;
  title?: string;
};

export const Route = createFileRoute("/admin/pages/new")({
  validateSearch: (search: Record<string, unknown>): PageNewSearch => {
    const out: PageNewSearch = {};
    if (typeof search.slug === "string" && search.slug.trim()) out.slug = search.slug.trim();
    if (typeof search.title === "string" && search.title.trim()) out.title = search.title.trim();
    return out;
  },
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canAddPage = permissions.has("pages.page.add");
    const canViewPages = permissions.has("pages.page.view");
    const canViewNavigation = permissions.has("pages.navigation.view");
    const canAddNavigation = permissions.has("pages.navigation.add");
    const navigationItems =
      canAddPage && canViewNavigation && canAddNavigation
        ? await listNavigationAdminFn().catch(() => null)
        : null;
    return {
      canAddPage,
      canViewPages,
      canViewNavigation,
      canAddNavigation,
      navigationItems,
    };
  },
  component: AdminPageNewPage,
});

function AdminPageNewPage() {
  const { canAddPage, canViewPages, canViewNavigation, canAddNavigation, navigationItems } =
    Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<StaticPageDraft>(() => ({
    ...EMPTY_STATIC_PAGE_DRAFT,
    slug: search.slug ?? "",
    titleSv: search.title ?? "",
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [publishImmediately, setPublishImmediately] = React.useState(false);
  const [addToMenu, setAddToMenu] = React.useState(false);
  const [menuParentKey, setMenuParentKey] = React.useState("");
  const [menuLabelSv, setMenuLabelSv] = React.useState("");
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const parentOptions = React.useMemo(
    () => (navigationItems ? navigationParentState(navigationItems).options : []),
    [navigationItems],
  );

  function patchDraft(patch: Partial<StaticPageDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError(translateAdminPhrase("Enter the Swedish page title before creating the page."));
      return;
    }
    setBusy(true);
    try {
      const result = await upsertStaticPageFn({
        data: {
          slug: draft.slug,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          bodySv: draft.bodySv,
          bodyEn: draft.bodyEn,
          bodyFi: draft.bodyFi,
          membersOnly: draft.membersOnly,
          published: publishImmediately,
          backgroundImageKey: draft.backgroundImageKey.trim() || null,
        },
      });
      if (!result.ok) {
        setError(
          translateAdminPhrase(
            result.code === "duplicate_slug"
              ? "A page with that slug already exists."
              : "Could not create the page. Check that the slug is unique and review the fields.",
          ),
        );
        return;
      }

      let menuError = false;
      if (addToMenu && navigationItems !== null && canAddNavigation) {
        try {
          const navResult = await saveNavigationItemFn({
            data: {
              parentKey: menuParentKey || null,
              labelSv: menuLabelSv.trim() || draft.titleSv.trim(),
              labelEn: draft.titleEn.trim() || undefined,
              labelFi: draft.titleFi.trim() || undefined,
              href: `/pages/${result.slug}`,
              sortOrder: nextSortOrderForParent(navigationItems, menuParentKey || null),
              membersOnly: draft.membersOnly,
            },
          });
          if (!navResult.ok) menuError = true;
        } catch {
          menuError = true;
        }
      }

      await navigate({
        to: "/admin/pages/$pageId",
        params: { pageId: result.id },
        search: menuError ? { menuError: "1" } : {},
      });
    } catch {
      setError(
        translateAdminPhrase(
          "Could not create the page. Check that the slug is unique and review the fields.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  if (!canAddPage) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<FileText className="h-7 w-7" />}
          title="New page"
          back={
            <Link
              to="/admin/pages"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All pages")}
            </Link>
          }
        />
        <PagesSectionNav
          active="pages"
          canViewPages={canViewPages}
          canViewNavigation={canViewNavigation}
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to create pages.")}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title="New page"
        description="Write the page in Swedish, English, and Finnish, then publish it when ready."
        back={
          <Link
            to="/admin/pages"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All pages")}
          </Link>
        }
      />

      <PagesSectionNav
        active="pages"
        canViewPages={canViewPages}
        canViewNavigation={canViewNavigation}
      />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={submit}>
        <AdminSection
          icon={<FileText className="h-4 w-4" />}
          title="Page details"
          description="URL slug, title, body, visibility, and optional background image."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/pages" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? translateAdminPhrase("Creating...") : translateAdminPhrase("Create page")}
              </Button>
            </div>
          }
        >
          <StaticPageFields
            value={draft}
            onChange={patchDraft}
            activeLanguage={activeLanguage}
            onLanguageChange={(language) => {
              setActiveLanguage(language);
              if (language === "sv") setTitleError(null);
            }}
            idPrefix="new-page"
            titleError={titleError}
            busy={busy}
          />
          <div className="mt-5 space-y-4 border-t border-[var(--border)] pt-4">
            <div>
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={publishImmediately}
                  onChange={(event) => setPublishImmediately(event.target.checked)}
                />

                {translateAdminPhrase("Publish immediately")}
              </label>
              <p className="admin-help">
                {translateAdminPhrase(
                  "Leave unchecked to save the page as a draft and publish it from the page view.",
                )}
              </p>
            </div>

            {navigationItems !== null && canAddNavigation ? (
              <div className="rounded-xl border border-[var(--border)] bg-stone-50/40 p-4">
                <label className="flex items-center gap-2 text-sm font-medium text-stone-800">
                  <input
                    id="new-page-add-to-menu"
                    type="checkbox"
                    checked={addToMenu}
                    onChange={(event) => setAddToMenu(event.target.checked)}
                  />
                  <Menu className="h-4 w-4 text-stone-500" />
                  {translateAdminPhrase("Add to header menu")}
                </label>
                <p className="admin-help">
                  {translateAdminPhrase(
                    "Leave unchecked for a standalone page that is not linked in the header menu.",
                  )}
                </p>

                {addToMenu ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="admin-label" htmlFor="new-page-menu-parent">
                        {translateAdminPhrase("Parent")}
                      </label>
                      <select
                        id="new-page-menu-parent"
                        className="admin-input"
                        value={menuParentKey}
                        onChange={(event) => setMenuParentKey(event.target.value)}
                        disabled={busy}
                      >
                        <option value="">{translateAdminPhrase("Top level")}</option>
                        {parentOptions.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.depth > 0
                              ? `${"- ".repeat(option.depth)}${option.labelSv}`
                              : option.labelSv}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="admin-label" htmlFor="new-page-menu-label">
                        {translateAdminPhrase("Menu label (SV, optional)")}
                      </label>
                      <Input
                        id="new-page-menu-label"
                        value={menuLabelSv}
                        onChange={(event) => setMenuLabelSv(event.target.value)}
                        placeholder={
                          draft.titleSv.trim() ||
                          translateAdminPhrase("Defaults to the Swedish page title")
                        }
                        disabled={busy}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
