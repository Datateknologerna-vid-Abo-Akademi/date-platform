import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Eye, FileText, Menu, Plus } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  findNavigationItemsForPageSlug,
  navigationParentState,
  nextSortOrderForParent,
} from "@/features/pages/navigation-tree";
import { PagesSectionNav } from "@/features/pages/PagesSectionNav";
import { type StaticPageDraft, StaticPageFields } from "@/features/pages/StaticPageFields";
import {
  deleteStaticPageFn,
  getStaticPageAdminFn,
  listNavigationAdminFn,
  saveNavigationItemFn,
  upsertStaticPageFn,
} from "@/features/pages/server-fns";

type PageDetailSearch = {
  menuError?: string;
};

type StaticPageDetail = NonNullable<Awaited<ReturnType<typeof getStaticPageAdminFn>>>;
type NavigationAdminList = Awaited<ReturnType<typeof listNavigationAdminFn>>;
type PageDetailPermissions = {
  canChangePage: boolean;
  canDeletePage: boolean;
  canAddNavigation: boolean;
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const BODY_BY_LANGUAGE: Record<AdminLanguage, "bodySv" | "bodyEn" | "bodyFi"> = {
  sv: "bodySv",
  en: "bodyEn",
  fi: "bodyFi",
};

export const Route = createFileRoute("/admin/pages/$pageId")({
  remountDeps: ({ params }) => params,
  validateSearch: (search: Record<string, unknown>): PageDetailSearch =>
    search.menuError === "1" ? { menuError: "1" } : {},
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("pages.page.view")) return null;
    const canViewNavigation = permissions.has("pages.navigation.view");
    const [page, navigationItems] = await Promise.all([
      getStaticPageAdminFn({ data: { id: params.pageId } }),
      canViewNavigation ? listNavigationAdminFn().catch(() => null) : Promise.resolve(null),
    ]);
    if (!page) throw notFound();
    return {
      page,
      navigationItems,
      permissions: {
        canChangePage: permissions.has("pages.page.change"),
        canDeletePage: permissions.has("pages.page.delete"),
        canAddNavigation: permissions.has("pages.navigation.add"),
      } satisfies PageDetailPermissions,
    };
  },
  component: AdminPageDetailPage,
  notFoundComponent: StaticPageNotFound,
});

function StaticPageNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Page not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase("This page may have been deleted or the link is out of date.")}
      </p>
      <Link to="/admin/pages" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All pages")}
      </Link>
    </div>
  );
}

function AdminPageDetailPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<FileText className="h-7 w-7" />}
          title="Page"
          back={
            <Link
              to="/admin/pages"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All pages")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view pages.")}
        </AdminNotice>
      </div>
    );
  }
  return (
    <StaticPageDetailView
      page={data.page}
      navigationItems={data.navigationItems}
      permissions={data.permissions}
      initialMenuError={search.menuError === "1"}
    />
  );
}

