import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { ArrowLeft, KeyRound } from "lucide-react";
import * as React from "react";
import {
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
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
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          You do not have permission to view OAuth client settings.
        </AdminNotice>
      </div>
    );
  }

  async function toggle(nextEnabled: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await setDynamicClientRegistrationAdminFn({ data: { enabled: nextEnabled } });
      setNotice(
        nextEnabled
          ? "Dynamic client registration (RFC 7591) is now enabled."
          : "Dynamic client registration (RFC 7591) is now disabled.",
      );
      await router.invalidate();
    } catch {
      setError("Could not update dynamic client registration.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<KeyRound className="h-7 w-7" />}
        title="Registration settings"
        description="Control dynamic client registration (RFC 7591) for public PKCE clients."
        back={
          <Link
            to="/admin/settings/agent-access/clients"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("OAuth clients")}
          </Link>
        }
        actions={
          <Link to="/admin/settings/agent-access/clients" className="admin-secondary-button">
            {translateAdminPhrase("OAuth clients")}
          </Link>
        }
      />

      {notice ? (
        <AdminNotice tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <AdminSection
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
