import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { AlertTriangle, KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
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
    const redirectTarget = context?.status === "ok" ? context.redirectUri : search.redirect_uri;
    if (!isSafeOauthRedirectUri(redirectTarget)) {
      setError(copy.redirectError);
      return;
    }
    try {
      const target = new URL(redirectTarget);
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

  const isDarkSurface = association.palette.isDarkSurface;
  const dynamicBadgeClass = isDarkSurface
    ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
    : "border-amber-400 bg-amber-100 text-amber-950";
  const dynamicCalloutClass = isDarkSurface
    ? "border-amber-400/50 bg-amber-950/50 text-amber-100"
    : "border-amber-300 bg-amber-50 text-amber-950";
  const dynamicIconClass = isDarkSurface ? "text-amber-300" : "text-amber-700";
  const lookalikeCalloutClass = isDarkSurface
    ? "border-red-400/60 bg-red-950/60 text-red-100"
    : "border-red-300 bg-red-50 text-red-950";
  const lookalikeIconClass = isDarkSurface ? "text-red-300" : "text-red-700";

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader className="space-y-2">
        <CardTitle className="flex items-center gap-2 text-lg">
          <KeyRound className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="break-words">
            {copy.authorizePrefix} {context.clientName}
          </span>
        </CardTitle>
        <div>
          {context.isDynamicClient ? (
            <Badge variant="outline" className={`gap-1.5 ${dynamicBadgeClass}`}>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {copy.dynamicClientBadge}
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              className="gap-1.5 font-medium text-[var(--muted-foreground)]"
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {copy.adminConfiguredBadge}
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm">
          {context.clientName} {copy.authorizePrompt} {context.associationName}.
        </p>

        {context.isDynamicClient ? (
          <div
            role="note"
            className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-xs ${dynamicCalloutClass}`}
          >
            <AlertTriangle
              className={`mt-0.5 h-4 w-4 shrink-0 ${dynamicIconClass}`}
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">{copy.dynamicClientWarningTitle}</p>
              <p className="leading-relaxed">{copy.dynamicClientWarningBody}</p>
            </div>
          </div>
        ) : null}

        {context.clientNameLooksLikeAssociation ? (
          <div
            role="alert"
            className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-xs ${lookalikeCalloutClass}`}
          >
            <ShieldAlert
              className={`mt-0.5 h-4 w-4 shrink-0 ${lookalikeIconClass}`}
              aria-hidden="true"
            />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">{copy.lookalikeWarningTitle}</p>
              <p className="leading-relaxed">
                {copy.lookalikeWarningBody(context.associationName)}
              </p>
            </div>
          </div>
        ) : null}

        <dl className="space-y-2.5 rounded-md border border-[var(--border)] bg-[var(--muted)]/40 px-3 py-2.5 text-xs">
          <div>
            <dt className="font-medium text-[var(--muted-foreground)]">
              {copy.redirectDestinationLabel}
            </dt>
            <dd className="mt-0.5 space-y-0.5">
              <span className="block break-all font-mono text-sm font-semibold">
                {context.redirectHost}
              </span>
              <code className="block break-all text-[var(--muted-foreground)]">
                {context.redirectUri}
              </code>
            </dd>
          </div>
          <div className="border-t border-[var(--border)]/60 pt-2">
            <dt className="font-medium text-[var(--muted-foreground)]">{copy.clientIdLabel}</dt>
            <dd className="mt-0.5">
              <code className="break-all">{context.clientId}</code>
            </dd>
          </div>
          <div className="border-t border-[var(--border)]/60 pt-2">
            <dt className="font-medium text-[var(--muted-foreground)]">{copy.mcpEndpoint}</dt>
            <dd className="mt-0.5">
              <code className="break-all">{context.mcpResourceUrl}</code>
            </dd>
          </div>
        </dl>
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
