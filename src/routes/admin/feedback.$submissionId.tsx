import { createFileRoute, getRouteApi, notFound, useNavigate } from "@tanstack/react-router";
import { MessageSquare } from "lucide-react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { FeedbackSectionNav } from "@/components/admin/admin-section-navs";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  deleteFeedbackSubmissionAdminFn,
  getFeedbackSubmissionAdminFn,
} from "@/features/feedback/server-fns";

const feedbackRouteApi = getRouteApi("/admin/feedback");

type Submission = NonNullable<Awaited<ReturnType<typeof getFeedbackSubmissionAdminFn>>>;
type SubmissionDetailData = {
  submission: Submission;
  canDelete: boolean;
};

export const Route = createFileRoute("/admin/feedback/$submissionId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("feedback.submission.view")) return null;
    const submission = await getFeedbackSubmissionAdminFn({ data: { id: params.submissionId } });
    if (!submission) throw notFound();
    return {
      submission,
      canDelete: permissions.has("feedback.settings.change"),
    };
  },
  component: AdminFeedbackSubmissionPage,
  notFoundComponent: createAdminNotFound({
    title: "Feedback submission not found",
    description: "This message may have been removed or the link is out of date.",
    backTo: "/admin/feedback",
    backLabel: "All submissions",
  }),
});

function AdminFeedbackSubmissionPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return <AdminAccessDenied message="You do not have permission to view feedback submissions." />;
  }
  return <FeedbackSubmissionDetailView data={data} />;
}

function FeedbackSubmissionDetailView({ data }: { data: SubmissionDetailData }) {
  const { submission, canDelete } = data;
  const access = feedbackRouteApi.useLoaderData();
  const navigate = useNavigate();
  const { error, setError, run } = useAdminFormAction();
  const anonymous = !submission.email;

  async function deleteSubmission() {
    await run(
      async () => {
        const result = await deleteFeedbackSubmissionAdminFn({ data: { id: submission.id } });
        if (!result.ok) {
          setError("This feedback submission could not be found.");
          return;
        }
        await navigate({ to: "/admin/feedback" });
      },
      { trackBusy: false, errorMessage: "Could not delete the feedback submission." },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<MessageSquare className="h-7 w-7" />}
        title={submission.email ?? "Anonymous feedback"}
        badge={
          <AdminStatusBadge tone={anonymous ? "neutral" : "info"}>
            {anonymous ? "Anonymous" : "Identified"}
          </AdminStatusBadge>
        }
        description={`Submitted ${formatAdminDateTime(submission.createdAt)}`}
        back={<AdminBackLink to="/admin/feedback" label="All submissions" />}
      />
      <FeedbackSectionNav active="submissions" {...access} />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <AdminSection
        icon={<MessageSquare className="h-4 w-4" />}
        title="Submission details"
        description="Contact and submission time."
      >
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="admin-label">{translateAdminPhrase("Email")}</dt>
            <dd className="text-sm break-all text-stone-700">
              {submission.email ? (
                <a href={`mailto:${submission.email}`} className="underline underline-offset-2">
                  {submission.email}
                </a>
              ) : (
                "Anonymous"
              )}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Submitted")}</dt>
            <dd className="text-sm text-stone-700">{formatAdminDateTime(submission.createdAt)}</dd>
          </div>
        </dl>
      </AdminSection>

      <AdminSection
        icon={<MessageSquare className="h-4 w-4" />}
        title="Message"
        description="Full message submitted through the public feedback form."
      >
        <p className="text-sm leading-relaxed whitespace-pre-wrap text-stone-800">
          {submission.message}
        </p>
      </AdminSection>

      {canDelete ? (
        <AdminDangerZone
          description="Deleting a feedback submission permanently removes it from the admin workbench."
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete submission")}
              confirmLabel={translateAdminPhrase("Delete submission")}
              prompt="Permanently delete this feedback submission? This cannot be undone."
              onConfirm={deleteSubmission}
            />
          }
        />
      ) : null}
    </div>
  );
}
