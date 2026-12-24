import {
  createFileRoute,
  getRouteApi,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { HarassmentSectionNav } from "@/components/admin/admin-section-navs";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  deleteHarassmentReportAdminFn,
  getHarassmentReportAdminFn,
  setHarassmentReviewedFn,
} from "@/features/harassment/server-fns";

const harassmentRouteApi = getRouteApi("/admin/harassment");

type ReportAdmin = NonNullable<Awaited<ReturnType<typeof getHarassmentReportAdminFn>>>;
type ReportDetailData = {
  report: ReportAdmin;
  permissions: { canReview: boolean };
};

export const Route = createFileRoute("/admin/harassment/$reportId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("harassment.report.view")) return null;
    const report = await getHarassmentReportAdminFn({ data: { id: params.reportId } });
    if (!report) throw notFound();
    return {
      report,
      permissions: {
        canReview: permissions.has("harassment.report.change"),
      },
    };
  },
  component: AdminHarassmentReportPage,
  notFoundComponent: createAdminNotFound({
    title: "Report not found",
    description: "This report may have been removed or the link is out of date.",
    backTo: "/admin/harassment",
    backLabel: "All reports",
  }),
});

function AdminHarassmentReportPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return <AdminAccessDenied message="You do not have permission to view harassment reports." />;
  }
  return <HarassmentReportDetailView data={data} />;
}

function HarassmentReportDetailView({ data }: { data: ReportDetailData }) {
  const { report, permissions } = data;
  const access = harassmentRouteApi.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const { notice, setNotice, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
  const anonymous = !report.email;

  async function deleteReport() {
    await run(
      async () => {
        const result = await deleteHarassmentReportAdminFn({ data: { id: report.id } });
        if (!result.ok) {
          setNotice({ tone: "error", message: "The report could not be found." });
          return;
        }
        await navigate({ to: "/admin/harassment" });
      },
      {
        trackBusy: false,
        errorTarget: "notice",
        errorMessage: "Could not delete the report.",
      },
    );
  }

  async function setReviewed(isReviewed: boolean) {
    await run(
      async () => {
        const ok = await setHarassmentReviewedFn({ data: { reportId: report.id, isReviewed } });
        if (!ok) {
          setNotice({ tone: "error", message: "The report could not be found." });
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        errorTarget: "notice",
        errorMessage: "Could not update the report status.",
        successMessage: (ok) =>
          ok ? (isReviewed ? "Report marked reviewed." : "Report marked unreviewed.") : null,
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<ShieldAlert className="h-7 w-7" />}
        title={report.email ?? "Anonymous report"}
        badge={
          <>
            <AdminStatusBadge tone={report.isReviewed ? "success" : "warning"}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${report.isReviewed ? "bg-emerald-500" : "bg-amber-500"}`}
              />
              {report.isReviewed ? "Reviewed" : "New"}
            </AdminStatusBadge>
            {anonymous ? (
              <AdminStatusBadge tone="neutral">
                {translateAdminPhrase("Anonymous")}
              </AdminStatusBadge>
            ) : null}
          </>
        }
        description={`Submitted ${formatAdminDateTime(report.createdAt)}`}
        back={<AdminBackLink to="/admin/harassment" label="All reports" />}
        actions={
          permissions.canReview ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void setReviewed(!report.isReviewed)}
            >
              {busy ? "Updating..." : report.isReviewed ? "Mark unreviewed" : "Mark reviewed"}
            </Button>
          ) : null
        }
      />
      <HarassmentSectionNav active="reports" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {!permissions.canReview ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with report change permission to update the
          review status.
        </AdminNotice>
      ) : null}

      <AdminSection
        icon={<ShieldAlert className="h-4 w-4" />}
        title="Report details"
        description="Contact and submission time. Notification emails contain only a redacted label and an admin link."
      >
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="admin-label">{translateAdminPhrase("Email")}</dt>
            <dd className="text-sm break-all text-stone-700">
              {report.email ? (
                <a href={`mailto:${report.email}`} className="underline underline-offset-2">
                  {report.email}
                </a>
              ) : (
                "Anonymous"
              )}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Submitted")}</dt>
            <dd className="text-sm text-stone-700">{formatAdminDateTime(report.createdAt)}</dd>
          </div>
        </dl>
      </AdminSection>

      <AdminSection
        icon={<ShieldAlert className="h-4 w-4" />}
        title="Message"
        description="Report content stays in admin and is never sent by email."
      >
        <p className="text-sm leading-relaxed whitespace-pre-wrap text-stone-800">
          {report.message}
        </p>
      </AdminSection>

      {permissions.canReview ? (
        <AdminDangerZone
          description="Deleting a harassment report permanently removes it from the admin workbench."
          action={
            <AdminDeleteAction
              label={translateAdminPhrase("Delete report")}
              confirmLabel={translateAdminPhrase("Delete report")}
              prompt="Permanently delete this harassment report? This cannot be undone."
              onConfirm={deleteReport}
            />
          }
        />
      ) : null}
    </div>
  );
}
