import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Archive, ArrowLeft } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type ArchiveCollectionDraft,
  ArchiveCollectionFields,
  EMPTY_ARCHIVE_COLLECTION_DRAFT,
} from "@/features/archive/ArchiveCollectionFields";
import { createArchiveCollectionFn } from "@/features/archive/server-fns";

export const Route = createFileRoute("/admin/archive/new")({
  loader: ({ context }) => ({
    canAddCollection: context.adminAccess.permissions.includes("archive.collection.add"),
  }),
  component: AdminArchiveNewPage,
});

function AdminArchiveNewPage() {
  const { canAddCollection } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<ArchiveCollectionDraft>(EMPTY_ARCHIVE_COLLECTION_DRAFT);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<ArchiveCollectionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError(
        translateAdminPhrase("Enter the Swedish collection title before creating the collection."),
      );
      return;
    }
    setBusy(true);
    try {
      const result = await createArchiveCollectionFn({
        data: {
          slug: draft.slug.trim(),
          titleSv: draft.titleSv,
          titleEn: draft.titleEn.trim() || undefined,
          titleFi: draft.titleFi.trim() || undefined,
          collectionType: draft.collectionType,
          hideForGulis: draft.hideForGulis,
          publishImmediately: true,
        },
      });
      if (!result.ok) {
        setError(
          translateAdminPhrase("A collection with this slug already exists. Choose another slug."),
        );
        return;
      }
      await navigate({
        to: "/admin/archive/$collectionId",
        params: { collectionId: result.id },
      });
    } catch {
      setError(
        translateAdminPhrase(
          "Could not create the collection. Check that the slug is unique and review the fields.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  if (!canAddCollection) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Archive className="h-7 w-7" />}
          title="New collection"
          back={
            <Link
              to="/admin/archive"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All collections")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to create archive collections.")}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Archive className="h-7 w-7" />}
        title="New collection"
        description="Create a collection, then upload its documents on the collection page."
        back={
          <Link
            to="/admin/archive"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All collections")}
          </Link>
        }
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<Archive className="h-4 w-4" />}
          title="Collection details"
          description="Title, URL slug, collection type, and freshman access."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/archive" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {translateAdminPhrase(busy ? "Creating..." : "Create collection")}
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
            idPrefix="new-collection"
            titleError={titleError}
          />
          {error ? (
            <p role="alert" className="mt-4 text-sm font-medium text-red-700">
              {error}
            </p>
          ) : null}
        </AdminSection>
      </form>
    </div>
  );
}