function StaticPageDetailView({
  page,
  navigationItems,
  permissions,
  initialMenuError,
}: {
  page: StaticPageDetail;
  navigationItems: NavigationAdminList | null;
  permissions: PageDetailPermissions;
  initialMenuError: boolean;
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(() =>
    initialMenuError
      ? {
          tone: "error",
          message: translateAdminPhrase(
            "Page created, but adding it to the header menu failed. You can add it below.",
          ),
        }
      : null,
  );
  const [draft, setDraft] = React.useState<StaticPageDraft>(() => ({
    slug: page.slug,
    titleSv: page.titleSv,
    titleEn: page.titleEn ?? "",
    titleFi: page.titleFi ?? "",
    bodySv: page.bodySv,
    bodyEn: page.bodyEn ?? "",
    bodyFi: page.bodyFi ?? "",
    membersOnly: page.membersOnly,
    backgroundImageKey: page.backgroundImageKey ?? "",
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [detailsError, setDetailsError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [publishing, setPublishing] = React.useState(false);
  const [quickMenuParentKey, setQuickMenuParentKey] = React.useState("");
  const [addingToMenu, setAddingToMenu] = React.useState(false);

  const navigationMatches = React.useMemo(
    () =>
      navigationItems !== null ? findNavigationItemsForPageSlug(navigationItems, page.slug) : [],
    [navigationItems, page.slug],
  );
  const navigationParentOptions = React.useMemo(
    () => (navigationItems ? navigationParentState(navigationItems).options : []),
    [navigationItems],
  );

  async function quickAddToMenu() {
    if (!navigationItems) return;
    setNotice(null);
    setAddingToMenu(true);
    try {
      const result = await saveNavigationItemFn({
        data: {
          parentKey: quickMenuParentKey || null,
          labelSv: page.titleSv,
          labelEn: page.titleEn?.trim() || undefined,
          labelFi: page.titleFi?.trim() || undefined,
          href: `/pages/${page.slug}`,
          sortOrder: nextSortOrderForParent(navigationItems, quickMenuParentKey || null),
          membersOnly: page.membersOnly,
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("Could not add this page to the header menu."),
        });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: translateAdminPhrase("Added to header menu."),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not add this page to the header menu."),
      });
    } finally {
      setAddingToMenu(false);
    }
  }

  function patchDraft(patch: Partial<StaticPageDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setDetailsError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError(translateAdminPhrase("Enter the Swedish page title before saving."));
      return;
    }
    setSaving(true);
    try {
      const result = await upsertStaticPageFn({
        data: {
          id: page.id,
          slug: draft.slug,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          bodySv: draft.bodySv,
          bodyEn: draft.bodyEn,
          bodyFi: draft.bodyFi,
          membersOnly: draft.membersOnly,
          published: page.published,
          backgroundImageKey: draft.backgroundImageKey.trim() || null,
        },
      });
      if (!result.ok) {
        setDetailsError(
          translateAdminPhrase(
            result.code === "duplicate_slug"
              ? "A page with that slug already exists."
              : result.code === "not_found"
                ? "This page no longer exists."
                : "Could not save the page. Check the slug and required fields.",
          ),
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: translateAdminPhrase("Page saved.") });
    } catch {
      setDetailsError(
        translateAdminPhrase("Could not save the page. Check the slug and required fields."),
      );
    } finally {
      setSaving(false);
    }
  }

  async function togglePublished() {
    setPublishing(true);
    setNotice(null);
    try {
      const result = await upsertStaticPageFn({
        data: {
          id: page.id,
          slug: page.slug,
          titleSv: page.titleSv,
          titleEn: page.titleEn ?? "",
          titleFi: page.titleFi ?? "",
          bodySv: page.bodySv,
          bodyEn: page.bodyEn ?? "",
          bodyFi: page.bodyFi ?? "",
          membersOnly: page.membersOnly,
          published: !page.published,
          backgroundImageKey: page.backgroundImageKey ?? null,
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message: translateAdminPhrase("Could not update the publication status."),
        });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: translateAdminPhrase(page.published ? "Page unpublished." : "Page published."),
      });
    } catch {
      setNotice({
        tone: "error",
        message: translateAdminPhrase("Could not update the publication status."),
      });
    } finally {
      setPublishing(false);
    }
  }

  async function deletePage() {
    setNotice(null);
    try {
      const result = await deleteStaticPageFn({ data: { id: page.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: translateAdminPhrase("Could not delete the page.") });
        return;
      }
      await navigate({ to: "/admin/pages" });
    } catch {
      setNotice({ tone: "error", message: translateAdminPhrase("Could not delete the page.") });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title={page.titleSv}
        literalTitle
        badge={
          <>
            <AdminStatusBadge tone={page.published ? "success" : "neutral"}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  page.published ? "bg-emerald-500" : "bg-stone-400"
                }`}
              />
              {page.published ? "Published" : "Draft"}
            </AdminStatusBadge>
            {page.membersOnly ? (
              <AdminStatusBadge tone="info">
                {translateAdminPhrase("Members only")}
              </AdminStatusBadge>
            ) : null}
          </>
        }
        description={translateAdminPhrase("Public page: /pages/{slug} · Updated {updated}")
          .replace("{slug}", page.slug)
          .replace("{updated}", formatAdminDateTime(page.updatedAt))}
        back={
          <Link
            to="/admin/pages"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All pages")}
          </Link>
        }
        actions={
          <>
            {page.published ? (
              <Link
                to="/pages/$slug"
                params={{ slug: page.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
              </Link>
            ) : null}
            {permissions.canChangePage ? (
              <Button
                type="button"
                variant="outline"
                disabled={publishing}
                onClick={() => void togglePublished()}
              >
                {publishing
                  ? translateAdminPhrase("Updating...")
                  : translateAdminPhrase(page.published ? "Unpublish" : "Publish")}
              </Button>
            ) : null}
          </>
        }
      />

      <PagesSectionNav active="pages" canViewPages canViewNavigation={navigationItems !== null} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {navigationItems !== null ? (
        <div className="admin-section flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-stone-100 text-stone-600">
              <Menu className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-stone-900">
                {translateAdminPhrase("Header menu")}
              </p>
              {navigationMatches.length > 0 ? (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-stone-600">
                  <span>{translateAdminPhrase("Linked in navigation:")}</span>
                  {navigationMatches.map(({ item, parentTrail }) => {
                    const pathLabel = [...parentTrail, item.labelSv].join(" / ");
                    return (
                      <Link
                        key={item.id}
                        to="/admin/navigation/$itemId"
                        params={{ itemId: item.id }}
                        className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        {pathLabel}
                      </Link>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-0.5 text-xs text-stone-500">
                  {translateAdminPhrase("This page is not linked in the site header menu yet.")}
                </p>
              )}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {navigationMatches.length === 0 && permissions.canAddNavigation ? (
              <>
                <label className="sr-only" htmlFor="page-quick-menu-parent">
                  {translateAdminPhrase("Parent")}
                </label>
                <select
                  id="page-quick-menu-parent"
                  className="admin-input h-9 !w-auto min-w-[160px] max-w-[240px] py-0 text-xs"
                  value={quickMenuParentKey}
                  onChange={(event) => setQuickMenuParentKey(event.target.value)}
                  disabled={addingToMenu}
                >
                  <option value="">{translateAdminPhrase("Top level")}</option>
                  {navigationParentOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.depth > 0
                        ? `${"- ".repeat(option.depth)}${option.labelSv}`
                        : option.labelSv}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={addingToMenu}
                  onClick={() => void quickAddToMenu()}
                >
                  <Plus className="h-4 w-4" />
                  {addingToMenu
                    ? translateAdminPhrase("Saving...")
                    : translateAdminPhrase("Add to header menu")}
                </Button>
                <Link
                  to="/admin/navigation/new"
                  search={{ href: `/pages/${page.slug}`, label: page.titleSv }}
                  className="text-xs font-medium text-stone-500 hover:text-stone-900 hover:underline"
                >
                  {translateAdminPhrase("More options")}
                </Link>
              </>
            ) : (
              <Link to="/admin/navigation" className="admin-secondary-button">
                {translateAdminPhrase("Header menu")}
              </Link>
            )}
          </div>
        </div>
      ) : null}

      {permissions.canChangePage ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<FileText className="h-4 w-4" />}
            title="Page details"
            description="URL slug, title, body, visibility, and optional background image."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/pages" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving ? translateAdminPhrase("Saving...") : translateAdminPhrase("Save page")}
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
              idPrefix="page"
              titleError={titleError}
              busy={saving}
            />
            {detailsError ? (
              <p role="alert" className="mt-4 text-sm font-medium text-red-700">
                {detailsError}
              </p>
            ) : null}
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Eye className="h-4 w-4" />}
          title="Page"
          description="You have view access to this page."
        >
          <div className="space-y-4">
            <div>
              <span className="admin-label">{translateAdminPhrase("Content")}</span>
              <LanguageTabs
                label={translateAdminPhrase("Content language")}
                languages={["sv", "en", "fi"]}
                active={activeLanguage}
                onChange={setActiveLanguage}
                filled={{
                  sv: Boolean(page.titleSv || page.bodySv),
                  en: Boolean(page.titleEn || page.bodyEn),
                  fi: Boolean(page.titleFi || page.bodyFi),
                }}
              />
              <p className="mt-3 text-base font-semibold text-stone-900">
                {page[TITLE_BY_LANGUAGE[activeLanguage]] ?? translateAdminPhrase("Not set")}
              </p>
              <div className="mt-2">
                <RichHtmlContent html={page[BODY_BY_LANGUAGE[activeLanguage]]} />
              </div>
            </div>
            <dl className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3">
              <div>
                <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
                <dd className="text-sm text-stone-700">/pages/{page.slug}</dd>
              </div>
              <div>
                <dt className="admin-label">{translateAdminPhrase("Audience")}</dt>
                <dd className="text-sm text-stone-700">
                  {page.membersOnly
                    ? translateAdminPhrase("Members only")
                    : translateAdminPhrase("Public")}
                </dd>
              </div>
              <div>
                <dt className="admin-label">{translateAdminPhrase("Background image")}</dt>
                <dd className="break-all text-sm text-stone-700">
                  {page.backgroundImageKey ?? translateAdminPhrase("None")}
                </dd>
              </div>
            </dl>
          </div>
        </AdminSection>
      )}

      {permissions.canDeletePage ? (
        <AdminDangerZone
          description="Deleting a page removes it from the public site and cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete page"
              confirmLabel="Delete page"
              prompt="Permanently delete this page? This cannot be undone."
              onConfirm={deletePage}
            />
          }
        />
      ) : null}
    </div>
  );
}
