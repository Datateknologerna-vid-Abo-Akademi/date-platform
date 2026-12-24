import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel } from "@/features/admin/copy";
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
  const { error, setError, busy, run } = useAdminFormAction();

  function patchDraft(patch: Partial<ExamArchiveDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      async () => {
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
      },
      {
        errorMessage:
          "Could not create the exam archive. Check that the slug is unique and review the fields.",
      },
    );
  }

  if (!canAddArchive) {
    return (
      <AdminAccessDenied
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title="New exam archive"
        back={<AdminBackLink to="/admin/exams" label="Exam bank" />}
        message="You do not have permission to create exam archives."
      />
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title="New exam archive"
        description="Create an archive for a course, then upload its exam files."
        back={<AdminBackLink to="/admin/exams" label="Exam bank" />}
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
