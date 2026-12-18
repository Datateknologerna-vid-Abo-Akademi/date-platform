import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, BookOpen, ExternalLink, Eye } from "lucide-react";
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
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type PublicationCollectionDraft,
  PublicationCollectionFields,
} from "@/features/publications/PublicationCollectionFields";
import {
  type IssueLoginFilter,
  type IssueVisibilityFilter,
  PublicationIssuesPanel,
} from "@/features/publications/PublicationIssuesPanel";
import {
  deletePublicationCollectionAdminFn,
  getPublicationCollectionAdminFn,
  listPublicationsInCollectionAdminPageFn,
  updatePublicationCollectionAdminFn,
} from "@/features/publications/server-fns";
import type { PublicationAccessMode } from "@/features/publications/validation";

type CollectionAdminResponse = NonNullable<
  Awaited<ReturnType<typeof getPublicationCollectionAdminFn>>
>;
type CollectionAdminData = CollectionAdminResponse & {
  tab: "details" | "issues";
  issueDirectory: Awaited<ReturnType<typeof listPublicationsInCollectionAdminPageFn>> | null;
  issueQuery: string;
  issueVisibility: IssueVisibilityFilter;
  issueLogin: IssueLoginFilter;
  issuePage: number;
  permissions: {
    canChangeCollection: boolean;
    canDeleteCollection: boolean;
    canViewFiles: boolean;
    canAddFiles: boolean;
    canChangeFiles: boolean;
    canDeleteFiles: boolean;
  };
};

const ACCESS_LABELS: Record<PublicationAccessMode, string> = {
  public: "Public",
  login: "Signed-in members",
  membership_types: "Selected membership types",
  password: "Password protected",
  hidden: "Hidden",
};

const ACCESS_TONES: Record<PublicationAccessMode, "neutral" | "info" | "warning"> = {
  public: "neutral",
  login: "info",
  membership_types: "info",
  password: "warning",
  hidden: "neutral",
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

type CollectionDetailSearch = {
  tab?: "issues";
  issueQ?: string;
  issueVisibility?: "public" | "hidden";
  issueLogin?: "required" | "not_required";
  issuePage?: number;
};

export const Route = createFileRoute("/admin/publications/$collectionId")({
  validateSearch: (search: Record<string, unknown>): CollectionDetailSearch => {
    const out: CollectionDetailSearch = {};
    if (search.tab === "issues") out.tab = "issues";
    if (typeof search.issueQ === "string" && search.issueQ.trim()) {
      out.issueQ = search.issueQ.trim();
    }
    if (search.issueVisibility === "public" || search.issueVisibility === "hidden") {
      out.issueVisibility = search.issueVisibility;
    }
    if (search.issueLogin === "required" || search.issueLogin === "not_required") {
      out.issueLogin = search.issueLogin;
    }
    const rawPage =
      typeof search.issuePage === "number"
        ? search.issuePage
        : typeof search.issuePage === "string"
          ? Number.parseInt(search.issuePage, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.issuePage = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    tab: search.tab,
    issueQ: search.issueQ,
    issueVisibility: search.issueVisibility,
    issueLogin: search.issueLogin,
    issuePage: search.issuePage ?? 1,
  }),
  remountDeps: ({ params }) => params,
  loader: async ({ params, deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("publications.collection.view")) return null;
    const canViewFiles = permissions.has("publications.file.view");
    const tab: "details" | "issues" = canViewFiles && deps.tab === "issues" ? "issues" : "details";
    const issueVisibility: IssueVisibilityFilter =
      deps.issueVisibility === "public" || deps.issueVisibility === "hidden"
        ? deps.issueVisibility
        : "all";
    const issueLogin: IssueLoginFilter =
      deps.issueLogin === "required" || deps.issueLogin === "not_required"
        ? deps.issueLogin
        : "all";
    const needsMembershipTypes =
      tab === "details" && permissions.has("publications.collection.change");
    const [data, issueDirectory] = await Promise.all([
      getPublicationCollectionAdminFn({
        data: { id: params.collectionId, includeMembershipTypes: needsMembershipTypes },
      }),
      tab === "issues"
        ? listPublicationsInCollectionAdminPageFn({
            data: {
              collectionId: params.collectionId,
              query: deps.issueQ,
              visibility: deps.issueVisibility,
              login: deps.issueLogin,
              page: deps.issuePage,
              pageSize: 25,
            },
          })
        : Promise.resolve(null),
    ]);
    if (!data) throw notFound();
    return {
      ...data,
      tab,
      issueDirectory,
      issueQuery: deps.issueQ ?? "",
      issueVisibility,
      issueLogin,
      issuePage: deps.issuePage,
      permissions: {
        canChangeCollection: permissions.has("publications.collection.change"),
        canDeleteCollection: permissions.has("publications.collection.delete"),
        canViewFiles,
        canAddFiles: permissions.has("publications.file.add"),
        canChangeFiles: permissions.has("publications.file.change"),
        canDeleteFiles: permissions.has("publications.file.delete"),
      },
    };
  },
  component: AdminPublicationCollectionPage,
  notFoundComponent: PublicationCollectionNotFound,
});

function PublicationCollectionNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Collection not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase("This collection may have been deleted or the link is out of date.")}
      </p>
      <Link to="/admin/publications" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All collections")}
      </Link>
    </div>
  );
}

function AdminPublicationCollectionPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<BookOpen className="h-7 w-7" />}
          title="Publication collection"
          back={
            <Link
              to="/admin/publications"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All collections")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          You do not have permission to view publication collections.
        </AdminNotice>
      </div>
    );
  }
  return <PublicationCollectionDetailView data={data} />;
}

function PublicationCollectionDetailView({ data }: { data: CollectionAdminData }) {
  const { collection, membershipTypes, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [draft, setDraft] = React.useState<PublicationCollectionDraft>(() => ({
    slug: collection.slug,
    titleSv: collection.titleSv,
    titleEn: collection.titleEn ?? "",
    titleFi: collection.titleFi ?? "",
    description: collection.description,
    coverImageKey: collection.coverImageKey ?? "",
    accessMode: collection.accessMode as PublicationAccessMode,
    password: "",
    allowedMembershipTypeIds: collection.allowedMembershipTypeIds,
    sortOrder: String(collection.sortOrder),
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [detailsError, setDetailsError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [activating, setActivating] = React.useState(false);
  const mode = collection.accessMode as PublicationAccessMode;
  const publicVisible = collection.isActive && collection.accessMode !== "hidden";

  function patchDraft(patch: Partial<PublicationCollectionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  function tabClass(active: boolean) {
    return `rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
      active
        ? "bg-[var(--foreground)] text-[var(--background)]"
        : "text-stone-600 hover:bg-stone-100"
    }`;
  }

  function navigateIssues(patch: {
    query?: string;
    visibility?: IssueVisibilityFilter;
    login?: IssueLoginFilter;
    page?: number;
  }) {
    const nextQuery = patch.query ?? data.issueQuery;
    const nextVisibility = patch.visibility ?? data.issueVisibility;
    const nextLogin = patch.login ?? data.issueLogin;
    const nextPage = patch.page ?? 1;
    void navigate({
      to: "/admin/publications/$collectionId",
      params: { collectionId: collection.id },
      search: {
        tab: "issues",
        issueQ: nextQuery || undefined,
        issueVisibility: nextVisibility === "all" ? undefined : nextVisibility,
        issueLogin: nextLogin === "all" ? undefined : nextLogin,
        issuePage: nextPage > 1 ? nextPage : undefined,
      },
    });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setDetailsError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError("Enter the Swedish collection title before saving.");
      return;
    }
    if (draft.accessMode === "password" && !collection.hasPassword && !draft.password.trim()) {
      setDetailsError("Set a password for this password-protected collection.");
      return;
    }
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    setSaving(true);
    try {
      const result = await updatePublicationCollectionAdminFn({
        data: {
          id: collection.id,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          description: draft.description,
          coverImageKey: draft.coverImageKey.trim() || null,
          accessMode: draft.accessMode,
          isActive: collection.isActive,
          password: draft.accessMode === "password" ? draft.password.trim() || undefined : null,
          sortOrder: Number.isInteger(sortOrder) && sortOrder >= 0 ? sortOrder : 0,
          allowedMembershipTypeIds:
            draft.accessMode === "membership_types" ? draft.allowedMembershipTypeIds : [],
        },
      });
      if (!result.ok) {
        setDetailsError("The collection could not be saved.");
        return;
      }
      setDraft((current) => ({ ...current, password: "" }));
      await router.invalidate();
      setNotice({ tone: "success", message: "Collection saved." });
    } catch {
      setDetailsError("Could not save the collection. Check the fields and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive() {
    setActivating(true);
    setNotice(null);
    try {
      const result = await updatePublicationCollectionAdminFn({
        data: { id: collection.id, isActive: !collection.isActive },
      });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not update the collection status." });
        return;
      }
      await router.invalidate();
      setNotice({
        tone: "success",
        message: collection.isActive ? "Collection deactivated." : "Collection activated.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the collection status." });
    } finally {
      setActivating(false);
    }
  }

  async function deleteCollection() {
    setNotice(null);
    try {
      const result = await deletePublicationCollectionAdminFn({
        data: { id: collection.id },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "has_items"
              ? "Delete all issues in this collection before deleting the collection."
              : "Could not delete the collection.",
        });
        return;
      }
      await navigate({ to: "/admin/publications" });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the collection." });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<BookOpen className="h-7 w-7" />}
        title={collection.titleSv}
        badge={
          <>
            <AdminStatusBadge tone={collection.isActive ? "success" : "neutral"}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  collection.isActive ? "bg-emerald-500" : "bg-stone-400"
                }`}
              />
              {collection.isActive ? "Active" : "Inactive"}
            </AdminStatusBadge>
            <AdminStatusBadge tone={ACCESS_TONES[mode] ?? "neutral"}>
              {ACCESS_LABELS[mode] ?? mode}
            </AdminStatusBadge>
          </>
        }
        description={`Public page: /publications/${collection.slug} · ${collection.itemCount} ${collection.itemCount === 1 ? "issue" : "issues"}`}
        back={
          <Link
            to="/admin/publications"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All collections")}
          </Link>
        }
        actions={
          <>
            {publicVisible ? (
              <Link
                to="/publications/$slug"
                params={{ slug: collection.slug }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
              </Link>
            ) : null}
            {permissions.canChangeCollection ? (
              <Button
                type="button"
                variant="outline"
                disabled={activating}
                onClick={() => void toggleActive()}
              >
                {activating ? "Updating..." : collection.isActive ? "Deactivate" : "Activate"}
              </Button>
            ) : null}
          </>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {permissions.canViewFiles ? (
        <nav
          aria-label={translateAdminPhrase("Collection sections")}
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
        >
          <Link
            to="/admin/publications/$collectionId"
            params={{ collectionId: collection.id }}
            search={{}}
            className={tabClass(data.tab === "details")}
          >
            {translateAdminPhrase("Details")}
          </Link>
          <Link
            to="/admin/publications/$collectionId"
            params={{ collectionId: collection.id }}
            search={{ tab: "issues" }}
            className={tabClass(data.tab === "issues")}
          >
            Issues ({collection.itemCount})
          </Link>
        </nav>
      ) : null}

      {data.tab === "details" ? (
        <>
          {permissions.canChangeCollection ? (
            <form onSubmit={save}>
              <AdminSection
                icon={<BookOpen className="h-4 w-4" />}
                title="Collection details"
                description="Title, URL slug, access rules, cover image, and public ordering."
                footer={
                  <div className="ml-auto flex gap-2">
                    <Link to="/admin/publications" className="admin-secondary-button">
                      {adminCancelLabel()}
                    </Link>
                    <Button type="submit" disabled={saving}>
                      {saving ? "Saving..." : "Save collection"}
                    </Button>
                  </div>
                }
              >
                <PublicationCollectionFields
                  value={draft}
                  onChange={patchDraft}
                  activeLanguage={activeLanguage}
                  onLanguageChange={(language) => {
                    setActiveLanguage(language);
                    if (language === "sv") setTitleError(null);
                  }}
                  membershipTypes={membershipTypes}
                  hasPassword={collection.hasPassword}
                  slugFixed
                  idPrefix="collection"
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
              title="Collection"
              description="You have view access to this collection."
            >
              <div className="space-y-4">
                <div>
                  <span className="admin-label">{translateAdminPhrase("Collection title")}</span>
                  <LanguageTabs
                    label={translateAdminPhrase("Title language")}
                    languages={["sv", "en", "fi"]}
                    active={activeLanguage}
                    onChange={setActiveLanguage}
                    filled={{
                      sv: Boolean(collection.titleSv),
                      en: Boolean(collection.titleEn),
                      fi: Boolean(collection.titleFi),
                    }}
                  />
                  <p className="mt-3 text-sm font-semibold text-stone-900">
                    {collection[TITLE_BY_LANGUAGE[activeLanguage]] ?? "Not set"}
                  </p>
                </div>
                <dl className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3">
                  <div>
                    <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
                    <dd className="text-sm text-stone-700">/publications/{collection.slug}</dd>
                  </div>
                  <div>
                    <dt className="admin-label">{translateAdminPhrase("Access")}</dt>
                    <dd className="text-sm text-stone-700">{ACCESS_LABELS[mode] ?? mode}</dd>
                  </div>
                  <div>
                    <dt className="admin-label">Cover image</dt>
                    <dd className="break-all text-sm text-stone-700">
                      {collection.coverImageKey ?? "None"}
                    </dd>
                  </div>
                </dl>
              </div>
            </AdminSection>
          )}

          {permissions.canDeleteCollection ? (
            <AdminDangerZone
              description="Deleting a collection removes its access rules and public page. Collections with issues cannot be deleted."
              action={
                <AdminDeleteAction
                  label={translateAdminPhrase("Delete collection")}
                  confirmLabel={translateAdminPhrase("Delete collection")}
                  prompt="Permanently delete this collection? This cannot be undone."
                  onConfirm={deleteCollection}
                />
              }
            />
          ) : null}
        </>
      ) : data.issueDirectory ? (
        <PublicationIssuesPanel
          collectionId={collection.id}
          directory={data.issueDirectory}
          query={data.issueQuery}
          visibility={data.issueVisibility}
          login={data.issueLogin}
          onNavigate={navigateIssues}
          canAdd={permissions.canAddFiles}
          canChange={permissions.canChangeFiles}
          canDelete={permissions.canDeleteFiles}
          onChanged={async () => {
            await router.invalidate();
          }}
        />
      ) : (
        <div className="admin-section p-5">
          <p className="text-sm text-stone-600">
            You do not have permission to view publication issues.
          </p>
        </div>
      )}
    </div>
  );
}
