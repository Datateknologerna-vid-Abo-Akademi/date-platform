import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FileText } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  EMPTY_EXAM_ARCHIVE_DRAFT,
  type ExamArchiveDraft,
  ExamArchiveFields,
} from "@/features/exambank/ExamArchiveFields";
import { createExamArchiveFn } from "@/features/exambank/server-fns";

export const Route = createFileRoute("/admin/exams/new")({
  loader: ({ context }) => ({
    canAddArchive: context.adminAccess.permissions.includes("exambank.archive.add"),
  }),
  component: AdminExamNewPage,
});

function AdminExamNewPage() {
  const { canAddArchive } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<ExamArchiveDraft>(EMPTY_EXAM_ARCHIVE_DRAFT);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<ExamArchiveDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await createExamArchiveFn({
        data: {
          slug: draft.slug.trim(),
          title: draft.title,
          courseCode: draft.courseCode.trim() || undefined,
          hideForGulis: draft.hideForGulis,
          publishImmediately: true,
        },
      });
      if (!result.ok) {
        setError("An exam archive with this slug already exists. Choose another slug.");
        return;
      }
      await navigate({
        to: "/admin/exams/$archiveId",
        params: { archiveId: result.id },
      });
    } catch {
      setError(
        "Could not create the exam archive. Check that the slug is unique and review the fields.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!canAddArchive) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<FileText className="h-7 w-7" />}
          title="New exam archive"
          back={
            <Link
              to="/admin/exams"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Exam bank")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to create exam archives.</AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title="New exam archive"
        description="Create an archive for a course, then upload its exam files."
        back={
          <Link
            to="/admin/exams"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Exam bank")}
          </Link>
        }
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<FileText className="h-4 w-4" />}
          title="Exam archive details"
          description="Title, URL slug, course code, and freshman access."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/exams" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create archive"}
              </Button>
            </div>
          }
        >
          <ExamArchiveFields value={draft} onChange={patchDraft} idPrefix="new-exam" />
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
