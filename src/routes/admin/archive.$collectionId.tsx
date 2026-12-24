import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { Archive, ExternalLink, Eye } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  AdminSubNav,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import {
  type AdminLanguage,
  LanguageTabs,
  TITLE_BY_LANGUAGE,
} from "@/components/admin/language-tabs";
import { parseAdminPageParam } from "@/components/admin/list-search";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type ArchiveCollectionDraft,
  ArchiveCollectionFields,
  type ArchiveCollectionType,
} from "@/features/archive/ArchiveCollectionFields";
import { ArchiveDocumentsPanel } from "@/features/archive/ArchiveDocumentsPanel";
import {
  deleteArchiveCollectionFn,
  getArchiveCollectionAdminFn,
  listArchiveDocumentsAdminPageFn,
  updateArchiveCollectionFn,
} from "@/features/archive/server-fns";

type ArchiveCollectionAdmin = NonNullable<Awaited<ReturnType<typeof getArchiveCollectionAdminFn>>>;
type ArchiveCollectionData = {
  collection: ArchiveCollectionAdmin;
  tab: "details" | "documents";
  documentDirectory: Awaited<ReturnType<typeof listArchiveDocumentsAdminPageFn>> | null;
  documentQuery: string;
  documentPage: number;
  permissions: {
    canChangeCollection: boolean;
    canDeleteCollection: boolean;
    canViewDocuments: boolean;
    canAddDocument: boolean;
    canDeleteDocument: boolean;
  };
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

type ArchiveDetailSearch = {
  tab?: "documents";
  docQ?: string;
  docPage?: number;
};

export const Route = createFileRoute("/admin/archive/$collectionId")({
  validateSearch: (search: Record<string, unknown>): ArchiveDetailSearch => {
    const out: ArchiveDetailSearch = {};
    if (search.tab === "documents") out.tab = "documents";
    if (typeof search.docQ === "string" && search.docQ.trim()) {
      out.docQ = search.docQ.trim();
    }
    const docPage = parseAdminPageParam(search.docPage);
    if (docPage) out.docPage = docPage;
    return out;
  },
  loaderDeps: ({ search }) => ({
    tab: search.tab,
    docQ: search.docQ,
    docPage: search.docPage ?? 1,
  }),
  remountDeps: ({ params }) => params,
  loader: async ({ params, deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("archive.collection.view")) return null;
    const canViewDocuments = permissions.has("archive.document.view");
    const tab: "details" | "documents" =
      canViewDocuments && deps.tab === "documents" ? "documents" : "details";
    const [collection, documentDirectory] = await Promise.all([
      getArchiveCollectionAdminFn({ data: { id: params.collectionId } }),
      tab === "documents"
        ? listArchiveDocumentsAdminPageFn({
            data: {
              collectionId: params.collectionId,
              query: deps.docQ,
              page: deps.docPage,
              pageSize: 25,
            },
          })
        : Promise.resolve(null),
    ]);
    if (!collection) throw notFound();
    return {
      collection,
      tab,
      documentDirectory,
      documentQuery: deps.docQ ?? "",
      documentPage: deps.docPage,
      permissions: {
        canChangeCollection: permissions.has("archive.collection.change"),
        canDeleteCollection: permissions.has("archive.collection.delete"),
        canViewDocuments,
        canAddDocument: permissions.has("archive.document.add"),
        canDeleteDocument: permissions.has("archive.document.delete"),
      },
    };
  },
  component: AdminArchiveCollectionPage,
  notFoundComponent: createAdminNotFound({
    title: "Collection not found",
    description: "This collection may have been deleted or the link is out of date.",
    backTo: "/admin/archive",
    backLabel: "All collections",
  }),
});

function AdminArchiveCollectionPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Content"
        icon={<Archive className="h-7 w-7" />}
        title="Archive collection"
        back={<AdminBackLink to="/admin/archive" label="All collections" />}
        message="You do not have permission to view archive collections."
      />
    );
  }
  return <ArchiveCollectionDetailView data={data} />;
}

