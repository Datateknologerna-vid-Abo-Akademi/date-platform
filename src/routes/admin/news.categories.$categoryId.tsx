import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Eye, Tag } from "lucide-react";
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
import { type NewsCategoryDraft, NewsCategoryFields } from "@/features/pages/NewsCategoryFields";
import {
  deleteNewsCategoryFn,
  getNewsCategoryAdminFn,
  updateNewsCategoryFn,
} from "@/features/pages/server-fns";

type NewsCategoryDetail = NonNullable<Awaited<ReturnType<typeof getNewsCategoryAdminFn>>>;

const NAME_BY_LANGUAGE: Record<AdminLanguage, "nameSv" | "nameEn" | "nameFi"> = {
  sv: "nameSv",
  en: "nameEn",
  fi: "nameFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = {
  sv: "Swedish",
  en: "English",
  fi: "Finnish",
};

export const Route = createFileRoute("/admin/news/categories/$categoryId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("news.category.view")) return null;
    const category = await getNewsCategoryAdminFn({ data: { id: params.categoryId } });
    if (!category) throw notFound();
    return {
      category,
      permissions: {
        canChangeCategory: permissions.has("news.category.change"),
        canDeleteCategory: permissions.has("news.category.delete"),
        canViewPosts: permissions.has("news.post.view"),
      },
    };
  },
  component: AdminNewsCategoryDetailPage,
  notFoundComponent: NewsCategoryNotFound,
});

function NewsCategoryNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Category not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This category may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/news/categories" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All categories")}
      </Link>
    </div>
  );
}

function AdminNewsCategoryDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<Tag className="h-7 w-7" />}
          title="News category"
          back={
            <Link
              to="/admin/news/categories"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All categories")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view news categories.</AdminNotice>
      </div>
    );
  }
  return <NewsCategoryDetailView category={data.category} permissions={data.permissions} />;
}

function NewsCategoryDetailView({
  category,
  permissions,
}: {
  category: NewsCategoryDetail;
  permissions: {
    canChangeCategory: boolean;
    canDeleteCategory: boolean;
    canViewPosts: boolean;
  };
}) {
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [draft, setDraft] = React.useState<NewsCategoryDraft>(() => ({
    slug: category.slug,
    nameSv: category.nameSv,
    nameEn: category.nameEn ?? "",
    nameFi: category.nameFi ?? "",
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function patchDraft(patch: Partial<NewsCategoryDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (patch.nameSv !== undefined) setNameError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    if (!draft.nameSv.trim()) {
      setActiveLanguage("sv");
      setNameError("Enter the Swedish name before saving.");
      return;
    }
    setSaving(true);
    try {
      const result = await updateNewsCategoryFn({
        data: {
          id: category.id,
          slug: draft.slug,
          nameSv: draft.nameSv,
          nameEn: draft.nameEn,
          nameFi: draft.nameFi,
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "duplicate_slug"
              ? "A news category with that slug already exists."
              : "Category not found.",
        });
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Category saved." });
    } catch {
      setNotice({
        tone: "error",
        message: "Could not save the category. Check the slug and required fields.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function deleteCategory() {
    setNotice(null);
    try {
      const result = await deleteNewsCategoryFn({ data: { id: category.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not delete the category." });
        return;
      }
      await navigate({ to: "/admin/news/categories" });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the category." });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Tag className="h-7 w-7" />}
        title={category.nameSv}
        badge={
          <AdminStatusBadge tone="neutral">
            {category.postCount} {category.postCount === 1 ? "post" : "posts"}
          </AdminStatusBadge>
        }
        description={`Category /${category.slug} · Public page: /news?category=${category.slug}`}
        back={
          <Link
            to="/admin/news/categories"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All categories")}
          </Link>
        }
        actions={
          permissions.canViewPosts ? (
            <Link
              to="/admin/news"
              search={{ category: category.id }}
              className="admin-secondary-button"
            >
              View posts
            </Link>
          ) : null
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {permissions.canChangeCategory ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Tag className="h-4 w-4" />}
            title="Category details"
            description="Names appear on the public news pages in the reader's language."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/news/categories" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save category"}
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
              idPrefix="category"
              nameError={nameError}
            />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Eye className="h-4 w-4" />}
          title="Category"
          description="You have view access to this category."
        >
          <div className="space-y-4">
            <div>
              <p className="admin-label">{translateAdminPhrase("Slug")}</p>
              <p className="text-sm text-stone-700">/{category.slug}</p>
            </div>
            <div>
              <span className="admin-label">Category name</span>
              <LanguageTabs
                label="Category name language"
                languages={["sv", "en", "fi"]}
                active={activeLanguage}
                onChange={setActiveLanguage}
                filled={{
                  sv: Boolean(category.nameSv),
                  en: Boolean(category.nameEn),
                  fi: Boolean(category.nameFi),
                }}
              />
              <p className="mt-3 text-sm text-stone-700">
                <span className="font-semibold">{LANGUAGE_LABEL[activeLanguage]}: </span>
                {category[NAME_BY_LANGUAGE[activeLanguage]] ?? "Not set"}
              </p>
            </div>
          </div>
        </AdminSection>
      )}

      {permissions.canDeleteCategory ? (
        <AdminDangerZone
          description="Deleting a category keeps its posts and removes their category."
          action={
            <AdminDeleteAction
              label="Delete category"
              confirmLabel="Delete category"
              prompt="Delete this category? Posts in it become uncategorized. This cannot be undone."
              onConfirm={deleteCategory}
            />
          }
        />
      ) : null}
    </div>
  );
}
