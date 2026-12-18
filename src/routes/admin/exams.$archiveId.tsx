import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, Eye, FileText } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { type ExamArchiveDraft, ExamArchiveFields } from "@/features/exambank/ExamArchiveFields";
import { ExamFilesPanel } from "@/features/exambank/ExamFilesPanel";
import {
  deleteExamArchiveFn,
  getExamArchiveAdminFn,
  listExamFilesAdminPageFn,
  updateExamArchiveFn,
} from "@/features/exambank/server-fns";

type ExamArchiveAdmin = NonNullable<Awaited<ReturnType<typeof getExamArchiveAdminFn>>>;
type ExamArchiveData = {
  archive: ExamArchiveAdmin;
  tab: "details" | "files";
  fileDirectory: Awaited<ReturnType<typeof listExamFilesAdminPageFn>> | null;
  fileQuery: string;
  filePage: number;
  permissions: {
    canChangeArchive: boolean;
    canDeleteArchive: boolean;
    canViewFiles: boolean;
    canAddFile: boolean;
    canDeleteFile: boolean;
  };
};

type ExamDetailSearch = {
  tab?: "files";
  fileQ?: string;
  filePage?: number;
};

export const Route = createFileRoute("/admin/exams/$archiveId")({
  validateSearch: (search: Record<string, unknown>): ExamDetailSearch => {
    const out: ExamDetailSearch = {};
    if (search.tab === "files") out.tab = "files";
    if (typeof search.fileQ === "string" && search.fileQ.trim()) {
      out.fileQ = search.fileQ.trim();
    }
    const rawPage =
      typeof search.filePage === "number"
        ? search.filePage
        : typeof search.filePage === "string"
          ? Number.parseInt(search.filePage, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.filePage = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    tab: search.tab,
    fileQ: search.fileQ,
    filePage: search.filePage ?? 1,
  }),
  remountDeps: ({ params }) => params,
  loader: async ({ params, deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("exambank.archive.view")) return null;
    const canViewFiles = permissions.has("exambank.file.view");
    const tab: "details" | "files" = canViewFiles && deps.tab === "files" ? "files" : "details";
    const [archive, fileDirectory] = await Promise.all([
      getExamArchiveAdminFn({ data: { id: params.archiveId } }),
      tab === "files"
        ? listExamFilesAdminPageFn({
            data: {
              archiveId: params.archiveId,
              query: deps.fileQ,
              page: deps.filePage,
              pageSize: 25,
            },
          })
        : Promise.resolve(null),
    ]);
    if (!archive) throw notFound();
    return {
      archive,
      tab,
      fileDirectory,
      fileQuery: deps.fileQ ?? "",
      filePage: deps.filePage,
      permissions: {
        canChangeArchive: permissions.has("exambank.archive.change"),
        canDeleteArchive: permissions.has("exambank.archive.delete"),
        canViewFiles,
        canAddFile: permissions.has("exambank.file.add"),
        canDeleteFile: permissions.has("exambank.file.delete"),
      },
    };
  },
  component: AdminExamArchivePage,
  notFoundComponent: ExamArchiveNotFound,
});

function ExamArchiveNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Exam archive not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This archive may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/exams" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("Exam bank")}
      </Link>
    </div>
  );
}

function AdminExamArchivePage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<FileText className="h-7 w-7" />}
          title="Exam archive"
          back={
            <Link
              to="/admin/exams"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Exam bank")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view exam archives.</AdminNotice>
      </div>
    );
  }
  return <ExamArchiveDetailView data={data} />;
}

