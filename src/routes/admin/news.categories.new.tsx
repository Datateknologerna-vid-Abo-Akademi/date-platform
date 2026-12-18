import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Tag } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  EMPTY_NEWS_CATEGORY_DRAFT,
  type NewsCategoryDraft,
  NewsCategoryFields,
} from "@/features/pages/NewsCategoryFields";
import { createNewsCategoryFn } from "@/features/pages/server-fns";

export const Route = createFileRoute("/admin/news/categories/new")({
  loader: async ({ context }) => ({
    canAddCategory: context.adminAccess.permissions.includes("news.category.add"),
  }),
  component: AdminNewsCategoryNewPage,
});

function AdminNewsCategoryNewPage() {
  const { canAddCategory } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<NewsCategoryDraft>(EMPTY_NEWS_CATEGORY_DRAFT);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [nameError, setNameError] = React.useState<string | null>(null);

  function patchDraft(patch: Partial<NewsCategoryDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.nameSv !== undefined) setNameError(null);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.nameSv.trim()) {
      setActiveLanguage("sv");
      setNameError("Enter the Swedish name before creating the category.");
      return;
    }
    setBusy(true);
    try {
      const result = await createNewsCategoryFn({
        data: {
          slug: draft.slug,
          nameSv: draft.nameSv,
          nameEn: draft.nameEn,
          nameFi: draft.nameFi,
        },
      });
      if (!result.ok) {
        setError("A news category with that slug already exists.");
        return;
      }
      await navigate({
        to: "/admin/news/categories/$categoryId",
        params: { categoryId: result.id },
      });
    } catch {
      setError("Could not create the category. Check the slug and required fields.");
    } finally {
      setBusy(false);
    }
  }

  if (!canAddCategory) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Tag className="h-7 w-7" />}
          title="New category"
          back={
            <Link
              to="/admin/news/categories"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All categories")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          You do not have permission to create news categories.
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Tag className="h-7 w-7" />}
        title="New category"
        description="Group related news posts under a short name."
        back={
          <Link
            to="/admin/news/categories"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All categories")}
          </Link>
        }
      />

      {error ? <AdminNotice tone="error">{error}</AdminNotice> : null}

      <form onSubmit={submit} className="space-y-5">
        <AdminSection
          icon={<Tag className="h-4 w-4" />}
          title="Category details"
          description="Names appear on the public news pages in the reader's language."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/news/categories" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create category"}
              </Button>
            </div>
          }
        >
          <NewsCategoryFields
            value={draft}
            onChange={patchDraft}
            activeLanguage={activeLanguage}
            onLanguageChange={(language) => {
              setActiveLanguage(language);
              if (language === "sv") setNameError(null);
            }}
            idPrefix="new-category"
            nameError={nameError}
          />
        </AdminSection>
      </form>
    </div>
  );
}
