import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import {
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  getDynamicClientRegistrationAdminFn,
  setDynamicClientRegistrationAdminFn,
} from "@/features/agentaccess/server-fns";

export const Route = createFileRoute("/admin/settings/agent-access/settings")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("agentaccess.client.view")) return null;
    const { enabled } = await getDynamicClientRegistrationAdminFn();
    return {
      dcrEnabled: enabled,
      canChange: permissions.has("agentaccess.client.change"),
    };
  },
  component: AdminAgentAccessSettingsPage,
});

function AdminAgentAccessSettingsPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const { notice, setNotice, error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });

  if (!data) {
    return (
      <AdminAccessDenied message="You do not have permission to view OAuth client settings." />
    );
  }

  async function toggle(nextEnabled: boolean) {
    await run(() => setDynamicClientRegistrationAdminFn({ data: { enabled: nextEnabled } }), {
      invalidate: true,
      successMessage: nextEnabled
        ? "Dynamic client registration (RFC 7591) is now enabled."
        : "Dynamic client registration (RFC 7591) is now disabled.",
      errorMessage: "Could not update dynamic client registration.",
    });
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<KeyRound className="h-7 w-7" />}
        title="Registration settings"
        description="Control dynamic client registration (RFC 7591) for public PKCE clients."
        back={<AdminBackLink to="/admin/settings/agent-access/clients" label="OAuth clients" />}
        actions={
          <Link to="/admin/settings/agent-access/clients" className="admin-secondary-button">
            {translateAdminPhrase("OAuth clients")}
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

      <AdminSection
        tourId="agent-dcr-settings"
        icon={<KeyRound className="h-4 w-4" />}
        title="Dynamic client registration (RFC 7591)"
        description="When enabled, MCP clients can register themselves and receive a client ID and registration access token."
        footer={
          <div className="ml-auto flex items-center gap-2">
            {data.canChange ? (
              <Button
                type="button"
                variant={data.dcrEnabled ? "outline" : "default"}
                disabled={busy}
                onClick={() => void toggle(!data.dcrEnabled)}
              >
                {busy
                  ? "Saving..."
                  : data.dcrEnabled
                    ? "Disable registration"
                    : "Enable registration"}
              </Button>
            ) : (
              <span className="text-xs text-stone-500">
                You have view access only. Ask a staff member with OAuth client change permission to
                change this setting.
              </span>
            )}
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <AdminStatusBadge tone={data.dcrEnabled ? "success" : "neutral"}>
            {data.dcrEnabled ? "Enabled" : "Disabled"}
          </AdminStatusBadge>
          <p className="text-sm text-stone-600">
            Disabling registration stops new clients from registering. Existing clients and issued
            tokens are unaffected.
          </p>
        </div>
      </AdminSection>
    </div>
  );
}