function ArchiveCollectionDetailView({ data }: { data: ArchiveCollectionData }) {
  const { collection, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<ArchiveCollectionDraft>(() => ({
    slug: collection.slug,
    titleSv: collection.titleSv,
    titleEn: collection.titleEn ?? "",
    titleFi: collection.titleFi ?? "",
    collectionType: collection.collectionType as ArchiveCollectionType,
    hideForGulis: collection.hideForGulis,
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const {
    notice,
    setNotice,
    error,
    setError,
    busy: saving,
    run,
  } = useAdminFormAction({ invalidate: () => router.invalidate() });
  const isDocuments = collection.collectionType === "documents";

  function patchDraft(patch: Partial<ArchiveCollectionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError(translateAdminPhrase("Enter the Swedish collection title before saving."));
      return;
    }
    await run(
      async () => {
        const result = await updateArchiveCollectionFn({
          data: {
            id: collection.id,
            slug: draft.slug.trim(),
            titleSv: draft.titleSv,
            titleEn: draft.titleEn.trim(),
            titleFi: draft.titleFi.trim(),
            collectionType: draft.collectionType,
            hideForGulis: draft.hideForGulis,
          },
        });
        if (!result.ok) {
          setError(
            result.code === "collection_not_empty"
              ? translateAdminPhrase(
                  "Collection type cannot be changed while documents are stored in this collection.",
                )
              : result.code === "slug_conflict"
                ? translateAdminPhrase(
                    "A collection with this slug already exists. Choose another slug.",
                  )
                : translateAdminPhrase("The collection could not be saved."),
          );
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? translateAdminPhrase("Collection saved.") : null),
        errorMessage: translateAdminPhrase(
          "Could not save the collection. Check the fields and try again.",
        ),
      },
    );
  }

  async function deleteCollection() {
    await run(
      async () => {
        const result = await deleteArchiveCollectionFn({ data: { id: collection.id } });
        if (!result.ok) {
          setNotice({
            tone: "error",
            message: translateAdminPhrase("Could not delete the collection."),
          });
          return;
        }
        await navigate({ to: "/admin/archive" });
      },
      {
        trackBusy: false,
        errorTarget: "notice",
        errorMessage: translateAdminPhrase("Could not delete the collection."),
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Archive className="h-7 w-7" />}
        title={collection.titleSv}
        literalTitle
        badge={
          <>
            <AdminStatusBadge tone={isDocuments ? "info" : "neutral"}>
              {translateAdminPhrase(isDocuments ? "Documents" : "Public files")}
            </AdminStatusBadge>
            {collection.hideForGulis ? (
              <AdminStatusBadge tone="warning">
                {translateAdminPhrase("Hidden from freshmen")}
              </AdminStatusBadge>
            ) : null}
          </>
        }
        description={
          isDocuments
            ? translateAdminPhrase(
                collection.documentCount === 1
                  ? "Member archive: /archive/documents/{slug} · {count} document"
                  : "Member archive: /archive/documents/{slug} · {count} documents",
              )
                .replace("{slug}", collection.slug)
                .replace("{count}", String(collection.documentCount))
            : translateAdminPhrase(
                collection.documentCount === 1
                  ? "Public files collection · {count} document"
                  : "Public files collection · {count} documents",
              ).replace("{count}", String(collection.documentCount))
        }
        back={<AdminBackLink to="/admin/archive" label="All collections" />}
        actions={
          isDocuments ? (
            <Link
              to="/archive/documents/$slug"
              params={{ slug: collection.slug }}
              target="_blank"
              className="admin-secondary-button"
            >
              <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
            </Link>
          ) : null
        }
      />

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

      {permissions.canViewDocuments ? (
        <AdminSubNav
          label="Collection sections"
          active={data.tab}
          items={[
            {
              key: "details",
              to: "/admin/archive/$collectionId",
              params: { collectionId: collection.id },
              search: {},
              label: "Details",
            },
            {
              key: "documents",
              to: "/admin/archive/$collectionId",
              params: { collectionId: collection.id },
              search: { tab: "documents" },
              label: translateAdminPhrase("Documents ({count})").replace(
                "{count}",
                String(collection.documentCount),
              ),
            },
          ]}
        />
      ) : null}

      {data.tab === "details" ? (
        <>
          {permissions.canChangeCollection ? (
            <form onSubmit={save}>
              <AdminSection
                icon={<Archive className="h-4 w-4" />}
                title="Collection details"
                description="Title, URL slug, collection type, and freshman access."
                footer={
                  <div className="ml-auto flex gap-2">
                    <Link to="/admin/archive" className="admin-secondary-button">
                      {adminCancelLabel()}
                    </Link>
                    <Button type="submit" disabled={saving}>
                      {translateAdminPhrase(saving ? "Saving..." : "Save collection")}
                    </Button>
                  </div>
                }
              >
                <ArchiveCollectionFields
                  value={draft}
                  onChange={patchDraft}
                  activeLanguage={activeLanguage}
                  onLanguageChange={(language) => {
                    setActiveLanguage(language);
                    if (language === "sv") setTitleError(null);
                  }}
                  typeLocked={collection.documentCount > 0}
                  idPrefix="collection"
                  titleError={titleError}
                />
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
                    {collection[TITLE_BY_LANGUAGE[activeLanguage]] ??
                      translateAdminPhrase("Not set")}
                  </p>
                  <p className="mt-1 text-xs text-stone-500">
                    {translateAdminPhrase("{language} title").replace(
                      "{language}",
                      LANGUAGE_LABEL[activeLanguage],
                    )}
                  </p>
                </div>
                <dl className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3">
                  <div>
                    <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
                    <dd className="text-sm text-stone-700">/archive/documents/{collection.slug}</dd>
                  </div>
                  <div>
                    <dt className="admin-label">{translateAdminPhrase("Type")}</dt>
                    <dd className="text-sm text-stone-700">
                      {translateAdminPhrase(isDocuments ? "Documents" : "Public files")}
                    </dd>
                  </div>
                  <div>
                    <dt className="admin-label">{translateAdminPhrase("Freshmen")}</dt>
                    <dd className="text-sm text-stone-700">
                      {translateAdminPhrase(collection.hideForGulis ? "Hidden" : "Visible")}
                    </dd>
                  </div>
                </dl>
              </div>
            </AdminSection>
          )}

          {permissions.canDeleteCollection ? (
            <AdminDangerZone
              description="Deleting a collection also removes all document records from this collection."
              action={
                <AdminDeleteAction
                  label={translateAdminPhrase("Delete collection")}
                  confirmLabel={translateAdminPhrase("Delete collection")}
                  prompt={translateAdminPhrase(
                    "Permanently delete this collection and its documents? This cannot be undone.",
                  )}
                  onConfirm={deleteCollection}
                />
              }
            />
          ) : null}
        </>
      ) : data.documentDirectory ? (
        <ArchiveDocumentsPanel
          collectionId={collection.id}
          collectionSlug={collection.slug}
          collectionType={collection.collectionType}
          directory={data.documentDirectory}
          query={data.documentQuery}
          canAdd={permissions.canAddDocument}
          canEdit={permissions.canAddDocument || permissions.canChangeCollection}
          canDelete={permissions.canDeleteDocument}
          onSearch={(query) => {
            void navigate({
              to: "/admin/archive/$collectionId",
              params: { collectionId: collection.id },
              search: { tab: "documents", docQ: query || undefined },
            });
          }}
          onPageChange={(nextPage) => {
            void navigate({
              to: "/admin/archive/$collectionId",
              params: { collectionId: collection.id },
              search: {
                tab: "documents",
                docQ: data.documentQuery || undefined,
                docPage: nextPage > 1 ? nextPage : undefined,
              },
            });
          }}
          onChanged={async () => {
            await router.invalidate();
          }}
        />
      ) : (
        <AdminAccessDenied
          variant="card"
          message="You do not have permission to view archive documents."
        />
      )}
    </div>
  );
}
