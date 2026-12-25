import { createFileRoute, getRouteApi, useNavigate, useRouter } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { HarassmentSectionNav } from "@/components/admin/admin-section-navs";
import { AdminNotice, AdminPageHeader } from "@/components/admin/admin-ui";
import { NotificationRecipientsPanel } from "@/components/admin/notification-recipients-panel";
import {
  notificationRecipientsLoaderDeps,
  validateNotificationRecipientsSearch,
} from "@/components/admin/notification-recipients-search";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import {
  addHarassmentRecipientFn,
  deleteHarassmentRecipientFn,
  listHarassmentRecipientsAdminPageFn,
  setHarassmentRecipientActiveFn,
} from "@/features/harassment/server-fns";

const harassmentRouteApi = getRouteApi("/admin/harassment");

export const Route = createFileRoute("/admin/harassment/recipients")({
  validateSearch: validateNotificationRecipientsSearch,
  loaderDeps: ({ search }) => notificationRecipientsLoaderDeps(search),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("harassment.recipient.change")) return null;
    const directory = await listHarassmentRecipientsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return { directory };
  },
  component: AdminHarassmentRecipientsPage,
});

function AdminHarassmentRecipientsPage() {
  const data = Route.useLoaderData();
  const access = harassmentRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const action = useAdminFormAction({ invalidate: () => router.invalidate() });

  if (!data) {
    return (
      <AdminAccessDenied
        variant="card"
        message="You do not have permission to manage harassment contact recipients."
      />
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Mail className="h-7 w-7" />}
        title="Harassment contact recipients"
        description="Only redacted notification links are sent to these addresses; report content stays in admin."
        back={<AdminBackLink to="/admin/harassment" label="Reports" />}
      />
      <HarassmentSectionNav active="recipients" {...access} />

      {action.notice ? (
        <AdminNotice tone={action.notice.tone} onDismiss={() => action.setNotice(null)}>
          {action.notice.message}
        </AdminNotice>
      ) : null}
      {action.error ? (
        <AdminNotice tone="error" onDismiss={() => action.setError(null)}>
          {action.error}
        </AdminNotice>
      ) : null}

      <NotificationRecipientsPanel
        idPrefix="harassment"
        directory={data.directory}
        search={search}
        setSearch={(updater) => {
          void navigate({ search: updater });
        }}
        action={action}
        onAddRecipient={(email) => addHarassmentRecipientFn({ data: { email } })}
        onSetRecipientActive={(id, isActive) =>
          setHarassmentRecipientActiveFn({ data: { id, isActive } })
        }
        onDeleteRecipient={(id) => deleteHarassmentRecipientFn({ data: { id } })}
        copy={{
          sectionDescription:
            "Active recipients receive a redacted notification when a new report is submitted.",
          emailPlaceholder: "ombud@example.org",
          emptyTitle: "No contact recipients yet",
          emptyDescription: "Add the people who should receive redacted report notifications.",
          duplicateError: "That email is already on the harassment contact recipient list.",
          addError: "Could not add the harassment contact recipient.",
          addedSuccess: "Contact recipient added.",
          notFoundError: "The harassment contact recipient could not be found.",
          updateError: "Could not update the harassment contact recipient.",
          removeError: "Could not remove the harassment contact recipient.",
          removedSuccess: "Contact recipient removed.",
        }}
      />
    </div>
  );
}
