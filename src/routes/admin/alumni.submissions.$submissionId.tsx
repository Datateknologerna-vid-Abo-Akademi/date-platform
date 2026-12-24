import { createFileRoute, getRouteApi, notFound, useRouter } from "@tanstack/react-router";
import { GraduationCap } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { AlumniSectionNav } from "@/components/admin/admin-section-navs";
import {
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { parsePayloadEntries } from "@/features/alumni/payload";
import {
  getAlumniSubmissionAdminFn,
  markAlumniSubmissionSyncedFn,
  retryAlumniSubmissionSyncAdminFn,
} from "@/features/alumni/server-fns";

const alumniRouteApi = getRouteApi("/admin/alumni");

type SubmissionAdmin = NonNullable<Awaited<ReturnType<typeof getAlumniSubmissionAdminFn>>>;
type SubmissionDetailData = {
  submission: SubmissionAdmin;
  permissions: { canChange: boolean };
};

const PAYLOAD_FIELD_LABELS: Record<string, string> = {
  firstName: "First name",
  "first name": "First name",
  lastName: "Last name",
  "last name": "Last name",
  email: "Email",
  phone: "Phone",
  phoneNumber: "Phone",
  "phone number": "Phone",
  address: "Address",
  zip: "Postal code",
  postalCode: "Postal code",
  "postal code": "Postal code",
  city: "City",
  country: "Country",
  yearOfAdmission: "Year of admission",
  "year of admission": "Year of admission",
  graduationYear: "Year of admission",
  "graduation year": "Year of admission",
  employer: "Employer",
  workTitle: "Work title",
  "work title": "Work title",
  tfifMembership: "TFiF membership",
  "tfif membership": "TFiF membership",
  newsletter: "Alumni newsletter",
  alumniNewsletterConsent: "Alumni newsletter",
  "alumni newsletter consent": "Alumni newsletter",
};

function payloadFieldLabel(key: string): string {
  return translateAdminPhrase(PAYLOAD_FIELD_LABELS[key] ?? key);
}

function payloadFieldValue(key: string, value: string): string {
  const label = PAYLOAD_FIELD_LABELS[key];
  if (label === "Alumni newsletter" && (value === "Yes" || value === "No")) {
    return translateAdminPhrase(value);
  }
  if (label === "TFiF membership") {
    if (value === "ja") return translateAdminPhrase("Yes");
    if (value === "nej") return translateAdminPhrase("No");
    if (value === "vet inte") return translateAdminPhrase("Do not know");
  }
  return value;
}

export const Route = createFileRoute("/admin/alumni/submissions/$submissionId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("alumni.submission.view")) return null;
    const submission = await getAlumniSubmissionAdminFn({ data: { id: params.submissionId } });
    if (!submission) throw notFound();
    return {
      submission,
      permissions: {
        canChange: permissions.has("alumni.submission.change"),
      },
    };
  },
  component: AdminAlumniSubmissionPage,
  notFoundComponent: createAdminNotFound({
    title: "Submission not found",
    description: "This submission may have been removed or the link is out of date.",
    backTo: "/admin/alumni/submissions",
    backLabel: "All submissions",
  }),
});

function AdminAlumniSubmissionPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Community"
        icon={<GraduationCap className="h-7 w-7" />}
        title="Alumni submission"
        back={<AdminBackLink to="/admin/alumni/submissions" label="All submissions" />}
        message="You do not have permission to view alumni submissions."
      />
    );
  }
  return <AlumniSubmissionDetailView data={data} />;
}

