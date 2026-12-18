import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, BookOpen } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  EMPTY_PUBLICATION_COLLECTION_DRAFT,
  type PublicationCollectionDraft,
  PublicationCollectionFields,
} from "@/features/publications/PublicationCollectionFields";
import {
  createPublicationCollectionAdminFn,
  listPublicationMembershipTypesAdminFn,
} from "@/features/publications/server-fns";

export const Route = createFileRoute("/admin/publications/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canAddCollection = permissions.has("publications.collection.add");
    const membershipTypes = canAddCollection
      ? await listPublicationMembershipTypesAdminFn().catch(() => [])
      : [];
    return { canAddCollection, membershipTypes };
  },
  component: AdminPublicationNewPage,
});

function AdminPublicationNewPage() {
  const { canAddCollection, membershipTypes } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<PublicationCollectionDraft>(
    EMPTY_PUBLICATION_COLLECTION_DRAFT,
  );
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [activeOnIndex, setActiveOnIndex] = React.useState(true);
  const [titleError, setTitleError] = React.useState<string | null>(null);
  const [detailsError, setDetailsError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<PublicationCollectionDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.titleSv !== undefined) setTitleError(null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDetailsError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setTitleError("Enter the Swedish collection title before creating the collection.");
      return;
    }
    if (draft.accessMode === "password" && !draft.password.trim()) {
      setDetailsError("Set a password for this password-protected collection.");
      return;
    }
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    setBusy(true);
    try {
      const result = await createPublicationCollectionAdminFn({
        data: {
          slug: draft.slug.trim(),
          titleSv: draft.titleSv,
          titleEn: draft.titleEn,
          titleFi: draft.titleFi,
          description: draft.description,
          coverImageKey: draft.coverImageKey.trim() || null,
          accessMode: draft.accessMode,
          isActive: activeOnIndex,
          password: draft.accessMode === "password" ? draft.password.trim() : null,
          sortOrder: Number.isInteger(sortOrder) && sortOrder >= 0 ? sortOrder : 0,
          allowedMembershipTypeIds:
            draft.accessMode === "membership_types" ? draft.allowedMembershipTypeIds : [],
        },
      });
      if (!result.ok) {
        setDetailsError("A collection with this slug already exists. Choose another slug.");
        return;
      }
      await navigate({
        to: "/admin/publications/$collectionId",
        params: { collectionId: result.id },
      });
    } catch {
      setDetailsError(
        "Could not create the collection. Check that the slug is unique and review the fields.",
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
          icon={<BookOpen className="h-7 w-7" />}
          title="New collection"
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
          You do not have permission to create publication collections.
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<BookOpen className="h-7 w-7" />}
        title="New collection"
        description="Create the collection, set its access rules, then add issues on the collection page."
        back={
          <Link
            to="/admin/publications"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All collections")}
          </Link>
        }
      />

      <form onSubmit={submit}>
        <AdminSection
          icon={<BookOpen className="h-4 w-4" />}
          title="Collection details"
          description="Title, URL slug, access rules, cover image, and public ordering."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/publications" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create collection"}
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
            idPrefix="new-collection"
            titleError={titleError}
            busy={busy}
          />
          <div className="mt-5 border-t border-[var(--border)] pt-4">
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={activeOnIndex}
                onChange={(event) => setActiveOnIndex(event.target.checked)}
              />
              Show on the public publications page
            </label>
            <p className="admin-help">
              Inactive collections stay hidden until you activate them from the collection page.
            </p>
          </div>
          {detailsError ? (
            <p role="alert" className="mt-4 text-sm font-medium text-red-700">
              {detailsError}
            </p>
          ) : null}
        </AdminSection>
      </form>
    </div>
  );
}
