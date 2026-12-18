import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { KeyRound, ShieldCheck } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getAgentAccessCopy } from "@/features/agentaccess/copy";
import {
  getAllScopeDescriptions,
  groupScopesByApp,
  isSafeOauthRedirectUri,
} from "@/features/agentaccess/policy";
import {
  approveOauthAuthorizationFn,
  getOauthAuthorizeContextFn,
} from "@/features/agentaccess/server-fns";
import { getActiveLocale } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const searchSchema = (search: Record<string, unknown>) => ({
  client_id: typeof search.client_id === "string" ? search.client_id : "",
  redirect_uri: typeof search.redirect_uri === "string" ? search.redirect_uri : "",
  response_type: typeof search.response_type === "string" ? search.response_type : "code",
  scope: typeof search.scope === "string" ? search.scope : "",
  state: typeof search.state === "string" ? search.state : "",
  code_challenge: typeof search.code_challenge === "string" ? search.code_challenge : "",
  code_challenge_method:
    typeof search.code_challenge_method === "string" ? search.code_challenge_method : "S256",
  resource: typeof search.resource === "string" ? search.resource : undefined,
  prompt: typeof search.prompt === "string" ? search.prompt : undefined,
});

function buildReturnAuthorizePath(search: ReturnType<typeof searchSchema>): string {
  const params = new URLSearchParams();
  params.set("client_id", search.client_id);
  params.set("redirect_uri", search.redirect_uri);
  params.set("response_type", search.response_type);
  if (search.scope) params.set("scope", search.scope);
  if (search.state) params.set("state", search.state);
  params.set("code_challenge", search.code_challenge);
  params.set("code_challenge_method", search.code_challenge_method);
  if (search.resource !== undefined) params.set("resource", search.resource);
  const remainingPrompt = (search.prompt ?? "")
    .trim()
    .split(/\s+/)
    .filter((token) => token && token !== "login")
    .join(" ");
  if (remainingPrompt) params.set("prompt", remainingPrompt);
  return `/oauth/authorize?${params.toString()}`;
}

export const Route = createFileRoute("/oauth/authorize")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getOauthAuthorizeContextFn({ data: deps }).catch(() => null),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Auktorisera en agent", en: "Authorize an agent", fi: "Valtuuta agentti" },
      matches,
      { noIndex: true },
    ),
  component: OAuthAuthorizePage,
});

const rootRouteApi = getRouteApi("__root__");

function OAuthAuthorizePage() {
  const { association } = rootRouteApi.useLoaderData();
  const context = Route.useLoaderData();
  const search = Route.useSearch();
  const copy = getAgentAccessCopy(getActiveLocale());
  const scopeDescriptions = React.useMemo(
    () => getAllScopeDescriptions(association),
    [association],
  );
  const scopeGroups = React.useMemo(
    () => (context?.status === "ok" ? groupScopesByApp(context.scopes) : []),
    [context],
  );
  const [selectedScopes, setSelectedScopes] = React.useState<string[]>(() =>
    context?.status === "ok" ? context.scopes : [],
  );
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (context?.status === "ok") {
      setSelectedScopes(context.scopes);
    }
  }, [context]);

  React.useEffect(() => {
    if (
      (context?.status === "consent_required" || context?.status === "invalid_target") &&
      isSafeOauthRedirectUri(context.redirectUrl)
    ) {
      window.location.assign(context.redirectUrl);
    }
  }, [context]);

  function toggleScope(scope: string) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((item) => item !== scope) : [...prev, scope],
    );
  }

  async function approve() {
    setError(null);
    if (selectedScopes.length === 0) {
      setError(copy.selectScopeError);
      return;
    }
    setBusy(true);
    try {
      const result = await approveOauthAuthorizationFn({
        data: { ...search, prompt: undefined, approvedScopes: selectedScopes },
      });
      if (result.status !== "ok") {
        setError(copy.authorizeError);
        return;
      }
      window.location.assign(result.redirectUrl);
    } catch {
      setError(copy.authorizeError);
    } finally {
      setBusy(false);
    }
  }

  function deny() {
    if (!isSafeOauthRedirectUri(search.redirect_uri)) {
      setError(copy.redirectError);
      return;
    }
    try {
      const target = new URL(search.redirect_uri);
      target.searchParams.set("error", "access_denied");
      if (search.state) target.searchParams.set("state", search.state);
      window.location.assign(target.toString());
    } catch {
      setError(copy.redirectError);
    }
  }

  if (!context) {
    return <p className="text-sm">{copy.authorizeLoadError}</p>;
  }

  if (context.status === "login_required") {
    const redirect = buildReturnAuthorizePath(search);
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5" />
            {copy.authorizeTitle}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Link
            to="/login"
            search={{ redirect }}
            className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
          >
            {copy.authorizeSignIn}
          </Link>
        </CardContent>
      </Card>
    );
  }

  if (context.status !== "ok") {
    const message =
      context.status === "forbidden"
        ? copy.forbiddenMessage
        : context.status === "invalid_client"
          ? copy.unknownClient
          : context.status === "invalid_redirect"
            ? copy.invalidRedirect
            : context.status === "invalid_scope"
              ? copy.invalidScope
              : copy.invalidRequest;
    return (
      <Card className="mx-auto max-w-lg">
        <CardContent className="pt-6">
          <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
            {message}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <KeyRound className="h-5 w-5" />
          {copy.authorizePrefix} {context.clientName}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm">
          {context.clientName} {copy.authorizePrompt} {context.associationName}.
        </p>
        <div className="rounded-md border border-[var(--border)] bg-[var(--muted)]/40 px-3 py-2 text-xs">
          <span className="font-medium">{copy.mcpEndpoint}</span>{" "}
          <code className="break-all">{context.mcpResourceUrl}</code>
        </div>
        <fieldset className="space-y-3">
          <legend className="sr-only">{copy.scopesFieldset}</legend>
          {scopeGroups.map((group) => (
            <div
              key={group.app}
              className="space-y-1.5 rounded-md border border-[var(--border)] p-3"
            >
              <p className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                {group.app}
              </p>
              {group.scopes.map((scope) => (
                <label key={scope} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={selectedScopes.includes(scope)}
                    onChange={() => toggleScope(scope)}
                  />
                  <span className="min-w-0 flex-1">
                    <code className="break-all">{scope}</code>
                    {scopeDescriptions[scope] ? (
                      <span className="block text-xs text-[var(--muted-foreground)]">
                        {scopeDescriptions[scope]}
                      </span>
                    ) : null}
                  </span>
                </label>
              ))}
            </div>
          ))}
        </fieldset>
        {error ? (
          <p role="alert" className="text-sm text-[var(--destructive)]">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy || selectedScopes.length === 0} onClick={approve}>
            {copy.approve}
          </Button>
          <Button type="button" variant="outline" onClick={deny}>
            {copy.deny}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
