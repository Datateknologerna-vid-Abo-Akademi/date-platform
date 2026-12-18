import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, KeyRound } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  emptyOAuthClientDraft,
  type OAuthClientDraft,
  OAuthClientFields,
} from "@/features/agentaccess/OAuthClientFields";
import {
  createOauthClientAdminFn,
  listOauthClientScopeOptionsAdminFn,
} from "@/features/agentaccess/server-fns";

export const Route = createFileRoute("/admin/settings/agent-access/clients/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canAdd = permissions.has("agentaccess.client.add");
    if (!canAdd && !permissions.has("agentaccess.client.view")) return null;
    const scopes = canAdd ? await listOauthClientScopeOptionsAdminFn() : {};
    return { canAdd, scopes };
  },
  component: AdminAgentClientNewPage,
});

function AdminAgentClientNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<OAuthClientDraft>(emptyOAuthClientDraft);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [createdSecret, setCreatedSecret] = React.useState<{
    id: string;
    clientId: string;
    secret: string;
  } | null>(null);

  function patchDraft(patch: Partial<OAuthClientDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const redirectUris = draft.redirectUris
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const res = await createOauthClientAdminFn({
        data: {
          clientId: draft.clientId.trim() || undefined,
          name: draft.name,
          redirectUris,
          allowedScopes: draft.allowedScopes,
          isPublic: draft.isPublic,
          clientSecret: draft.clientSecret?.trim() || undefined,
        },
      });
      if (!res.ok) {
        setError(
          res.code === "duplicate_client_id"
            ? "A client with that Client ID already exists."
            : res.code === "invalid_redirect_uri"
              ? "Every redirect URI must use https:// or http://localhost / 127.0.0.1 without fragments."
              : "Select at least one valid scope.",
        );
        return;
      }
      if (res.clientSecret) {
        setCreatedSecret({ id: res.id, clientId: res.clientId, secret: res.clientSecret });
        setDraft((current) => ({ ...current, clientSecret: "" }));
        return;
      }
      await navigate({
        to: "/admin/settings/agent-access/clients/$clientId",
        params: { clientId: res.id },
      });
    } catch {
      setError("Could not create the OAuth client.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/settings/agent-access/clients"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("OAuth clients")}
    </Link>
  );

  if (!data?.canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Settings"
          icon={<KeyRound className="h-7 w-7" />}
          title="New OAuth client"
          back={back}
        />
        <AdminNotice tone="error">
          {data
            ? "You do not have permission to create OAuth clients."
            : "You do not have permission to view OAuth clients."}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<KeyRound className="h-7 w-7" />}
        title="New OAuth client"
        description="Register an OAuth 2.1 PKCE client and choose its redirect URIs and scopes."
        back={back}
      />

      {createdSecret ? (
        <AdminSection
          icon={<KeyRound className="h-4 w-4" />}
          title="OAuth client created"
          description="Copy the generated client secret now. It will not be shown again."
        >
          <AdminNotice tone="success">
            <span className="block space-y-2">
              <span className="block font-semibold">
                Client secret for {createdSecret.clientId}
              </span>
              <code className="block rounded bg-white/70 px-2 py-1 font-mono text-xs break-all">
                {createdSecret.secret}
              </code>
            </span>
          </AdminNotice>
          <div className="mt-4">
            <Link
              to="/admin/settings/agent-access/clients/$clientId"
              params={{ clientId: createdSecret.id }}
              className="admin-primary-button"
            >
              {translateAdminPhrase("Continue to client")}
            </Link>
          </div>
        </AdminSection>
      ) : (
        <form onSubmit={create}>
          <AdminSection
            icon={<KeyRound className="h-4 w-4" />}
            title="OAuth client"
            description="Name, redirect URIs, scopes, and client type."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/settings/agent-access/clients" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy || draft.allowedScopes.length === 0}>
                  {busy ? "Registering..." : "Register client"}
                </Button>
              </div>
            }
          >
            {error ? (
              <div className="mb-4">
                <AdminNotice tone="error">{error}</AdminNotice>
              </div>
            ) : null}
            <OAuthClientFields
              value={draft}
              onChange={patchDraft}
              scopeEntries={Object.entries(data.scopes)}
              showClientId
              idPrefix="new-client"
            />
          </AdminSection>
        </form>
      )}
    </div>
  );
}
