import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Tag } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel } from "@/features/admin/copy";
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
  const { error, setError, busy, run } = useAdminFormAction();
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
    await run(
      async () => {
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
      },
      { errorMessage: "Could not create the category. Check the slug and required fields." },
    );
  }

  if (!canAddCategory) {
    return (
      <AdminAccessDenied
        eyebrow="Content"
        icon={<Tag className="h-7 w-7" />}
        title="New category"
        back={<AdminBackLink to="/admin/news/categories" label="All categories" />}
        message="You do not have permission to create news categories."
      />
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Tag className="h-7 w-7" />}
        title="New category"
        description="Group related news posts under a short name."
        back={<AdminBackLink to="/admin/news/categories" label="All categories" />}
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
