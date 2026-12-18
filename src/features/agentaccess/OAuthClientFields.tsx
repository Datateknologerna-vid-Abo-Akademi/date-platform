import { Input } from "@/components/ui/input";

export type OAuthClientDraft = {
  name: string;
  clientId: string;
  redirectUris: string;
  allowedScopes: string[];
  isPublic: boolean;
  clientSecret?: string;
};

export function emptyOAuthClientDraft(): OAuthClientDraft {
  return {
    name: "",
    clientId: "",
    redirectUris: "http://127.0.0.1:8788/callback",
    allowedScopes: ["read:events"],
    isPublic: true,
  };
}

export function OAuthClientFields({
  value,
  onChange,
  scopeEntries,
  showClientId = false,
  idPrefix = "client",
}: {
  value: OAuthClientDraft;
  onChange: (patch: Partial<OAuthClientDraft>) => void;
  scopeEntries: Array<[string, string]>;
  showClientId?: boolean;
  idPrefix?: string;
}) {
  function toggleScope(scope: string) {
    onChange({
      allowedScopes: value.allowedScopes.includes(scope)
        ? value.allowedScopes.filter((item) => item !== scope)
        : [...value.allowedScopes, scope],
    });
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-name`}>
          Client name
          <Input
            id={`${idPrefix}-name`}
            required
            maxLength={120}
            value={value.name}
            onChange={(event) => onChange({ name: event.target.value })}
            placeholder="Claude Desktop MCP"
          />
          <span className="admin-help">
            Shown on the consent screen when a member authorizes it.
          </span>
        </label>
        {showClientId ? (
          <label className="admin-label" htmlFor={`${idPrefix}-client-id`}>
            Client ID (optional)
            <Input
              id={`${idPrefix}-client-id`}
              maxLength={100}
              value={value.clientId}
              onChange={(event) => onChange({ clientId: event.target.value })}
              placeholder="claude-desktop"
            />
            <span className="admin-help">Leave blank to generate one automatically.</span>
          </label>
        ) : null}
      </div>

      <label className="admin-label" htmlFor={`${idPrefix}-redirects`}>
        Redirect URIs (one per line)
        <textarea
          id={`${idPrefix}-redirects`}
          required
          rows={3}
          className="admin-input font-mono text-xs"
          value={value.redirectUris}
          onChange={(event) => onChange({ redirectUris: event.target.value })}
          placeholder="http://127.0.0.1:8788/callback"
        />
        <span className="admin-help">
          Use https URLs, or http for localhost / 127.0.0.1 without fragments.
        </span>
      </label>

      <div>
        <span className="admin-label">Allowed scopes</span>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {scopeEntries.map(([scope, description], index) => (
            <label
              key={scope}
              className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs"
            >
              <input
                id={`${idPrefix}-scope-${index}`}
                type="checkbox"
                checked={value.allowedScopes.includes(scope)}
                onChange={() => toggleScope(scope)}
                className="mt-0.5"
              />
              <span>
                <span className="font-mono font-semibold">{scope}</span>
                <span className="block text-[11px] text-stone-500">{description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">Client authentication</legend>
        <label className="flex items-start gap-2 text-sm text-stone-700">
          <input
            type="checkbox"
            checked={value.isPublic}
            onChange={(event) => onChange({ isPublic: event.target.checked })}
          />
          <span>
            Public PKCE client
            <span className="admin-help block">
              Uncheck for a confidential client that uses a client secret.
            </span>
          </span>
        </label>
      </fieldset>

      {!value.isPublic ? (
        <label className="admin-label" htmlFor={`${idPrefix}-client-secret`}>
          Client secret
          <Input
            id={`${idPrefix}-client-secret`}
            type="password"
            autoComplete="new-password"
            maxLength={200}
            value={value.clientSecret ?? ""}
            onChange={(event) => onChange({ clientSecret: event.target.value })}
            placeholder="Leave blank to generate or keep the current secret"
          />
          <span className="admin-help">
            Leave blank to generate a new secret on create, or to keep the existing secret on
            update. A secret is shown only once when generated.
          </span>
        </label>
      ) : null}
    </div>
  );
}