function AlumniSubmissionDetailView({ data }: { data: SubmissionDetailData }) {
  const { submission, permissions } = data;
  const access = alumniRouteApi.useLoaderData();
  const router = useRouter();
  const { notice, setNotice, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
  const [busyAction, setBusyAction] = React.useState<"mark" | "retry" | null>(null);
  const entries = parsePayloadEntries(submission.payloadJson);
  const synced = Boolean(submission.syncedAt);

  async function retrySync() {
    setBusyAction("retry");
    await run(
      async () => {
        const result = await retryAlumniSubmissionSyncAdminFn({ data: { id: submission.id } });
        if (!result.ok) {
          setNotice({
            tone: "error",
            message: translateAdminPhrase(
              result.code === "already_synced"
                ? "This submission is already marked synced."
                : result.code === "not_found"
                  ? "The submission could not be found."
                  : "Could not enqueue Google Sheets sync retry.",
            ),
          });
          return false;
        }
        return true;
      },
      {
        trackBusy: false,
        errorTarget: "notice",
        errorMessage: translateAdminPhrase("Could not enqueue Google Sheets sync retry."),
        successMessage: (ok) =>
          ok ? translateAdminPhrase("Google Sheets sync retry queued.") : null,
        onAfter: () => setBusyAction(null),
      },
    );
  }

  async function markSynced() {
    setBusyAction("mark");
    await run(
      async () => {
        const result = await markAlumniSubmissionSyncedFn({ data: { id: submission.id } });
        if (!result.ok) {
          setNotice({
            tone: "error",
            message: translateAdminPhrase("The submission could not be found."),
          });
          return false;
        }
        return true;
      },
      {
        trackBusy: false,
        invalidate: true,
        errorTarget: "notice",
        errorMessage: translateAdminPhrase("Could not mark the submission synced."),
        successMessage: (ok) => (ok ? translateAdminPhrase("Submission marked synced.") : null),
        onAfter: () => setBusyAction(null),
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<GraduationCap className="h-7 w-7" />}
        title={submission.fullName}
        badge={
          <AdminStatusBadge tone={synced ? "success" : "warning"}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${synced ? "bg-emerald-500" : "bg-amber-500"}`}
            />
            {translateAdminPhrase(synced ? "Synced" : "Pending")}
          </AdminStatusBadge>
        }
        description={`${submission.email} · ${submission.operation} · ${translateAdminPhrase(
          "submitted {date}",
        ).replace("{date}", formatAdminDateTime(submission.createdAt))}`}
        back={<AdminBackLink to="/admin/alumni/submissions" label="All submissions" />}
        actions={
          !synced && permissions.canChange ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busyAction !== null}
                onClick={() => void retrySync()}
              >
                {translateAdminPhrase(
                  busyAction === "retry" ? "Queueing sync..." : "Retry Google Sheets sync",
                )}
              </Button>
              <Button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void markSynced()}
              >
                {translateAdminPhrase(busyAction === "mark" ? "Marking..." : "Mark synced")}
              </Button>
            </div>
          ) : null
        }
      />
      <AlumniSectionNav active="submissions" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminSection
        icon={<GraduationCap className="h-4 w-4" />}
        title="Submission details"
        description={translateAdminPhrase("Contact, operation, and sheet sync status.")}
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="admin-label">{translateAdminPhrase("Email")}</dt>
            <dd className="text-sm break-all text-stone-700">{submission.email}</dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Graduation year")}</dt>
            <dd className="text-sm text-stone-700">
              {submission.graduationYear ?? translateAdminPhrase("Not provided")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Operation")}</dt>
            <dd className="text-sm text-stone-700">{submission.operation}</dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Submitted")}</dt>
            <dd className="text-sm text-stone-700">{formatAdminDateTime(submission.createdAt)}</dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Synced at")}</dt>
            <dd className="text-sm text-stone-700">
              {submission.syncedAt
                ? formatAdminDateTime(submission.syncedAt)
                : translateAdminPhrase("Not synced")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Sheet reference")}</dt>
            <dd className="text-sm break-all text-stone-700">
              {submission.sheetReference ?? translateAdminPhrase("Not recorded")}
            </dd>
          </div>
        </dl>
      </AdminSection>

      <AdminSection
        icon={<GraduationCap className="h-4 w-4" />}
        title="Submitted details"
        description={translateAdminPhrase("Fields collected in the alumni form.")}
      >
        {entries === null ? (
          <pre className="overflow-x-auto rounded-xl border border-[var(--border)] bg-stone-50 p-5 text-xs text-stone-700">
            {submission.payloadJson}
          </pre>
        ) : entries.length === 0 ? (
          <p className="text-sm text-stone-500">
            {translateAdminPhrase("No extra fields were submitted.")}
          </p>
        ) : (
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {entries.map(([key, value]) => (
              <div key={key}>
                <dt className="admin-label">{payloadFieldLabel(key)}</dt>
                <dd className="text-sm break-words text-stone-700">
                  {payloadFieldValue(key, value)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </AdminSection>
    </div>
  );
}