function ExamArchiveDetailView({ data }: { data: ExamArchiveData }) {
  const { archive, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [draft, setDraft] = React.useState<ExamArchiveDraft>(() => ({
    slug: archive.slug,
    title: archive.title,
    courseCode: archive.courseCode ?? "",
    hideForGulis: archive.hideForGulis,
  }));
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function patchDraft(patch: Partial<ExamArchiveDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  function tabClass(active: boolean) {
    return `rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
      active
        ? "bg-[var(--foreground)] text-[var(--background)]"
        : "text-stone-600 hover:bg-stone-100"
    }`;
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setSaving(true);
    try {
      const result = await updateExamArchiveFn({
        data: {
          id: archive.id,
          slug: draft.slug.trim(),
          title: draft.title,
          courseCode: draft.courseCode.trim() || null,
          hideForGulis: draft.hideForGulis,
        },
      });
      if (!result.ok) {
        setError("The exam archive could not be saved.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Exam archive saved." });
    } catch {
      setError("Could not save the exam archive. Check the fields and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteArchive() {
    setNotice(null);
    try {
      const result = await deleteExamArchiveFn({ data: { id: archive.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "Could not delete the exam archive." });
        return;
      }
      await navigate({ to: "/admin/exams" });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the exam archive." });
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title={archive.title}
        badge={
          archive.hideForGulis ? (
            <AdminStatusBadge tone="warning">
              {translateAdminPhrase("Hidden from freshmen")}
            </AdminStatusBadge>
          ) : null
        }
        description={`/archive/exams/${archive.slug} · ${archive.courseCode ?? "No course code"} · ${archive.fileCount} ${archive.fileCount === 1 ? "file" : "files"}`}
        back={
          <Link
            to="/admin/exams"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Exam bank")}
          </Link>
        }
        actions={
          <Link
            to="/archive/exams/$slug"
            params={{ slug: archive.slug }}
            target="_blank"
            className="admin-secondary-button"
          >
            <ExternalLink className="h-4 w-4" /> {translateAdminPhrase("View public page")}
          </Link>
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

      {permissions.canViewFiles ? (
        <nav
          aria-label="Exam archive sections"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card)] p-1"
        >
          <Link
            to="/admin/exams/$archiveId"
            params={{ archiveId: archive.id }}
            search={{}}
            className={tabClass(data.tab === "details")}
          >
            {translateAdminPhrase("Details")}
          </Link>
          <Link
            to="/admin/exams/$archiveId"
            params={{ archiveId: archive.id }}
            search={{ tab: "files" }}
            className={tabClass(data.tab === "files")}
          >
            Files ({archive.fileCount})
          </Link>
        </nav>
      ) : null}

      {data.tab === "details" ? (
        <>
          {permissions.canChangeArchive ? (
            <form onSubmit={save}>
              <AdminSection
                icon={<FileText className="h-4 w-4" />}
                title="Exam archive details"
                description="Title, URL slug, course code, and freshman access."
                footer={
                  <div className="ml-auto flex gap-2">
                    <Link to="/admin/exams" className="admin-secondary-button">
                      {adminCancelLabel()}
                    </Link>
                    <Button type="submit" disabled={saving}>
                      {saving ? "Saving..." : "Save archive"}
                    </Button>
                  </div>
                }
              >
                <ExamArchiveFields value={draft} onChange={patchDraft} idPrefix="archive" />
              </AdminSection>
            </form>
          ) : (
            <AdminSection
              icon={<Eye className="h-4 w-4" />}
              title="Exam archive"
              description="You have view access to this exam archive."
            >
              <dl className="grid gap-4 sm:grid-cols-3">
                <div>
                  <dt className="admin-label">{translateAdminPhrase("Title")}</dt>
                  <dd className="text-sm text-stone-700">{archive.title}</dd>
                </div>
                <div>
                  <dt className="admin-label">{translateAdminPhrase("Slug")}</dt>
                  <dd className="text-sm break-all text-stone-700">
                    /archive/exams/{archive.slug}
                  </dd>
                </div>
                <div>
                  <dt className="admin-label">Course code</dt>
                  <dd className="text-sm text-stone-700">{archive.courseCode ?? "None"}</dd>
                </div>
                <div>
                  <dt className="admin-label">{translateAdminPhrase("Freshmen")}</dt>
                  <dd className="text-sm text-stone-700">
                    {archive.hideForGulis ? "Hidden" : "Visible"}
                  </dd>
                </div>
              </dl>
            </AdminSection>
          )}

          {permissions.canDeleteArchive ? (
            <AdminDangerZone
              description="Deleting an archive also removes all exam file records from this archive."
              action={
                <AdminDeleteAction
                  label="Delete archive"
                  confirmLabel="Delete archive"
                  prompt="Permanently delete this archive and its exam files? This cannot be undone."
                  onConfirm={deleteArchive}
                />
              }
            />
          ) : null}
        </>
      ) : data.fileDirectory ? (
        <ExamFilesPanel
          archiveId={archive.id}
          archiveSlug={archive.slug}
          directory={data.fileDirectory}
          query={data.fileQuery}
          canAdd={permissions.canAddFile}
          canEdit={permissions.canAddFile || permissions.canChangeArchive}
          canDelete={permissions.canDeleteFile}
          onSearch={(query) => {
            void navigate({
              to: "/admin/exams/$archiveId",
              params: { archiveId: archive.id },
              search: { tab: "files", fileQ: query || undefined },
            });
          }}
          onPageChange={(nextPage) => {
            void navigate({
              to: "/admin/exams/$archiveId",
              params: { archiveId: archive.id },
              search: {
                tab: "files",
                fileQ: data.fileQuery || undefined,
                filePage: nextPage > 1 ? nextPage : undefined,
              },
            });
          }}
          onChanged={async () => {
            await router.invalidate();
          }}
        />
      ) : (
        <div className="admin-section p-5">
          <p className="text-sm text-stone-600">You do not have permission to view exam files.</p>
        </div>
      )}
    </div>
  );
}
