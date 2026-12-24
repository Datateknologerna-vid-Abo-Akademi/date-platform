import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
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
import { adminCancelLabel } from "@/features/admin/copy";
import { type OAuthClientDraft, OAuthClientFields } from "@/features/agentaccess/OAuthClientFields";
import {
  deleteOauthClientAdminFn,
  getOauthClientAdminFn,
  listOauthClientScopeOptionsAdminFn,
  updateOauthClientAdminFn,
} from "@/features/agentaccess/server-fns";

type OAuthClientAdmin = NonNullable<Awaited<ReturnType<typeof getOauthClientAdminFn>>>;
type OAuthClientDetailData = {
  client: OAuthClientAdmin;
  scopes: Awaited<ReturnType<typeof listOauthClientScopeOptionsAdminFn>>;
  permissions: { canChange: boolean; canDelete: boolean };
};

export const Route = createFileRoute("/admin/settings/agent-access/clients/$clientId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("agentaccess.client.view")) return null;
    const [client, scopes] = await Promise.all([
      getOauthClientAdminFn({ data: { id: params.clientId } }),
      listOauthClientScopeOptionsAdminFn(),
    ]);
    if (!client) throw notFound();
    return {
      client,
      scopes,
      permissions: {
        canChange: permissions.has("agentaccess.client.change"),
        canDelete: permissions.has("agentaccess.client.delete"),
      },
    };
  },
  component: AdminAgentClientPage,
  notFoundComponent: createAdminNotFound({
    title: "OAuth client not found",
    description: "This client may have been deleted or the link is out of date.",
    backTo: "/admin/settings/agent-access/clients",
    backLabel: "OAuth clients",
  }),
});

function AdminAgentClientPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return <AdminAccessDenied message="You do not have permission to view OAuth clients." />;
  }
  return <AgentClientDetailView data={data} />;
}

function AgentClientDetailView({ data }: { data: OAuthClientDetailData }) {
  const { client, scopes, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<OAuthClientDraft>(() => ({
    name: client.name,
    clientId: client.clientId,
    redirectUris: client.redirectUris.join("\n"),
    allowedScopes: client.allowedScopes,
    isPublic: client.isPublic,
  }));
  const { notice, setNotice, error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
  const [generatedSecret, setGeneratedSecret] = React.useState<string | null>(null);

  function patchDraft(patch: Partial<OAuthClientDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(
      async () => {
        const redirectUris = draft.redirectUris
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        const res = await updateOauthClientAdminFn({
          data: {
            id: client.id,
            name: draft.name,
            redirectUris,
            allowedScopes: draft.allowedScopes,
            isPublic: draft.isPublic,
            clientSecret: draft.clientSecret?.trim() || undefined,
          },
        });
        if (!res.ok) {
          setError(
            res.code === "invalid_redirect_uri"
              ? "Every redirect URI must use https:// or http://localhost / 127.0.0.1 without fragments."
              : res.code === "no_valid_scopes"
                ? "Select at least one valid scope."
                : "OAuth client not found.",
          );
          return null;
        }
        setDraft((current) => ({ ...current, clientSecret: "" }));
        setGeneratedSecret(res.clientSecret ?? null);
        return res;
      },
      {
        invalidate: true,
        successMessage: (res) =>
          res
            ? res.clientSecret
              ? "OAuth client saved. Copy the new client secret now; it will not be shown again."
              : "OAuth client saved."
            : null,
        errorMessage: "Could not save the OAuth client.",
      },
    );
  }

  async function remove() {
    await run(
      async () => {
        const res = await deleteOauthClientAdminFn({ data: { id: client.id } });
        if (!res.ok) {
          setError("OAuth client not found.");
          return;
        }
        await navigate({ to: "/admin/settings/agent-access/clients" });
      },
      { errorMessage: "Could not delete the OAuth client." },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<KeyRound className="h-7 w-7" />}
        title={client.name}
        badge={
          <AdminStatusBadge tone={client.isPublic ? "info" : "neutral"}>
            {client.isPublic ? "Public PKCE" : "Confidential"}
          </AdminStatusBadge>
        }
        description={`Client ID: ${client.clientId} · created ${formatAdminDateTime(client.createdAt)}`}
        back={<AdminBackLink to="/admin/settings/agent-access/clients" label="OAuth clients" />}
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {generatedSecret ? (
        <AdminNotice tone="success" onDismiss={() => setGeneratedSecret(null)}>
          <span className="block space-y-2">
            <span className="block font-semibold">Client secret for {client.clientId}</span>
            <code className="block rounded bg-white/70 px-2 py-1 font-mono text-xs break-all">
              {generatedSecret}
            </code>
          </span>
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}
      {!permissions.canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with OAuth client change permission to edit
          this client.
        </AdminNotice>
      ) : null}

      {permissions.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<KeyRound className="h-4 w-4" />}
            title="OAuth client"
            description="Name, redirect URIs, scopes, and client type."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/settings/agent-access/clients" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : "Save client"}
                </Button>
              </div>
            }
          >
            <OAuthClientFields
              value={draft}
              onChange={patchDraft}
              scopeEntries={Object.entries(scopes)}
              idPrefix="client"
            />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<KeyRound className="h-4 w-4" />}
          title="OAuth client"
          description="You have view access to this client."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">Client ID</dt>
              <dd className="font-mono text-sm break-all text-stone-700">{client.clientId}</dd>
            </div>
            <div>
              <dt className="admin-label">Client type</dt>
              <dd className="text-sm text-stone-700">
                {client.isPublic ? "Public PKCE" : "Confidential"}
              </dd>
            </div>
            <div>
              <dt className="admin-label">Redirect URIs</dt>
              <dd className="space-y-1 font-mono text-xs break-all text-stone-700">
                {client.redirectUris.map((uri) => (
                  <p key={uri}>{uri}</p>
                ))}
              </dd>
            </div>
            <div>
              <dt className="admin-label">Allowed scopes</dt>
              <dd className="font-mono text-xs text-stone-700">
                {client.allowedScopes.join(", ")}
              </dd>
            </div>
            <div>
              <dt className="admin-label">Created</dt>
              <dd className="text-sm text-stone-700">{formatAdminDateTime(client.createdAt)}</dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {permissions.canDelete ? (
        <AdminDangerZone
          description="Deleting an OAuth client revokes its active tokens and cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete client"
              confirmLabel="Delete client"
              prompt="Permanently delete this OAuth client and revoke its active tokens?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
